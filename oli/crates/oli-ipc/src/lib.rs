//! JSON-RPC 2.0 framing shared by the CLI, the brain and the web bridge.
//!
//! One UTF-8 JSON object per line, 4 MiB ceiling. The TypeScript client in
//! `src/api/oli-local/protocol.ts` parses exactly these shapes, and
//! `oli/docs/ipc.md` is the normative description.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, Write};

/// A single frame may not exceed 4 MiB.
pub const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum IpcError {
    #[error("frame exceeds the 4 MiB limit")]
    FrameTooLarge,
    #[error("frame is not valid UTF-8: {0}")]
    Utf8(#[from] std::str::Utf8Error),
    #[error("frame is not valid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

/// Methods the core sends to the brain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoreToBrain {
    HandleTurn,
    Confirm,
    Cancel,
    ListSkills,
    ReloadSkills,
    BuildIndex,
}

impl CoreToBrain {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::HandleTurn => "brain.handle_turn",
            Self::Confirm => "session.confirm",
            Self::Cancel => "session.cancel",
            Self::ListSkills => "skills.list",
            Self::ReloadSkills => "skills.reload",
            Self::BuildIndex => "index.build",
        }
    }
}

/// Notifications the brain pushes at the core, and the core forwards to the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrainToCore {
    Phase,
    Trace,
    Message,
    Diff,
    Error,
}

impl BrainToCore {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Phase => "agent.phase",
            Self::Trace => "trace.event",
            Self::Message => "agent.message",
            Self::Diff => "agent.diff",
            Self::Error => "agent.error",
        }
    }
}

/// Outgoing request or notification.
#[derive(Debug, Clone, Serialize)]
pub struct Outgoing {
    pub jsonrpc: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    pub method: String,
    pub params: Value,
}

impl Outgoing {
    pub fn request(id: u64, method: impl Into<String>, params: Value) -> Self {
        Self { jsonrpc: "2.0", id: Some(id), method: method.into(), params }
    }

    pub fn notification(method: impl Into<String>, params: Value) -> Self {
        Self { jsonrpc: "2.0", id: None, method: method.into(), params }
    }
}

/// Incoming frame; `method` present means request/notification, otherwise a reply.
#[derive(Debug, Clone, Deserialize)]
pub struct Incoming {
    #[serde(default)]
    pub id: Option<u64>,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub params: Option<Value>,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<RpcFailure>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RpcFailure {
    pub code: i32,
    pub message: String,
}

impl Incoming {
    pub fn is_notification(&self) -> bool {
        self.method.is_some() && self.id.is_none()
    }
}

pub fn encode(message: &Outgoing) -> Result<Vec<u8>, IpcError> {
    encode_value(message)
}

/// Encode any frame (request, notification or reply) as one line.
pub fn encode_value<T: Serialize>(message: &T) -> Result<Vec<u8>, IpcError> {
    let mut payload = serde_json::to_vec(message)?;
    if payload.len() > MAX_LINE_BYTES {
        return Err(IpcError::FrameTooLarge);
    }
    payload.push(b'\n');
    Ok(payload)
}

/// Successful reply to a request id.
#[derive(Debug, Clone, Serialize)]
pub struct Reply {
    pub jsonrpc: &'static str,
    pub id: u64,
    pub result: Value,
}

impl Reply {
    pub fn ok(id: u64, result: Value) -> Self {
        Self { jsonrpc: "2.0", id, result }
    }
}

/// Error reply to a request id.
#[derive(Debug, Clone, Serialize)]
pub struct Failure {
    pub jsonrpc: &'static str,
    pub id: u64,
    pub error: FailureBody,
}

#[derive(Debug, Clone, Serialize)]
pub struct FailureBody {
    pub code: i32,
    pub message: String,
}

impl Failure {
    pub fn new(id: u64, code: i32, message: impl Into<String>) -> Self {
        Self { jsonrpc: "2.0", id, error: FailureBody { code, message: message.into() } }
    }
}

pub fn decode(line: &[u8]) -> Result<Incoming, IpcError> {
    if line.len() > MAX_LINE_BYTES {
        return Err(IpcError::FrameTooLarge);
    }
    let text = std::str::from_utf8(line)?;
    Ok(serde_json::from_str(text.trim_end())?)
}

/// Write one frame and flush, so a peer waiting on the line sees it immediately.
pub fn write_frame(writer: &mut impl Write, message: &Outgoing) -> Result<(), IpcError> {
    writer.write_all(&encode(message)?)?;
    writer.flush()?;
    Ok(())
}

/// Block until one complete line arrives. `Ok(None)` means the peer hung up.
pub fn read_frame(reader: &mut impl BufRead) -> Result<Option<Incoming>, IpcError> {
    let mut line = Vec::new();
    let read = reader.read_until(b'\n', &mut line)?;
    if read == 0 {
        return Ok(None);
    }
    if line.len() > MAX_LINE_BYTES {
        return Err(IpcError::FrameTooLarge);
    }
    Ok(Some(decode(&line)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn request_round_trips_through_a_line() {
        let request = Outgoing::request(42, "brain.handle_turn", json!({"text": "hi"}));
        let encoded = encode(&request).expect("encode");
        let decoded = decode(&encoded).expect("decode");

        assert_eq!(decoded.id, Some(42));
        assert_eq!(decoded.method.as_deref(), Some("brain.handle_turn"));
        assert_eq!(decoded.params.unwrap()["text"], "hi");
    }

    #[test]
    fn notification_has_no_id_and_is_recognised() {
        let notification = Outgoing::notification("agent.phase", json!({"phase": "idle"}));
        let decoded = decode(&encode(&notification).expect("encode")).expect("decode");

        assert!(decoded.is_notification());
        assert_eq!(decoded.method.as_deref(), Some("agent.phase"));
    }

    #[test]
    fn oversized_frame_is_rejected_before_parsing() {
        let huge = vec![b'a'; MAX_LINE_BYTES + 1];
        assert!(matches!(decode(&huge), Err(IpcError::FrameTooLarge)));
    }

    #[test]
    fn malformed_json_is_an_error_not_a_panic() {
        assert!(matches!(decode(b"{not json"), Err(IpcError::Json(_))));
    }

    #[test]
    fn read_frame_returns_none_at_end_of_stream() {
        let mut empty: &[u8] = b"";
        assert!(read_frame(&mut empty).expect("read").is_none());
    }
}
