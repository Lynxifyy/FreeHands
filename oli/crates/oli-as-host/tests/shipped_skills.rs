//! The scripts that ship in `oli/skills/` must compile and run on the embedded
//! engine. A manifest can promise an AngelScript entry point, but only running
//! it proves the runtime is linked and the script matches the bound API.

use std::path::PathBuf;

use oli_as_host::declarative::ToolRunner;
use oli_as_host::SkillHost;
use serde_json::{json, Value};

fn skills_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../skills")
}

struct Recorder {
    calls: Vec<(String, Value)>,
}

impl ToolRunner for Recorder {
    fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
        self.calls.push((tool.to_owned(), args.clone()));
        Ok(json!({ "paths": ["src/components/sidebar-rail-body.tsx"], "matches": [] }))
    }
}

#[test]
fn every_shipped_skill_script_runs_on_the_embedded_engine() {
    let mut host = SkillHost::with_embedded_vm();
    let loaded = host.load_dir(&skills_dir());
    assert!(loaded >= 3, "expected the shipped skills to load, got {loaded}");
    assert!(
        host.summaries().iter().any(|summary| summary.id == "repo-triage"),
        "repo-triage is not among the loaded skills"
    );

    let mut recorder = Recorder { calls: Vec::new() };
    let value = host
        .invoke("repo-triage", "locate", &json!({ "query": "sidebar" }), &mut recorder)
        .expect("the shipped script must run");

    println!("script result: {value}");
    println!("tool calls: {recorder_calls:?}", recorder_calls = recorder.calls);
    assert_eq!(
        recorder.calls,
        vec![("search_text".to_owned(), json!({ "query": "sidebar", "limit": 5 }))],
        "the script must reach the tool with the escaped query"
    );
    let logs = value
        .get("script_logs")
        .and_then(Value::as_array)
        .expect("the script logs are attached to its result");
    assert!(
        logs.iter().any(|line| line
            .as_str()
            .is_some_and(|text| text.contains("repo-triage: searching for sidebar"))),
        "the script's own log line is missing: {logs:?}"
    );
    assert_eq!(
        value.get("paths"),
        Some(&json!(["src/components/sidebar-rail-body.tsx"])),
        "the tool result must come back through the script"
    );
}

#[test]
fn a_skill_without_a_query_does_not_call_a_tool() {
    let mut host = SkillHost::with_embedded_vm();
    host.load_dir(&skills_dir());

    let mut recorder = Recorder { calls: Vec::new() };
    let value = host
        .invoke("repo-triage", "locate", &json!({}), &mut recorder)
        .expect("the script handles an empty request itself");

    assert!(recorder.calls.is_empty(), "no tool should run: {value:?}");
    assert_eq!(value.get("reason"), Some(&json!("no query")));
}
