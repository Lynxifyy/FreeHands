//! Skill manifests: the declarative half of the AngelScript skill layer.
//!
//! A skill is a directory with a `skill.toml`. The manifest is always the source
//! of truth for identity, permissions and triggers; `[scripts]` points at the
//! AngelScript entry point, and `[[tools]]` declares a deterministic step chain
//! that works with or without a VM (see `declarative`).

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

pub const KNOWN_PERMISSIONS: &[&str] = &[
    "fs:read", "fs:write", "git:read", "git:write", "shell:exec",
];

#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("cannot read {path}: {source}")]
    Io { path: PathBuf, source: std::io::Error },
    #[error("invalid toml in {path}: {source}")]
    Toml { path: PathBuf, source: toml::de::Error },
    #[error("{0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct SkillSection {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub triggers: Vec<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq, Eq)]
pub struct ScriptsSection {
    #[serde(default)]
    pub entry: Option<String>,
    #[serde(default = "default_true")]
    pub hot_reload: bool,
    #[serde(default)]
    pub hooks: Vec<String>,
}

fn default_true() -> bool {
    true
}

fn empty_table() -> toml::Value {
    toml::Value::Table(toml::map::Map::new())
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct ToolSpec {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub steps: Vec<StepSpec>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct StepSpec {
    pub tool: String,
    #[serde(default = "empty_table")]
    pub args: toml::Value,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Manifest {
    pub skill: SkillSection,
    #[serde(default)]
    pub scripts: ScriptsSection,
    #[serde(default, rename = "tools")]
    pub tools: Vec<ToolSpec>,
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Self, ManifestError> {
        let manifest: Manifest = toml::from_str(text)
            .map_err(|source| ManifestError::Toml { path: PathBuf::from("<inline>"), source })?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn load(path: &Path) -> Result<Self, ManifestError> {
        let text = std::fs::read_to_string(path)
            .map_err(|source| ManifestError::Io { path: path.to_path_buf(), source })?;
        let manifest: Manifest = toml::from_str(&text)
            .map_err(|source| ManifestError::Toml { path: path.to_path_buf(), source })?;
        manifest.validate()?;
        Ok(manifest)
    }

    fn validate(&self) -> Result<(), ManifestError> {
        if self.skill.id.trim().is_empty() {
            return Err(ManifestError::Invalid("skill.id must not be empty".into()));
        }
        if !self
            .skill
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(ManifestError::Invalid(format!(
                "skill.id `{}` may only contain letters, digits, - and _",
                self.skill.id
            )));
        }
        if self.skill.version.split('.').count() < 2 {
            return Err(ManifestError::Invalid(format!(
                "skill.version `{}` must look like MAJOR.MINOR",
                self.skill.version
            )));
        }

        let mut seen = BTreeSet::new();
        for permission in self.all_permissions() {
            if !KNOWN_PERMISSIONS.contains(&permission) {
                return Err(ManifestError::Invalid(format!(
                    "unknown permission `{permission}`; known: {}",
                    KNOWN_PERMISSIONS.join(", ")
                )));
            }
            if !seen.insert(permission.to_owned()) {
                return Err(ManifestError::Invalid(format!(
                    "permission `{permission}` is declared twice"
                )));
            }
        }

        let mut names = BTreeSet::new();
        for tool in &self.tools {
            if !names.insert(tool.name.clone()) {
                return Err(ManifestError::Invalid(format!(
                    "tool `{}` is declared twice",
                    tool.name
                )));
            }
            if tool.steps.is_empty() {
                return Err(ManifestError::Invalid(format!(
                    "tool `{}` has no steps",
                    tool.name
                )));
            }
        }

        if let Some(entry) = &self.scripts.entry {
            if !entry.ends_with(".as") {
                return Err(ManifestError::Invalid(format!(
                    "scripts.entry `{entry}` must be an .as file"
                )));
            }
        }
        Ok(())
    }

    /// Union of the skill-level and per-tool permissions, in declaration order.
    pub fn all_permissions(&self) -> Vec<&str> {
        let mut permissions: Vec<&str> = Vec::new();
        for permission in self
            .skill
            .permissions
            .iter()
            .chain(self.tools.iter().flat_map(|tool| tool.permissions.iter()))
        {
            if !permissions.contains(&permission.as_str()) {
                permissions.push(permission.as_str());
            }
        }
        permissions
    }

    pub fn tool(&self, name: &str) -> Option<&ToolSpec> {
        self.tools.iter().find(|tool| tool.name == name)
    }

    pub fn matches_trigger(&self, text: &str) -> bool {
        let lowered = text.to_lowercase();
        self.skill
            .triggers
            .iter()
            .any(|trigger| lowered.contains(&trigger.to_lowercase()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"
[skill]
id = "repo-triage"
name = "Repository triage"
version = "0.1.0"
description = "Find the file behind a phrase"
triggers = ["triage", "where is"]
permissions = ["fs:read"]

[scripts]
entry = "triage.as"

[[tools]]
name = "locate"
description = "Search then read the best hit"
steps = [
  { tool = "search_text", args = { query = "${query}" } },
]
"#;

    #[test]
    fn parses_a_valid_manifest() {
        let manifest = Manifest::parse(GOOD).expect("parse");

        assert_eq!(manifest.skill.id, "repo-triage");
        assert_eq!(manifest.all_permissions(), vec!["fs:read"]);
        assert_eq!(manifest.tools.len(), 1);
        assert!(manifest.scripts.hot_reload);
        assert!(manifest.matches_trigger("where is the sidebar link"));
    }

    #[test]
    fn rejects_an_unknown_permission() {
        let bad = GOOD.replace(r#""fs:read""#, r#""fs:read", "net:connect""#);

        let error = Manifest::parse(&bad).expect_err("must reject");

        assert!(error.to_string().contains("unknown permission `net:connect`"));
    }

    #[test]
    fn rejects_a_duplicate_tool_name() {
        let bad = GOOD.replace(
            "[[tools]]\nname = \"locate\"",
            "[[tools]]\nname = \"locate\"",
        ) + "\n[[tools]]\nname = \"locate\"\nsteps = [{ tool = \"git_status\" }]\n";

        let error = Manifest::parse(&bad).expect_err("must reject");

        assert!(error.to_string().contains("declared twice"));
    }

    #[test]
    fn rejects_a_script_entry_that_is_not_angelscript() {
        let bad = GOOD.replace("triage.as", "triage.py");

        assert!(Manifest::parse(&bad).is_err());
    }

    #[test]
    fn merges_skill_and_tool_permissions_without_duplicates() {
        let manifest = Manifest::parse(&GOOD.replace(
            "steps = [",
            "permissions = [\"git:read\", \"fs:read\"]\nsteps = [",
        ))
        .expect("parse");

        assert_eq!(manifest.all_permissions(), vec!["fs:read", "git:read"]);
    }
}
