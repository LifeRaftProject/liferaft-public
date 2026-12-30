//! The source choice stays on this Hub. Backups carry the manual list only.
use liferaft_core::keep;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    Manual,
    Disabled,
    External,
}

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    source: Source,
    revision: u64,
}

// The fence holds only a revision, never permission. Advance it before
// changing the source so a failed switch invalidates the old choice.
fn fence(path: &Path) -> PathBuf {
    path.with_file_name("supplies-fence.json")
}

fn missing(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

fn bounded(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() <= 512)
}

fn current(path: &Path) -> Option<Choice> {
    let marker = fence(path);
    for name in ["supplies-module.json", "supplies-fence.json"] {
        for suffix in ["new", "keep"] {
            if !missing(&path.with_file_name(format!(".{name}.{suffix}"))) {
                return None;
            }
        }
    }
    if missing(path) {
        let fresh = missing(&marker)
            && missing(&path.with_file_name(".supplies-module.json.before"))
            && missing(&path.with_file_name(".supplies-fence.json.before"));
        return fresh.then_some(Choice { source: Source::Manual, revision: 0 });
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
        let path = state.join("supplies-module.json");
        Self { choice: Mutex::new(current(&path)), path }
    }

    fn checked(&self) -> Option<MutexGuard<'_, Option<Choice>>> {
        let mut guard = self.choice.lock().ok()?;
        if guard.is_none() || current(&self.path) != *guard {
            *guard = None;
            return None;
        }
        Some(guard)
    }

    pub(crate) fn view(&self) -> (Source, Option<String>) {
        match self.checked().and_then(|g| *g) {
            Some(c) => (c.source, Some(c.revision.to_string())),
            None => (Source::Disabled, None),
        }
    }

    pub(crate) fn manual(&self) -> Option<u64> {
        self.checked().and_then(|g| *g).filter(|c| c.source == Source::Manual).map(|c| c.revision)
    }

    // Hold only across the synchronous list operation. Never render or await here.
    pub(crate) fn during<T>(&self, revision: u64, f: impl FnOnce() -> T) -> Option<T> {
        let guard = self.checked()?;
        if *guard != Some(Choice { source: Source::Manual, revision }) {
            return None;
        }
        Some(f())
    }

    pub(crate) fn change(&self, revision: u64, source: Source) -> Result<(), Failure> {
        let mut guard = self.checked().ok_or(Failure::Storage)?;
        let old = (*guard).ok_or(Failure::Storage)?;
        if old.revision != revision || old.source == source {
            return Err(Failure::Stale);
        }
        let Some(revision) = revision.checked_add(1) else {
            *guard = None;
            return Err(Failure::Storage);
        };
        let next = Choice { source, revision };
        let off = Choice { source: Source::Disabled, revision };
        if keep::save_json(&fence(&self.path), &revision, true).is_err()
            || keep::save_json(&self.path, &next, true).is_err()
            || current(&self.path) != Some(next)
        {
            *guard = None;
            let _ = keep::save_json(&self.path, &off, true);
            return Err(Failure::Storage);
        }
        *guard = Some(next);
        Ok(())
    }
}
