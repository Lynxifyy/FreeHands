//! Declarative execution of a manifest's `[[tools]]` step chain.
//!
//! This is the part of the skill layer that always runs: every step is a call to
//! a core tool with arguments interpolated from the turn's scope. The
//! AngelScript entry point (`scripts.entry`) is where a skill puts logic that a
//! step chain cannot express; `vm` reports whether this build can execute it.

use crate::manifest::{Manifest, ToolSpec};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, thiserror::Error)]
pub enum SkillError {
    #[error("unknown skill tool `{0}`")]
    UnknownTool(String),
    #[error("skill `{skill}` failed: {message}")]
    Script { skill: String, message: String },
    #[error("step {index} of `{tool}` failed: {message}")]
    Step { tool: String, index: usize, message: String },
    #[error("cannot resolve `{0}`")]
    Unresolved(String),
}

/// Anything that can run a core tool. `oli-core` implements this; tests use a
/// recorder so the interpolation contract is checked without a filesystem.
pub trait ToolRunner {
    fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String>;
}

/// Values a step can interpolate: the turn's arguments plus earlier results.
#[derive(Debug, Default, Clone)]
pub struct Scope {
    inputs: BTreeMap<String, Value>,
    steps: BTreeMap<String, Value>,
}

impl Scope {
    pub fn with_inputs(args: &Value) -> Self {
        let mut inputs = BTreeMap::new();
        if let Value::Object(map) = args {
            for (key, value) in map {
                inputs.insert(key.clone(), value.clone());
            }
        }
        Self { inputs, ..Self::default() }
    }

    pub fn record(&mut self, step: &str, value: Value) {
        self.steps.insert(step.to_owned(), value);
    }

    fn lookup(&self, path: &str) -> Option<&Value> {
        let mut segments = path.split('.');
        let root = segments.next()?;
        let mut current = match root {
            "query" | "path" | "symbol" | "ref" | "message" | "instruction" => {
                self.inputs.get(root)?
            }
            "steps" => self.steps.get(segments.next()?)?,
            other => self.inputs.get(other)?,
        };
        for segment in segments {
            current = match current {
                Value::Array(items) => items.get(segment.parse::<usize>().ok()?)?,
                Value::Object(map) => map.get(segment)?,
                _ => return None,
            };
        }
        Some(current)
    }
}

/// Replace every `${...}` in a JSON value with the matching scope entry.
pub fn interpolate(value: &Value, scope: &Scope) -> Result<Value, SkillError> {
    match value {
        Value::String(text) => {
            if let Some(path) = text.strip_prefix("${").and_then(|rest| rest.strip_suffix('}')) {
                return scope
                    .lookup(path)
                    .cloned()
                    .ok_or_else(|| SkillError::Unresolved(path.to_owned()));
            }
            Ok(Value::String(text.clone()))
        }
        Value::Array(items) => Ok(Value::Array(
            items
                .iter()
                .map(|item| interpolate(item, scope))
                .collect::<Result<_, _>>()?,
        )),
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (key, item) in map {
                out.insert(key.clone(), interpolate(item, scope)?);
            }
            Ok(Value::Object(out))
        }
        other => Ok(other.clone()),
    }
}

/// Run one skill tool's step chain and return the last step's output.
pub fn execute(
    manifest: &Manifest,
    tool_name: &str,
    args: &Value,
    runner: &mut dyn ToolRunner,
) -> Result<Value, SkillError> {
    let spec = manifest
        .tool(tool_name)
        .ok_or_else(|| SkillError::UnknownTool(tool_name.to_owned()))?;
    run_steps(spec, args, runner)
}

fn run_steps(
    spec: &ToolSpec,
    args: &Value,
    runner: &mut dyn ToolRunner,
) -> Result<Value, SkillError> {
    let mut scope = Scope::with_inputs(args);
    let mut last = Value::Null;

    for (index, step) in spec.steps.iter().enumerate() {
        let step_args = toml_to_json(&step.args);
        let resolved = interpolate(&step_args, &scope)?;
        let output = runner.run(&step.tool, &resolved).map_err(|message| SkillError::Step {
            tool: spec.name.clone(),
            index,
            message,
        })?;
        scope.record(&step.tool, output.clone());
        scope.record(&format!("{index}"), output.clone());
        last = output;
    }
    Ok(last)
}

fn toml_to_json(value: &toml::Value) -> Value {
    match value {
        toml::Value::String(text) => Value::String(text.clone()),
        toml::Value::Integer(number) => Value::Number((*number).into()),
        toml::Value::Float(number) => serde_json::Number::from_f64(*number)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        toml::Value::Boolean(flag) => Value::Bool(*flag),
        toml::Value::Datetime(datetime) => Value::String(datetime.to_string()),
        toml::Value::Array(items) => Value::Array(items.iter().map(toml_to_json).collect()),
        toml::Value::Table(table) => Value::Object(
            table
                .iter()
                .map(|(key, item)| (key.clone(), toml_to_json(item)))
                .collect(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Recorder {
        calls: Vec<(String, Value)>,
    }

    impl ToolRunner for Recorder {
        fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
            self.calls.push((tool.to_owned(), args.clone()));
            match tool {
                "search_text" => Ok(json!({"paths": ["src/sidebar.tsx"]})),
                "read_file" => Ok(json!({"content": "export const x = 1;"})),
                _ => Ok(Value::Null),
            }
        }
    }

    const MANIFEST: &str = r#"
[skill]
id = "repo-triage"
name = "Repository triage"
version = "0.1.0"
permissions = ["fs:read"]

[[tools]]
name = "locate"
steps = [
  { tool = "search_text", args = { query = "${query}", limit = 5 } },
  { tool = "read_file", args = { path = "${steps.search_text.paths.0}" } },
]
"#;

    #[test]
    fn threads_an_earlier_result_into_a_later_step() {
        let manifest = Manifest::parse(MANIFEST).expect("parse");
        let mut recorder = Recorder { calls: Vec::new() };

        let output = execute(&manifest, "locate", &json!({"query": "sidebar"}), &mut recorder)
            .expect("execute");

        assert_eq!(output["content"], "export const x = 1;");
        assert_eq!(recorder.calls.len(), 2);
        assert_eq!(recorder.calls[0].1["query"], "sidebar");
        assert_eq!(recorder.calls[0].1["limit"], 5);
        assert_eq!(recorder.calls[1].1["path"], "src/sidebar.tsx");
    }

    #[test]
    fn unknown_tool_is_reported() {
        let manifest = Manifest::parse(MANIFEST).expect("parse");
        let mut recorder = Recorder { calls: Vec::new() };

        let error = execute(&manifest, "nope", &json!({}), &mut recorder).expect_err("reject");

        assert!(matches!(error, SkillError::UnknownTool(_)));
    }

    #[test]
    fn missing_scope_value_is_reported_rather_than_sent_as_literal() {
        let manifest = Manifest::parse(MANIFEST).expect("parse");
        let mut recorder = Recorder { calls: Vec::new() };

        let error = execute(&manifest, "locate", &json!({}), &mut recorder).expect_err("reject");

        assert!(matches!(error, SkillError::Unresolved(_)));
        assert!(recorder.calls.is_empty());
    }
}
