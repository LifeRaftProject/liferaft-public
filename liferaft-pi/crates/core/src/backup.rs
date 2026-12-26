//! One encrypted file with everything the owner would miss: the Wi-Fi key, the
//! password, what is shared, the notices and the password vault.
//!
//! The dashboard password opens it, because a second one would be forgotten.
//! The library isn't in it. Its files are on the owner's computer, and a spare
//! card brings them along.

use crate::access;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const WHAT: &str = "Life Raft backup 1";
/// A vault can be 32 MB. Everything else is small.
pub const LARGEST: usize = 48 * 1024 * 1024;

/// The files in a backup, by name.
pub type Parts = BTreeMap<String, Vec<u8>>;

/// The first line of the file. It can be read without the password.
#[derive(Serialize, Deserialize)]
struct Cover {
    what: String,
    salt: String,
    nonce: String,
}

/// Goes in front of each part.
#[derive(Serialize, Deserialize)]
struct Label {
    name: String,
    bytes: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    NotABackup,
    /// The wrong password, or a damaged file. Nobody can tell which.
    Closed,
}

/// Slow on purpose, like every use of a password.
fn cipher(password: &str, salt: &[u8]) -> ChaCha20Poly1305 {
    ChaCha20Poly1305::new(&Key::from(access::derive(password, salt)))
}

pub fn seal(parts: &Parts, password: &str) -> Option<Vec<u8>> {
    let mut plain = Vec::new();
    for (name, bytes) in parts {
        plain.extend(serde_json::to_vec(&Label { name: name.clone(), bytes: bytes.len() }).ok()?);
        plain.push(b'\n');
        plain.extend(bytes);
    }
    let (salt, nonce) = (crate::random::<16>(), crate::random::<12>());
    let cover = Cover { what: WHAT.into(), salt: crate::hex(&salt), nonce: crate::hex(&nonce) };
    let mut file = serde_json::to_vec(&cover).ok()?;
    let sealed = cipher(password, &salt).encrypt(&Nonce::from(nonce), Payload { msg: &plain, aad: &file }).ok()?;
    file.push(b'\n');
    file.extend(sealed);
    Some(file)
}

/// Takes a line and what comes after it.
fn line(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
    let end = bytes.iter().take(4096).position(|b| *b == b'\n')?;
    Some((&bytes[..end], &bytes[end + 1..]))
}

pub fn unseal(file: &[u8], password: &str) -> Result<Parts, Refused> {
    let (first, sealed) = line(file).ok_or(Refused::NotABackup)?;
    let cover: Cover = serde_json::from_slice(first).map_err(|_| Refused::NotABackup)?;
    let nonce: Option<[u8; 12]> = crate::unhex(&cover.nonce).and_then(|n| n.try_into().ok());
    let (Some(salt), Some(nonce), WHAT) = (crate::unhex(&cover.salt), nonce, cover.what.as_str()) else {
        return Err(Refused::NotABackup);
    };
    let sealed = Payload { msg: sealed, aad: first };
    let plain = cipher(password, &salt).decrypt(&Nonce::from(nonce), sealed).map_err(|_| Refused::Closed)?;
    let mut parts = Parts::new();
    let mut rest = &plain[..];
    while !rest.is_empty() {
        let (first, after) = line(rest).ok_or(Refused::NotABackup)?;
        let label: Label = serde_json::from_slice(first).map_err(|_| Refused::NotABackup)?;
        let (bytes, after) = after.split_at_checked(label.bytes).ok_or(Refused::NotABackup)?;
        parts.insert(label.name, bytes.to_vec());
        rest = after;
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_password_opens_a_backup() {
        let parts: Parts = [("hub.json", &b"{\"a\":1}\n"[..]), ("vault.kdbx", &[0, 10, 255, 10]), ("empty", b"")]
            .map(|(name, bytes)| (name.to_string(), bytes.to_vec()))
            .into();
        let file = seal(&parts, "seven ducks walk home").unwrap();
        assert!(file.starts_with(b"{\"what\":\"Life Raft backup 1\""));
        assert!(!file.windows(4).any(|w| w == b"hub."), "not even the names can be read");
        assert_eq!(unseal(&file, "seven ducks walk home"), Ok(parts.clone()));
        assert_eq!(unseal(&file, "seven ducks walk away"), Err(Refused::Closed));
        assert_ne!(seal(&parts, "seven ducks walk home").unwrap(), file, "no two are alike");

        for at in [40, file.len() - 1] {
            let mut damaged = file.clone();
            damaged[at] ^= 1;
            assert!(unseal(&damaged, "seven ducks walk home").is_err(), "byte {at}");
        }
        for other in [&b""[..], b"hello", b"{\"what\":\"Life Raft update 1\"}\nabc", &file[..60]] {
            assert_eq!(unseal(other, "x"), Err(Refused::NotABackup));
        }
    }
}
