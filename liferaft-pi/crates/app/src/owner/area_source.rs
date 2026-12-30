//! Optional owner-only display metadata from tools/prepare_areas.py.
//! The active list is authoritative. An unbound receipt cannot identify it.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    country: String,
    format: String,
    sha256: String,
    bytes: usize,
    rows: usize,
    source: String,
    revision: String,
    license: String,
    attribution: String,
}

#[derive(Clone, Debug, PartialEq)]
pub(in super::super) struct Source {
    source: String,
    revision: String,
    date: Option<String>,
    license: String,
    attribution: String,
    rows: usize,
    pub mark: [u8; 32],
}

fn label(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= 512
        && !value.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
}

pub(super) fn matched(path: &Path, code: &str, list: &str, digest: &[u8]) -> Option<Source> {
    const LIMIT: u64 = 12 * 1024;
    let hash = liferaft_core::hex(digest);
    let receipt = path.with_file_name(format!("areas-{code}-{hash}.json"));
    let meta = receipt.symlink_metadata().ok()?;
    if !meta.is_file() || !(1..=LIMIT).contains(&meta.len()) {
        return None;
    }
    #[cfg(unix)]
    let file: File = {
        use rustix::fs::{Mode, OFlags, open};
        open(&receipt, OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC, Mode::empty())
            .ok()?
            .into()
    };
    #[cfg(not(unix))]
    let file = File::open(&receipt).ok()?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 != meta.len() {
        return None;
    }
    let r: Receipt = serde_json::from_slice(&bytes).ok()?;
    if r.format != "postal-tsv-12-v1"
        || r.country != code
        || r.sha256 != hash
        || r.bytes != list.len()
        || !list.ends_with('\n')
        || !(1..=200_000).contains(&r.rows)
        || r.rows != list.lines().count()
        || ![&r.source, &r.revision, &r.license, &r.attribution].into_iter().all(|s| label(s))
    {
        return None;
    }
    // A revision may be an edition name. Never infer a date from file times.
    let date = r
        .revision
        .parse::<jiff::civil::Date>()
        .ok()
        .filter(|d| r.revision.len() == 10 && d.to_string() == r.revision)
        .map(|d| d.to_string());
    Some(Source {
        source: r.source,
        revision: r.revision,
        date,
        license: r.license,
        attribution: r.attribution,
        rows: r.rows,
        mark: Sha256::digest(&bytes).into(),
    })
}

impl Source {
    pub(in super::super) fn view(&self) -> super::Value {
        minijinja::context! {
            source => &self.source, revision => &self.revision, date => &self.date,
            license => &self.license, attribution => &self.attribution, rows => self.rows,
        }
    }
}
