//! Test-only ZIP metadata experiment. No outcome authorizes an upload.
//! Deliberately limited to a tiny stored-only subset of the pack writer.
use liferaft_core::{
    own,
    zip::{Layout, Member, Part},
};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

const MANIFEST: &str = "AndroidManifest.xml";

#[derive(Debug, PartialEq)]
enum Classification {
    Reject,
    NeedsAndroidVerifier,
}

fn classify(bytes: &[u8]) -> Classification {
    if inspect(bytes).is_some() { Classification::NeedsAndroidVerifier } else { Classification::Reject }
}

fn short(b: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_le_bytes(*b.get(at..)?.first_chunk::<2>()?) as usize)
}

fn word(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(*b.get(at..)?.first_chunk::<4>()?))
}

fn name_ok(name: &str) -> bool {
    name.split('/').count() <= 8
        && name.split('/').all(|part| {
            !part.is_empty()
                && !part.ends_with('.')
                && part.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
        })
}

// Observations only. No labels, claims of identity or permission come from the contents.
#[derive(Debug, PartialEq)]
struct Inventory {
    bytes: usize,
    sha256: [u8; 32],
    entries: usize,
    stored_bytes: usize,
    manifest_bytes: usize,
}

fn inspect(bytes: &[u8]) -> Option<Inventory> {
    // Synthetic limits. Borrow all records and never allocate a declared body.
    if bytes.len() > 8192 {
        return None;
    }
    let end = bytes.len().checked_sub(22)?;
    let tail = bytes.get(end..)?;
    let count = short(tail, 10)?;
    let size = word(tail, 12)? as usize;
    let start = word(tail, 16)? as usize;
    if tail[..8] != *b"PK\x05\x06\0\0\0\0"
        || short(tail, 20)? != 0
        || !(1..=8).contains(&count)
        || short(tail, 8)? != count
        || size > 1024
        || start.checked_add(size)? != end
        || bytes[..end].windows(4).any(|s| s == b"PK\x05\x06")
    {
        return None;
    }
    let (mut local, mut central) = bytes[..end].split_at(start);
    let mut names = BTreeSet::new();
    // At most eight entries with seven implied parents each. Borrow the original spelling.
    let mut parents = BTreeMap::new();
    let mut total = 0usize;
    let mut manifest_bytes = None;
    for _ in 0..count {
        let c = central.get(..46)?;
        let h = local.get(..30)?;
        let len = short(c, 28)?;
        let packed = word(c, 20)? as usize;
        let expanded = word(c, 24)? as usize;
        total = total.checked_add(expanded)?;
        // Require matching flags, version, method, times, CRC, lengths and names.
        // No encryption, extras, descriptors, comments, links or split records.
        if c[..4] != *b"PK\x01\x02"
            || h[..4] != *b"PK\x03\x04"
            || short(c, 4)? != 10
            || short(c, 6)? != 10
            || short(c, 8)? != 0x800
            || short(c, 10)? != 0
            || c[30..42] != [0; 12]
            || c[6..32] != h[4..30]
            || word(c, 42)? as usize != start.checked_sub(local.len())?
            || !(1..=96).contains(&len)
            || packed != expanded
            || !(1..=1024).contains(&expanded)
            || total > 4096
        {
            return None;
        }
        let raw = central.get(46..46 + len)?;
        let name = std::str::from_utf8(raw).ok()?;
        if local.get(30..30 + len)? != raw || !name_ok(name) || !names.insert(name.to_ascii_lowercase()) {
            return None;
        }
        for (end, _) in name.match_indices('/') {
            let parent = &name[..end];
            if *parents.entry(parent.to_ascii_lowercase()).or_insert(parent) != parent {
                return None;
            }
        }
        let data = local.get(30 + len..)?;
        if crc32fast::hash(data.get(..packed)?) != word(c, 16)? {
            return None;
        }
        if name == MANIFEST {
            manifest_bytes = Some(packed);
        }
        local = data.get(packed..)?;
        central = central.get(46 + len..)?;
    }
    // Catch file-as-parent conflicts in either record order.
    if names.iter().any(|s| s.match_indices('/').any(|(i, _)| names.contains(&s[..i]))) {
        return None;
    }
    if !central.is_empty() || !local.is_empty() {
        return None;
    }
    Some(Inventory {
        manifest_bytes: manifest_bytes?,
        bytes: bytes.len(),
        sha256: Sha256::digest(bytes).into(),
        entries: count,
        stored_bytes: total,
    })
}

// Real ZIP fields generated in memory. All payloads are repeated punctuation.
fn records(names: &[&str], len: usize) -> Vec<u8> {
    sized_records(names.iter().map(|&name| (name, len)))
}

fn sized_records<'a>(entries: impl Iterator<Item = (&'a str, usize)>) -> Vec<u8> {
    let members: Vec<_> = entries
        .map(|(name, len)| {
            let body = vec![b'?'; len];
            Member { name: name.to_string(), bytes: len as u64, crc32: crc32fast::hash(&body), body }
        })
        .collect();
    let layout = Layout::new(&members).unwrap();
    layout
        .slice(0..layout.length)
        .into_iter()
        .flat_map(|part| match part {
            Part::Bytes(b) => b,
            Part::Body(i, _) => members[i].body.clone(),
        })
        .collect()
}

fn reject(b: &[u8]) {
    assert_eq!(classify(b), Classification::Reject);
}

#[test]
fn a_manifest_name_is_never_approval() {
    assert_eq!(classify(&records(&[MANIFEST, "assets/a.txt"], 4)), Classification::NeedsAndroidVerifier);
    reject(&records(&["ordinary.txt"], 4));
    reject(&records(&["assets/AndroidManifest.xml"], 4));
    reject(b"unknown");
    for name in ["Example.apk", "Example.zip"] {
        assert!(own::file_name(name).is_err() && own::key(name).is_none());
    }
}

#[test]
fn paths_are_unique_and_unambiguous() {
    for name in [MANIFEST, "androidmanifest.XML", "a/./b", "a\\b", "C:/a", "a.", "a\0b", "a/b/c/d/e/f/g/h/i"] {
        reject(&records(&[MANIFEST, name], 1));
    }
    for names in [[MANIFEST, "A", "a/b"], [MANIFEST, "a/b", "A"]] {
        reject(&records(&names, 1));
    }
    // The writer refuses these paths. Replace both names with equal-length test data.
    for name in ["../b", "/b", "a//b", "a/../b"] {
        let mut bad = records(&[MANIFEST, &"q".repeat(name.len())], 1);
        let second_local_name = 30 + MANIFEST.len() + 1 + 30;
        let second_central_name = bad.len() - 22 - name.len();
        for at in [second_local_name, second_central_name] {
            bad[at..at + name.len()].copy_from_slice(name.as_bytes());
        }
        reject(&bad);
    }
}

#[test]
fn malformed_offsets_sizes_flags_and_attributes_are_rejected() {
    let good = records(&[MANIFEST], 3);
    let end = good.len() - 22;
    let start = word(&good, end + 16).unwrap() as usize;
    for at in [
        0,
        30,
        30 + MANIFEST.len(),
        start,
        start + 30,
        start + 32,
        start + 34,
        start + 38,
        start + 42,
        start + 46,
        end + 4,
        end + 8,
        end + 12,
        end + 16,
        end + 20,
    ] {
        let mut bad = good.clone();
        bad[at] ^= 1;
        reject(&bad);
    }
    // Even agreeing local and central records may describe unsupported features.
    for (at, mask) in [(8, 1), (8, 8), (10, 8), (16, 1), (20, 1), (24, 1), (28, 128)] {
        let mut bad = good.clone();
        bad[start + at] ^= mask;
        bad[at - 2] ^= mask;
        reject(&bad);
    }
    let mut bad = good.clone();
    bad[start + 20..start + 28].fill(255);
    bad[18..26].fill(255);
    reject(&bad);
    for len in 0..good.len() {
        reject(&good[..len]);
    }
    reject(&[good.as_slice(), b"x"].concat());
}

#[test]
fn fixture_budgets_apply_before_any_body_allocation_by_the_reader() {
    let names = [MANIFEST, "a", "b", "c", "d", "e", "f", "g", "h"];
    assert_eq!(classify(&records(&names[..4], 1024)), Classification::NeedsAndroidVerifier);
    assert_eq!(classify(&records(&names[..8], 1)), Classification::NeedsAndroidVerifier);
    reject(&records(&names, 1));
    reject(&records(&names[..1], 1025));
    reject(&records(&names[..5], 1024));
    reject(&records(&[MANIFEST, &"x".repeat(97)], 1));
    reject(&[0; 8193]);
}

#[test]
fn the_directory_has_an_independent_budget() {
    let mut long = ["a", "b", "c", "d", "e", "f", "g"].map(|s| s.repeat(91));
    for expected in [1024, 1025] {
        let mut names = vec![MANIFEST];
        names.extend(long.iter().map(String::as_str));
        let bytes = records(&names, 1);
        assert_eq!(word(&bytes, bytes.len() - 10), Some(expected));
        if expected == 1024 {
            assert_eq!(classify(&bytes), Classification::NeedsAndroidVerifier);
        } else {
            reject(&bytes);
        }
        long[0].push('a');
    }
}

#[test]
fn implied_parents_keep_one_spelling_per_directory() {
    let variants = [["A/x", "a/y"], ["a/y", "A/x"], ["a/B/x", "a/b/y"], ["a/b/y", "a/B/x"]];
    let results = variants.map(|[x, y]| classify(&records(&[MANIFEST, x, y], 1)));
    assert_eq!(results, [const { Classification::Reject }; 4]);
    for [x, y] in [["A/x", "A/y"], ["a/B/x", "a/B/y"], ["a/B/x", "c/b/y"]] {
        assert_eq!(classify(&records(&[MANIFEST, x, y], 1)), Classification::NeedsAndroidVerifier);
    }
}

// A test-only stop point. No success type exists until a verifier has been reviewed.
#[derive(Debug, PartialEq)]
enum Hold {
    InvalidStructure,
    VerifierUnavailable(Inventory),
}

fn admission(bytes: &[u8]) -> Result<std::convert::Infallible, Hold> {
    let inventory = inspect(bytes).ok_or(Hold::InvalidStructure)?;
    Err(Hold::VerifierUnavailable(inventory))
}

#[test]
fn valid_layout_reports_only_measurements_and_stops_without_verification() {
    let bytes = sized_records([("a", 1), (MANIFEST, 5)].into_iter());
    let expected =
        Inventory { bytes: 220, sha256: Sha256::digest(&bytes).into(), entries: 2, stored_bytes: 6, manifest_bytes: 5 };
    assert_eq!(admission(&bytes), Err(Hold::VerifierUnavailable(expected)));
    let renamed = sized_records([("b", 1), (MANIFEST, 5)].into_iter());
    assert_eq!(bytes.len(), renamed.len());
    assert_ne!(inspect(&bytes).unwrap().sha256, inspect(&renamed).unwrap().sha256);
}

#[test]
fn no_partial_inventory_survives_a_later_invalid_entry() {
    let mut bytes = records(&[MANIFEST, "a"], 3);
    assert!(inspect(&bytes).is_some());
    let second_body = 30 + MANIFEST.len() + 3 + 30 + 1;
    bytes[second_body] ^= 1;
    assert_eq!(admission(&bytes), Err(Hold::InvalidStructure));
    assert_eq!(admission(&records(&["a"], 3)), Err(Hold::InvalidStructure));
}
