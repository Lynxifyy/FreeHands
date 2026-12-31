//! Supervisor: owns the Python brain process and the tool loop.
//!
//! The core is the parent. It spawns `python3 -m oli_brain --stdio`, forwards the
//! user's turn, and answers every `tool.invoke` request through the permission
//! gate. If the brain dies it is restarted with exponential backoff, never faster
//! than `Backoff::max_delay`.

use crate::tools::ToolBox;
use oli_as_host::declarative::ToolRunner;
use oli_ipc::{CoreToBrain, Incoming, Outgoing, Reply};
use serde_json::{json, Value};
use std::io::{BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::thread;
use std::time::Duration;

/// Restart ladder. Doubles per attempt and caps at `max_delay`.
#[derive(Debug, Clone)]
pub struct Backoff {
    attempt: u32,
    base: Duration,
    max_delay: Duration,
}

impl Default for Backoff {
    fn default() -> Self {
        Self {
            attempt: 0,
            base: Duration::from_millis(250),
            max_delay: Duration::from_secs(8),
        }
    }
}

impl Backoff {
    pub fn next_delay(&mut self) -> Duration {
        let factor = 2u32.saturating_pow(self.attempt.min(10));
        self.attempt = self.attempt.saturating_add(1);
        self.base.saturating_mul(factor).min(self.max_delay)
    }

    pub fn reset(&mut self) {
        self.attempt = 0;
    }

    pub fn attempts(&self) -> u32 {
        self.attempt
    }
}

/// A tool call the brain asked for.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolRequest {
    pub id: u64,
    pub tool: String,
    pub args: Value,
    pub reason: String,
}

/// What the CLI and the bridge receive from the brain.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Notification { method: String, params: Value },
    Reply { id: Option<u64>, result: Value, error: Option<String> },
    ToolCall(ToolRequest),
    Exited { code: Option<i32> },
}

/// Translate one frame into an event. Pure, so the wire contract is testable
/// without spawning a process.
pub fn classify(frame: Incoming) -> Event {
    if frame.method.as_deref() == Some("tool.invoke") {
        let params = frame.params.unwrap_or(Value::Null);
        return Event::ToolCall(ToolRequest {
            id: frame.id.unwrap_or(0),
            tool: params
                .get("tool")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            args: params.get("args").cloned().unwrap_or(Value::Null),
            reason: params
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
        });
    }
    match frame.method {
        Some(method) => Event::Notification {
            method,
            params: frame.params.unwrap_or(Value::Null),
        },
        None => Event::Reply {
            id: frame.id,
            result: frame.result.unwrap_or(Value::Null),
            error: frame.error.map(|error| error.message),
        },
    }
}

pub struct Supervisor {
    child: Child,
    stdin: ChildStdin,
    events: Receiver<Event>,
}

impl Supervisor {
    /// Spawn the brain and start the reader thread that feeds `events`.
    pub fn spawn(python: &str, module_path: &Path, workspace: &Path) -> Result<Self, String> {
        let mut child = Command::new(python)
            .args(["-u", "-m", "oli_brain", "--stdio", "--workspace"])
            .arg(workspace)
            .env("PYTHONPATH", module_path)
            .env("PYTHONUNBUFFERED", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("cannot start {python}: {error}"))?;

        let stdin = child.stdin.take().ok_or("brain stdin was not piped")?;
        let stdout = child.stdout.take().ok_or("brain stdout was not piped")?;
        let (sender, receiver): (Sender<Event>, Receiver<Event>) = channel();

        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match oli_ipc::read_frame(&mut reader) {
                    Ok(Some(frame)) => {
                        if sender.send(classify(frame)).is_err() {
                            return;
                        }
                    }
                    Ok(None) | Err(_) => {
                        let _ = sender.send(Event::Exited { code: None });
                        return;
                    }
                }
            }
        });

        Ok(Self { child, stdin, events: receiver })
    }

    pub fn events(&self) -> &Receiver<Event> {
        &self.events
    }

    /// Move the event stream out so a reader thread can own it while the rest of
    /// the program keeps `&mut self` for writing frames.
    pub fn take_events(&mut self) -> Receiver<Event> {
        let (_sender, placeholder) = channel();
        std::mem::replace(&mut self.events, placeholder)
    }

    /// Forward a frame verbatim, used by the WebSocket bridge.
    pub fn forward(&mut self, message: &Outgoing) -> Result<(), String> {
        self.send(message)
    }

    pub fn handle_turn(&mut self, text: &str, request_id: u64) -> Result<(), String> {
        self.send(&Outgoing::request(
            request_id,
            CoreToBrain::HandleTurn.as_str(),
            json!({ "text": text }),
        ))
    }

    pub fn confirm(&mut self, patch_id: &str, request_id: u64) -> Result<(), String> {
        self.send(&Outgoing::request(
            request_id,
            CoreToBrain::Confirm.as_str(),
            json!({ "patch_id": patch_id }),
        ))
    }

    pub fn cancel(&mut self, request_id: u64) -> Result<(), String> {
        self.send(&Outgoing::request(request_id, CoreToBrain::Cancel.as_str(), json!({})))
    }

    pub fn list_skills(&mut self, request_id: u64) -> Result<(), String> {
        self.send(&Outgoing::request(request_id, CoreToBrain::ListSkills.as_str(), json!({})))
    }

    fn send(&mut self, message: &Outgoing) -> Result<(), String> {
        let bytes = oli_ipc::encode(message).map_err(|error| error.to_string())?;
        self.stdin.write_all(&bytes).map_err(|error| error.to_string())?;
        self.stdin.flush().map_err(|error| error.to_string())
    }

    /// Answer a tool request. A refusal is a normal reply with `ok: false`, so the
    /// brain can report why instead of hanging.
    pub fn answer_tool(&mut self, request: &ToolRequest, tools: &mut ToolBox) -> Result<(), String> {
        let result = match tools.run(&request.tool, &request.args) {
            Ok(value) => json!({
                "ok": true,
                "output": value.to_string(),
                "duration_ms": 0,
                "error": Value::Null,
            }),
            Err(message) => json!({
                "ok": false,
                "output": "",
                "duration_ms": 0,
                "error": message,
            }),
        };
        let bytes = oli_ipc::encode_value(&Reply::ok(request.id, result))
            .map_err(|error| error.to_string())?;
        self.stdin.write_all(&bytes).map_err(|error| error.to_string())?;
        self.stdin.flush().map_err(|error| error.to_string())
    }

    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Supervisor {
    fn drop(&mut self) {
        self.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_then_caps() {
        let mut backoff = Backoff::default();
        let first = backoff.next_delay();
        let second = backoff.next_delay();
        let third = backoff.next_delay();

        assert!(first < second);
        assert!(second < third);
        assert!(third <= backoff.max_delay);
    }

    #[test]
    fn backoff_resets_after_a_successful_start() {
        let mut backoff = Backoff::default();
        backoff.next_delay();
        backoff.next_delay();

        backoff.reset();

        assert_eq!(backoff.attempts(), 0);
        assert_eq!(backoff.next_delay(), Duration::from_millis(250));
    }

    #[test]
    fn tool_invoke_frames_become_tool_calls() {
        let frame = oli_ipc::decode(
            br#"{"jsonrpc":"2.0","id":7,"method":"tool.invoke","params":{"tool":"read_file","args":{"path":"a.ts"},"reason":"look"}}"#,
        )
        .expect("decode");

        match classify(frame) {
            Event::ToolCall(request) => {
                assert_eq!(request.id, 7);
                assert_eq!(request.tool, "read_file");
                assert_eq!(request.args["path"], "a.ts");
                assert_eq!(request.reason, "look");
            }
            other => panic!("expected a tool call, got {other:?}"),
        }
    }

    #[test]
    fn notifications_and_replies_are_separated() {
        let notification =
            oli_ipc::decode(br#"{"jsonrpc":"2.0","method":"agent.phase","params":{"phase":"idle"}}"#)
                .expect("decode");
        let reply = oli_ipc::decode(br#"{"jsonrpc":"2.0","id":3,"result":{"ok":true}}"#)
            .expect("decode");

        assert!(matches!(classify(notification), Event::Notification { .. }));
        assert!(matches!(classify(reply), Event::Reply { id: Some(3), .. }));
    }

    #[test]
    fn error_replies_keep_the_message() {
        let frame = oli_ipc::decode(
            br#"{"jsonrpc":"2.0","id":9,"error":{"code":-32601,"message":"unknown method"}}"#,
        )
        .expect("decode");

        match classify(frame) {
            Event::Reply { error, .. } => {
                assert_eq!(error.as_deref(), Some("unknown method"))
            }
            other => panic!("expected a reply, got {other:?}"),
        }
    }
}
