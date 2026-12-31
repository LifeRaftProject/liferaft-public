//! Optional internet check. This signal never gates local resources.
use crate::hub::Hub;
use jiff::Timestamp;
use liferaft_core::keep;
use minijinja::{Value, context};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    process::Command,
    time::{sleep, timeout},
};

const FILE: &str = "connectivity.json";
const STALE: i64 = 300;
// Serialize settings and result commits within this Hub, never the network wait.
static WRITER: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Unknown,
    Online,
    Degraded,
    Offline,
    Recovering,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct State {
    enabled: bool,
    revision: u64,
    mode: Mode,
    checked: Option<i64>,
    last_online: Option<i64>,
    missed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Outcome {
    Ok,
    Partial,
    Failed,
}

impl State {
    fn current(&self, now: i64) -> Mode {
        if self.enabled && self.checked.is_some_and(|at| (0..STALE).contains(&now.saturating_sub(at))) {
            self.mode
        } else {
            Mode::Unknown
        }
    }

    fn observe(&mut self, at: i64, result: Outcome) -> bool {
        if !self.enabled || self.checked.is_some_and(|old| at <= old) {
            return false;
        }
        let previous = self.current(at);
        self.mode = match result {
            Outcome::Ok => {
                self.last_online = Some(at);
                if previous == Mode::Offline { Mode::Recovering } else { Mode::Online }
            }
            _ if matches!(previous, Mode::Offline | Mode::Recovering) => Mode::Offline,
            Outcome::Failed if previous == Mode::Degraded && self.missed => Mode::Offline,
            _ => Mode::Degraded,
        };
        self.checked = Some(at);
        self.missed = result == Outcome::Failed;
        true
    }
}

fn load(share: &Path) -> Option<State> {
    // Never recover an earlier opt-in from the backup copy.
    Some(keep::load_current_json::<State>(&share.join(FILE)).ok()?.unwrap_or_default())
}

fn utc(at: Option<i64>, now: i64) -> String {
    at.filter(|t| *t <= now).and_then(|t| Timestamp::from_second(t).ok()).map(|t| t.to_string()).unwrap_or_default()
}

pub fn view(share: &Path) -> Value {
    let now = Timestamp::now().as_second();
    let saved = load(share);
    let revision = saved.as_ref().map(|s| s.revision.to_string()).unwrap_or_default();
    let s = saved.unwrap_or_default();
    context! {
        enabled => s.enabled, mode => minijinja::value::Serde(s.current(now)), revision => revision,
        last_online => utc(s.last_online, now), checked => utc(s.checked, now),
    }
}

pub fn enable(share: &Path, revision: &str, enabled: bool) -> bool {
    let Ok(_guard) = WRITER.lock() else { return false };
    let Some(old) = load(share) else { return false };
    if revision != old.revision.to_string() {
        return false;
    }
    if old.enabled == enabled {
        return true;
    }
    let Some(revision) = old.revision.checked_add(1) else { return false };
    let next = State { enabled, revision, ..State::default() };
    keep::save_json(&share.join(FILE), &next, false).is_ok()
}

fn finish(share: &Path, revision: u64, at: i64, result: Outcome) -> bool {
    let Ok(_guard) = WRITER.lock() else { return false };
    let Some(mut s) = load(share) else { return false };
    s.revision == revision && s.observe(at, result) && keep::save_json(&share.join(FILE), &s, false).is_ok()
}

fn classify(code: Option<i32>, status: &[u8]) -> Outcome {
    match code {
        Some(0) if status == b"204" => Outcome::Ok,
        Some(6 | 7 | 28) => Outcome::Failed, // DNS, connect or timeout
        // Redirects, unexpected replies and local tool errors are inconclusive.
        _ => Outcome::Partial,
    }
}

// Serialize only the final consent check and launch with the settings writer.
fn launch<T>(share: &Path, start: impl FnOnce() -> T) -> Option<(u64, T)> {
    let _guard = WRITER.lock().ok()?;
    if liferaft_core::shelf::state_reads_restricted(share) {
        return None;
    }
    let state = load(share).filter(|s| s.enabled)?;
    Some((state.revision, start()))
}

// Honor the service's HTTPS route without passing unrelated environment or curl settings.
pub(crate) fn https_command() -> Command {
    let mut command = Command::new("/usr/bin/curl");
    command.env_clear();
    for name in ["https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
}

fn start_check() -> std::io::Result<tokio::process::Child> {
    let mut curl = https_command();
    curl.kill_on_drop(true).stdin(Stdio::null()).stderr(Stdio::null()).args([
        "--disable",
        "--silent",
        "--proto",
        "=https",
        "--max-redirs",
        "0",
        "--connect-timeout",
        "4",
        "--max-time",
        "8",
        "--max-filesize",
        "1",
        "--output",
        "/dev/null",
        "--write-out",
        "%{http_code}",
        "https://www.gstatic.com/generate_204",
    ]);
    curl.stdout(Stdio::piped()).spawn()
}

async fn check(child: std::io::Result<tokio::process::Child>) -> Outcome {
    let Ok(child) = child else { return Outcome::Partial };
    match timeout(Duration::from_secs(10), child.wait_with_output()).await {
        Ok(Ok(out)) => classify(out.status.code(), &out.stdout),
        _ => Outcome::Partial,
    }
}

pub async fn monitor(hub: Arc<Hub>) {
    let share = &hub.places.share;
    loop {
        if let Some((revision, child)) = launch(share, start_check) {
            let result = check(child).await;
            finish(share, revision, Timestamp::now().as_second(), result);
            sleep(Duration::from_secs(120)).await;
        } else {
            sleep(Duration::from_secs(5)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hysteresis_and_stale_samples() {
        let mut s = State { enabled: true, ..State::default() };
        assert_eq!(s.current(0), Mode::Unknown);
        for (at, outcome, expected) in [
            (1, Outcome::Ok, Mode::Online),
            (121, Outcome::Failed, Mode::Degraded),
            (241, Outcome::Partial, Mode::Degraded),
            (361, Outcome::Failed, Mode::Degraded),
            (481, Outcome::Failed, Mode::Offline),
            (601, Outcome::Ok, Mode::Recovering),
            (721, Outcome::Failed, Mode::Offline),
            (841, Outcome::Ok, Mode::Recovering),
            (961, Outcome::Ok, Mode::Online),
        ] {
            assert!(s.observe(at, outcome));
            assert_eq!(s.current(at), expected);
        }
        assert!(!s.observe(960, Outcome::Failed));
        assert_eq!(s.current(960), Mode::Unknown);
        assert_eq!(s.current(1261), Mode::Unknown);
        assert!(s.observe(1262, Outcome::Failed));
        assert!(s.observe(1562, Outcome::Failed));
        assert_eq!(s.mode, Mode::Degraded);
        assert_eq!(s.last_online, Some(961));
    }

    #[test]
    fn only_clean_204_confirms_online() {
        assert_eq!(classify(Some(0), b"204"), Outcome::Ok);
        assert_eq!(classify(Some(0), b"302"), Outcome::Partial);
        assert_eq!(classify(Some(0), b"200"), Outcome::Partial);
        assert_eq!(classify(Some(60), b"204"), Outcome::Partial);
        assert_eq!(classify(Some(28), b"000"), Outcome::Failed);
    }

    #[test]
    fn opt_out_and_new_consent_reject_pending_results() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        assert!(!load(p).unwrap().enabled);
        assert!(!finish(p, 0, 1, Outcome::Ok));
        assert!(enable(p, "0", true));
        let at = Timestamp::now().as_second();
        assert!(finish(p, 1, at, Outcome::Ok));
        assert_eq!(view(p).get_attr("mode").unwrap().as_str(), Some("online"));
        assert_eq!(view(p).get_attr("last_online").unwrap().as_str(), Some(utc(Some(at), at).as_str()));
        assert!(enable(p, "1", false));
        assert!(launch(p, || panic!("disabled check launched")).is_none());
        assert!(!finish(p, 1, at + 1, Outcome::Ok));
        assert!(!enable(p, "1", true));
        assert!(!load(p).unwrap().enabled);
        assert!(enable(p, "2", true));
        assert_eq!(launch(p, || 42), Some((3, 42)));
        assert!(!finish(p, 1, at + 2, Outcome::Ok));
        assert_eq!(load(p).unwrap().checked, None);
    }

    #[test]
    fn damaged_current_setting_never_revives_previous_opt_in() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        assert!(enable(p, "0", true));
        assert!(enable(p, "1", false));
        std::fs::write(p.join(FILE), b"broken").unwrap();
        assert!(load(p).is_none());
        assert!(!enable(p, "0", true));
        assert!(!finish(p, 1, 3, Outcome::Ok));
        assert!(!view(p).get_attr("enabled").unwrap().is_true());
    }
}
