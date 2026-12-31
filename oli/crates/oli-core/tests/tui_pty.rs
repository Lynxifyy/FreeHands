//! A real PTY smoke run of `oli --tui`.
//!
//! The binary is started on a pseudo-terminal with a known window size, driven
//! with real key presses, and the byte stream is checked for the UI's own
//! markers. This catches the failures unit tests cannot see: raw mode never
//! entered, nothing drawn, or a terminal left in the alternate screen.

use std::os::unix::io::{FromRawFd, RawFd};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const ROWS: u16 = 30;
const COLS: u16 = 100;

/// Owns the PTY pair and guarantees both descriptors are closed.
struct Pty {
    master: RawFd,
    slave: RawFd,
}

impl Pty {
    fn open() -> Option<Self> {
        let mut master: RawFd = -1;
        let mut slave: RawFd = -1;
        // SAFETY: openpty writes into the two out-parameters we pass.
        let code = unsafe {
            libc::openpty(
                &mut master,
                &mut slave,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
            )
        };
        if code != 0 {
            return None;
        }
        let size = libc::winsize {
            ws_row: ROWS,
            ws_col: COLS,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        // SAFETY: master is a valid pty descriptor and size points at a winsize.
        unsafe { libc::ioctl(master, libc::TIOCSWINSZ, &size) };
        Some(Self { master, slave })
    }

    fn write_keys(&self, keys: &[u8]) {
        // SAFETY: the master descriptor is open for the lifetime of self.
        unsafe { libc::write(self.master, keys.as_ptr().cast(), keys.len()) };
    }

    /// Read whatever has arrived within `window`, accumulating into `buffer`.
    fn drain(&self, buffer: &mut Vec<u8>, window: Duration) {
        let deadline = Instant::now() + window;
        let mut chunk = [0u8; 4096];
        while Instant::now() < deadline {
            let mut readable = libc::pollfd { fd: self.master, events: libc::POLLIN, revents: 0 };
            // SAFETY: readable points at one initialised pollfd.
            let ready = unsafe { libc::poll(&mut readable, 1, 25) };
            if ready <= 0 {
                continue;
            }
            // SAFETY: the buffer is valid for its full length.
            let read = unsafe { libc::read(self.master, chunk.as_mut_ptr().cast(), chunk.len()) };
            if read <= 0 {
                continue;
            }
            buffer.extend_from_slice(&chunk[..read as usize]);
        }
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        // SAFETY: both descriptors are owned by this struct and closed once.
        unsafe {
            libc::close(self.master);
            libc::close(self.slave);
        }
    }
}

#[test]
fn the_tui_starts_draws_and_restores_the_terminal() {
    let workspace = tempfile::tempdir().expect("tempdir");
    let binary = env!("CARGO_BIN_EXE_oli");

    let Some(pty) = Pty::open() else {
        eprintln!("openpty is unavailable here; skipping the PTY smoke run");
        return;
    };

    // SAFETY: the slave descriptor stays owned by `pty` and is duplicated into
    // the child; `from_raw_fd` takes its own copy of the same number.
    let stdin = unsafe { Stdio::from_raw_fd(libc::dup(pty.slave)) };
    let stdout = unsafe { Stdio::from_raw_fd(libc::dup(pty.slave)) };
    let stderr = unsafe { Stdio::from_raw_fd(libc::dup(pty.slave)) };

    let mut child = Command::new(binary)
        .arg("--tui")
        .arg("--workspace")
        .arg(workspace.path())
        .stdin(stdin)
        .stdout(stdout)
        .stderr(stderr)
        .env("TERM", "xterm-256color")
        .spawn()
        .expect("the oli binary must start");

    let mut output = Vec::new();
    pty.drain(&mut output, Duration::from_millis(1_800));
    let startup = String::from_utf8_lossy(&output).into_owned();

    pty.write_keys(b"/status\r");
    pty.drain(&mut output, Duration::from_millis(1_200));
    let after_status = String::from_utf8_lossy(&output).into_owned();

    pty.write_keys(&[0x04]); // ctrl-d
    pty.drain(&mut output, Duration::from_millis(1_200));

    let status = child.wait().expect("the child must exit");

    assert!(status.success(), "oli --tui exited with {status:?}");
    assert!(
        startup.contains("\u{1b}[?1049h"),
        "the alternate screen was never entered: {startup:?}"
    );
    assert!(startup.contains("Oli"), "the header never rendered: {startup:?}");
    assert!(
        startup.contains('\u{276f}'),
        "the composer prompt never rendered: {startup:?}"
    );
    assert!(
        after_status.contains("angelscript") || after_status.contains("skills"),
        "/status produced nothing: {after_status:?}"
    );
    let everything = String::from_utf8_lossy(&output).into_owned();
    assert!(
        everything.contains("\u{1b}[?1049l"),
        "the alternate screen was not restored on exit"
    );
}
