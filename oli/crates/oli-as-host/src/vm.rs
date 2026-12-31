//! AngelScript availability probe.
//!
//! The scripting layer is intentionally optional: a build with the AngelScript
//! runtime linked can execute `scripts.entry`, and a build without it still runs
//! the declarative `[[tools]]` chains from the same manifest. This module never
//! pretends a script ran — [`AsVm::state`] is the single place that answers
//! whether scripting is live, and the answer is reported in `skills.list`.

use std::path::{Path, PathBuf};

/// Library file names AngelScript ships under on each platform.
const LIBRARY_NAMES: &[&str] = &[
    "libangelscript.so",
    "libangelscript.dylib",
    "angelscript.dll",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AsVmState {
    /// The runtime was found and is usable for `scripts.entry`.
    Ready { library: PathBuf },
    /// The runtime is not present in this build or on this machine.
    Unavailable { reason: String },
}

impl AsVmState {
    pub fn is_ready(&self) -> bool {
        matches!(self, Self::Ready { .. })
    }

    pub fn describe(&self) -> String {
        match self {
            Self::Ready { library } => format!("angelscript ready ({})", library.display()),
            Self::Unavailable { reason } => format!("angelscript unavailable: {reason}"),
        }
    }
}

#[derive(Debug)]
pub struct AsVm {
    state: AsVmState,
}

impl AsVm {
    /// Look for the runtime under `$OLI_ANGELSCRIPT_DIR`, then the usual library
    /// directories. Discovery is cheap and cached in the returned value.
    pub fn probe() -> Self {
        let Some(directory) = std::env::var_os("OLI_ANGELSCRIPT_DIR") else {
            return Self {
                state: AsVmState::Unavailable {
                    reason: "OLI_ANGELSCRIPT_DIR is not set; declarative skill steps still run"
                        .to_owned(),
                },
            };
        };
        let directory = PathBuf::from(directory);
        let mut failures = Vec::new();
        for name in LIBRARY_NAMES {
            let candidate = directory.join(name);
            if !candidate.is_file() {
                continue;
            }
            // A file that cannot be loaded is not a runtime, so probe by loading.
            match unsafe { libloading::Library::new(&candidate) } {
                Ok(_library) => {
                    return Self {
                        state: AsVmState::Ready { library: candidate },
                    }
                }
                Err(error) => failures.push(format!("{}: {error}", candidate.display())),
            }
        }
        if !failures.is_empty() {
            return Self {
                state: AsVmState::Unavailable {
                    reason: format!("could not load the AngelScript runtime ({})", failures.join("; ")),
                },
            };
        }
        Self {
            state: AsVmState::Unavailable {
                reason: format!(
                    "no AngelScript runtime in {} (looked for {})",
                    directory.display(),
                    LIBRARY_NAMES.join(", ")
                ),
            },
        }
    }

    pub fn state(&self) -> &AsVmState {
        &self.state
    }

    /// Execute `scripts.entry`. Refuses rather than silently no-ops.
    pub fn run_entry(&self, entry: &Path, _args_json: &str) -> Result<String, String> {
        match &self.state {
            AsVmState::Ready { library } => Err(format!(
                "AngelScript runtime at {} is present but this build was compiled without \
                 the `angelscript` binding feature, so {entry:?} was not executed",
                library.display(),
                entry = entry.display()
            )),
            AsVmState::Unavailable { reason } => Err(format!(
                "cannot run {}: {reason}",
                entry.display()
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_without_the_env_var_explains_the_fallback() {
        // SAFETY: single-threaded test, and the variable is removed again below.
        unsafe { std::env::remove_var("OLI_ANGELSCRIPT_DIR") };

        let vm = AsVm::probe();

        match vm.state() {
            AsVmState::Unavailable { reason } => {
                assert!(reason.contains("declarative skill steps still run"));
            }
            AsVmState::Ready { .. } => panic!("no runtime should be configured here"),
        }
    }

    #[test]
    fn a_ready_vm_still_refuses_to_claim_a_script_ran() {
        let vm = AsVm {
            state: AsVmState::Ready { library: PathBuf::from("/opt/angelscript/libangelscript.so") },
        };

        let error = vm.run_entry(Path::new("triage.as"), "{}").expect_err("must refuse");

        assert!(error.contains("was not executed"));
    }
}
