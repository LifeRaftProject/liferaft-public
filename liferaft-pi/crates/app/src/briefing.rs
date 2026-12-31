//! Owner-curated metadata only. Checked is the local review time, not a feed check.
use jiff::Timestamp;
use liferaft_core::keep;
use minijinja::{Value, context};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};

static LOCK: Mutex<()> = Mutex::new(());
const FILE: &str = "briefing.json";
const MAX_ROWS: usize = 20;

#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Row {
    source: String,
    id: String,
    kind: String,
    title: String,
    published: String,
    #[serde(default, deserialize_with = "expiry")]
    expires: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    revision: u64,
    checked: String,
    rows: Vec<Row>,
}

fn expiry<'de, D: serde::Deserializer<'de>>(input: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(input)?.unwrap_or_default())
}

fn utc(value: &str) -> Option<Timestamp> {
    let clock = value.strip_suffix('Z').or_else(|| value.strip_suffix("+00:00"))?;
    let (whole, fraction) = clock.split_at_checked(19)?;
    if whole.as_bytes().get(10) != Some(&b'T')
        || whole.as_bytes().get(13) != Some(&b':')
        || whole.as_bytes().get(16) != Some(&b':')
        || whole.as_bytes()[17] >= b'6'
        || !(fraction.is_empty()
            || fraction
                .strip_prefix('.')
                .is_some_and(|s| (1..=9).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())))
    {
        return None;
    }
    value.parse().ok()
}

fn label(s: &str, limit: usize) -> bool {
    !s.is_empty() && s.trim() == s && s.chars().count() <= limit && !s.chars().any(char::is_control)
}

impl Row {
    fn same_item(&self, other: &Self) -> bool {
        self.source == other.source && self.kind == other.kind && self.id == other.id
    }

    fn valid(&self, checked: Timestamp) -> bool {
        label(&self.source, 100)
            && label(&self.id, 100)
            && label(&self.title, 240)
            && matches!(self.kind.as_str(), "alert" | "news")
            && utc(&self.published)
                .is_some_and(|p| p <= checked && (self.expires.is_empty() || utc(&self.expires).is_some_and(|e| e > p)))
    }
}

fn current(path: &Path, now: Timestamp) -> Option<Snapshot> {
    match path.symlink_metadata() {
        Ok(m) if !m.is_file() || m.len() > 128 * 1024 => return None,
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return None,
        _ => {}
    }
    let Some(saved) = keep::load_current_json::<Snapshot>(path).ok()? else {
        return Some(Snapshot::default());
    };
    let checked = utc(&saved.checked)?;
    (saved.revision > 0
        && checked <= now
        && saved.rows.len() <= MAX_ROWS
        && saved
            .rows
            .iter()
            .enumerate()
            .all(|(i, row)| row.valid(checked) && !saved.rows[..i].iter().any(|other| row.same_item(other))))
    .then_some(saved)
}

pub fn view(share: &Path) -> Value {
    let guard = LOCK.lock();
    let now = Timestamp::now();
    let Some(saved) = guard.ok().and_then(|_lock| current(&share.join(FILE), now)) else {
        return context! {revision => "", rows => Vec::<Value>::new(), checked => "", problem => true};
    };
    let rows = saved
        .rows
        .iter()
        .map(|r| {
            context! {
                source => &r.source, id => &r.id, kind => &r.kind, title => &r.title,
                published => &r.published, expires => &r.expires,
                expired => utc(&r.expires).is_some_and(|e| e <= now)
            }
        })
        .collect::<Vec<_>>();
    context! {revision => saved.revision.to_string(), rows => rows, checked => saved.checked, problem => false}
}

fn validated(json: &str, previous: &[Row], now: Timestamp) -> Option<Vec<Row>> {
    if json.len() > 32 * 1024 {
        return None;
    }
    let mut rows: Vec<Row> = serde_json::from_str(json).ok()?;
    if rows.len() > MAX_ROWS || (rows.is_empty() && json.trim() != "[]") {
        return None;
    }
    for row in &mut rows {
        if !row.valid(now) {
            return None;
        }
        row.published = utc(&row.published)?.to_string();
        if !row.expires.is_empty() {
            row.expires = utc(&row.expires)?.to_string();
        }
    }
    // Check every revision before selecting winners, including superseded duplicates.
    for (i, row) in rows.iter().enumerate() {
        if previous
            .iter()
            .chain(&rows[..i])
            .any(|other| row.same_item(other) && row.published == other.published && row != other)
        {
            return None;
        }
    }
    rows.sort_by_key(|r| std::cmp::Reverse(utc(&r.published)));
    let mut latest: Vec<Row> = Vec::new();
    for row in rows {
        if latest.iter().any(|other| row.same_item(other)) {
            continue;
        }
        if previous.iter().any(|old| row.same_item(old) && utc(&row.published) < utc(&old.published)) {
            return None;
        }
        latest.push(row);
    }
    Some(latest)
}

/// The caller separately confirms replacement or clearing. Reload after any failed save.
pub fn replace(share: &Path, revision: &str, json: &str) -> bool {
    let Ok(_lock) = LOCK.lock() else {
        return false;
    };
    let path = share.join(FILE);
    let now = Timestamp::now();
    let Some(old) = current(&path, now) else {
        return false;
    };
    if revision != old.revision.to_string() {
        return false;
    }
    let Some(revision) = old.revision.checked_add(1) else {
        return false;
    };
    let Some(rows) = validated(json, &old.rows, now) else {
        return false;
    };
    keep::save_json(&path, &Snapshot { revision, rows, checked: now.to_string() }, false).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: &str = r#"{"source":"Example","id":"x","kind":"alert","title":"Practice","published":"2001-01-01T00:00:00Z","expires":"2001-01-03T00:00:00Z"}"#;

    #[test]
    fn briefing_checked_expired_and_explicit_clear() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        assert_eq!(view(dir).get_attr("revision").unwrap().as_str(), Some("0"));
        assert!(replace(dir, "0", &format!("[{ONE}]")));
        let saved = view(dir);
        assert!(utc(saved.get_attr("checked").unwrap().as_str().unwrap()).is_some());
        assert!(saved.get_attr("rows").unwrap().get_item_by_index(0).unwrap().get_attr("expired").unwrap().is_true());
        assert!(!replace(dir, "0", "[]"));
        assert!(!replace(dir, "1", "[ ]"));
        assert!(replace(dir, "1", "[]"));
        assert_eq!(view(dir).get_attr("rows").unwrap().len(), Some(0));
        std::fs::write(dir.join(FILE), b"broken").unwrap();
        assert!(view(dir).get_attr("problem").unwrap().is_true());
        assert!(!replace(dir, "0", "[]"));
    }

    #[test]
    fn briefing_all_duplicate_orders_and_no_regression() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        let newer = ONE.replace("01T", "02T");
        let conflict = ONE.replace("03T", "04T");
        let data = [ONE, &newer, &conflict];
        assert!(replace(dir, "0", &format!("[{ONE},{newer},{ONE}]")));
        for [a, b, c] in [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
            assert!(!replace(dir, "1", &format!("[{},{},{}]", data[a], data[b], data[c])));
        }
        assert!(!replace(dir, "1", &format!("[{ONE}]")));
        assert!(!replace(dir, "1", &format!("[{}]", newer.replace("Practice", "Changed"))));
        let saved = current(&dir.join(FILE), Timestamp::now()).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(saved.rows.len(), 1);
        assert_eq!(saved.rows[0].published, "2001-01-02T00:00:00Z");
    }

    #[test]
    fn briefing_metadata_limits_and_utc() {
        let now = utc("2001-01-02T00:00:00Z").unwrap();
        let news =
            r#"{"source":"Example","id":"x","kind":"news","title":"Practice","published":"2001-01-01T00:00:00+00:00"}"#;
        assert_eq!(validated(&format!("[{ONE},{news}]"), &[], now).unwrap().len(), 2);
        for bad in [
            ONE.replace("2001", "2002"),
            ONE.replace("03T", "01T"),
            ONE.replace('Z', "+01:00"),
            ONE.replace("Practice", " "),
            ONE.replace("alert", "other"),
            ONE.replace("Practice", "Practice\",\"body\":\"Extra"),
        ] {
            assert!(validated(&format!("[{ONE},{bad}]"), &[], now).is_none());
        }
        assert!(validated(&format!("[{}]", [ONE; 21].join(",")), &[], now).is_none());
        assert!(validated(&format!("{}[]", " ".repeat(32768)), &[], now).is_none());
    }
}
