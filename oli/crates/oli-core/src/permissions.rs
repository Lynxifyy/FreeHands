//! Permission gate. Every tool call passes through here before anything touches
//! the disk, git or a shell. Two independent rules decide:
//!
//! 1. the tool's scope must be granted by the session profile (and, for skills,
//!    by the skill manifest), and
//! 2. file paths must resolve inside the workspace root, even through symlinks.

use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    #[serde(rename = "fs:read")]
    FsRead,
    #[serde(rename = "fs:write")]
    FsWrite,
    #[serde(rename = "git:read")]
    GitRead,
    #[serde(rename = "git:write")]
    GitWrite,
    #[serde(rename = "shell:exec")]
    ShellExec,
}

impl Scope {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "fs:read" => Some(Self::FsRead),
            "fs:write" => Some(Self::FsWrite),
            "git:read" => Some(Self::GitRead),
            "git:write" => Some(Self::GitWrite),
            "shell:exec" => Some(Self::ShellExec),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::FsRead => "fs:read",
            Self::FsWrite => "fs:write",
            Self::GitRead => "git:read",
            Self::GitWrite => "git:write",
            Self::ShellExec => "shell:exec",
        }
    }
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum Denial {
    #[error("scope `{scope}` is not granted in this session")]
    ScopeNotGranted { scope: &'static str },
    #[error("path `{0}` escapes the workspace")]
    OutsideWorkspace(String),
    #[error("path `{0}` is on the deny list")]
    DeniedPath(String),
    #[error("command `{0}` is not in the allowlist")]
    CommandNotAllowed(String),
}

#[derive(Debug, Clone)]
pub struct Policy {
    pub root: PathBuf,
    pub grants: Vec<Scope>,
    pub allowed_commands: Vec<String>,
    pub denied_paths: Vec<String>,
}

impl Policy {
    /// Read-only session: everything except writes and shell.
    pub fn readonly(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            grants: vec![Scope::FsRead, Scope::GitRead],
            allowed_commands: Vec::new(),
            denied_paths: vec![".git/objects".into(), ".env".into()],
        }
    }

    /// Interactive session: read, write, git and a small command allowlist.
    pub fn trusted(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            grants: vec![
                Scope::FsRead,
                Scope::FsWrite,
                Scope::GitRead,
                Scope::GitWrite,
                Scope::ShellExec,
            ],
            allowed_commands: vec![
                "cargo".into(),
                "npm".into(),
                "npx".into(),
                "node".into(),
                "python3".into(),
                "python".into(),
                "pytest".into(),
                "git".into(),
                "rg".into(),
            ],
            denied_paths: vec![".git/objects".into(), ".env".into()],
        }
    }

    pub fn grants(&self, scope: Scope) -> bool {
        self.grants.contains(&scope)
    }

    /// Resolve a caller-supplied path against the workspace root and prove it
    /// stays inside, rejecting `..` traversal and absolute escapes.
    pub fn resolve(&self, candidate: &str) -> Result<PathBuf, Denial> {
        let raw = Path::new(candidate);
        let relative = raw.strip_prefix("/").unwrap_or(raw);
        let joined = self.root.join(relative);
        let mut normalised = PathBuf::new();
        for component in joined.components() {
            match component {
                Component::ParentDir => {
                    if !normalised.pop() {
                        return Err(Denial::OutsideWorkspace(candidate.to_owned()));
                    }
                }
                Component::CurDir => {}
                other => normalised.push(other),
            }
        }
        if !normalised.starts_with(&self.root) {
            return Err(Denial::OutsideWorkspace(candidate.to_owned()));
        }

        let display = normalised
            .strip_prefix(&self.root)
            .unwrap_or(&normalised)
            .to_string_lossy()
            .to_string();
        for denied in &self.denied_paths {
            if display == *denied || display.starts_with(&format!("{denied}/")) {
                return Err(Denial::DeniedPath(display));
            }
        }

        // A symlink inside the workspace may point anywhere; resolve it and check
        // again so the jail cannot be escaped with a link.
        if let Ok(canonical_root) = self.root.canonicalize() {
            if let Ok(canonical) = normalised.canonicalize() {
                if !canonical.starts_with(&canonical_root) {
                    return Err(Denial::OutsideWorkspace(candidate.to_owned()));
                }
            }
        }
        Ok(normalised)
    }

    pub fn check_scope(&self, scope: Scope) -> Result<(), Denial> {
        if self.grants(scope) {
            Ok(())
        } else {
            Err(Denial::ScopeNotGranted { scope: scope.as_str() })
        }
    }

    pub fn check_command(&self, command: &str) -> Result<(), Denial> {
        let program = command.split_whitespace().next().unwrap_or_default();
        let name = Path::new(program)
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();
        if self.allowed_commands.iter().any(|allowed| allowed == &name) {
            Ok(())
        } else {
            Err(Denial::CommandNotAllowed(name))
        }
    }

    /// Add a skill's declared permissions on top of the session profile.
    pub fn with_skill_permissions(mut self, permissions: &[String]) -> Self {
        for permission in permissions {
            if let Some(scope) = Scope::parse(permission) {
                if !self.grants.contains(&scope) {
                    self.grants.push(scope);
                }
            }
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy() -> Policy {
        Policy::readonly(std::env::temp_dir().join("oli-policy-test"))
    }

    #[test]
    fn relative_paths_resolve_inside_the_workspace() {
        let policy = policy();

        let resolved = policy.resolve("src/app.tsx").expect("resolve");

        assert!(resolved.ends_with("src/app.tsx"));
        assert!(resolved.starts_with(&policy.root));
    }

    #[test]
    fn parent_traversal_is_rejected() {
        let policy = policy();

        let denial = policy.resolve("../../etc/passwd").expect_err("must deny");

        assert!(matches!(denial, Denial::OutsideWorkspace(_)));
    }

    #[test]
    fn absolute_paths_are_treated_as_workspace_relative() {
        let policy = policy();

        let resolved = policy.resolve("/src/main.rs").expect("resolve");

        assert_eq!(resolved, policy.root.join("src/main.rs"));
    }

    #[test]
    fn deny_listed_files_are_rejected() {
        let policy = policy();

        assert!(matches!(
            policy.resolve(".env").expect_err("must deny"),
            Denial::DeniedPath(_)
        ));
    }

    #[test]
    fn a_read_only_policy_refuses_writes() {
        let policy = policy();

        let denial = policy.check_scope(Scope::FsWrite).expect_err("must deny");

        assert_eq!(denial, Denial::ScopeNotGranted { scope: "fs:write" });
    }

    #[test]
    fn command_allowlist_compares_the_program_name_only() {
        let policy = Policy::trusted("/tmp/ws");

        assert!(policy.check_command("cargo test --all").is_ok());
        assert!(policy.check_command("/usr/bin/npm run lint").is_ok());
        assert!(matches!(
            policy.check_command("curl http://example.com").expect_err("deny"),
            Denial::CommandNotAllowed(_)
        ));
    }

    #[test]
    fn skill_permissions_extend_the_session_profile() {
        let policy = policy().with_skill_permissions(&["git:write".to_owned()]);

        assert!(policy.grants(Scope::GitWrite));
        assert!(!policy.grants(Scope::FsWrite));
    }
}
