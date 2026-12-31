//! Integration: the Rust supervisor against the real Python brain.
//!
//! Exercises the actual process boundary (spawn, framing, tool.invoke, the
//! permission gate) instead of a stub. Requires `python3` and the brain module
//! next to the crate.

use oli_core::supervisor::{Event, Supervisor};
use oli_core::{Policy, ToolBox};
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn brain_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../python")
}

fn workspace_with_rail() -> tempfile::TempDir {
    let directory = tempfile::tempdir().expect("tempdir");
    std::fs::create_dir_all(directory.path().join("src")).expect("mkdir");
    std::fs::write(
        directory.path().join("src/rail.tsx"),
        "export function oliRailLink() {\n  return \"/settings/agents\";\n}\n",
    )
    .expect("write");
    std::process::Command::new("git")
        .args(["init", "-q"])
        .current_dir(directory.path())
        .status()
        .expect("git init");
    directory
}

#[test]
fn a_search_turn_runs_end_to_end_over_the_real_brain() {
    let workspace = workspace_with_rail();
    let mut supervisor = Supervisor::spawn("python3", &brain_path(), workspace.path())
        .expect("spawn the brain");
    let mut tools = ToolBox::new(Policy::trusted(workspace.path()));

    supervisor
        .handle_turn("where is the oli rail link", 1)
        .expect("send the turn");

    let deadline = Instant::now() + Duration::from_secs(90);
    let mut answer = String::new();
    while Instant::now() < deadline {
        match supervisor.events().recv_timeout(Duration::from_secs(30)) {
            Ok(Event::ToolCall(request)) => {
                supervisor.answer_tool(&request, &mut tools).expect("answer tool");
            }
            Ok(Event::Notification { .. }) => {}
            Ok(Event::Reply { result, .. }) => {
                answer = result["message"].as_str().unwrap_or_default().to_owned();
                break;
            }
            Ok(Event::Exited { code }) => panic!("brain exited early: {code:?}"),
            Err(error) => panic!("no event from the brain: {error}"),
        }
    }

    assert!(
        answer.contains("src/rail.tsx"),
        "the answer should cite the file it found, got: {answer}"
    );
}

#[test]
fn a_read_only_session_cannot_commit() {
    let workspace = workspace_with_rail();
    let mut supervisor = Supervisor::spawn("python3", &brain_path(), workspace.path())
        .expect("spawn the brain");
    let mut tools = ToolBox::new(Policy::readonly(workspace.path()));

    supervisor
        .handle_turn("commit these changes", 2)
        .expect("send the turn");

    let deadline = Instant::now() + Duration::from_secs(90);
    let mut approved = false;
    let mut denied = String::new();
    while Instant::now() < deadline {
        match supervisor.events().recv_timeout(Duration::from_secs(30)) {
            Ok(Event::ToolCall(request)) => {
                supervisor.answer_tool(&request, &mut tools).expect("answer tool");
            }
            Ok(Event::Notification { method, params }) => {
                if method == "trace.event"
                    && params["status"].as_str() == Some("error")
                {
                    denied = params["summary"].as_str().unwrap_or_default().to_owned();
                }
            }
            Ok(Event::Reply { .. }) if !approved => {
                approved = true;
                supervisor.confirm("pending", 3).expect("confirm");
            }
            Ok(Event::Reply { .. }) => break,
            Ok(Event::Exited { code }) => panic!("brain exited early: {code:?}"),
            Err(error) => panic!("no event from the brain: {error}"),
        }
    }

    assert!(
        denied.contains("git:write"),
        "the gate should refuse the commit, got: {denied}"
    );
}
