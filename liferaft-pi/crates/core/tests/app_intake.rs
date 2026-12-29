//! Fictional owner app metadata only. No package parser, routes or guest grants.
//! The caller serializes changes. A real intake would need an independent verifier.
use liferaft_core::{keep, own};
use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Details {
    name: String,
    platform: String,
    description: String,
    version: Option<String>,
    source: String,
}

impl Details {
    fn valid(&self) -> bool {
        let label = |s: &str, limit| {
            !s.is_empty() && s.len() <= limit && s.trim() == s &&
                !s.chars().any(|c| c.is_control() || matches!(c, '\u{061c}' | '\u{200e}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        };
        self.platform == "android"
            && label(&self.name, 80)
            && label(&self.description, 512)
            && label(&self.source, 160)
            && self.version.as_deref().is_none_or(|v| label(v, 48))
    }
}

// Identity, length, digest and revision come from the server, never the form.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Revision {
    upload: [u8; 16],
    bytes: u64,
    sha256: [u8; 32],
    generation: u64,
    details: Details,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    current: Revision,
    consent: Option<Revision>,
}

fn read(path: &Path) -> io::Result<Record> {
    keep::load_current_json(path)?.ok_or(io::ErrorKind::NotFound.into())
}

fn eligible(path: &Path, staged: &Revision) -> io::Result<bool> {
    let record = read(path)?;
    Ok(staged.bytes > 0
        && staged.details.valid()
        && record.current == *staged
        && record.consent.as_ref() == Some(staged))
}

// Every decision invalidates outstanding review forms, including withdrawal.
fn decide(path: &Path, seen: &Revision, rights: bool, share: bool) -> io::Result<()> {
    let mut record = read(path)?;
    if &record.current != seen || (share && (!rights || !seen.details.valid() || seen.bytes == 0)) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    record.current.generation = seen.generation.checked_add(1).ok_or(io::ErrorKind::InvalidData)?;
    record.consent = share.then(|| record.current.clone());
    keep::save_json(path, &record, true)
}

fn fixture(path: &Path) -> Revision {
    let current = Revision {
        upload: [1; 16],
        bytes: 42,
        sha256: [2; 32],
        generation: 1,
        details: Details {
            name: "Field Notes".into(),
            platform: "android".into(),
            description: "A fictional notebook".into(),
            version: None,
            source: "Example Project".into(),
        },
    };
    keep::save_json(path, &Record { current: current.clone(), consent: None }, true).unwrap();
    current
}

#[test]
fn owner_upload_still_excludes_packages() {
    for name in ["Notes.apk", "Notes.ZIP", "Notes.pdf.apk", "Notes.apks", "Notes.xapk"] {
        assert!(own::file_name(name).is_err());
        assert!(own::key(name).is_none());
    }
    assert!(own::file_name("Notes.pdf").is_ok());
}

#[test]
fn details_cannot_supply_authority_or_unsupported_labels() {
    let dir = tempfile::tempdir().unwrap();
    let details = fixture(&dir.path().join("record")).details;
    for key in ["consent", "sha256", "upload", "generation", "share", "rights"] {
        let mut json = serde_json::to_value(&details).unwrap();
        json[key] = true.into();
        assert!(serde_json::from_value::<Details>(json).is_err());
    }
    for (key, value) in [
        ("platform", "unknown"),
        ("description", ""),
        ("source", "x\ny"),
        ("name", "a\u{202e}b"),
        ("version", &"x".repeat(49)),
    ] {
        let mut json = serde_json::to_value(&details).unwrap();
        json[key] = value.into();
        assert!(!serde_json::from_value::<Details>(json).unwrap().valid());
    }
}

#[test]
fn only_the_reviewed_revision_with_both_choices_is_eligible() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("record");
    let initial = fixture(&path);
    assert!(!eligible(&path, &initial).unwrap());
    assert!(decide(&path, &initial, false, true).is_err());
    decide(&path, &initial, true, false).unwrap();
    let pending = read(&path).unwrap().current;
    assert!(!eligible(&path, &pending).unwrap());
    assert!(decide(&path, &initial, true, true).is_err());
    decide(&path, &pending, true, true).unwrap();
    let approved = read(&path).unwrap().current;
    assert!(eligible(&path, &approved).unwrap());
    for change in 0..6 {
        let mut other = approved.clone();
        match change {
            0 => other.upload[0] ^= 1,
            1 => other.sha256[0] ^= 1,
            2 => other.bytes += 1,
            3 => other.details.version = Some("2".into()),
            4 => other.details.description.push('!'),
            _ => other.generation += 1,
        }
        assert!(!eligible(&path, &other).unwrap());
        assert!(decide(&path, &other, true, true).is_err());
    }
}

#[test]
fn withdrawal_survives_stale_review_and_loss_of_current_record() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("record");
    let pending = fixture(&path);
    decide(&path, &pending, true, true).unwrap();
    let approved = read(&path).unwrap().current;
    decide(&path, &approved, false, false).unwrap();
    assert!(decide(&path, &approved, true, true).is_err());
    assert!(!eligible(&path, &read(&path).unwrap().current).unwrap());
    let before = dir.path().join(".record.before");
    assert!(eligible(&before, &approved).unwrap());
    for damaged in [b"damaged".to_vec(), fs::read(&before).unwrap()[..3].to_vec()] {
        fs::write(&path, damaged).unwrap();
        assert!(eligible(&path, &approved).is_err());
        assert!(decide(&path, &approved, true, true).is_err());
    }
    fs::remove_file(&path).unwrap();
    assert!(eligible(&path, &approved).is_err());
    assert!(before.exists());
}
