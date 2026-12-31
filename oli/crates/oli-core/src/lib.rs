//! `oli-core`: the runtime half of Oli.
//!
//! - [`permissions`] gates every action,
//! - [`tools`] performs them,
//! - [`state`] is the one phase machine,
//! - [`supervisor`] owns the Python brain process,
//! - [`bridge`] exposes the same JSON-RPC to a browser over WebSocket.

pub mod bridge;
pub mod permissions;
pub mod state;
pub mod supervisor;
pub mod tools;

pub use permissions::{Denial, Policy, Scope};
pub use state::{Phase, PhaseMachine};
pub use tools::ToolBox;

/// Version reported in `status` responses.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
