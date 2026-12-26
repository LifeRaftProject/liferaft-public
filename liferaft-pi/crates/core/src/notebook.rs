//! The household's notebook for an emergency, kept only as ciphertext.
//!
//! It is sealed and opened in the owner's browser, by `web/static/incident.js`:
//! four letters, 16 bytes of salt, 12 bytes for this one save, and then
//! AES-GCM. The hub stores and hands back bytes that it cannot read.

use crate::vault::{Refused, version};

/// Most of it is a file that owners can hand to each other, of up to 1 MB.
pub const LARGEST: usize = 3 * 1024 * 1024;

const SIGNATURE: &[u8] = b"LRF1";
/// Signature, salt, the bytes for one save, and the seal at the end.
const SMALLEST: usize = 4 + 16 + 12 + 16;

/// Checks bytes before they are stored.
pub fn check(bytes: &[u8]) -> Result<(), Refused> {
    if bytes.len() > LARGEST {
        Err(Refused::TooLarge)
    } else if bytes.len() <= SMALLEST || !bytes.starts_with(SIGNATURE) {
        Err(Refused::NotAVault)
    } else {
        Ok(())
    }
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

    fn sealed(fill: u8) -> Vec<u8> {
        let mut v = SIGNATURE.to_vec();
        v.resize(90, fill);
        v
    }

    #[test]
    fn only_sealed_notebooks_are_kept() {
        assert_eq!(check(&sealed(1)), Ok(()));
        assert_eq!(
            check(b"{\"schema\":1,\"people\":[\"a name that nobody else should read\"]}"),
            Err(Refused::NotAVault)
        );
        assert_eq!(check(&sealed(1)[..SMALLEST]), Err(Refused::NotAVault));
        assert_eq!(check(&vec![3; LARGEST + 1]), Err(Refused::TooLarge));
    }

    #[test]
    fn a_save_never_overwrites_someone_elses() {
        let (old, new) = (sealed(1), sealed(2));
        assert_eq!(may_replace(None, None, &new), Ok(()));
        assert_eq!(may_replace(Some(&old), Some(&version(&old)), &new), Ok(()));
        assert_eq!(may_replace(Some(&old), Some(&version(&new)), &new), Err(Refused::Changed));
        assert_eq!(may_replace(Some(&old), None, &new), Err(Refused::Changed));
        assert_eq!(may_replace(None, Some(&version(&old)), &new), Err(Refused::Changed));
    }
}
