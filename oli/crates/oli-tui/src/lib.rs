//! The Oli terminal UI: 60 fps, braille spinner, phase strip, collapsible traces.
//!
//! Rendering is a pure function of [`AppState`], so the whole look is testable
//! against ratatui's `TestBackend` without a real terminal.

use ratatui::layout::{Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Paragraph, Wrap};
use ratatui::crossterm::event::{KeyCode, KeyModifiers};
use ratatui::Frame;

/// Braille spinner, the same frames the web UI uses.
pub const SPINNER: [&str; 10] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
pub const SPINNER_FPS: u64 = 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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
    pub fn label(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Parsing => "parsing",
            Self::Retrieving => "retrieving",
            Self::Planning => "planning",
            Self::AwaitingConfirmation => "awaiting confirmation",
            Self::Executing => "executing",
            Self::Responding => "responding",
            Self::Error => "error",
        }
    }

    pub fn is_active(self) -> bool {
        !matches!(self, Self::Idle | Self::AwaitingConfirmation | Self::Error)
    }

    /// Colour is the only cue for phase, so each one gets a distinct hue.
    pub fn colour(self) -> Color {
        match self {
            Self::Idle => Color::DarkGray,
            Self::Parsing => Color::Cyan,
            Self::Retrieving => Color::Blue,
            Self::Planning => Color::Magenta,
            Self::AwaitingConfirmation => Color::Yellow,
            Self::Executing => Color::Green,
            Self::Responding => Color::LightGreen,
            Self::Error => Color::Red,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
    Trace,
    Diff,
    Error,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub role: Role,
    pub text: String,
    pub collapsed: bool,
}

#[derive(Debug, Clone)]
pub struct AppState {
    pub phase: Phase,
    pub elapsed_ms: u64,
    pub entries: Vec<Entry>,
    pub input: String,
    pub connected: bool,
    pub skills: Vec<String>,
    pub spinner_tick: u64,
    /// Rows scrolled up from the newest line; `0` follows the tail.
    pub scroll: u16,
    /// How far the transcript can scroll; set while drawing, when the wrapped
    /// row count and the viewport height are both known.
    pub max_scroll: u16,
    pub status: Option<String>,
    pub title: String,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            phase: Phase::Idle,
            elapsed_ms: 0,
            entries: Vec::new(),
            input: String::new(),
            connected: true,
            skills: Vec::new(),
            spinner_tick: 0,
            scroll: 0,
            max_scroll: 0,
            status: None,
            title: "oli".to_owned(),
        }
    }
}

impl AppState {
    pub fn push(&mut self, role: Role, text: impl Into<String>) {
        self.entries.push(Entry { role, text: text.into(), collapsed: role == Role::Trace });
    }

    pub fn set_phase(&mut self, phase: Phase) {
        if phase != self.phase {
            self.phase = phase;
            if phase == Phase::Idle {
                self.elapsed_ms = 0;
            }
        }
    }

    /// Advance the animation clock. Called once per rendered frame.
    pub fn tick(&mut self, delta_ms: u64) {
        self.spinner_tick = self.spinner_tick.wrapping_add(1);
        if self.phase.is_active() {
            self.elapsed_ms = self.elapsed_ms.saturating_add(delta_ms);
        }
    }

    pub fn spinner(&self) -> &'static str {
        spinner_frame(self.spinner_tick)
    }

    pub fn toggle_last_trace(&mut self) {
        if let Some(entry) = self.entries.iter_mut().rev().find(|entry| entry.role == Role::Trace) {
            entry.collapsed = !entry.collapsed;
        }
    }

    /// Number of rendered lines, used to clamp scrolling.
    pub fn line_count(&self) -> u16 {
        let mut lines = 0u16;
        for entry in &self.entries {
            let count = if entry.collapsed {
                1
            } else {
                entry.text.lines().count().max(1) as u16
            };
            lines = lines.saturating_add(count);
        }
        lines.max(1)
    }

    pub fn scroll_by(&mut self, delta: i32) {
        // Positive `delta` moves down the transcript, which is fewer rows above
        // the tail.
        let target = self.scroll as i32 - delta;
        self.scroll = target.clamp(0, self.max_scroll as i32) as u16;
    }

    /// Rows to skip from the top so the tail (plus `scroll` rows above it) fits.
    pub fn offset(&self, total: u16, viewport: u16) -> u16 {
        transcript_offset(total, viewport, self.scroll)
    }

    pub fn elapsed_label(&self) -> String {
        if self.elapsed_ms < 1000 {
            format!("{}ms", self.elapsed_ms)
        } else {
            format!("{}.{:02}s", self.elapsed_ms / 1000, (self.elapsed_ms % 1000) / 10)
        }
    }
}

pub fn spinner_frame(tick: u64) -> &'static str {
    let steps_per_frame = (60 / SPINNER_FPS).max(1);
    SPINNER[((tick / steps_per_frame) % SPINNER.len() as u64) as usize]
}

/// Draw the whole screen. `tick` drives the spinner so the caller owns the clock.
pub fn draw(frame: &mut Frame, state: &mut AppState) {
    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(1),
            Constraint::Min(3),
            Constraint::Length(3),
        ])
        .split(frame.area());

    draw_header(frame, chunks[0], state);
    draw_transcript(frame, chunks[1], state);
    draw_composer(frame, chunks[2], state);
}

fn draw_header(frame: &mut Frame, area: Rect, state: &AppState) {
    let dot = if state.connected { "●" } else { "○" };
    let spinner = if state.phase.is_active() { state.spinner() } else { "·" };
    let mut spans = vec![
        Span::styled(
            format!(" {} ", state.title),
            Style::default().fg(Color::Black).bg(Color::Green).add_modifier(Modifier::BOLD),
        ),
        Span::raw(" "),
        Span::styled(format!("{spinner} "), Style::default().fg(state.phase.colour())),
        Span::styled(state.phase.label(), Style::default().fg(state.phase.colour()).add_modifier(Modifier::BOLD)),
    ];
    if state.phase.is_active() {
        spans.push(Span::styled(
            format!("  {}", state.elapsed_label()),
            Style::default().fg(Color::DarkGray),
        ));
    }
    spans.push(Span::styled(
        format!("  {dot} local"),
        Style::default().fg(if state.connected { Color::Green } else { Color::Red }),
    ));
    if !state.skills.is_empty() {
        spans.push(Span::styled(
            format!("  {} skill(s)", state.skills.len()),
            Style::default().fg(Color::DarkGray),
        ));
    }
    if let Some(status) = &state.status {
        spans.push(Span::styled(
            format!("  {status}"),
            Style::default().fg(Color::DarkGray).add_modifier(Modifier::ITALIC),
        ));
    }
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draw_transcript(frame: &mut Frame, area: Rect, state: &mut AppState) {
    let mut lines: Vec<Line> = Vec::new();
    for entry in &state.entries {
        let (prefix, colour) = match entry.role {
            Role::User => ("› ", Color::Cyan),
            Role::Assistant => ("oli ", Color::Green),
            Role::Trace => ("· ", Color::DarkGray),
            Role::Diff => ("± ", Color::Yellow),
            Role::Error => ("! ", Color::Red),
        };
        if entry.collapsed {
            let first = entry.text.lines().next().unwrap_or_default();
            lines.push(Line::from(vec![
                Span::styled(prefix, Style::default().fg(colour)),
                Span::styled(
                    format!("{first} … (tab to expand)"),
                    Style::default().fg(Color::DarkGray),
                ),
            ]));
            continue;
        }
        for (index, line) in entry.text.lines().enumerate() {
            let lead = if index == 0 { prefix } else { "  " };
            lines.push(Line::from(vec![
                Span::styled(lead, Style::default().fg(colour)),
                Span::raw(line.to_owned()),
            ]));
        }
    }
    if state.entries.is_empty() {
        lines.push(Line::from(Span::styled(
            "Ask for a file, a symbol, a diff, a test run or a patch.",
            Style::default().fg(Color::DarkGray),
        )));
    }

    let width = area.width.max(1) as usize;
    let total: usize = lines.iter().map(|line| wrapped_rows(line, width)).sum();
    let viewport = area.height.saturating_sub(1) as usize;
    let total = total.min(u16::MAX as usize) as u16;
    state.max_scroll = total.saturating_sub(viewport.min(u16::MAX as usize) as u16);
    state.scroll = state.scroll.min(state.max_scroll);
    let offset = state.offset(total, viewport as u16);

    frame.render_widget(
        Paragraph::new(lines)
            .block(Block::default().borders(Borders::TOP).border_style(Style::default().fg(Color::DarkGray)))
            .wrap(Wrap { trim: false })
            .scroll((offset, 0)),
        area,
    );
}

/// Rows a wrapped paragraph spends on one line.
fn wrapped_rows(line: &Line, width: usize) -> usize {
    let len: usize = line.spans.iter().map(|span| span.content.chars().count()).sum();
    if len == 0 {
        return 1;
    }
    (len + width - 1) / width
}

/// Rows to skip from the top so the newest content is on screen.
pub fn transcript_offset(total: u16, viewport: u16, scroll: u16) -> u16 {
    total.saturating_sub(viewport.saturating_add(scroll))
}

fn draw_composer(frame: &mut Frame, area: Rect, state: &AppState) {
    let hint = if state.phase == Phase::AwaitingConfirmation {
        " ⏎ apply · esc discard"
    } else if state.scroll > 0 {
        " ⏎ send · ↑↓ scroll · end to follow"
    } else {
        " ⏎ send · /help · ↑↓ scroll"
    };
    let prompt = Line::from(vec![
        Span::styled("❯ ", Style::default().fg(Color::Green).add_modifier(Modifier::BOLD)),
        Span::raw(state.input.clone()),
        Span::styled(hint, Style::default().fg(Color::DarkGray)),
    ]);
    frame.render_widget(
        Paragraph::new(prompt).block(
            Block::default()
                .borders(Borders::TOP)
                .border_style(Style::default().fg(Color::DarkGray)),
        ),
        area,
    );
}


/// What a key press asks the event loop to do. Pure, so the bindings are testable
/// without a terminal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyAction {
    None,
    Submit(String),
    Approve,
    Discard,
    Cancel,
    ToggleTrace,
    Scroll(i32),
    Quit,
}

/// Turn one key into an action and update the composer or scroll offset.
pub fn apply_key(state: &mut AppState, code: KeyCode, modifiers: KeyModifiers) -> KeyAction {
    match code {
        KeyCode::Char('c') if modifiers.contains(KeyModifiers::CONTROL) => KeyAction::Cancel,
        KeyCode::Char('d') if modifiers.contains(KeyModifiers::CONTROL) => KeyAction::Quit,
        KeyCode::Esc => {
            if state.phase == Phase::AwaitingConfirmation {
                KeyAction::Discard
            } else {
                KeyAction::Cancel
            }
        }
        KeyCode::Char('q') if modifiers.contains(KeyModifiers::CONTROL) => KeyAction::Quit,
        KeyCode::Tab => KeyAction::ToggleTrace,
        KeyCode::Enter => {
            let text = state.input.trim().to_owned();
            state.input.clear();
            if state.phase == Phase::AwaitingConfirmation {
                // The prompt is inline: a bare Enter applies the pending change,
                // and typing the answer works too for people who expect to.
                match text.as_str() {
                    "" | "yes" | "y" | "apply" => KeyAction::Approve,
                    "no" | "n" | "discard" => KeyAction::Discard,
                    _ => KeyAction::Submit(text),
                }
            } else if text.is_empty() {
                KeyAction::None
            } else {
                KeyAction::Submit(text)
            }
        }
        KeyCode::Backspace => {
            state.input.pop();
            KeyAction::None
        }
        KeyCode::Up => KeyAction::Scroll(-1),
        KeyCode::Down => KeyAction::Scroll(1),
        KeyCode::PageUp => KeyAction::Scroll(-10),
        KeyCode::PageDown => KeyAction::Scroll(10),
        KeyCode::Home => {
            state.scroll = state.max_scroll;
            KeyAction::None
        }
        KeyCode::End => {
            state.scroll = 0;
            KeyAction::None
        }
        KeyCode::Char(character) if !modifiers.contains(KeyModifiers::CONTROL) => {
            state.input.push(character);
            KeyAction::None
        }
        _ => KeyAction::None,
    }
}

/// One update from the agent, already flattened for display.
#[derive(Debug, Clone, PartialEq)]
pub struct AgentEvent {
    pub phase: Option<Phase>,
    pub label: Option<String>,
    pub entry: Option<(Role, String)>,
    pub diff: Option<String>,
    pub error: Option<String>,
    pub idle: bool,
}

impl Default for AgentEvent {
    fn default() -> Self {
        Self { phase: None, label: None, entry: None, diff: None, error: None, idle: false }
    }
}

impl AgentEvent {
    pub fn phase(phase: Phase, label: impl Into<String>) -> Self {
        Self { phase: Some(phase), label: Some(label.into()), ..Self::default() }
    }

    pub fn message(role: Role, text: impl Into<String>) -> Self {
        Self { entry: Some((role, text.into())), ..Self::default() }
    }

    pub fn idle() -> Self {
        Self { idle: true, phase: Some(Phase::Idle), ..Self::default() }
    }
}

/// The agent behind the UI. Implemented in `oli-core` over the supervisor, and by
/// a scripted double in tests.
pub trait TuiAgent {
    fn submit(&mut self, text: &str);
    fn approve(&mut self);
    fn discard(&mut self);
    fn cancel(&mut self);
    fn poll(&mut self) -> Vec<AgentEvent>;
}

/// Fold an agent event into the visible state.
pub fn apply_event(state: &mut AppState, event: AgentEvent) {
    if let Some(phase) = event.phase {
        state.set_phase(phase);
    }
    if let Some(label) = event.label {
        if !label.is_empty() {
            state.status = Some(label);
        }
    }
    if let Some((role, text)) = event.entry {
        state.push(role, text);
        state.scroll = 0;
    }
    if let Some(diff) = event.diff {
        state.push(Role::Diff, diff);
        state.scroll = 0;
    }
    if let Some(message) = event.error {
        state.push(Role::Error, message);
        state.scroll = 0;
    }
    if event.idle {
        state.status = None;
    }
}

/// Restores the terminal even when the loop unwinds through a panic.
struct TerminalGuard;

impl TerminalGuard {
    fn enter() -> std::io::Result<Self> {
        crossterm::terminal::enable_raw_mode()?;
        crossterm::execute!(
            std::io::stdout(),
            crossterm::terminal::EnterAlternateScreen,
            crossterm::cursor::Hide
        )?;
        Ok(Self)
    }

    fn leave(&mut self) {
        let _ = crossterm::execute!(
            std::io::stdout(),
            crossterm::cursor::Show,
            crossterm::terminal::LeaveAlternateScreen
        );
        let _ = crossterm::terminal::disable_raw_mode();
    }
}

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        self.leave();
    }
}

/// Run the interactive UI until the user quits.
pub fn run_tui(agent: &mut dyn TuiAgent, title: &str) -> std::io::Result<()> {
    use crossterm::event::{self, Event};
    use ratatui::backend::CrosstermBackend;
    use ratatui::Terminal;
    use std::time::{Duration, Instant};

    // A panic in the agent must not leave the terminal in raw mode.
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let mut guard = TerminalGuard;
        guard.leave();
        previous_hook(info);
    }));

    let mut guard = TerminalGuard::enter()?;
    let backend = CrosstermBackend::new(std::io::stdout());
    let mut terminal = Terminal::new(backend)?;
    let mut state = AppState::default();
    state.title = title.to_owned();
    state.push(Role::Assistant, "Ready. Type a request, or /help for commands.");

    let frame_time = Duration::from_millis(16);
    let mut last_frame = Instant::now();

    loop {
        let delta = last_frame.elapsed().as_millis() as u64;
        last_frame = Instant::now();
        state.tick(delta);

        for event in agent.poll() {
            apply_event(&mut state, event);
        }

        terminal.draw(|frame| draw(frame, &mut state))?;

        let deadline = Instant::now() + frame_time;
        while Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if !event::poll(remaining)? {
                break;
            }
            match event::read()? {
                Event::Key(key) => {
                    if key.kind == crossterm::event::KeyEventKind::Release {
                        continue;
                    }
                    match apply_key(&mut state, key.code, key.modifiers) {
                        KeyAction::Quit => {
                            guard.leave();
                            return Ok(());
                        }
                        KeyAction::Submit(text) => {
                            state.push(Role::User, text.clone());
                            state.scroll = 0;
                            agent.submit(&text);
                        }
                        KeyAction::Approve => agent.approve(),
                        KeyAction::Discard => agent.discard(),
                        KeyAction::Cancel => {
                            agent.cancel();
                            state.set_phase(Phase::Idle);
                        }
                        KeyAction::ToggleTrace => state.toggle_last_trace(),
                        KeyAction::Scroll(delta) => state.scroll_by(delta),
                        KeyAction::None => {}
                    }
                }
                Event::Resize(_, _) => {}
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::backend::TestBackend;
    use ratatui::Terminal;

    fn render(state: &mut AppState) -> String {
        let backend = TestBackend::new(80, 20);
        let mut terminal = Terminal::new(backend).expect("terminal");
        terminal.draw(|frame| draw(frame, state)).expect("draw");
        let buffer = terminal.backend().buffer().clone();
        let mut out = String::new();
        for y in 0..buffer.area.height {
            for x in 0..buffer.area.width {
                out.push_str(buffer[(x, y)].symbol());
            }
            out.push('\n');
        }
        out
    }

    #[test]
    fn spinner_advances_on_the_animation_clock() {
        let first = spinner_frame(0);
        let second = spinner_frame(5);

        assert_eq!(first, SPINNER[0]);
        assert_eq!(second, SPINNER[1]);
        assert_eq!(spinner_frame(5 * SPINNER.len() as u64), SPINNER[0]);
    }

    #[test]
    fn only_in_flight_phases_animate() {
        assert!(Phase::Executing.is_active());
        assert!(!Phase::AwaitingConfirmation.is_active());
        assert!(!Phase::Idle.is_active());
    }

    #[test]
    fn each_phase_has_its_own_colour() {
        let colours: Vec<Color> = [
            Phase::Idle,
            Phase::Parsing,
            Phase::Retrieving,
            Phase::Planning,
            Phase::AwaitingConfirmation,
            Phase::Executing,
            Phase::Responding,
            Phase::Error,
        ]
        .iter()
        .map(|phase| phase.colour())
        .collect();

        let unique: std::collections::HashSet<_> = colours.iter().collect();
        assert_eq!(unique.len(), colours.len());
    }

    #[test]
    fn header_shows_phase_and_elapsed_time_while_working() {
        let mut state = AppState::default();
        state.set_phase(Phase::Executing);
        state.tick(1420);

        let screen = render(&mut state);

        assert!(screen.contains("executing"));
        assert!(screen.contains("1.42s"));
        assert!(screen.contains(spinner_frame(state.spinner_tick)));
    }

    #[test]
    fn idle_header_has_no_timer() {
        let mut state = AppState::default();

        let screen = render(&mut state);

        assert!(screen.contains("idle"));
        assert!(!screen.contains("ms"));
    }

    #[test]
    fn traces_collapse_to_one_line_until_expanded() {
        let mut state = AppState::default();
        state.push(Role::Trace, "search_text\nmatched 3 files\n12ms");

        let collapsed = render(&mut state);
        assert!(collapsed.contains("tab to expand"));
        assert!(!collapsed.contains("matched 3 files"));

        state.toggle_last_trace();

        let expanded = render(&mut state);
        assert!(expanded.contains("matched 3 files"));
    }


    #[test]
    fn typing_builds_the_composer_and_enter_submits() {
        let mut state = AppState::default();

        for character in "read src/app.tsx".chars() {
            let action = apply_key(&mut state, KeyCode::Char(character), KeyModifiers::NONE);
            assert_eq!(action, KeyAction::None);
        }
        assert_eq!(state.input, "read src/app.tsx");

        let action = apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE);

        assert_eq!(action, KeyAction::Submit("read src/app.tsx".to_owned()));
        assert!(state.input.is_empty());
    }

    #[test]
    fn enter_on_an_empty_composer_does_nothing() {
        let mut state = AppState::default();

        assert_eq!(apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE), KeyAction::None);
    }

    #[test]
    fn a_bare_enter_applies_the_pending_change() {
        let mut state = AppState::default();
        state.set_phase(Phase::AwaitingConfirmation);

        assert_eq!(apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE), KeyAction::Approve);
    }

    #[test]
    fn yes_and_no_are_approval_keys_only_while_waiting() {
        let mut state = AppState::default();
        state.input = "yes".to_owned();
        assert_eq!(
            apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE),
            KeyAction::Submit("yes".to_owned())
        );

        state.set_phase(Phase::AwaitingConfirmation);
        state.input = "yes".to_owned();
        assert_eq!(apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE), KeyAction::Approve);

        state.input = "no".to_owned();
        assert_eq!(apply_key(&mut state, KeyCode::Enter, KeyModifiers::NONE), KeyAction::Discard);
    }

    #[test]
    fn escape_discards_a_pending_patch_instead_of_cancelling() {
        let mut state = AppState::default();
        state.set_phase(Phase::AwaitingConfirmation);

        assert_eq!(apply_key(&mut state, KeyCode::Esc, KeyModifiers::NONE), KeyAction::Discard);

        state.set_phase(Phase::Executing);
        assert_eq!(apply_key(&mut state, KeyCode::Esc, KeyModifiers::NONE), KeyAction::Cancel);
    }

    #[test]
    fn control_keys_quit_and_cancel() {
        let mut state = AppState::default();

        assert_eq!(
            apply_key(&mut state, KeyCode::Char('d'), KeyModifiers::CONTROL),
            KeyAction::Quit
        );
        assert_eq!(
            apply_key(&mut state, KeyCode::Char('c'), KeyModifiers::CONTROL),
            KeyAction::Cancel
        );
    }

    #[test]
    fn scrolling_clamps_to_the_transcript() {
        let mut state = AppState::default();
        state.push(Role::Assistant, "one\ntwo\nthree\nfour\nfive");
        state.max_scroll = 4;

        state.scroll_by(-3);
        assert_eq!(state.scroll, 3);

        state.scroll_by(-99);
        assert_eq!(state.scroll, 4);

        state.scroll_by(99);
        assert_eq!(state.scroll, 0);
    }

    #[test]
    fn the_offset_shows_the_tail_until_the_reader_scrolls_up() {
        assert_eq!(transcript_offset(40, 10, 0), 30);
        assert_eq!(transcript_offset(40, 10, 5), 25);
        assert_eq!(transcript_offset(6, 10, 0), 0);
    }

    #[test]
    fn a_long_answer_is_visible_without_scrolling() {
        let mut state = AppState::default();
        let answer = (1..=30).map(|line| format!("line {line}")).collect::<Vec<_>>().join("\n");
        state.push(Role::Assistant, answer);

        let screen = render(&mut state);

        assert!(screen.contains("line 30"), "the newest line must be on screen:\n{screen}");
        assert!(!screen.contains("line 1\n"), "the oldest line must be scrolled off:\n{screen}");
    }

    #[test]
    fn agent_events_land_in_the_transcript_and_reset_the_status() {
        let mut state = AppState::default();

        apply_event(&mut state, AgentEvent::phase(Phase::Executing, "Running tools"));
        assert_eq!(state.phase, Phase::Executing);
        assert_eq!(state.status.as_deref(), Some("Running tools"));

        apply_event(&mut state, AgentEvent::message(Role::Assistant, "done"));
        assert_eq!(state.entries.last().unwrap().text, "done");

        apply_event(&mut state, AgentEvent::idle());
        assert_eq!(state.phase, Phase::Idle);
        assert!(state.status.is_none());
    }

    #[test]
    fn a_scripted_agent_drives_the_state_machine_end_to_end() {
        struct Scripted {
            submitted: Vec<String>,
        }
        impl TuiAgent for Scripted {
            fn submit(&mut self, text: &str) {
                self.submitted.push(text.to_owned());
            }
            fn approve(&mut self) {}
            fn discard(&mut self) {}
            fn cancel(&mut self) {}
            fn poll(&mut self) -> Vec<AgentEvent> {
                vec![
                    AgentEvent::phase(Phase::Parsing, "Classifying"),
                    AgentEvent::message(Role::Assistant, "answered"),
                    AgentEvent::idle(),
                ]
            }
        }
        let mut agent = Scripted { submitted: Vec::new() };
        let mut state = AppState::default();

        agent.submit("where is the rail link");
        for event in agent.poll() {
            apply_event(&mut state, event);
        }

        assert_eq!(agent.submitted, vec!["where is the rail link".to_owned()]);
        assert_eq!(state.entries.last().unwrap().text, "answered");
        assert_eq!(state.phase, Phase::Idle);
    }

    #[test]
    fn transcript_shows_a_prompt_when_empty() {
        let screen = render(&mut AppState::default());

        assert!(screen.contains("Ask for a file"));
        assert!(screen.contains("❯"));
    }

    #[test]
    fn elapsed_label_switches_units_at_one_second() {
        let mut state = AppState::default();
        state.set_phase(Phase::Executing);

        state.tick(820);
        assert_eq!(state.elapsed_label(), "820ms");

        state.tick(600);
        assert_eq!(state.elapsed_label(), "1.42s");
    }
}
