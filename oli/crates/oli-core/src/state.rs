//! The agent phase machine.
//!
//! One place decides which phase may follow which, so the CLI, the trace log and
//! the web UI can never disagree about what Oli is doing. The UI mirrors these
//! names in `src/api/oli-local/protocol.ts`.

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Idle,
    Parsing,
    Retrieving,
    Planning,
    AwaitingConfirmation,
    Executing,
    Responding,
    Error,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Parsing => "parsing",
            Self::Retrieving => "retrieving",
            Self::Planning => "planning",
            Self::AwaitingConfirmation => "awaiting_confirmation",
            Self::Executing => "executing",
            Self::Responding => "responding",
            Self::Error => "error",
        }
    }

    pub fn is_active(self) -> bool {
        matches!(self, Self::Parsing | Self::Retrieving | Self::Planning | Self::Executing | Self::Responding)
    }

    pub fn allows(self, next: Self) -> bool {
        use Phase::*;
        matches!(
            (self, next),
            (Idle, Parsing)
                | (Parsing, Retrieving)
                | (Parsing, Planning)
                | (Parsing, AwaitingConfirmation)
                | (Parsing, Error)
                | (Retrieving, Planning)
                | (Retrieving, Responding)
                | (Retrieving, Error)
                | (Planning, Executing)
                | (Planning, AwaitingConfirmation)
                | (Planning, Responding)
                | (Planning, Error)
                | (AwaitingConfirmation, Executing)
                | (AwaitingConfirmation, Responding)
                | (AwaitingConfirmation, Idle)
                | (AwaitingConfirmation, Error)
                | (Executing, Responding)
                | (Executing, Error)
                | (Executing, Executing)
                | (Responding, Idle)
                | (Responding, Error)
                | (Error, Idle)
                | (Error, Parsing)
                | (Idle, Idle)
        )
    }
}

/// Tracks the current phase and how long the turn has been running.
#[derive(Debug)]
pub struct PhaseMachine {
    current: Phase,
    started: Option<Instant>,
    last_transition: Instant,
}

impl Default for PhaseMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl PhaseMachine {
    pub fn new() -> Self {
        let now = Instant::now();
        Self { current: Phase::Idle, started: None, last_transition: now }
    }

    pub fn current(&self) -> Phase {
        self.current
    }

    /// Move to `next`, refusing an illegal jump instead of hiding it.
    pub fn transition(&mut self, next: Phase) -> Result<Phase, String> {
        if !self.current.allows(next) {
            return Err(format!(
                "illegal phase transition {} -> {}",
                self.current.as_str(),
                next.as_str()
            ));
        }
        if next == Phase::Parsing {
            self.started = Some(Instant::now());
        }
        if next == Phase::Idle {
            self.started = None;
        }
        self.current = next;
        self.last_transition = Instant::now();
        Ok(self.current)
    }

    pub fn elapsed(&self) -> Duration {
        self.started.map(|start| start.elapsed()).unwrap_or_default()
    }

    pub fn since_last_transition(&self) -> Duration {
        self.last_transition.elapsed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_turn_walks_the_expected_path() {
        let mut machine = PhaseMachine::new();

        for phase in [
            Phase::Parsing,
            Phase::Planning,
            Phase::Executing,
            Phase::Responding,
            Phase::Idle,
        ] {
            machine.transition(phase).expect("legal");
        }

        assert_eq!(machine.current(), Phase::Idle);
        assert_eq!(machine.elapsed(), Duration::ZERO);
    }

    #[test]
    fn an_illegal_jump_is_refused_and_state_is_unchanged() {
        let mut machine = PhaseMachine::new();
        machine.transition(Phase::Parsing).expect("legal");

        let error = machine.transition(Phase::Responding).expect_err("illegal");

        assert!(error.contains("parsing -> responding"));
        assert_eq!(machine.current(), Phase::Parsing);
    }

    #[test]
    fn only_in_flight_phases_are_active() {
        assert!(Phase::Executing.is_active());
        assert!(!Phase::AwaitingConfirmation.is_active());
        assert!(!Phase::Idle.is_active());
    }

    #[test]
    fn awaiting_confirmation_can_return_to_idle_without_executing() {
        let mut machine = PhaseMachine::new();
        machine.transition(Phase::Parsing).expect("legal");
        machine.transition(Phase::AwaitingConfirmation).expect("legal");

        machine.transition(Phase::Idle).expect("cancel is legal");

        assert_eq!(machine.current(), Phase::Idle);
    }

    #[test]
    fn error_is_recoverable_with_a_new_turn() {
        let mut machine = PhaseMachine::new();
        machine.transition(Phase::Parsing).expect("legal");
        machine.transition(Phase::Error).expect("legal");

        machine.transition(Phase::Parsing).expect("retry is legal");

        assert_eq!(machine.current(), Phase::Parsing);
    }
}
