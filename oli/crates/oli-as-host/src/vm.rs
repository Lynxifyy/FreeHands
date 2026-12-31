//! The embedded AngelScript VM.
//!
//! AngelScript 2.38.0 is vendored under `native/angelscript` and compiled by
//! `build.rs` together with a small C ABI shim (`native/oli_as_shim.cpp`). A
//! skill's `scripts.entry` therefore really executes: the script can call
//! `invoke_tool(name, args_json)`, which comes straight back into Rust and
//! through the permission gate, plus `log(level, message)` and `get_ctx(key)`.
//!
//! Every run is bounded by a line budget and a wall-clock timeout, both enforced
//! inside the VM's line callback, so a runaway script is aborted instead of
//! hanging the host.

use crate::declarative::ToolRunner;
use serde_json::Value;
use std::cell::RefCell;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::sync::Mutex;

/// The declaration a skill script must provide.
pub const ENTRY_DECL: &str = "string on_tool(const string &in, const string &in)";

#[repr(C)]
pub struct OliAsVm {
    _private: [u8; 0],
}

type ToolFn = extern "C" fn(*mut c_void, *const c_char, *const c_char) -> *const c_char;
type LogFn = extern "C" fn(*mut c_void, *const c_char, *const c_char);

extern "C" {
    fn oli_as_vm_new(tool: ToolFn, log: LogFn, user: *mut c_void) -> *mut OliAsVm;
    fn oli_as_vm_free(vm: *mut OliAsVm);
    fn oli_as_vm_set_ctx(vm: *mut OliAsVm, key: *const c_char, value: *const c_char);
    fn oli_as_vm_run(
        vm: *mut OliAsVm,
        source: *const c_char,
        entry: *const c_char,
        arg0: *const c_char,
        arg1: *const c_char,
        max_lines: c_int,
        timeout_ms: c_int,
        out: *mut *mut c_char,
        err: *mut *mut c_char,
    ) -> c_int;
    fn oli_as_string_free(text: *mut c_char);
    fn oli_as_version() -> *const c_char;
}

const OK: c_int = 0;

/// Line and time limits for one script run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScriptBudget {
    pub max_lines: u32,
    pub timeout_ms: u32,
}

impl Default for ScriptBudget {
    fn default() -> Self {
        Self { max_lines: 20_000, timeout_ms: 5_000 }
    }
}

/// What a script run produced.
#[derive(Debug, Clone, PartialEq)]
pub struct ScriptOutcome {
    pub value: String,
    pub logs: Vec<String>,
}

/// AngelScript keeps a process-wide engine counter and thread-local data, and it
/// is not safe to create or destroy engines concurrently. Serialise those two
/// operations; running a script only touches its own engine.
static ENGINE_LOCK: Mutex<()> = Mutex::new(());

fn engine_guard() -> std::sync::MutexGuard<'static, ()> {
    ENGINE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

thread_local! {
    // The VM runs on the calling thread, so these reach the callbacks without
    // sending a trait object across threads.
    static ACTIVE_RUNNER: RefCell<Option<*mut (dyn ToolRunner + 'static)>> =
        const { RefCell::new(None) };
    static RETURNED: RefCell<Vec<CString>> = const { RefCell::new(Vec::new()) };
    static LOGS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

extern "C" fn tool_trampoline(_user: *mut c_void, tool: *const c_char, args: *const c_char) -> *const c_char {
    let name = read_c(tool);
    let payload = read_c(args);
    let parsed: Value = serde_json::from_str(&payload).unwrap_or(Value::Null);
    let output = ACTIVE_RUNNER.with(|slot| {
        let mut slot = slot.borrow_mut();
        match slot.as_mut() {
            Some(runner) => {
                // SAFETY: the pointer is installed for the duration of
                // `AsVm::run`, which does not return before the VM finishes.
                let runner: &mut dyn ToolRunner = unsafe { &mut **runner };
                match runner.run(&name, &parsed) {
                    Ok(value) => value.to_string(),
                    Err(message) => format!("{{\"error\":{}}}", Value::String(message)),
                }
            }
            None => "{\"error\":\"no runner is installed\"}".to_owned(),
        }
    });
    RETURNED.with(|arena| {
        let mut arena = arena.borrow_mut();
        arena.push(CString::new(output).unwrap_or_default());
        arena.last().expect("just pushed").as_ptr()
    })
}

extern "C" fn log_trampoline(_user: *mut c_void, level: *const c_char, message: *const c_char) {
    let line = format!("{}: {}", read_c(level), read_c(message));
    LOGS.with(|logs| logs.borrow_mut().push(line));
}

fn read_c(value: *const c_char) -> String {
    if value.is_null() {
        return String::new();
    }
    // SAFETY: the shim guarantees NUL-terminated strings for the duration of the call.
    unsafe { CStr::from_ptr(value) }.to_string_lossy().into_owned()
}

/// A live script engine. Not `Sync`; wrap it in a mutex if it is shared.
pub struct AsVm {
    handle: *mut OliAsVm,
    version: String,
}

// SAFETY: the engine is only used through `&mut self`, and `SkillHost` owns it
// behind a mutex, so it is never entered from two threads at once.
unsafe impl Send for AsVm {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AsVmState {
    Ready { version: String },
    Unavailable { reason: String },
}

impl AsVmState {
    pub fn is_ready(&self) -> bool {
        matches!(self, Self::Ready { .. })
    }

    pub fn describe(&self) -> String {
        match self {
            Self::Ready { version } => format!("angelscript {version} (embedded)"),
            Self::Unavailable { reason } => format!("angelscript unavailable: {reason}"),
        }
    }
}

impl AsVm {
    /// Start the embedded engine. `None` means the engine could not be created,
    /// which the caller must report rather than silently fall back.
    pub fn embedded() -> Option<Self> {
        let _guard = engine_guard();
        let handle = unsafe { oli_as_vm_new(tool_trampoline, log_trampoline, std::ptr::null_mut()) };
        if handle.is_null() {
            return None;
        }
        let version = read_c(unsafe { oli_as_version() });
        Some(Self { handle, version })
    }

    pub fn state(&self) -> AsVmState {
        AsVmState::Ready { version: self.version.clone() }
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    /// Context values a script can read with `get_ctx(key)`.
    pub fn set_context(&mut self, entries: &[(&str, &str)]) {
        for (key, value) in entries {
            let Ok(key) = CString::new(*key) else { continue };
            let Ok(value) = CString::new(*value) else { continue };
            unsafe { oli_as_vm_set_ctx(self.handle, key.as_ptr(), value.as_ptr()) };
        }
    }

    /// Compile and run `source`, exposing `runner` to the script as
    /// `invoke_tool`. Any panic in the runner is converted to an error reply, and
    /// the budget is enforced by the engine's line callback.
    pub fn run(
        &mut self,
        source: &str,
        entry: &str,
        args: (&str, &str),
        runner: &mut dyn ToolRunner,
        budget: ScriptBudget,
    ) -> Result<ScriptOutcome, String> {
        let source_c = CString::new(source).map_err(|_| "the script contains a NUL byte".to_owned())?;
        let entry_c = CString::new(entry).map_err(|_| "the entry name contains a NUL byte".to_owned())?;
        let arg0 = CString::new(args.0).map_err(|_| "an argument contains a NUL byte".to_owned())?;
        let arg1 = CString::new(args.1).map_err(|_| "an argument contains a NUL byte".to_owned())?;

        LOGS.with(|logs| logs.borrow_mut().clear());
        RETURNED.with(|arena| arena.borrow_mut().clear());

        // SAFETY: the pointer is installed for the duration of this call only and
        // cleared before the function returns, so the erased lifetime never
        // outlives the borrow.
        let runner_ptr: *mut (dyn ToolRunner + 'static) =
            unsafe { std::mem::transmute(runner as *mut dyn ToolRunner) };
        ACTIVE_RUNNER.with(|slot| *slot.borrow_mut() = Some(runner_ptr));
        let mut out: *mut c_char = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        let code = unsafe {
            oli_as_vm_run(
                self.handle,
                source_c.as_ptr(),
                entry_c.as_ptr(),
                arg0.as_ptr(),
                arg1.as_ptr(),
                budget.max_lines.min(i32::MAX as u32) as c_int,
                budget.timeout_ms.min(i32::MAX as u32) as c_int,
                &mut out,
                &mut err,
            )
        };
        ACTIVE_RUNNER.with(|slot| *slot.borrow_mut() = None);

        let message = read_c(err);
        if !err.is_null() {
            unsafe { oli_as_string_free(err) };
        }
        let value = read_c(out);
        if !out.is_null() {
            unsafe { oli_as_string_free(out) };
        }
        let logs = LOGS.with(|logs| logs.borrow().clone());

        if code != OK {
            let reason = if message.is_empty() { "the script failed".to_owned() } else { message };
            return Err(reason);
        }
        Ok(ScriptOutcome { value, logs })
    }
}

impl std::fmt::Debug for AsVm {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("AsVm")
            .field("version", &self.version)
            .finish()
    }
}

impl Drop for AsVm {
    fn drop(&mut self) {
        let _guard = engine_guard();
        unsafe { oli_as_vm_free(self.handle) };
    }
}

/// Run a skill entry point and decode its return value as JSON when possible.
pub fn run_skill_script(
    vm: &mut AsVm,
    source: &str,
    args: (&str, &str),
    runner: &mut dyn ToolRunner,
    budget: ScriptBudget,
) -> Result<(Value, Vec<String>), String> {
    let outcome = vm.run(source, ENTRY_DECL, args, runner, budget)?;
    let value = serde_json::from_str(&outcome.value)
        .unwrap_or_else(|_| Value::String(outcome.value.clone()));
    Ok((value, outcome.logs))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Recorder {
        calls: Vec<String>,
    }

    impl ToolRunner for Recorder {
        fn run(&mut self, tool: &str, args: &Value) -> Result<Value, String> {
            self.calls.push(format!("{tool}:{args}"));
            Ok(json!({ "paths": ["src/a.ts", "src/b.ts"] }))
        }
    }

    fn vm() -> AsVm {
        AsVm::embedded().expect("the vendored engine must start")
    }

    #[test]
    fn the_embedded_engine_reports_its_version() {
        let vm = vm();

        assert_eq!(vm.state(), AsVmState::Ready { version: "2.38.0".to_owned() });
        assert_eq!(vm.version(), "2.38.0");
    }

    #[test]
    fn a_script_calls_a_tool_and_transforms_the_result() {
        let mut vm = vm();
        vm.set_context(&[("skill", "probe")]);
        let mut recorder = Recorder { calls: Vec::new() };
        let script = r#"
            string on_tool(const string &in tool, const string &in args) {
                string hits = invoke_tool("search_text", args);
                log("info", "searched");
                return "{\"skill\":\"" + get_ctx("skill") + "\",\"len\":" + hits.length() + "}";
            }
        "#;

        let outcome = vm
            .run(script, ENTRY_DECL, ("locate", "{\"query\":\"sidebar\"}"), &mut recorder, ScriptBudget::default())
            .expect("the script must run");

        assert_eq!(outcome.logs, vec!["info: searched".to_owned()]);
        assert_eq!(recorder.calls, vec!["search_text:{\"query\":\"sidebar\"}".to_owned()]);
        let decoded: Value = serde_json::from_str(&outcome.value).expect("valid json");
        assert_eq!(decoded["skill"], "probe");
        assert!(decoded["len"].as_u64().unwrap() > 0);
    }

    #[test]
    fn a_tool_failure_is_visible_to_the_script_instead_of_vanishing() {
        struct Failing;
        impl ToolRunner for Failing {
            fn run(&mut self, _tool: &str, _args: &Value) -> Result<Value, String> {
                Err("scope `fs:write` is not granted in this session".to_owned())
            }
        }
        let mut vm = vm();
        let script = r#"
            string on_tool(const string &in tool, const string &in args) {
                string reply = invoke_tool("write_file", args);
                if (reply.findFirst("not granted") >= 0) { return "denied"; }
                return "allowed";
            }
        "#;

        let outcome = vm
            .run(script, ENTRY_DECL, ("write_file", "{}"), &mut Failing, ScriptBudget::default())
            .expect("the script must run");

        assert_eq!(outcome.value, "denied");
    }

    #[test]
    fn a_runaway_script_is_aborted_by_the_budget() {
        let mut vm = vm();
        let mut recorder = Recorder { calls: Vec::new() };
        let script = "string on_tool(const string &in a, const string &in b) { while (true) { } return a; }";

        let error = vm
            .run(script, ENTRY_DECL, ("x", "y"), &mut recorder, ScriptBudget { max_lines: 2_000, timeout_ms: 1_000 })
            .expect_err("must be stopped");

        assert!(error.contains("budget"), "unexpected error: {error}");
    }

    #[test]
    fn a_compile_error_names_the_problem() {
        let mut vm = vm();
        let mut recorder = Recorder { calls: Vec::new() };

        let error = vm
            .run("string on_tool(const string &in a, const string &in b) { return ", ENTRY_DECL, ("x", "y"), &mut recorder, ScriptBudget::default())
            .expect_err("must not compile");

        assert!(error.to_lowercase().contains("error") || error.contains("compile"), "got: {error}");
    }

    #[test]
    fn a_missing_entry_point_is_reported() {
        let mut vm = vm();
        let mut recorder = Recorder { calls: Vec::new() };

        let error = vm
            .run("void other() {}", "string on_tool(const string &in, const string &in)", ("x", "y"), &mut recorder, ScriptBudget::default())
            .expect_err("no entry");

        assert!(error.contains("entry not found"), "got: {error}");
    }

    #[test]
    fn a_script_error_does_not_poison_the_next_run() {
        let mut vm = vm();
        let mut recorder = Recorder { calls: Vec::new() };
        let _ = vm.run("string on_tool(const string &in a, const string &in b) { int zero = 0; return string(1 / zero); }", ENTRY_DECL, ("x", "y"), &mut recorder, ScriptBudget::default());

        let outcome = vm
            .run("string on_tool(const string &in a, const string &in b) { return a + b; }", ENTRY_DECL, ("ok", "!"), &mut recorder, ScriptBudget::default())
            .expect("second run");

        assert_eq!(outcome.value, "ok!");
    }
}
