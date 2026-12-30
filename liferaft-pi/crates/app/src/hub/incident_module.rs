//! Local owner permission. Never read it from a backup, hub.json or a previous copy.
use liferaft_core::keep;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    enabled: bool,
    revision: u64,
}

// The fence holds only a revision, never permission. Advance it before
// changing the grant so a failed disable invalidates the preceding On.
fn fence(path: &Path) -> PathBuf {
    path.with_file_name("incident-fence.json")
}

fn missing(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

fn bounded(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() <= 512)
}

fn current(path: &Path) -> Option<Choice> {
    let marker = fence(path);
    for name in ["incident-module.json", "incident-fence.json"] {
        for suffix in ["new", "keep"] {
            if !missing(&path.with_file_name(format!(".{name}.{suffix}"))) {
                return None;
            }
        }
    }
    if missing(path) {
        let fresh = missing(&marker)
            && missing(&path.with_file_name(".incident-module.json.before"))
            && missing(&path.with_file_name(".incident-fence.json.before"));
        return fresh.then_some(Choice { enabled: false, revision: 0 });
    }
    if !bounded(path) || !bounded(&marker) {
        return None;
    }
    let revision = keep::load_current_json::<u64>(&marker).ok()??;
    keep::load_current_json::<Choice>(path).ok().flatten().filter(|c| c.revision > 0 && c.revision == revision)
}

pub(crate) struct Gate {
    path: PathBuf,
    choice: Mutex<Option<Choice>>,
}

pub(crate) enum Failure {
    Stale,
    Storage,
}

impl Gate {
    pub(crate) fn open(state: &Path) -> Self {
        let path = state.join("incident-module.json");
        Self { choice: Mutex::new(current(&path)), path }
    }

    // This process is the sole writer. Latch closed on an unexpected change.
    fn checked(&self) -> Option<MutexGuard<'_, Option<Choice>>> {
        let mut choice = self.choice.lock().ok()?;
        if choice.is_none() || current(&self.path) != *choice {
            *choice = None;
            return None;
        }
        Some(choice)
    }

    pub(crate) fn view(&self) -> (bool, Option<String>) {
        match self.checked().and_then(|g| *g) {
            Some(c) => (c.enabled, Some(c.revision.to_string())),
            None => (false, None),
        }
    }

    pub(crate) fn active(&self) -> Option<u64> {
        self.checked().and_then(|g| *g).filter(|c| c.enabled).map(|c| c.revision)
    }

    // Never await, render an owner page or acquire the Hub lock inside this operation.
    pub(crate) fn during<T>(&self, revision: u64, operation: impl FnOnce() -> T) -> Option<T> {
        let guard = self.checked()?;
        if *guard != Some(Choice { enabled: true, revision }) {
            return None;
        }
        Some(operation())
    }

    pub(crate) fn change(&self, expected: u64, enabled: bool) -> Result<(), Failure> {
        let mut guard = self.checked().ok_or(Failure::Storage)?;
        let old = (*guard).ok_or(Failure::Storage)?;
        if old.revision != expected || old.enabled == enabled {
            return Err(Failure::Stale);
        }
        let Some(revision) = expected.checked_add(1) else {
            *guard = None;
            return Err(Failure::Storage);
        };
        let next = Choice { enabled, revision };
        if keep::save_json(&fence(&self.path), &revision, true).is_err()
            || keep::save_json(&self.path, &next, true).is_err()
            || current(&self.path) != Some(next)
        {
            // A failed directory sync can come after rename. Try to record off,
            // but never report success or reopen this gate on an uncertain write.
            *guard = None;
            let _ = keep::save_json(&self.path, &Choice { enabled: false, revision }, true);
            return Err(Failure::Storage);
        }
        *guard = Some(next);
        Ok(())
    }
}
