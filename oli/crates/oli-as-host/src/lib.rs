//! Skill host: discover `skill.toml` directories, hot-reload them, expose the
//! tools they declare, and refuse to run anything a manifest did not declare.

pub mod declarative;
pub mod manifest;
pub mod vm;

use declarative::{SkillError, ToolRunner};
use manifest::{Manifest, ManifestError};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// What the UI and `skills.list` see for one skill.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SkillSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub triggers: Vec<String>,
    pub permissions: Vec<String>,
    pub tools: Vec<String>,
    pub enabled: bool,
    pub hot_reload: bool,
    pub scripting: String,
}

#[derive(Debug, Clone)]
pub struct LoadedSkill {
    pub directory: PathBuf,
    pub manifest: Manifest,
    pub loaded_at: SystemTime,
}

#[derive(Debug, Default)]
pub struct SkillHost {
    skills: BTreeMap<String, LoadedSkill>,
    pub diagnostics: Vec<String>,
    vm: Option<vm::AsVm>,
}

impl SkillHost {
    pub fn new() -> Self {
        Self { skills: BTreeMap::new(), diagnostics: Vec::new(), vm: None }
    }

    pub fn with_vm(vm: vm::AsVm) -> Self {
        Self { skills: BTreeMap::new(), diagnostics: Vec::new(), vm: Some(vm) }
    }

    fn scripting_state(&self) -> String {
        match &self.vm {
            Some(vm) => vm.state().describe(),
            None => vm::AsVmState::Unavailable {
                reason: "no AngelScript runtime configured; declarative steps only".to_owned(),
            }
            .describe(),
        }
    }

    /// Load every `<dir>/<skill>/skill.toml`. A broken manifest is a diagnostic,
    /// never a crash: one bad skill must not stop the others from loading.
    pub fn load_dir(&mut self, directory: &Path) -> usize {
        self.diagnostics.clear();
        let Ok(entries) = std::fs::read_dir(directory) else {
            self.diagnostics.push(format!("cannot read skills directory {directory:?}"));
            return 0;
        };

        for entry in entries.flatten() {
            let path = entry.path().join("skill.toml");
            if !path.is_file() {
                continue;
            }
            match Manifest::load(&path) {
                Ok(manifest) => {
                    self.skills.insert(
                        manifest.skill.id.clone(),
                        LoadedSkill {
                            directory: entry.path(),
                            manifest,
                            loaded_at: SystemTime::now(),
                        },
                    );
                }
                Err(error) => self.diagnostics.push(describe(&path, error)),
            }
        }
        self.skills.len()
    }

    /// Re-read manifests whose mtime moved forward. Returns the ids that changed.
    pub fn reload_changed(&mut self) -> Vec<String> {
        let mut changed = Vec::new();
        let snapshot: Vec<(String, LoadedSkill)> =
            self.skills.iter().map(|(id, skill)| (id.clone(), skill.clone())).collect();

        for (key, skill) in snapshot {
            if !skill.manifest.scripts.hot_reload {
                continue;
            }
            let path = skill.directory.join("skill.toml");
            let Ok(modified) = std::fs::metadata(&path).and_then(|meta| meta.modified()) else {
                continue;
            };
            if modified <= skill.loaded_at {
                continue;
            }
            match Manifest::load(&path) {
                Ok(manifest) => {
                    let new_id = manifest.skill.id.clone();
                    self.skills.remove(&key);
                    self.skills.insert(
                        new_id.clone(),
                        LoadedSkill {
                            directory: skill.directory.clone(),
                            manifest,
                            loaded_at: modified,
                        },
                    );
                    changed.push(new_id);
                }
                Err(error) => self.diagnostics.push(describe(&path, error)),
            }
        }
        changed
    }

    pub fn summaries(&self) -> Vec<SkillSummary> {
        let scripting = self.scripting_state();
        self.skills
            .values()
            .map(|skill| SkillSummary {
                id: skill.manifest.skill.id.clone(),
                name: skill.manifest.skill.name.clone(),
                version: skill.manifest.skill.version.clone(),
                description: skill.manifest.skill.description.clone(),
                triggers: skill.manifest.skill.triggers.clone(),
                permissions: skill
                    .manifest
                    .all_permissions()
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
                tools: skill.manifest.tools.iter().map(|tool| tool.name.clone()).collect(),
                enabled: true,
                hot_reload: skill.manifest.scripts.hot_reload,
                scripting: scripting.clone(),
            })
            .collect()
    }

    /// Skills whose triggers appear in `text`, in declaration order.
    pub fn matching(&self, text: &str) -> Vec<&LoadedSkill> {
        self.skills
            .values()
            .filter(|skill| skill.manifest.matches_trigger(text))
            .collect()
    }

    pub fn invoke(
        &self,
        skill_id: &str,
        tool: &str,
        args: &serde_json::Value,
        runner: &mut dyn ToolRunner,
    ) -> Result<serde_json::Value, SkillError> {
        let skill = self
            .skills
            .get(skill_id)
            .ok_or_else(|| SkillError::UnknownTool(format!("{skill_id}::{tool}")))?;
        declarative::execute(&skill.manifest, tool, args, runner)
    }
}

fn describe(path: &Path, error: ManifestError) -> String {
    format!("{}: {error}", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    struct Recorder;

    impl ToolRunner for Recorder {
        fn run(
            &mut self,
            tool: &str,
            _args: &serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            Ok(json!({ "tool": tool }))
        }
    }

    fn write_skill(root: &Path, id: &str, triggers: &str) {
        let directory = root.join(id);
        fs::create_dir_all(&directory).expect("mkdir");
        fs::write(
            directory.join("skill.toml"),
            format!(
                "[skill]\nid = \"{id}\"\nname = \"{id}\"\nversion = \"0.1.0\"\n\
                 triggers = [{triggers}]\npermissions = [\"fs:read\"]\n\n\
                 [[tools]]\nname = \"run\"\nsteps = [{{ tool = \"git_status\" }}]\n"
            ),
        )
        .expect("write");
    }

    #[test]
    fn loads_every_valid_manifest_and_reports_broken_ones() {
        let temp = tempfile::tempdir().expect("tempdir");
        write_skill(temp.path(), "alpha", "\"alpha\"");
        let broken = temp.path().join("broken");
        fs::create_dir_all(&broken).expect("mkdir");
        fs::write(broken.join("skill.toml"), "[skill]\nid = \"\"\n").expect("write");

        let mut host = SkillHost::new();
        let loaded = host.load_dir(temp.path());

        assert_eq!(loaded, 1);
        assert_eq!(host.diagnostics.len(), 1);
        assert_eq!(host.summaries()[0].id, "alpha");
    }

    #[test]
    fn matches_a_skill_by_trigger_phrase() {
        let temp = tempfile::tempdir().expect("tempdir");
        write_skill(temp.path(), "triage", "\"triage\", \"where is\"");
        let mut host = SkillHost::new();
        host.load_dir(temp.path());

        assert_eq!(host.matching("where is the sidebar link").len(), 1);
        assert!(host.matching("run the tests").is_empty());
    }

    #[test]
    fn invoke_runs_the_declared_step_chain() {
        let temp = tempfile::tempdir().expect("tempdir");
        write_skill(temp.path(), "alpha", "\"alpha\"");
        let mut host = SkillHost::new();
        host.load_dir(temp.path());

        let output = host.invoke("alpha", "run", &json!({}), &mut Recorder).expect("invoke");

        assert_eq!(output["tool"], "git_status");
    }

    #[test]
    fn invoke_rejects_a_skill_that_is_not_loaded() {
        let host = SkillHost::new();
        let mut recorder = Recorder;

        let error = host.invoke("ghost", "run", &json!({}), &mut recorder).expect_err("reject");

        assert!(matches!(error, SkillError::UnknownTool(_)));
    }

    #[test]
    fn summaries_state_that_scripting_is_not_live() {
        let temp = tempfile::tempdir().expect("tempdir");
        write_skill(temp.path(), "alpha", "\"alpha\"");
        let mut host = SkillHost::new();
        host.load_dir(temp.path());

        let summary = &host.summaries()[0];

        assert!(summary.scripting.contains("unavailable"));
        assert_eq!(summary.permissions, vec!["fs:read".to_owned()]);
        assert_eq!(summary.tools, vec!["run".to_owned()]);
    }
}
