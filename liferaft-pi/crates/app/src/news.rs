//! Optional public headlines. Independent settings, checks and snapshots per source.
mod nasa;
mod quakes;

use crate::hub::Hub;
use jiff::Timestamp;
use liferaft_core::{keep, shelf::state_reads_restricted};
use minijinja::{Value, context};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::AsyncReadExt,
    process::Child,
    time::{sleep, timeout},
};

static WRITER: Mutex<()> = Mutex::new(());
const HOUR: i64 = 3600;
const LIMIT: u64 = 1024 * 1024;

#[derive(Clone, Copy)]
pub(crate) enum Feed {
    Nasa,
    Quakes,
}
const FEEDS: [Feed; 2] = [Feed::Nasa, Feed::Quakes];

impl Feed {
    fn code(self) -> &'static str {
        match self {
            Self::Nasa => "nasa",
            Self::Quakes => "quakes",
        }
    }
    fn url(self) -> &'static str {
        match self {
            Self::Nasa => {
                "https://www.nasa.gov/wp-json/wp/v2/press-release?per_page=3&_fields=id,date_gmt,modified_gmt,title,link"
            }
            Self::Quakes => "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",
        }
    }
    fn load(self, dir: &Path) -> Option<State> {
        Some(keep::load_current_json(&dir.join(format!("news-{}.json", self.code()))).ok()?.unwrap_or_default())
    }
    fn save(self, dir: &Path, state: &State) -> bool {
        keep::save_json(&dir.join(format!("news-{}.json", self.code())), state, false).is_ok()
    }
}

#[derive(Serialize, Deserialize)]
struct Item {
    title: String,
    published: i64,
}
#[derive(Serialize, Deserialize)]
struct Snapshot {
    generated_ms: i64,
    items: Vec<Item>,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    revision: u64,
    enabled: bool,
    attempted: Option<i64>,
    checked: Option<i64>,
    snapshot: Option<Snapshot>,
}

pub fn enable(dir: &Path, code: &str, revision: &str, enabled: bool) -> bool {
    let Some(feed) = FEEDS.into_iter().find(|f| f.code() == code) else { return false };
    let Ok(_guard) = WRITER.lock() else { return false };
    if enabled && state_reads_restricted(dir) {
        return false;
    }
    let Some(old) = feed.load(dir) else { return false };
    if old.revision.to_string() != revision {
        return false;
    }
    if old.enabled == enabled {
        return true;
    }
    let Some(revision) = old.revision.checked_add(1) else { return false };
    feed.save(dir, &State { enabled, revision, ..old })
}

fn utc(at: Option<i64>) -> String {
    at.and_then(|n| Timestamp::from_second(n).ok()).map(|t| t.to_string()).unwrap_or_default()
}

pub fn view(dir: &Path, guest: bool) -> Vec<Value> {
    if guest && state_reads_restricted(dir) {
        return vec![];
    }
    let now = Timestamp::now().as_second();
    let mut result = vec![];
    for feed in FEEDS {
        let saved = feed.load(dir);
        let revision = saved.as_ref().map(|s| s.revision.to_string()).unwrap_or_default();
        let s = saved.unwrap_or_default();
        if guest && (!s.enabled || s.snapshot.is_none()) {
            continue;
        }
        let rows: Vec<_> = s
            .snapshot
            .iter()
            .flat_map(|snap| &snap.items)
            .map(|i| context! {title=>&i.title,published=>utc(Some(i.published))})
            .collect();
        let clock_problem = s.attempted.is_some_and(|at| at > now);
        let generated = utc(s.snapshot.as_ref().map(|snap| snap.generated_ms / 1000));
        let stale = clock_problem || s.checked.is_some_and(|at| !(0..2 * HOUR).contains(&now.saturating_sub(at)));
        result.push(context! {code=>feed.code(),revision,enabled=>s.enabled,attempted=>utc(s.attempted),
        checked=>utc(s.checked),failed=>s.attempted!=s.checked,stale,rows,generated,clock_problem});
    }
    if guest && state_reads_restricted(dir) {
        return vec![];
    }
    result
}

// Hold the settings lock across consent check and spawn only, never over a network wait.
fn launch<T>(dir: &Path, feed: Feed, now: i64, start: impl FnOnce() -> T) -> Option<(u64, T)> {
    let _guard = WRITER.lock().ok()?;
    if state_reads_restricted(dir) {
        return None;
    }
    let state = feed.load(dir)?;
    if !state.enabled || state.attempted.is_some_and(|at| now.saturating_sub(at) < HOUR) {
        return None;
    }
    Some((state.revision, start()))
}

pub(crate) fn finish(dir: &Path, feed: Feed, revision: u64, now: i64, bytes: Option<&[u8]>) -> bool {
    let snapshot = bytes.filter(|b| b.len() as u64 <= LIMIT).and_then(|body| match feed {
        Feed::Nasa => nasa::parse(body, now),
        Feed::Quakes => quakes::parse(body, now),
    });
    let Ok(_guard) = WRITER.lock() else { return false };
    if state_reads_restricted(dir) {
        return false;
    }
    let Some(mut state) = feed.load(dir) else { return false };
    if !state.enabled || state.revision != revision || state.attempted.is_some_and(|at| at >= now) {
        return false;
    }
    state.attempted = Some(now);
    if let Some(next) =
        snapshot.filter(|n| state.snapshot.as_ref().is_none_or(|prev| prev.generated_ms <= n.generated_ms))
    {
        state.snapshot = Some(next);
        state.checked = Some(now);
    }
    feed.save(dir, &state)
}

fn start(feed: Feed) -> std::io::Result<Child> {
    crate::connectivity::https_command()
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .args([
            "--disable",
            "--silent",
            "--fail",
            "--proto",
            "=https",
            "--max-redirs",
            "0",
            "--connect-timeout",
            "5",
            "--max-time",
            "15",
            "--max-filesize",
            &LIMIT.to_string(),
            "--write-out",
            "%{http_code}",
            feed.url(),
        ])
        .spawn()
}

async fn read(mut child: Child) -> Option<Vec<u8>> {
    let mut bytes = vec![];
    child.stdout.take()?.take(LIMIT + 4).read_to_end(&mut bytes).await.ok()?;
    if bytes.len() as u64 > LIMIT + 3 {
        return None;
    }
    response(bytes, child.wait().await.ok()?.success())
}

fn response(mut bytes: Vec<u8>, ok: bool) -> Option<Vec<u8>> {
    if bytes.len() as u64 > LIMIT + 3 || !ok || !bytes.ends_with(b"200") {
        return None;
    }
    bytes.truncate(bytes.len() - 3);
    Some(bytes)
}

pub async fn monitor(hub: Arc<Hub>) {
    let dir = &hub.places.share;
    let mut next: [Option<tokio::time::Instant>; 2] = [None; 2];
    loop {
        for (slot, feed) in next.iter_mut().zip(FEEDS) {
            let now = Timestamp::now().as_second();
            // Even a failed disk write must not cause a tight network retry loop.
            if slot.is_some_and(|t| t.elapsed() < Duration::from_secs(3600)) {
                continue;
            }
            let Some((revision, child)) = launch(dir, feed, now, || start(feed)) else { continue };
            *slot = Some(tokio::time::Instant::now());
            let body = match child {
                Ok(c) => timeout(Duration::from_secs(18), read(c)).await.ok().flatten(),
                Err(_) => None,
            };
            finish(dir, feed, revision, Timestamp::now().as_second(), body.as_deref());
        }
        sleep(Duration::from_secs(20)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_success_requires_complete_bounded_transfer() {
        assert_eq!(response(b"[]200".to_vec(), true).unwrap(), b"[]");
        for (bytes, ok) in
            [(b"[]200".to_vec(), false), (b"[]302".to_vec(), true), (b"[]206".to_vec(), true), (vec![], true)]
        {
            assert!(response(bytes, ok).is_none());
        }
        let mut bytes = vec![b' '; LIMIT as usize + 1];
        bytes.extend(b"200");
        assert!(response(bytes, true).is_none());
    }

    #[test]
    fn stop_fences_pending_refresh_and_keeps_the_last_success() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let f = Feed::Quakes;
        assert!(launch(dir, f, 10, || panic!("disabled")).is_none());
        assert!(!enable(dir, "external", "0", true));
        assert!(enable(dir, "quakes", "0", true));
        assert_eq!(launch(dir, f, 10, || true), Some((1, true)));
        let empty =
            br#"{"type":"FeatureCollection","metadata":{"status":200,"count":0,"generated":10999},"features":[]}"#;
        assert!(finish(dir, f, 1, 10, Some(empty)));
        assert!(launch(dir, f, 3609, || panic!("too soon")).is_none());
        assert_eq!(launch(dir, f, 3610, || true), Some((1, true)));
        assert!(enable(dir, "quakes", "1", false));
        assert!(view(dir, true).is_empty());
        assert!(enable(dir, "quakes", "2", true));
        assert!(!finish(dir, f, 1, 3611, None));
        assert_eq!(view(dir, true).len(), 1);
        let older =
            br#"{"type":"FeatureCollection","metadata":{"status":200,"count":0,"generated":10001},"features":[]}"#;
        assert!(finish(dir, f, 3, 3612, Some(older)));
        let state = f.load(dir).unwrap();
        assert_eq!(state.checked, Some(10));
        assert_eq!(state.attempted, Some(3612));
        assert!(state.snapshot.unwrap().items.is_empty());
        assert!(launch(dir, f, 0, || panic!("clock rollback")).is_none());
    }
}
