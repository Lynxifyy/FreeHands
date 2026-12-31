//! WebSocket bridge for the web UI (`oli --serve-ws 127.0.0.1:4173`).
//!
//! The browser speaks the same JSON-RPC frames the CLI does, so
//! `src/api/oli-local/transport.ts` needs no translation layer. Requests are
//! forwarded to the brain and every brain frame is broadcast to all connected
//! clients, which is what keeps two open tabs in sync.

use oli_ipc::{Incoming, Outgoing};
use serde_json::{json, Value};
use std::io::ErrorKind;
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tungstenite::{accept, error::Error as WsError, Message};

const POLL_INTERVAL: Duration = Duration::from_millis(20);

/// Fan-out hub shared by the accept loop and the brain reader.
#[derive(Clone)]
pub struct Hub {
    clients: Arc<Mutex<Vec<(u64, Sender<Message>)>>>,
    next_id: Arc<AtomicU64>,
    running: Arc<AtomicBool>,
}

impl Default for Hub {
    fn default() -> Self {
        Self {
            clients: Arc::new(Mutex::new(Vec::new())),
            next_id: Arc::new(AtomicU64::new(1)),
            running: Arc::new(AtomicBool::new(true)),
        }
    }
}

impl Hub {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register a writer channel and return its client id.
    pub fn insert(&self, sender: Sender<Message>) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.clients.lock().expect("hub lock").push((id, sender));
        id
    }

    pub fn unregister(&self, id: u64) {
        self.clients.lock().expect("hub lock").retain(|(key, _)| *key != id);
    }

    pub fn connected(&self) -> usize {
        self.clients.lock().expect("hub lock").len()
    }

    /// Send a frame to every client; closed channels are dropped on the way out.
    pub fn broadcast(&self, text: String) {
        let mut clients = self.clients.lock().expect("hub lock");
        clients.retain(|(_, sender)| sender.send(Message::Text(text.clone())).is_ok());
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::Relaxed);
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }
}

/// What the bridge needs from the core: how to answer a browser request.
///
/// `None` means "already forwarded, the reply will arrive from the brain", which
/// is the normal path for `brain.handle_turn`.
pub trait BridgeHandler: Send {
    fn on_request(&mut self, frame: Incoming) -> Option<Result<Value, String>>;
    fn on_disconnect(&mut self);
}

/// Accept connections until the hub is stopped.
pub fn serve(address: &str, hub: Hub, handler: Box<dyn BridgeHandler>) -> Result<(), String> {
    let listener = TcpListener::bind(address)
        .map_err(|error| format!("cannot bind {address}: {error}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|error| format!("cannot configure listener: {error}"))?;

    let handler = Arc::new(Mutex::new(handler));
    while hub.is_running() {
        match listener.accept() {
            Ok((stream, _peer)) => {
                let hub = hub.clone();
                let handler = Arc::clone(&handler);
                thread::spawn(move || handle_client(stream, hub, handler));
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => thread::sleep(POLL_INTERVAL),
            Err(error) => return Err(format!("accept failed: {error}")),
        }
    }
    Ok(())
}

fn handle_client(
    stream: TcpStream,
    hub: Hub,
    handler: Arc<Mutex<Box<dyn BridgeHandler>>>,
) {
    let _ = stream.set_read_timeout(Some(POLL_INTERVAL));
    let _ = stream.set_nodelay(true);
    let Ok(mut socket) = accept(stream) else { return };

    let (sender, receiver): (Sender<Message>, Receiver<Message>) = channel();
    let client_id = hub.insert(sender);
    hub.broadcast(
        json!({
            "jsonrpc": "2.0",
            "method": "agent.connected",
            "params": { "client_id": client_id, "clients": hub.connected() },
        })
        .to_string(),
    );

    loop {
        if drain_outbound(&mut socket, &receiver).is_err() {
            break;
        }
        match socket.read() {
            Ok(Message::Text(text)) => {
                let Ok(frame) = oli_ipc::decode(text.as_bytes()) else { continue };
                let request_id = frame.id;
                let reply = handler.lock().expect("handler lock").on_request(frame);
                if let Some(result) = reply {
                    let payload = match result {
                        Ok(value) => json!({ "jsonrpc": "2.0", "id": request_id, "result": value }),
                        Err(message) => json!({
                            "jsonrpc": "2.0",
                            "id": request_id,
                            "error": { "code": -32603, "message": message },
                        }),
                    };
                    let _ = socket.send(Message::Text(payload.to_string()));
                }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(WsError::Io(error))
                if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
    }

    hub.unregister(client_id);
    handler.lock().expect("handler lock").on_disconnect();
    let _ = socket.close(None);
}

fn drain_outbound(
    socket: &mut tungstenite::WebSocket<TcpStream>,
    receiver: &Receiver<Message>,
) -> Result<(), ()> {
    loop {
        match receiver.try_recv() {
            Ok(message) => socket.send(message).map_err(|_| ())?,
            Err(TryRecvError::Empty) => return Ok(()),
            Err(TryRecvError::Disconnected) => return Err(()),
        }
    }
}

/// Forward a brain frame to every browser tab.
pub fn forward(hub: &Hub, method: &str, params: &Value) {
    hub.broadcast(json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string());
}

/// Forward a brain reply (the answer to a browser request) to every tab.
pub fn forward_reply(hub: &Hub, id: Option<u64>, result: &Value, error: Option<&str>) {
    let frame = match error {
        Some(message) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32603, "message": message },
        }),
        None => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
    };
    hub.broadcast(frame.to_string());
}

/// Build the frame the brain expects from a browser frame.
pub fn to_brain(frame: &Incoming) -> Option<Outgoing> {
    let method = frame.method.clone()?;
    Some(Outgoing {
        jsonrpc: "2.0",
        id: frame.id,
        method,
        params: frame.params.clone().unwrap_or(Value::Null),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hub_tracks_connections() {
        let hub = Hub::new();
        let (first, _first_rx) = channel();
        let (second, _second_rx) = channel();

        let first_id = hub.insert(first);
        hub.insert(second);
        assert_eq!(hub.connected(), 2);

        hub.unregister(first_id);

        assert_eq!(hub.connected(), 1);
    }

    #[test]
    fn broadcast_drops_clients_whose_receiver_is_gone() {
        let hub = Hub::new();
        let (sender, receiver) = channel();
        hub.insert(sender);
        drop(receiver);

        hub.broadcast("{}".to_owned());

        assert_eq!(hub.connected(), 0);
    }

    #[test]
    fn browser_requests_keep_their_method_and_id() {
        let frame = oli_ipc::decode(
            br#"{"jsonrpc":"2.0","id":11,"method":"brain.handle_turn","params":{"text":"hi"}}"#,
        )
        .expect("decode");

        let outgoing = to_brain(&frame).expect("forward");

        assert_eq!(outgoing.id, Some(11));
        assert_eq!(outgoing.method, "brain.handle_turn");
        assert_eq!(outgoing.params["text"], "hi");
    }

    #[test]
    fn a_reply_frame_is_not_forwarded_as_a_request() {
        let frame = oli_ipc::decode(br#"{"jsonrpc":"2.0","id":4,"result":{}}"#).expect("decode");

        assert!(to_brain(&frame).is_none());
    }

    #[test]
    fn stop_flips_the_running_flag() {
        let hub = Hub::new();
        assert!(hub.is_running());

        hub.stop();

        assert!(!hub.is_running());
    }
}
