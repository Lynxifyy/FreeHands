//! The Oli terminal UI: 60 fps, braille spinner, phase strip, collapsible traces.
//!
//! Rendering is a pure function of [`AppState`], so the whole look is testable
//! against ratatui's `TestBackend` without a real terminal.

use ratatui::layout::{Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Paragraph, Wrap};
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
pub fn draw(frame: &mut Frame, state: &AppState) {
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
        Span::styled(" Oli ", Style::default().fg(Color::Black).bg(Color::Green).add_modifier(Modifier::BOLD)),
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
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draw_transcript(frame: &mut Frame, area: Rect, state: &AppState) {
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

    frame.render_widget(
        Paragraph::new(lines)
            .block(Block::default().borders(Borders::TOP).border_style(Style::default().fg(Color::DarkGray)))
            .wrap(Wrap { trim: false }),
        area,
    );
}

fn draw_composer(frame: &mut Frame, area: Rect, state: &AppState) {
    let hint = if state.phase == Phase::AwaitingConfirmation {
        " apply / discard"
    } else {
        " ⏎ send · /help"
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

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::backend::TestBackend;
    use ratatui::Terminal;

    fn render(state: &AppState) -> String {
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

        let screen = render(&state);

        assert!(screen.contains("executing"));
        assert!(screen.contains("1.42s"));
        assert!(screen.contains(spinner_frame(state.spinner_tick)));
    }

    #[test]
    fn idle_header_has_no_timer() {
        let state = AppState::default();

        let screen = render(&state);

        assert!(screen.contains("idle"));
        assert!(!screen.contains("ms"));
    }

    #[test]
    fn traces_collapse_to_one_line_until_expanded() {
        let mut state = AppState::default();
        state.push(Role::Trace, "search_text\nmatched 3 files\n12ms");

        let collapsed = render(&state);
        assert!(collapsed.contains("tab to expand"));
        assert!(!collapsed.contains("matched 3 files"));

        state.toggle_last_trace();

        let expanded = render(&state);
        assert!(expanded.contains("matched 3 files"));
    }

    #[test]
    fn transcript_shows_a_prompt_when_empty() {
        let screen = render(&AppState::default());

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
