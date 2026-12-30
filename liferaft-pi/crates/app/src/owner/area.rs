//! Optional owner-only, offline locality lookup. The query is never a saved label.
//! In the private state folder, areas-CC.tsv is a trusted UTF-8 postal list in
//! GeoNames postal format (12 tab-separated columns, no header). No data ships
//! here. Check the source, date, license and attribution before preparing a list.
use super::{Country, Kind, Lang, Owner, SignedIn, Value, WORDS, context};
use axum::response::Response;
use liferaft_core::places::Spot;
use liferaft_core::tiles::Map;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::Path;

#[path = "area_source.rs"]
mod source;

// One current result set per signed-in browser, bounded even across sign-outs.
// Eviction asks for a fresh search. Store no queries, locations or form keys.
#[derive(Default)]
struct Searches {
    serial: u64,
    active: std::collections::VecDeque<([u8; 32], u64)>,
}

#[derive(Clone, Default)]
pub(super) struct Latest(std::sync::Arc<std::sync::Mutex<Searches>>);

impl Latest {
    pub(super) fn begin(&self, who: &SignedIn) -> u64 {
        let id: [u8; 32] = Sha256::digest(&who.form_key).into();
        let mut searches = self.0.lock().unwrap();
        searches.active.retain(|(session, _)| *session != id);
        if searches.active.len() >= 64 {
            searches.active.pop_front();
        }
        searches.serial += 1;
        let serial = searches.serial;
        searches.active.push_back((id, serial));
        serial
    }

    fn current(&self, who: &SignedIn) -> Option<u64> {
        let id: [u8; 32] = Sha256::digest(&who.form_key).into();
        self.0.lock().unwrap().active.iter().find(|(session, _)| *session == id).map(|(_, n)| *n)
    }
}

const SIZE: u64 = 16 * 1024 * 1024;
const INVALID: &str = "Cannot read the local area list. Check its format and size.";
const MISSING: &str = "No local area list for this country.";
const MANY: &str = "Too many matches. Try a more specific locality or postal code.";

fn read(path: &Path) -> Result<String, &'static str> {
    let metadata =
        path.symlink_metadata().map_err(|e| if e.kind() == ErrorKind::NotFound { MISSING } else { INVALID })?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > SIZE {
        return Err(INVALID);
    }
    let mut list = String::new();
    File::open(path).and_then(|file| file.take(SIZE + 1).read_to_string(&mut list)).map_err(|_| INVALID)?;
    if list.len() as u64 != metadata.len() {
        return Err(INVALID);
    }
    Ok(list)
}

#[derive(Debug, PartialEq)]
pub(super) struct Choice {
    pub label: String,
    pub point: Spot,
    pub coarse: bool,
    pub reference: String,
    pub source: Option<source::Source>,
}

// A form revision, not a credential. The authenticated setup handlers still
// check the session and form key. Never carry a query or trust client coordinates.
fn find(
    path: &Path,
    code: &str,
    key: &str,
    query: &str,
    prefix: bool,
    row_number: Option<usize>,
) -> Result<Vec<Choice>, &'static str> {
    let list = read(path)?;
    let revision = Sha256::digest(list.as_bytes());
    let source = source::matched(path, code, &list, revision.as_slice());
    let postal = |s: &str| s.split_whitespace().collect::<String>().to_ascii_uppercase();
    let zip = postal(query);
    let name = query.to_lowercase();
    let mut found = Vec::new();
    for (index, row) in list.lines().enumerate() {
        if row.len() > 2048 {
            return Err(INVALID);
        }
        let mut columns = row.split('\t');
        let [country, area, town, region, _, _, _, _, _, lat, lon, _] =
            std::array::from_fn(|_| columns.next().unwrap_or_default().trim());
        if country != code
            || area.is_empty()
            || town.is_empty()
            || columns.next().is_some()
            || row.matches('\t').count() != 11
        {
            return Err(INVALID);
        }
        let point = Spot::new(lat.parse().map_err(|_| INVALID)?, lon.parse().map_err(|_| INVALID)?).ok_or(INVALID)?;
        let matches = match row_number {
            Some(n) => index == n,
            None if prefix => postal(area).starts_with(&zip) || town.to_lowercase().starts_with(&name),
            None => postal(area) == zip || town.to_lowercase() == name,
        };
        if !matches {
            continue;
        }
        let label = if region.is_empty() { town.to_string() } else { format!("{town}, {region}") };
        if label.chars().count() > WORDS || label.chars().any(char::is_control) {
            return Err(INVALID);
        }
        if !found.iter().any(|c: &Choice| c.label == label && c.point == point) {
            if found.len() == 8 {
                return Err(MANY);
            }
            let mark = Sha256::new()
                .chain_update(revision.as_slice())
                .chain_update(source.as_ref().map_or(&[][..], |s| s.mark.as_slice()))
                .chain_update(code)
                .chain_update(key)
                .chain_update(index.to_string())
                .finalize();
            let reference = format!("{index}-{}", liferaft_core::hex(&mark));
            let coarse = code == "CA"
                && matches!(postal(area).as_bytes(), [a, b, c]
                if a.is_ascii_alphabetic() && b.is_ascii_digit() && c.is_ascii_alphabetic());
            found.push(Choice { label, point, reference, coarse, source: source.clone() });
        }
    }
    Ok(found)
}

pub(super) async fn confirm(
    latest: &Latest,
    owner: &Owner,
    who: &SignedIn,
    country: Country,
    fields: &[(String, String)],
) -> Result<Option<Choice>, ()> {
    let mut submitted = fields.iter().filter(|(name, _)| name == "area");
    let Some((_, reference)) = submitted.next() else { return Ok(None) };
    if submitted.next().is_some() || reference.len() > 80 {
        return Err(());
    }
    let index = reference.split_once('-').ok_or(())?.0.parse::<usize>().map_err(|_| ())?;
    let path = owner.hub.places.state.join(format!("areas-{}.tsv", country.code));
    let generation = latest.current(who).ok_or(())?;
    let key = format!("{}:{generation}:", who.form_key);
    let candidate = tokio::task::spawn_blocking(move || {
        find(&path, country.code, &key, "", false, Some(index)).ok()?.pop()
    })
    .await
    .map_err(|_| ())?
    .ok_or(())?;
    if latest.current(who) != Some(generation)
        || &candidate.reference != reference
        || candidate.label != super::field(fields, "words")
    {
        return Err(());
    }
    Ok(Some(candidate))
}

pub(super) fn includes([w, s, e, n]: [f64; 4], point: Spot) -> bool {
    w >= -180.0
        && e <= 180.0
        && s >= -90.0
        && n <= 90.0
        && w < e
        && s < n
        && (w..=e).contains(&point.lon)
        && (s..=n).contains(&point.lat)
}

pub(super) async fn review(
    latest: &Latest,
    owner: &Owner,
    who: &SignedIn,
    country: Country,
    language: Lang,
    query: &str,
    prefix: bool,
) -> Response {
    let path = owner.hub.places.state.join(format!("areas-{}.tsv", country.code));
    let library = owner.hub.library();
    let query = query.to_string();
    let generation = latest.begin(who);
    let key = format!("{}:{generation}:", who.form_key);
    let result = tokio::task::spawn_blocking(move || {
        // Search only after explicit submission. Never shorten a complete
        // postal code to fit a coarser list.
        if prefix && query.chars().filter(|c| c.is_alphanumeric()).take(3).count() < 3 {
            return Err("Type at least three letters or digits to check the beginning.");
        }
        let found = find(&path, country.code, &key, &query, prefix, None)?;
        if found.is_empty() {
            return Err(if prefix {
                "No prefix match in the local area list."
            } else {
                "No exact match in the local area list."
            });
        }
        let mut maps = Vec::new();
        for item in library.catalog.iter().filter(|i| i.kind == Kind::Map) {
            if item.path.symlink_metadata().is_ok_and(|m| m.is_file())
                && let Ok(map) = Map::open(&item.path)
            {
                maps.push((item.file.as_str(), map.bounds));
            }
        }
        Ok(found
            .into_iter()
            .map(|Choice { label, point, reference, coarse, source }| {
                let nearby: Vec<_> = maps
                    .iter()
                    .filter(|(_, bounds)| includes(*bounds, point))
                    .map(|(file, _)| file.to_string())
                    .collect();
                context! { label, reference, coarse, source => source.as_ref().map(|s| s.view()), point => format!("{:.4}, {:.4}", point.lat, point.lon), nearby }
            })
            .collect::<Vec<Value>>())
    })
    .await
    .unwrap_or(Err(INVALID));
    if latest.current(who) != Some(generation) {
        return crate::web::redirect("/setup?problem=area");
    }
    let (choices, note) = match result {
        Ok(choices) => (choices, None),
        Err(note) => (vec![], Some(note)),
    };
    let more = context! {
        step => 3, country => country.code, country_name => country.name, language => language.code(),
        choices, note, prefix, local_pack => owner.hub.site().content.packs.contains(country.code),
    };
    owner.page(Some(who), "settings", "owner/setup.html", None, more)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn area_list_is_country_bound_and_rejects_incomplete_or_oversized_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("areas-US.tsv");
        let find =
            |path: &Path, country: &str, query: &str| super::find(path, country, "test", query, false, None);
        let row = |name: &str| format!("US\t00000\t{name}\tWest Reach\tWR\t\t\t\t\t44.6\t-32.3\t4\n");
        std::fs::write(&path, row("Cove").repeat(3)).unwrap();
        assert_eq!(find(&path, "US", "00000").unwrap().len(), 1);
        assert_eq!(find(&path, "DE", "00000"), Err(INVALID));
        std::fs::write(&path, row("Cove") + &row("Reef").replace("44.6", "NaN")).unwrap();
        assert_eq!(find(&path, "US", "Cove"), Err(INVALID));
        let many: String = (0..9).map(|n| row(&format!("Cove {n}"))).collect();
        std::fs::write(&path, many).unwrap();
        assert_eq!(find(&path, "US", "00000"), Err(MANY));
        File::create(&path).unwrap().set_len(SIZE + 1).unwrap();
        assert_eq!(find(&path, "US", "00000"), Err(INVALID));
    }
}
