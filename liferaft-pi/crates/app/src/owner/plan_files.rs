//! Explicit, local-only link to an existing catalog map. Never resolve a path
//! from form data. A digest describes the file as read, not future availability.
use super::{Plan, area};
use liferaft_core::{
    catalog::{Catalog, Kind},
    tiles::Map,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::Read,
    sync::Mutex,
};

pub(super) const MAX: u64 = 512 * 1024 * 1024;
const MISSING: &str = "Map missing, changed or unreadable. Check the file and rescan the Library.";
const BAD: &str = "Enter the 64-digit SHA-256 of the regional file.";
static CHECK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Link {
    pub file: String,
    pub bytes: u64,
    pub digest: String,
}

impl Link {
    pub fn valid(&self) -> bool {
        (1..=MAX).contains(&self.bytes)
            && self.file.len() <= 255
            && self.file.ends_with(".pmtiles")
            && !self.file.contains(['/', '\\'])
            && !self.file.chars().any(char::is_control)
            && self.digest.len() == 64
            && self.digest.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }
}

fn same(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if (a.dev(), a.ino(), a.ctime(), a.ctime_nsec()) != (b.dev(), b.ino(), b.ctime(), b.ctime_nsec()) {
            return false;
        }
    }
    a.is_file() && b.is_file() && a.len() == b.len() && a.modified().is_ok() && a.modified().ok() == b.modified().ok()
}

pub(super) fn check(catalog: &Catalog, plan: &Plan, name: &str, expected: &str) -> Result<Link, &'static str> {
    checked(catalog, name, expected).and_then(|(link, bounds)| {
        if !area::includes(bounds, plan.point().ok_or(MISSING)?) {
            return Err("This map does not include the plan center in its listed bounds.");
        }
        Ok(link)
    })
}

pub(super) fn checked(catalog: &Catalog, name: &str, expected: &str) -> Result<(Link, [f64; 4]), &'static str> {
    let _guard = CHECK.try_lock().map_err(|_| "Another map check is running. Try again when it finishes.")?;
    let entry = catalog.iter().find(|i| i.kind == Kind::Map && i.file == name).ok_or(MISSING)?;
    if entry.bytes > MAX {
        return Err("This check supports regional maps up to 512 MiB. Prepare a smaller extract.");
    }
    let link = Link { file: entry.file.clone(), bytes: entry.bytes, digest: expected.trim().to_ascii_lowercase() };
    if !link.valid() {
        return Err(BAD);
    }
    let path = &entry.path;
    let before = path.symlink_metadata().map_err(|_| MISSING)?;
    if !before.is_file() || before.len() != link.bytes {
        return Err(MISSING);
    }
    #[cfg(unix)]
    let file: File = {
        use rustix::fs::{Mode, OFlags, open};
        open(path, OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK, Mode::empty())
            .map_err(|_| MISSING)?
            .into()
    };
    #[cfg(not(unix))]
    let file = File::open(path).map_err(|_| MISSING)?;
    if !same(&before, &file.metadata().map_err(|_| MISSING)?) {
        return Err(MISSING);
    }
    let mut reader = file.take(link.bytes + 1);
    let mut hash = Sha256::new();
    let mut block = [0u8; 65536];
    loop {
        let n = reader.read(&mut block).map_err(|_| MISSING)?;
        if n == 0 {
            break;
        }
        hash.update(&block[..n]);
    }
    if reader.limit() != 1 || !same(&before, &reader.get_ref().metadata().map_err(|_| MISSING)?) {
        return Err(MISSING);
    }
    if liferaft_core::hex(&hash.finalize()) != link.digest {
        return Err("Checksum mismatch. The plan link has not changed. Check the regional copy.");
    }
    let archive = Map::open(path).map_err(|_| MISSING)?;
    if !same(&before, &path.symlink_metadata().map_err(|_| MISSING)?) {
        return Err(MISSING);
    }
    Ok((link, archive.bounds))
}
