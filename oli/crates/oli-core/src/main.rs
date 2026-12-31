//! `oli` — the standalone agent CLI.
//!
//! Line mode (`oli "where is the sidebar link"` or a REPL on stdin) and the
//! browser bridge (`oli --serve-ws 127.0.0.1:4173`) share one loop: send a turn to
//! the brain, answer the tool calls it makes, print what comes back.

use oli_as_host::SkillHost;
use oli_core::bridge::{self, BridgeHandler, Hub};
use oli_core::supervisor::{classify, Event, Supervisor, ToolRequest};
use oli_core::{Policy, ToolBox, VERSION};
use oli_ipc::{Incoming, Outgoing};
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Options {
    workspace: PathBuf,
    python: String,
    brain: PathBuf,
    skills: PathBuf,
    serve_ws: Option<String>,
    read_only: bool,
    json: bool,
    prompt: Option<String>,
}

impl Options {
    fn parse(args: Vec<String>) -> Result<Self, String> {
        let workspace = std::env::current_dir().map_err(|error| error.to_string())?;
        let mut options = Self {
            brain: default_brain_path(&workspace),
            workspace: workspace.clone(),
            python: "python3".to_owned(),
            skills: default_skills_path(&workspace),
            serve_ws: None,
            read_only: false,
            json: false,
            prompt: None,
        };

        let mut iter = args.into_iter().skip(1);
        while let Some(arg) = iter.next() {
            match arg.as_str() {
                "--help" | "-h" => {
                    println!("{USAGE}");
                    std::process::exit(0);
                }
                "--version" | "-V" => {
                    println!("oli {VERSION}");
                    std::process::exit(0);
                }
                "--workspace" => {
                    options.workspace = PathBuf::from(next(&mut iter, "--workspace")?);
                    options.skills = default_skills_path(&options.workspace);
                    if options.brain == default_brain_path(&workspace) {
                        options.brain = default_brain_path(&options.workspace);
                    }
                }
                "--python" => options.python = next(&mut iter, "--python")?,
                "--brain" => options.brain = PathBuf::from(next(&mut iter, "--brain")?),
                "--skills" => options.skills = PathBuf::from(next(&mut iter, "--skills")?),
                "--serve-ws" => options.serve_ws = Some(next(&mut iter, "--serve-ws")?),
                "--read-only" => options.read_only = true,
                "--json" => options.json = true,
                other if other.starts_with('-') => {
                    return Err(format!("unknown option `{other}`\n\n{USAGE}"))
                }
                other => options.prompt = Some(other.to_owned()),
            }
        }
        Ok(options)
    }
}

const USAGE: &str = "\
oli — offline, terminal-native coding agent

USAGE:
  oli [OPTIONS] [PROMPT]

OPTIONS:
  --workspace <DIR>   repository to work in (default: current directory)
  --python <BIN>      python interpreter for the brain (default: python3)
  --brain <DIR>       path to the oli_brain module (default: <workspace>/oli/python)
  --skills <DIR>      skill directory (default: <workspace>/oli/skills)
  --serve-ws <ADDR>   serve the browser bridge, e.g. 127.0.0.1:4173
  --read-only         deny writes, commits and shell commands
  --json              emit events as JSON lines
  -h, --help          show this help
  -V, --version       show the version";

fn next(iter: &mut impl Iterator<Item = String>, flag: &str) -> Result<String, String> {
    iter.next().ok_or_else(|| format!("{flag} needs a value"))
}

fn default_brain_path(workspace: &std::path::Path) -> PathBuf {
    if let Some(value) = std::env::var_os("OLI_BRAIN_PATH") {
        return PathBuf::from(value);
    }
    let local = workspace.join("oli").join("python");
    if local.is_dir() {
        return local;
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../python")
}

fn default_skills_path(workspace: &std::path::Path) -> PathBuf {
    let local = workspace.join("oli").join("skills");
    if local.is_dir() {
        return local;
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../skills")
}

fn main() {
    let options = match Options::parse(std::env::args().collect()) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(2);
        }
    };
    if let Err(message) = run(options) {
        eprintln!("oli: {message}");
        std::process::exit(1);
    }
}

fn run(options: Options) -> Result<(), String> {
    let policy = if options.read_only {
        Policy::readonly(&options.workspace)
    } else {
        Policy::trusted(&options.workspace)
    };
    let tools = ToolBox::new(policy);

    let mut skills = SkillHost::with_vm(oli_as_host::vm::AsVm::probe());
    if options.skills.is_dir() {
        skills.load_dir(&options.skills);
        for diagnostic in &skills.diagnostics {
            eprintln!("skill: {diagnostic}");
        }
    }

    let supervisor = Supervisor::spawn(&options.python, &options.brain, &options.workspace)?;

    match options.serve_ws {
        Some(address) => serve_bridge(address, supervisor, tools, skills),
        None => run_line_mode(options, supervisor, tools, skills),
    }
}

// ------------------------------------------------------------------ line mode

fn run_line_mode(
    options: Options,
    mut supervisor: Supervisor,
    mut tools: ToolBox,
    skills: SkillHost,
) -> Result<(), String> {
    let mut printer = Printer::new(options.json);
    printer.banner(&options.workspace, &skills);

    if let Some(prompt) = options.prompt {
        return run_turn(&mut supervisor, &mut tools, &mut printer, &prompt);
    }

    let mut line = String::new();
    loop {
        print!("❯ ");
        let _ = std::io::stdout().flush();
        line.clear();
        if std::io::stdin().read_line(&mut line).unwrap_or(0) == 0 {
            return Ok(());
        }
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        if matches!(text, "exit" | "quit") {
            return Ok(());
        }
        run_turn(&mut supervisor, &mut tools, &mut printer, text)?;
    }
}

fn run_turn(
    supervisor: &mut Supervisor,
    tools: &mut ToolBox,
    printer: &mut Printer,
    text: &str,
) -> Result<(), String> {
    supervisor.handle_turn(text, 1)?;
    loop {
        match supervisor.events().recv_timeout(Duration::from_secs(120)) {
            Ok(Event::ToolCall(request)) => {
                supervisor.answer_tool(&request, tools)?;
            }
            Ok(Event::Notification { method, params }) => printer.notification(&method, &params),
            Ok(Event::Reply { result, error, .. }) => {
                if let Some(error) = error {
                    printer.error(&error);
                    return Ok(());
                }
                printer.reply(&result);
                return Ok(());
            }
            Ok(Event::Exited { code }) => {
                return Err(format!("the brain exited (code {code:?})"));
            }
            Err(_) => return Err("the brain stopped responding".to_owned()),
        }
    }
}

struct Printer {
    json: bool,
}

impl Printer {
    fn new(json: bool) -> Self {
        Self { json }
    }

    fn banner(&self, workspace: &std::path::Path, skills: &SkillHost) {
        if self.json {
            return;
        }
        println!("oli {VERSION} · offline · {}", workspace.display());
        let summaries = skills.summaries();
        if summaries.is_empty() {
            println!("no skills loaded; /help for what I can do");
        } else {
            let names: Vec<&str> = summaries.iter().map(|skill| skill.id.as_str()).collect();
            println!("skills: {}", names.join(", "));
        }
    }

    fn notification(&mut self, method: &str, params: &Value) {
        if self.json {
            println!("{}", json!({ "method": method, "params": params }));
            return;
        }
        match method {
            "agent.phase" => {
                let phase = params.get("phase").and_then(Value::as_str).unwrap_or("");
                let label = params.get("label").and_then(Value::as_str).unwrap_or("");
                if phase == "idle" {
                    return;
                }
                if label.is_empty() {
                    println!("  ⟡ {phase}");
                } else {
                    println!("  ⟡ {phase} · {label}");
                }
            }
            "trace.event" => {
                let tool = params.get("tool").and_then(Value::as_str).unwrap_or("tool");
                let status = params.get("status").and_then(Value::as_str).unwrap_or("ok");
                let summary = params.get("summary").and_then(Value::as_str).unwrap_or("");
                println!("    · {tool} [{status}] {summary}");
            }
            "agent.diff" => {
                let path = params.get("path").and_then(Value::as_str).unwrap_or("");
                let added = params.get("added").and_then(Value::as_u64).unwrap_or(0);
                let removed = params.get("removed").and_then(Value::as_u64).unwrap_or(0);
                println!("    ± {path} +{added} -{removed} (apply or discard)");
            }
            "agent.error" => {
                let message = params.get("message").and_then(Value::as_str).unwrap_or("");
                println!("    ! {message}");
            }
            _ => {}
        }
    }

    fn reply(&mut self, result: &Value) {
        if self.json {
            println!("{}", json!({ "result": result }));
            return;
        }
        if let Some(message) = result.get("message").and_then(Value::as_str) {
            println!("\n{message}\n");
        }
    }

    fn error(&mut self, message: &str) {
        if self.json {
            println!("{}", json!({ "error": message }));
        } else {
            println!("! {message}");
        }
    }
}

// ---------------------------------------------------------------- ws bridge

struct BrainBridge {
    supervisor: Arc<Mutex<Supervisor>>,
    hub: Hub,
    skills: Arc<Mutex<SkillHost>>,
}

impl BridgeHandler for BrainBridge {
    fn on_request(&mut self, frame: Incoming) -> Option<Result<Value, String>> {
        match frame.method.as_deref() {
            Some("agent.status") => {
                return Some(Ok(json!({
                    "version": VERSION,
                    "offline": true,
                    "connected": true,
                })))
            }
            // Skills belong to the core (manifests, hot reload), so the bridge
            // answers these itself instead of round-tripping through the brain.
            Some("skills.list") => {
                let summaries = self.skills.lock().expect("skills lock").summaries();
                self.publish_skills(&summaries);
                return Some(Ok(json!({ "skills": summaries })));
            }
            Some("skills.reload") => {
                let changed = self.skills.lock().expect("skills lock").reload_changed();
                let summaries = self.skills.lock().expect("skills lock").summaries();
                self.publish_skills(&summaries);
                return Some(Ok(json!({ "ok": true, "changed": changed, "skills": summaries })));
            }
            _ => {}
        }
        let Some(outgoing) = bridge::to_brain(&frame) else {
            return Some(Err("frame has no method".to_owned()));
        };
        let mut supervisor = self.supervisor.lock().expect("supervisor lock");
        match supervisor.forward(&outgoing) {
            Ok(()) => None,
            Err(message) => Some(Err(message)),
        }
    }

    fn on_disconnect(&mut self) {
        // Keep the brain alive: another tab may still be connected.
    }
}

impl BrainBridge {
    /// The page listens for `skills.list.result` because replies are ignored.
    fn publish_skills(&self, summaries: &[oli_as_host::SkillSummary]) {
        bridge::forward(&self.hub, "skills.list.result", &json!({ "skills": summaries }));
    }
}

fn serve_bridge(
    address: String,
    mut supervisor: Supervisor,
    tools: ToolBox,
    skills: SkillHost,
) -> Result<(), String> {
    let hub = Hub::new();
    let skills = Arc::new(Mutex::new(skills));
    let events = supervisor.take_events();
    let supervisor = Arc::new(Mutex::new(supervisor));
    let tools = Arc::new(Mutex::new(tools));

    let reader_hub = hub.clone();
    let reader_supervisor = Arc::clone(&supervisor);
    let reader_tools = Arc::clone(&tools);
    std::thread::spawn(move || {
        while let Ok(event) = events.recv() {
            match event {
                Event::Notification { method, params } => {
                    bridge::forward(&reader_hub, &method, &params)
                }
                Event::Reply { id, result, error } => {
                    bridge::forward_reply(&reader_hub, id, &result, error.as_deref())
                }
                Event::ToolCall(request) => {
                    let mut supervisor = reader_supervisor.lock().expect("supervisor lock");
                    let mut tools = reader_tools.lock().expect("tools lock");
                    if let Err(message) = supervisor.answer_tool(&request, &mut tools) {
                        eprintln!("tool reply failed: {message}");
                    }
                }
                Event::Exited { code } => {
                    bridge::forward(
                        &reader_hub,
                        "agent.error",
                        &json!({ "message": format!("brain exited ({code:?})") }),
                    );
                    reader_hub.stop();
                    return;
                }
            }
        }
    });

    eprintln!(
        "oli {VERSION} bridge on ws://{address} · skills: {}",
        skills.lock().expect("skills lock").summaries().len()
    );
    let handler = Box::new(BrainBridge { supervisor, hub: hub.clone(), skills });
    bridge::serve(&address, hub, handler)
}

/// Kept so the compiler flags an unused import if the bridge stops using it.
#[allow(dead_code)]
fn request_example() -> Outgoing {
    Outgoing::request(0, "brain.handle_turn", json!({ "text": "" }))
}

#[allow(dead_code)]
fn request_of(request: &ToolRequest) -> &str {
    &request.tool
}

#[allow(dead_code)]
fn classified(frame: Incoming) -> Event {
    classify(frame)
}
