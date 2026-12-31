//! `oli` — the standalone agent CLI.
//!
//! Two front ends share one worker: the interactive TUI (`--tui`, the default on
//! a terminal) and line mode (`--line`, for pipes and CI). The worker owns the
//! brain process, the tool box and the skills, so a slow tool call never freezes
//! the UI thread.

use oli_as_host::{SkillHost, SkillSummary};
use oli_core::bridge::{self, BridgeHandler, Hub};
use oli_core::supervisor::{Event as BrainEvent, Supervisor};
use oli_core::{Policy, ToolBox, VERSION};
use oli_ipc::{Incoming, Outgoing};
use oli_tui::{AgentEvent, Role, TuiAgent};
use serde_json::{json, Value};
use std::io::{IsTerminal, Write};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const WORKER_TICK: Duration = Duration::from_millis(10);

struct Options {
    workspace: PathBuf,
    python: String,
    brain: PathBuf,
    skills: PathBuf,
    serve_ws: Option<String>,
    read_only: bool,
    json: bool,
    prompt: Option<String>,
    mode: Mode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Auto,
    Tui,
    Line,
}

impl Mode {
    /// A TUI needs both ends to be terminals; anything else falls back to lines.
    fn resolve(self) -> Mode {
        match self {
            Mode::Auto => {
                if std::io::stdout().is_terminal() && std::io::stdin().is_terminal() {
                    Mode::Tui
                } else {
                    Mode::Line
                }
            }
            other => other,
        }
    }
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
            mode: Mode::Auto,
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
                "--tui" => options.mode = Mode::Tui,
                "--line" => options.mode = Mode::Line,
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
  --tui               force the interactive terminal UI
  --line              force line mode (default when not on a terminal)
  --read-only         deny writes, commits and shell commands
  --json              emit events as JSON lines (line mode)
  -h, --help          show this help
  -V, --version       show the version

KEYS (TUI):
  enter send · ↑↓ scroll · tab expand trace · esc discard · ctrl-c cancel
  ctrl-d quit";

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
    let scopes: Vec<&'static str> = policy.grants.iter().map(|scope| scope.as_str()).collect();
    let tools = ToolBox::new(policy);

    let mut skills = SkillHost::with_embedded_vm();
    if options.skills.is_dir() {
        skills.load_dir(&options.skills);
        for diagnostic in &skills.diagnostics {
            eprintln!("skill: {diagnostic}");
        }
    }

    let supervisor = Supervisor::spawn(&options.python, &options.brain, &options.workspace)?;

    if let Some(address) = options.serve_ws {
        return serve_bridge(address, supervisor, tools, skills);
    }

    let context = WorkerContext {
        workspace: options.workspace.clone(),
        scopes,
        json: options.json,
    };
    let worker = Worker::spawn(supervisor, tools, skills, context)?;

    match options.mode.resolve() {
        Mode::Tui => {
            let mut session = TuiSession { commands: worker.commands.clone(), events: worker.events };
            oli_tui::run_tui(&mut session, "Oli").map_err(|error| error.to_string())
        }
        Mode::Line | Mode::Auto => run_line_mode(worker, options),
    }
}

// ------------------------------------------------------------------- worker

/// The UI-side end of the worker thread.
struct Worker {
    commands: Sender<Command>,
    events: Receiver<AgentEvent>,
}

enum Command {
    Turn(String),
    Confirm,
    Cancel,
    Quit,
}

struct WorkerContext {
    workspace: PathBuf,
    scopes: Vec<&'static str>,
    json: bool,
}

impl Worker {
    fn spawn(
        mut supervisor: Supervisor,
        mut tools: ToolBox,
        mut skills: SkillHost,
        context: WorkerContext,
    ) -> Result<Self, String> {
        let (command_sender, commands) = channel::<Command>();
        let (events, event_receiver) = channel::<AgentEvent>();
        let worker_events = events.clone();
        let json = context.json;

        std::thread::spawn(move || {
            let mut pending_patch: Option<String> = None;
            let mut request_id = 1u64;
            let mut busy = false;
            let mut announced_message = false;

            loop {
                // Commands first, then brain traffic; both non-blocking so the
                // loop can also answer tool calls while the user is typing.
                match commands.recv_timeout(WORKER_TICK) {
                    Ok(Command::Quit) => return,
                    Ok(Command::Turn(text)) => {
                        if let Some(handled) = handle_command(
                            &text,
                            &mut skills,
                            &mut tools,
                            &context,
                            &worker_events,
                        ) {
                            let _ = worker_events.send(handled);
                            let _ = worker_events.send(AgentEvent::idle());
                            continue;
                        }
                        request_id += 1;
                        match supervisor.handle_turn(&text, request_id) {
                            Ok(()) => busy = true,
                            Err(message) => {
                                let _ = worker_events.send(AgentEvent {
                                    error: Some(message),
                                    ..AgentEvent::default()
                                });
                                let _ = worker_events.send(AgentEvent::idle());
                            }
                        }
                    }
                    Ok(Command::Confirm) => {
                        request_id += 1;
                        let patch = pending_patch.take().unwrap_or_default();
                        if let Err(message) = supervisor.confirm(&patch, request_id) {
                            let _ = worker_events.send(AgentEvent {
                                error: Some(message),
                                ..AgentEvent::default()
                            });
                        } else {
                            busy = true;
                        }
                    }
                    Ok(Command::Cancel) => {
                        request_id += 1;
                        let _ = supervisor.cancel(request_id);
                        busy = false;
                    }
                    Err(_) => {}
                }

                loop {
                    match supervisor.events().try_recv() {
                        Ok(BrainEvent::ToolCall(request)) => {
                            if let Err(message) = supervisor.answer_tool(&request, &mut tools) {
                                let _ = worker_events.send(AgentEvent {
                                    error: Some(message),
                                    ..AgentEvent::default()
                                });
                            }
                        }
                        Ok(BrainEvent::Notification { method, params }) => {
                            if method == "agent.message" {
                                // The reply carries the same text; remember that
                                // it was already shown so the turn prints once.
                                announced_message = true;
                            }
                            if let Some(event) = translate_notification(&method, &params, &mut pending_patch, json) {
                                let _ = worker_events.send(event);
                            }
                        }
                        Ok(BrainEvent::Reply { result, error, .. }) => {
                            busy = false;
                            if let Some(message) = error {
                                let _ = worker_events.send(AgentEvent {
                                    error: Some(message),
                                    ..AgentEvent::default()
                                });
                            } else if !announced_message {
                                if let Some(text) = result.get("message").and_then(Value::as_str) {
                                    let _ = worker_events
                                        .send(AgentEvent::message(Role::Assistant, text.to_owned()));
                                }
                            }
                            announced_message = false;
                            // The reply carries the phase the turn ended in; a
                            // turn waiting for approval must not be reported idle
                            // or the prompt would never show.
                            let phase = phase_from(
                                result.get("phase").and_then(Value::as_str).unwrap_or("idle"),
                            );
                            let _ = worker_events.send(AgentEvent {
                                phase: Some(phase),
                                idle: phase == oli_tui::Phase::Idle,
                                ..AgentEvent::default()
                            });
                        }
                        Ok(BrainEvent::Exited { code }) => {
                            let _ = worker_events.send(AgentEvent {
                                error: Some(format!("the brain exited (code {code:?})")),
                                ..AgentEvent::default()
                            });
                            let _ = worker_events.send(AgentEvent::idle());
                            busy = false;
                        }
                        Err(_) => break,
                    }
                }
                let _ = busy;
            }
        });

        Ok(Self { commands: command_sender, events: event_receiver })
    }
}

/// The TUI drives the worker through commands and reads its events.
struct TuiSession {
    commands: Sender<Command>,
    events: Receiver<AgentEvent>,
}

impl TuiAgent for TuiSession {
    fn submit(&mut self, text: &str) {
        let _ = self.commands.send(Command::Turn(text.to_owned()));
    }

    fn approve(&mut self) {
        let _ = self.commands.send(Command::Confirm);
    }

    fn discard(&mut self) {
        let _ = self.commands.send(Command::Cancel);
    }

    fn cancel(&mut self) {
        let _ = self.commands.send(Command::Cancel);
    }

    fn poll(&mut self) -> Vec<AgentEvent> {
        let mut events = Vec::new();
        while let Ok(event) = self.events.try_recv() {
            events.push(event);
        }
        events
    }
}

fn phase_from(name: &str) -> oli_tui::Phase {
    match name {
        "parsing" => oli_tui::Phase::Parsing,
        "retrieving" => oli_tui::Phase::Retrieving,
        "planning" => oli_tui::Phase::Planning,
        "awaiting_confirmation" => oli_tui::Phase::AwaitingConfirmation,
        "executing" => oli_tui::Phase::Executing,
        "responding" => oli_tui::Phase::Responding,
        "error" => oli_tui::Phase::Error,
        _ => oli_tui::Phase::Idle,
    }
}

fn translate_notification(
    method: &str,
    params: &Value,
    pending_patch: &mut Option<String>,
    json_mode: bool,
) -> Option<AgentEvent> {
    match method {
        "agent.phase" => {
            let phase = phase_from(params.get("phase").and_then(Value::as_str).unwrap_or(""));
            let label = params.get("label").and_then(Value::as_str).unwrap_or("").to_owned();
            Some(AgentEvent::phase(phase, label))
        }
        "trace.event" => {
            let tool = params.get("tool").and_then(Value::as_str).unwrap_or("tool");
            let status = params.get("status").and_then(Value::as_str).unwrap_or("ok");
            let summary = params.get("summary").and_then(Value::as_str).unwrap_or("");
            let duration = params.get("duration_ms").and_then(Value::as_u64).unwrap_or(0);
            Some(AgentEvent::message(
                Role::Trace,
                format!("{tool} [{status}] {duration}ms {summary}"),
            ))
        }
        "agent.message" => {
            let text = params.get("text").and_then(Value::as_str).unwrap_or("");
            if text.is_empty() {
                None
            } else {
                Some(AgentEvent::message(Role::Assistant, text.to_owned()))
            }
        }
        "agent.diff" => {
            let patch_id = params.get("patch_id").and_then(Value::as_str).unwrap_or("");
            if !patch_id.is_empty() {
                *pending_patch = Some(patch_id.to_owned());
            }
            let path = params.get("path").and_then(Value::as_str).unwrap_or("");
            let added = params.get("added").and_then(Value::as_u64).unwrap_or(0);
            let removed = params.get("removed").and_then(Value::as_u64).unwrap_or(0);
            let diff = params.get("diff").and_then(Value::as_str).unwrap_or("");
            Some(AgentEvent {
                diff: Some(format!("{path} +{added} -{removed}\n{diff}")),
                ..AgentEvent::default()
            })
        }
        "agent.error" => {
            let message = params.get("message").and_then(Value::as_str).unwrap_or("");
            Some(AgentEvent {
                error: Some(message.to_owned()),
                ..AgentEvent::default()
            })
        }
        other if json_mode => Some(AgentEvent::message(
            Role::Trace,
            format!("{other} {}", params),
        )),
        _ => None,
    }
}

// -------------------------------------------------------------- slash commands

/// Returns an event when the text was a local command, `None` to send it on.
fn handle_command(
    text: &str,
    skills: &mut SkillHost,
    tools: &mut ToolBox,
    context: &WorkerContext,
    _events: &Sender<AgentEvent>,
) -> Option<AgentEvent> {
    let trimmed = text.trim();
    if !trimmed.starts_with('/') {
        return None;
    }
    let mut parts = trimmed.splitn(4, ' ');
    let command = parts.next().unwrap_or_default();
    let first = parts.next().unwrap_or("").trim();
    let second = parts.next().unwrap_or("").trim();
    let rest = parts.next().unwrap_or("").trim();

    let body = match command {
        "/help" | "/?" => help_text(skills),
        "/skills" => skills_text(skills),
        "/status" => format!(
            "oli {VERSION}\nworkspace: {}\nscopes: {}\nskills: {}\nengine: {}",
            context.workspace.display(),
            context.scopes.join(", "),
            skills.summaries().len(),
            skills
                .summaries()
                .first()
                .map(|summary| summary.scripting.clone())
                .unwrap_or_else(|| "no skills loaded".to_owned())
        ),
        "/skill" => {
            if first.is_empty() || second.is_empty() {
                "usage: /skill <skill-id> <tool> [json-args]".to_owned()
            } else {
                let args: Value = if rest.is_empty() {
                    json!({})
                } else {
                    match serde_json::from_str(rest) {
                        Ok(value) => value,
                        Err(error) => {
                            return Some(AgentEvent::message(
                                Role::Error,
                                format!("args must be JSON: {error}"),
                            ))
                        }
                    }
                };
                match skills.invoke(first, second, &args, tools) {
                    Ok(value) => format!("{}", pretty(&value)),
                    Err(error) => format!("skill failed: {error}"),
                }
            }
        }
        other => format!("unknown command `{other}`; try /help"),
    };

    Some(AgentEvent::message(Role::Assistant, body))
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
}

fn help_text(skills: &SkillHost) -> String {
    let mut text = String::from(
        "commands:\n  /help            this list\n  /skills          loaded skills and their tools\n  \
         /skill <id> <tool> [json]  run a skill tool (scripts run for real)\n  /status          \
         version, workspace, scopes, engine\n\nkeys:\n  enter send · ↑↓ scroll · tab expand trace · \
         esc discard · ctrl-c cancel · ctrl-d quit\n\nasks:\n  \"where is the sidebar link\" · \
         \"read src/app.tsx\" · \"git status\" · \"show the diff\" · \"run the tests\" · \
         \"fix the sidebar link\" · \"commit these changes\"",
    );
    let summaries = skills.summaries();
    if !summaries.is_empty() {
        text.push_str("\n\nskills:\n");
        for summary in summaries {
            text.push_str(&format!(
                "  {} — {} [{}]\n",
                summary.id,
                summary.description,
                summary.tools.join(", ")
            ));
        }
    }
    text
}

fn skills_text(skills: &SkillHost) -> String {
    let summaries: Vec<SkillSummary> = skills.summaries();
    if summaries.is_empty() {
        return "no skills loaded; pass --skills <dir>".to_owned();
    }
    let mut text = String::new();
    for summary in summaries {
        text.push_str(&format!(
            "{id} v{version}\n  {description}\n  permissions: {permissions}\n  tools: {tools}\n  \
             engine: {scripting}\n",
            id = summary.id,
            version = summary.version,
            description = summary.description,
            permissions = summary.permissions.join(", "),
            tools = summary.tools.join(", "),
            scripting = summary.scripting,
        ));
    }
    text
}

// ------------------------------------------------------------------ line mode

fn run_line_mode(worker: Worker, options: Options) -> Result<(), String> {
    let mut printer = Printer::new(options.json);
    printer.banner(&options.workspace);

    if let Some(prompt) = options.prompt {
        return run_one(&worker, &mut printer, &prompt);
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
        if matches!(text, "exit" | "quit" | "/quit") {
            let _ = worker.commands.send(Command::Quit);
            return Ok(());
        }
        run_one(&worker, &mut printer, text)?;
    }
}

fn run_one(worker: &Worker, printer: &mut Printer, text: &str) -> Result<(), String> {
    let _ = worker.commands.send(Command::Turn(text.to_owned()));
    printer.drain(&worker.events, text)
}

struct Printer {
    json: bool,
}

impl Printer {
    fn new(json: bool) -> Self {
        Self { json }
    }

    fn banner(&self, workspace: &std::path::Path) {
        if self.json {
            return;
        }
        println!("oli {VERSION} · offline · {}", workspace.display());
    }

    /// Wait for the worker to finish the turn, printing as events arrive.
    fn drain(&mut self, events: &Receiver<AgentEvent>, _text: &str) -> Result<(), String> {
        loop {
            match events.recv_timeout(Duration::from_secs(120)) {
                Ok(event) => {
                    self.print(&event);
                    if event.idle {
                        return Ok(());
                    }
                }
                Err(_) => return Err("the agent stopped responding".to_owned()),
            }
        }
    }

    fn print(&mut self, event: &AgentEvent) {
        if self.json {
            let payload = json!({
                "phase": event.phase.map(|phase| phase.label()),
                "label": event.label,
                "entry": event.entry.as_ref().map(|(role, text)| json!({
                    "role": match role {
                        Role::User => "user",
                        Role::Assistant => "assistant",
                        Role::Trace => "trace",
                        Role::Diff => "diff",
                        Role::Error => "error",
                    },
                    "text": text,
                })),
                "diff": event.diff,
                "error": event.error,
                "idle": event.idle,
            });
            println!("{payload}");
            return;
        }
        if let Some(phase) = event.phase {
            if phase.is_active() {
                let label = event.label.clone().unwrap_or_default();
                if label.is_empty() {
                    println!("  ⟡ {}", phase.label());
                } else {
                    println!("  ⟡ {} · {label}", phase.label());
                }
            }
        }
        if let Some((role, text)) = &event.entry {
            match role {
                Role::User => println!("› {text}"),
                Role::Assistant => println!("\n{text}\n"),
                Role::Trace => println!("    · {text}"),
                Role::Diff => println!("    ± {text}"),
                Role::Error => println!("    ! {text}"),
            }
        }
        if let Some(diff) = &event.diff {
            println!("    ± {diff}");
        }
        if let Some(error) = &event.error {
            println!("    ! {error}");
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
    fn publish_skills(&self, summaries: &[SkillSummary]) {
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
                BrainEvent::Notification { method, params } => {
                    bridge::forward(&reader_hub, &method, &params)
                }
                BrainEvent::Reply { id, result, error } => {
                    bridge::forward_reply(&reader_hub, id, &result, error.as_deref())
                }
                BrainEvent::ToolCall(request) => {
                    let mut supervisor = reader_supervisor.lock().expect("supervisor lock");
                    let mut tools = reader_tools.lock().expect("tools lock");
                    if let Err(message) = supervisor.answer_tool(&request, &mut tools) {
                        eprintln!("tool reply failed: {message}");
                    }
                }
                BrainEvent::Exited { code } => {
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

#[allow(dead_code)]
fn request_example() -> Outgoing {
    Outgoing::request(0, "brain.handle_turn", json!({ "text": "" }))
}
