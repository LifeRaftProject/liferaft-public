//! The password vault, kept only as ciphertext.
//!
//! The vault is a KeePass file. It is opened in the owner's browser and
//! nowhere else, so the hub stores and hands back sealed bytes that it cannot
//! read.

/// Largest vault accepted, the same as the current version of Life Raft.
pub const LARGEST: usize = 32 * 1024 * 1024;

/// The first bytes of every KeePass 2 file.
const SIGNATURE: [u8; 8] = [0x03, 0xd9, 0xa2, 0x9a, 0x67, 0xfb, 0x4b, 0xb5];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// Not a KeePass file. Most important of all, not readable text.
    NotAVault,
    TooLarge,
    /// Somebody else saved in between.
    Changed,
}

/// Checks bytes before they are stored.
pub fn check(bytes: &[u8]) -> Result<(), Refused> {
    if bytes.len() > LARGEST {
        Err(Refused::TooLarge)
    } else if bytes.len() < 256 || !bytes.starts_with(&SIGNATURE) {
        Err(Refused::NotAVault)
    } else {
        Ok(())
    }
}

/// Names one exact copy of a vault.
pub fn version(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    crate::hex(&Sha256::digest(bytes))
}

/// Allows a save only on top of the copy the browser started from.
pub fn may_replace(stored: Option<&[u8]>, based_on: Option<&str>, new: &[u8]) -> Result<(), Refused> {
    check(new)?;
    match (stored, based_on) {
        (None, None) => Ok(()),
        (Some(old), Some(v)) if version(old) == v => Ok(()),
        _ => Err(Refused::Changed),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault(fill: u8) -> Vec<u8> {
        let mut v = SIGNATURE.to_vec();
        v.resize(512, fill);
        v
    }

    #[test]
    fn only_sealed_vaults_are_kept() {
        assert_eq!(check(&vault(1)), Ok(()));
        assert_eq!(check(b"title,username,password\nbank,me,hunter2"), Err(Refused::NotAVault));
        assert_eq!(check(&SIGNATURE), Err(Refused::NotAVault));
        assert_eq!(check(&vec![3; LARGEST + 1]), Err(Refused::TooLarge));
    }

    #[test]
    fn a_save_never_overwrites_someone_elses() {
        let (old, new) = (vault(1), vault(2));
        assert_eq!(may_replace(None, None, &new), Ok(()));
        assert_eq!(may_replace(Some(&old), Some(&version(&old)), &new), Ok(()));
        assert_eq!(may_replace(Some(&old), Some(&version(&new)), &new), Err(Refused::Changed));
        assert_eq!(may_replace(Some(&old), None, &new), Err(Refused::Changed));
        assert_eq!(may_replace(None, Some(&version(&old)), &new), Err(Refused::Changed));
    }
}
