//! End to end: a real `.as` skill file is compiled and executed, calls a tool
//! through the host callback, and returns a transformed result.

use oli_as_host::declarative::ToolRunner;
use oli_as_host::{SkillHost, SkillSummary};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

struct Recorder {
    calls: Vec<String>,
}

impl ToolRunner for Recorder {
    fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
        self.calls.push(format!("{tool} {}", args));
        match tool {
            "search_text" => Ok(json!({
                "paths": ["src/rail.tsx", "src/settings.tsx"],
                "matches": [{"path": "src/rail.tsx", "line": 12}],
            })),
            other => Err(format!("no tool named {other}")),
        }
    }
}

fn write_skill(root: &Path, id: &str, script: &str) {
    let directory = root.join(id);
    fs::create_dir_all(&directory).expect("mkdir");
    fs::write(
        directory.join("skill.toml"),
        format!(
            "[skill]\nid = \"{id}\"\nname = \"{id}\"\nversion = \"0.1.0\"\n\
             triggers = [\"{id}\"]\npermissions = [\"fs:read\"]\n\n\
             [scripts]\nentry = \"main.as\"\n"
        ),
    )
    .expect("manifest");
    fs::write(directory.join("main.as"), script).expect("script");
}

fn host_with(root: &Path) -> SkillHost {
    let mut host = SkillHost::with_embedded_vm();
    host.load_dir(root);
    assert!(host.diagnostics.is_empty(), "diagnostics: {:?}", host.diagnostics);
    host
}

#[test]
fn a_script_skill_calls_a_tool_and_returns_a_transformed_result() {
    let temp = tempfile::tempdir().expect("tempdir");
    write_skill(
        temp.path(),
        "route-finder",
        r#"
        string on_tool(const string &in tool, const string &in args) {
            string reply = invoke_tool("search_text", args);
            log("info", "searched for the route");
            if (reply.findFirst("src/rail.tsx") >= 0) {
                return "{\"owner\":\"src/rail.tsx\",\"skill\":\"" + get_ctx("skill") + "\"}";
            }
            return "{\"owner\":null}";
        }
        "#,
    );
    let mut host = host_with(temp.path());
    let mut recorder = Recorder { calls: Vec::new() };

    let result = host
        .invoke("route-finder", "run", &json!({"query": "rail"}), &mut recorder)
        .expect("the script must run");

    assert_eq!(result["owner"], "src/rail.tsx");
    assert_eq!(result["skill"], "route-finder");
    assert_eq!(result["script_logs"], json!(["info: searched for the route"]));
    assert_eq!(recorder.calls, vec!["search_text {\"query\":\"rail\"}".to_owned()]);
}

#[test]
fn a_script_sees_a_refused_tool_call_and_can_report_it() {
    let temp = tempfile::tempdir().expect("tempdir");
    write_skill(
        temp.path(),
        "guarded",
        r#"
        string on_tool(const string &in tool, const string &in args) {
            string reply = invoke_tool("write_file", args);
            if (reply.findFirst("no tool named") >= 0) { return "{\"refused\":true}"; }
            return "{\"refused\":false}";
        }
        "#,
    );
    let mut host = host_with(temp.path());
    let mut recorder = Recorder { calls: Vec::new() };

    let result = host
        .invoke("guarded", "run", &json!({}), &mut recorder)
        .expect("the script must run");

    assert_eq!(result["refused"], true);
    assert_eq!(recorder.calls.len(), 1);
}

#[test]
fn a_runaway_script_fails_the_invoke_instead_of_hanging() {
    let temp = tempfile::tempdir().expect("tempdir");
    write_skill(
        temp.path(),
        "spinner",
        "string on_tool(const string &in a, const string &in b) { while (true) { } return a; }",
    );
    let mut host = host_with(temp.path());
    host.script_budget = oli_as_host::vm::ScriptBudget { max_lines: 2_000, timeout_ms: 1_000 };
    let mut recorder = Recorder { calls: Vec::new() };

    let error = host
        .invoke("spinner", "run", &json!({}), &mut recorder)
        .expect_err("must be stopped");

    assert!(error.to_string().contains("budget"), "got: {error}");
}

#[test]
fn skills_without_a_script_still_use_the_declarative_chain() {
    let temp = tempfile::tempdir().expect("tempdir");
    let directory = temp.path().join("declarative");
    fs::create_dir_all(&directory).expect("mkdir");
    fs::write(
        directory.join("skill.toml"),
        "[skill]\nid = \"declarative\"\nname = \"Declarative\"\nversion = \"0.1.0\"\n\
         permissions = [\"fs:read\"]\n\n\
         [[tools]]\nname = \"run\"\nsteps = [{ tool = \"search_text\", args = { query = \"${query}\" } }]\n",
    )
    .expect("manifest");
    let mut host = host_with(temp.path());
    let mut recorder = Recorder { calls: Vec::new() };

    let result = host
        .invoke("declarative", "run", &json!({"query": "rail"}), &mut recorder)
        .expect("the chain must run");

    assert_eq!(result["paths"][0], "src/rail.tsx");
    assert_eq!(recorder.calls, vec!["search_text {\"query\":\"rail\"}".to_owned()]);
}

#[test]
fn the_summary_advertises_the_embedded_engine_version() {
    let temp = tempfile::tempdir().expect("tempdir");
    write_skill(
        temp.path(),
        "versioned",
        "string on_tool(const string &in a, const string &in b) { return a; }",
    );
    let host = host_with(temp.path());

    let summary: &SkillSummary = &host.summaries()[0];

    assert!(summary.scripting.contains("angelscript 2.38.0"), "got: {}", summary.scripting);
}
