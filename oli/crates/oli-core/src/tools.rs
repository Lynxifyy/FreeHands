//! Tool execution. This is the only place that touches the disk, git or a shell,
//! and every entry point asks the permission policy first.
//!
//! Tools return JSON so the brain can quote structured results without a second
//! parsing layer: `read_file` -> `{path, content, start, end}`, `search_text` ->
//! `{matches: [{path, line, text}], paths: [...]}`, `patch_file` ->
//! `{patch_id, path, diff, added, removed, applied}`.

use crate::permissions::{Denial, Policy, Scope};
use oli_as_host::declarative::ToolRunner;
use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_READ_LINES: usize = 400;
const MAX_SEARCH_HITS: usize = 200;
const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "build",
    "dist",
    ".venv",
    "venv",
    "__pycache__",
    ".dart_tool",
];
const TEXT_SUFFIXES: &[&str] = &[
    "rs", "py", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "toml", "md", "css", "html",
    "sh", "yml", "yaml", "dart", "kt", "as", "txt",
];

pub struct ToolBox {
    policy: Policy,
}

impl ToolBox {
    pub fn new(policy: Policy) -> Self {
        Self { policy }
    }

    pub fn policy(&self) -> &Policy {
        &self.policy
    }

    fn path_arg(&self, args: &Value) -> Result<PathBuf, String> {
        let raw = args
            .get("path")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing `path`".to_string())?;
        self.policy.resolve(raw).map_err(|denial| denial.to_string())
    }

    fn read(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsRead)
            .map_err(|denial| denial.to_string())?;
        let path = self.path_arg(args)?;
        let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
        let start = args.get("start").and_then(Value::as_u64).unwrap_or(1).max(1) as usize;
        let end = args.get("end").and_then(Value::as_u64).unwrap_or(0) as usize;

        let lines: Vec<&str> = text.lines().collect();
        let last = if end >= start { end.min(lines.len()) } else { lines.len() };
        let window = &lines[start.saturating_sub(1).min(lines.len())..last.min(lines.len())];
        let content: String = window
            .iter()
            .take(MAX_READ_LINES)
            .copied()
            .collect::<Vec<_>>()
            .join("\n");

        Ok(json!({
            "path": self.display(&path),
            "content": content,
            "start": start,
            "end": last,
            "total_lines": lines.len(),
        }))
    }

    fn write(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsWrite)
            .map_err(|denial| denial.to_string())?;
        let path = self.path_arg(args)?;
        let content = args
            .get("content")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing `content`".to_string())?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
        }
        fs::write(&path, content).map_err(|error| format!("{}: {error}", path.display()))?;
        Ok(json!({
            "path": self.display(&path),
            "bytes": content.len(),
        }))
    }

    /// Dry-run by default. Two accepted specs: `{find, replace}` for an exact
    /// single-site replacement, or `{diff}` to apply a unified diff.
    fn patch(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsWrite)
            .map_err(|denial| denial.to_string())?;
        let path = self.path_arg(args)?;
        let original = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
        let dry_run = args.get("dry_run").and_then(Value::as_bool).unwrap_or(true);

        let (updated, diff) = if let Some(diff) = args.get("diff").and_then(Value::as_str) {
            let updated = apply_unified_diff(&original, diff)?;
            let diff = diff.to_owned();
            (updated, diff)
        } else {
            let find = args
                .get("find")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    "patch_file needs either `find`/`replace` or a unified `diff`".to_string()
                })?;
            let replace = args.get("replace").and_then(Value::as_str).unwrap_or("");
            let occurrences = original.matches(find).count();
            if occurrences != 1 {
                return Err(format!(
                    "`find` must match exactly once in {} (matched {occurrences} times)",
                    self.display(&path)
                ));
            }
            let offset = original.find(find).unwrap_or(0);
            let line = original[..offset].lines().count().max(1);
            let updated = original.replacen(find, replace, 1);
            (updated, unified_diff(&self.display(&path), line, find, replace))
        };

        let added = diff
            .lines()
            .filter(|line| line.starts_with('+') && !line.starts_with("+++"))
            .count();
        let removed = diff
            .lines()
            .filter(|line| line.starts_with('-') && !line.starts_with("---"))
            .count();
        let patch_id = format!("p_{}", short_hash(&format!("{}:{diff}", path.display())));

        if !dry_run {
            fs::write(&path, updated).map_err(|error| format!("{}: {error}", path.display()))?;
        }

        Ok(json!({
            "patch_id": patch_id,
            "path": self.display(&path),
            "diff": diff,
            "added": added,
            "removed": removed,
            "applied": !dry_run,
        }))
    }

    fn search(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsRead)
            .map_err(|denial| denial.to_string())?;
        let query = args
            .get("query")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        if query.is_empty() {
            return Ok(json!({ "matches": [], "paths": [] }));
        }
        let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
        let pattern = Regex::new(&regex::escape(&query)).map_err(|error| error.to_string())?;

        let mut matches = Vec::new();
        let mut paths: Vec<String> = Vec::new();
        for file in walk(&self.policy.root) {
            let Ok(text) = fs::read_to_string(&file) else { continue };
            let relative = self.display(&file);
            for (index, line) in text.lines().enumerate() {
                if pattern.is_match(line) {
                    if !paths.contains(&relative) {
                        paths.push(relative.clone());
                    }
                    matches.push(json!({
                        "path": relative,
                        "line": index + 1,
                        "text": line.trim().chars().take(200).collect::<String>(),
                    }));
                    if matches.len() >= limit.max(MAX_SEARCH_HITS.min(limit * 4)) {
                        break;
                    }
                }
            }
            if matches.len() >= limit {
                break;
            }
        }
        Ok(json!({ "matches": matches, "paths": paths }))
    }

    fn find_files(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsRead)
            .map_err(|denial| denial.to_string())?;
        let glob = args.get("glob").and_then(Value::as_str).unwrap_or("*");
        let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(200) as usize;
        let matcher = glob_to_regex(glob);

        let files: Vec<String> = walk(&self.policy.root)
            .into_iter()
            .map(|file| self.display(&file))
            .filter(|relative| matcher.is_match(relative))
            .take(limit)
            .collect();
        Ok(json!({ "files": files, "count": files.len() }))
    }

    fn git(&self, args: &Value, scope: Scope, subcommand: &[&str]) -> Result<Value, String> {
        self.policy
            .check_scope(scope)
            .map_err(|denial| denial.to_string())?;
        let mut command = Command::new("git");
        command.current_dir(&self.policy.root).args(subcommand);
        if let Some(path) = args.get("path").and_then(Value::as_str) {
            command.arg("--").arg(path);
        }
        let output = run_with_timeout(command, Duration::from_secs(20))?;
        if !output.status_success {
            return Err(output.stderr.trim().to_string());
        }
        Ok(json!({ "output": output.stdout }))
    }

    fn run_command(&self, args: &Value, default_timeout: u64) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::ShellExec)
            .map_err(|denial| denial.to_string())?;
        let command_line = args
            .get("command")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing `command`".to_string())?;
        self.policy
            .check_command(command_line)
            .map_err(|denial| denial.to_string())?;

        let mut parts = command_line.split_whitespace();
        let program = parts.next().ok_or_else(|| "empty command".to_string())?;
        let mut command = Command::new(program);
        command
            .args(parts)
            .current_dir(&self.policy.root)
            .stdin(Stdio::null());
        let timeout = args
            .get("timeout_seconds")
            .and_then(Value::as_u64)
            .unwrap_or(default_timeout);
        let output = run_with_timeout(command, Duration::from_secs(timeout))?;
        Ok(json!({
            "stdout": output.stdout,
            "stderr": output.stderr,
            "exit_code": output.exit_code,
            "ok": output.status_success,
        }))
    }

    fn detect_test_command(&self) -> Option<String> {
        let root = &self.policy.root;
        if root.join("Cargo.toml").is_file() {
            return Some("cargo test".to_owned());
        }
        if root.join("package.json").is_file() {
            return Some("npm test".to_owned());
        }
        if root.join("pytest.ini").is_file()
            || root.join("pyproject.toml").is_file()
            || root.join("tests").is_dir()
        {
            return Some("python3 -m pytest".to_owned());
        }
        None
    }

    fn ast_inspect(&self, args: &Value) -> Result<Value, String> {
        self.policy
            .check_scope(Scope::FsRead)
            .map_err(|denial| denial.to_string())?;
        let symbol = args
            .get("symbol")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        if symbol.is_empty() {
            return Err("missing `symbol`".to_string());
        }
        let pattern = Regex::new(&format!(
            r"(?m)^\s*(?:pub\s+)?(?:async\s+)?(?:def|fn|function|class|struct|enum|interface|const|let|type)\s+{}",
            regex::escape(&symbol)
        ))
        .map_err(|error| error.to_string())?;

        let mut found = Vec::new();
        for file in walk(&self.policy.root) {
            let Ok(text) = fs::read_to_string(&file) else { continue };
            for (index, line) in text.lines().enumerate() {
                if pattern.is_match(line) {
                    found.push(json!({
                        "path": self.display(&file),
                        "line": index + 1,
                        "signature": line.trim(),
                    }));
                    if found.len() >= 20 {
                        break;
                    }
                }
            }
        }
        Ok(json!({ "symbol": symbol, "matches": found }))
    }

    fn display(&self, path: &Path) -> String {
        path.strip_prefix(&self.policy.root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/")
    }
}

impl ToolRunner for ToolBox {
    fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
        match tool {
            "read_file" => self.read(args),
            "write_file" => self.write(args),
            "patch_file" => self.patch(args),
            "search_text" => self.search(args),
            "find_files" => self.find_files(args),
            "git_status" => self.git(args, Scope::GitRead, &["status", "--short", "--branch"]),
            "git_diff" => self.git(args, Scope::GitRead, &["diff", "--no-color"]),
            "git_commit" => {
                let message = args
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Update files");
                self.git(args, Scope::GitWrite, &["commit", "-m", message])
            }
            "run_tests" => {
                let command = args
                    .get("command")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .or_else(|| self.detect_test_command())
                    .ok_or_else(|| "no test command detected; pass `command`".to_string())?;
                let mut args = args.clone();
                args["command"] = Value::String(command);
                self.run_command(&args, 300)
            }
            "run_shell" => self.run_command(args, 30),
            "ast_inspect" => self.ast_inspect(args),
            other => Err(format!("unknown tool `{other}`")),
        }
    }
}

struct Output {
    stdout: String,
    stderr: String,
    exit_code: i32,
    status_success: bool,
}

fn run_with_timeout(mut command: Command, timeout: Duration) -> Result<Output, String> {
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("spawn failed: {error}"))?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let output = child
                    .wait_with_output()
                    .map_err(|error| format!("wait failed: {error}"))?;
                return Ok(Output {
                    stdout: String::from_utf8_lossy(&output.stdout).to_string(),
                    stderr: String::from_utf8_lossy(&output.stderr).to_string(),
                    exit_code: status.code().unwrap_or(-1),
                    status_success: status.success(),
                });
            }
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Ok(None) => {
                let _ = child.kill();
                return Err(format!("timed out after {}s", timeout.as_secs()));
            }
            Err(error) => return Err(format!("wait failed: {error}")),
        }
    }
}

fn walk(root: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(directory) = stack.pop() {
        let Ok(entries) = fs::read_dir(&directory) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) {
                    stack.push(path);
                }
                continue;
            }
            let suffix = path
                .extension()
                .map(|extension| extension.to_string_lossy().to_string())
                .unwrap_or_default();
            if TEXT_SUFFIXES.contains(&suffix.as_str()) {
                files.push(path);
            }
        }
    }
    files.sort();
    files
}

fn glob_to_regex(glob: &str) -> Regex {
    let mut pattern = String::from("^");
    let mut chars = glob.chars().peekable();
    while let Some(character) = chars.next() {
        match character {
            '*' => {
                if chars.peek() == Some(&'*') {
                    chars.next();
                    pattern.push_str(".*");
                } else {
                    pattern.push_str("[^/]*");
                }
            }
            '.' => pattern.push_str("\\."),
            other => pattern.push_str(&regex::escape(&other.to_string())),
        }
    }
    pattern.push('$');
    Regex::new(&pattern).unwrap_or_else(|_| Regex::new("^.*$").expect("fallback regex"))
}

fn unified_diff(path: &str, line: usize, removed: &str, added: &str) -> String {
    let removed_lines = removed.lines().count().max(1);
    let added_lines = added.lines().count().max(1);
    let mut diff = format!("--- a/{path}\n+++ b/{path}\n");
    diff.push_str(&format!(
        "@@ -{line},{removed_lines} +{line},{added_lines} @@\n"
    ));
    for old in removed.lines() {
        diff.push('-');
        diff.push_str(old);
        diff.push('\n');
    }
    for new in added.lines() {
        diff.push('+');
        diff.push_str(new);
        diff.push('\n');
    }
    diff
}

/// Apply a single-hunk unified diff to `original`. Rejects anything it cannot
/// apply exactly, so a failed apply never half-writes a file.
fn apply_unified_diff(original: &str, diff: &str) -> Result<String, String> {
    let mut old_lines: Vec<&str> = Vec::new();
    let mut new_lines: Vec<&str> = Vec::new();
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("@@") {
            in_hunk = true;
            continue;
        }
        if !in_hunk || line.starts_with("---") || line.starts_with("+++") {
            continue;
        }
        if let Some(rest) = line.strip_prefix('-') {
            old_lines.push(rest);
        } else if let Some(rest) = line.strip_prefix('+') {
            new_lines.push(rest);
        } else if let Some(rest) = line.strip_prefix(' ') {
            old_lines.push(rest);
            new_lines.push(rest);
        }
    }
    if old_lines.is_empty() {
        return Err("diff has no hunk body to apply".to_string());
    }
    let needle = old_lines.join("\n");
    if !original.contains(&needle) {
        return Err("diff does not apply cleanly to the current file".to_string());
    }
    Ok(original.replacen(&needle, &new_lines.join("\n"), 1))
}

fn short_hash(input: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    digest.iter().take(6).map(|byte| format!("{byte:02x}")).collect()
}

/// Best-effort clean shutdown for tests and the CLI: flush and drop.
pub fn flush_stdout() {
    let _ = std::io::stdout().flush();
}

#[allow(dead_code)]
fn denial_string(denial: Denial) -> String {
    denial.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace() -> (tempfile::TempDir, ToolBox) {
        let directory = tempfile::tempdir().expect("tempdir");
        fs::create_dir_all(directory.path().join("src")).expect("mkdir");
        fs::write(
            directory.path().join("src/app.tsx"),
            "export function App() {\n  return null;\n}\n",
        )
        .expect("write");
        let tools = ToolBox::new(Policy::trusted(directory.path()));
        (directory, tools)
    }

    #[test]
    fn read_returns_a_window_of_lines() {
        let (_temp, mut tools) = workspace();

        let value = tools
            .run("read_file", &json!({"path": "src/app.tsx", "start": 1, "end": 2}))
            .expect("read");

        assert_eq!(value["content"], "export function App() {\n  return null;");
        assert_eq!(value["total_lines"], 3);
    }

    #[test]
    fn read_refuses_to_escape_the_workspace() {
        let (_temp, mut tools) = workspace();

        let error = tools
            .run("read_file", &json!({"path": "../../etc/passwd"}))
            .expect_err("must refuse");

        assert!(error.contains("escapes the workspace"));
    }

    #[test]
    fn write_then_read_round_trips() {
        let (_temp, mut tools) = workspace();

        tools
            .run("write_file", &json!({"path": "src/new.rs", "content": "fn main() {}"}))
            .expect("write");
        let value = tools.run("read_file", &json!({"path": "src/new.rs"})).expect("read");

        assert_eq!(value["content"], "fn main() {}");
    }

    #[test]
    fn a_read_only_policy_refuses_writes() {
        let directory = tempfile::tempdir().expect("tempdir");
        let mut tools = ToolBox::new(Policy::readonly(directory.path()));

        let error = tools
            .run("write_file", &json!({"path": "x.rs", "content": "1"}))
            .expect_err("must refuse");

        assert!(error.contains("fs:write"));
    }

    #[test]
    fn patch_dry_run_reports_a_diff_without_touching_the_file() {
        let (temp, mut tools) = workspace();
        let before = fs::read_to_string(temp.path().join("src/app.tsx")).expect("read");

        let value = tools
            .run(
                "patch_file",
                &json!({
                    "path": "src/app.tsx",
                    "find": "return null;",
                    "replace": "return <App />;",
                    "dry_run": true
                }),
            )
            .expect("patch");

        assert_eq!(value["applied"], false);
        assert_eq!(value["added"], 1);
        assert_eq!(value["removed"], 1);
        assert!(value["patch_id"].as_str().unwrap().starts_with("p_"));
        assert!(value["diff"].as_str().unwrap().contains("+return <App />;"));
        assert_eq!(fs::read_to_string(temp.path().join("src/app.tsx")).expect("read"), before);
    }

    #[test]
    fn patch_applies_when_the_dry_run_is_turned_off() {
        let (temp, mut tools) = workspace();

        let value = tools
            .run(
                "patch_file",
                &json!({
                    "path": "src/app.tsx",
                    "find": "return null;",
                    "replace": "return <App />;",
                    "dry_run": false
                }),
            )
            .expect("patch");

        assert_eq!(value["applied"], true);
        assert!(fs::read_to_string(temp.path().join("src/app.tsx"))
            .expect("read")
            .contains("return <App />;"));
    }

    #[test]
    fn patch_refuses_an_ambiguous_anchor() {
        let (temp, mut tools) = workspace();
        fs::write(temp.path().join("src/app.tsx"), "a\na\n").expect("write");

        let error = tools
            .run(
                "patch_file",
                &json!({"path": "src/app.tsx", "find": "a", "replace": "b"}),
            )
            .expect_err("must refuse");

        assert!(error.contains("exactly once"));
    }

    #[test]
    fn a_unified_diff_applies_to_the_current_file() {
        let (_temp, mut tools) = workspace();
        let diff = "--- a/src/app.tsx\n+++ b/src/app.tsx\n@@ -1,1 +1,1 @@\n-export function App() {\n+export function Root() {\n";

        let value = tools
            .run(
                "patch_file",
                &json!({"path": "src/app.tsx", "diff": diff, "dry_run": false}),
            )
            .expect("apply");

        assert_eq!(value["added"], 1);
        assert!(value["path"].as_str().unwrap().ends_with("src/app.tsx"));
    }

    #[test]
    fn search_finds_lines_and_skips_dependency_folders() {
        let (temp, mut tools) = workspace();
        fs::create_dir_all(temp.path().join("node_modules")).expect("mkdir");
        fs::write(temp.path().join("node_modules/x.ts"), "App App App").expect("write");

        let value = tools
            .run("search_text", &json!({"query": "App", "limit": 5}))
            .expect("search");

        let paths = value["paths"].as_array().expect("paths");
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0], "src/app.tsx");
    }

    #[test]
    fn find_files_matches_a_glob() {
        let (_temp, mut tools) = workspace();

        let value = tools
            .run("find_files", &json!({"glob": "**/*.tsx"}))
            .expect("find");

        assert_eq!(value["files"], json!(["src/app.tsx"]));
    }

    #[test]
    fn shell_commands_must_be_allowlisted() {
        let (_temp, mut tools) = workspace();

        let error = tools
            .run("run_shell", &json!({"command": "curl http://example.com"}))
            .expect_err("must refuse");

        assert!(error.contains("not in the allowlist"));
    }

    #[test]
    fn an_allowlisted_command_runs_inside_the_workspace() {
        let (_temp, mut tools) = workspace();

        let value = tools
            .run("run_shell", &json!({"command": "git --version"}))
            .expect("run");

        assert_eq!(value["ok"], true);
        assert!(value["stdout"].as_str().unwrap().contains("git version"));
    }

    #[test]
    fn unknown_tools_are_reported() {
        let (_temp, mut tools) = workspace();

        let error = tools.run("teleport", &json!({})).expect_err("unknown");

        assert!(error.contains("unknown tool"));
    }
}
