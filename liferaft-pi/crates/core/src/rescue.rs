//! A new dashboard password from the owner's own computer, for the day when
//! the password and all recovery codes are gone.
//!
//! That computer has the key that signs updates. Whoever has it can change
//! everything on the hub anyway, so it may also vouch for a one-time password.
//! The file travels on the USB drive that the hub opens by itself. Somebody
//! who only stands in front of the hub can't make one.

use crate::access::Proof;
use crate::update::signed_by;
use ed25519_dalek::{Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};

/// What the file has to be called, at the top of the drive.
pub const NAME: &str = "new-password.liferaft";
/// Bytes that are read at most.
pub const LONGEST: u64 = 4096;
const WHAT: &str = "Life Raft new password 1";

#[derive(Serialize, Deserialize)]
struct Letter {
    /// No other signed file calls itself that.
    what: String,
    /// The hub remembers it, so that a file counts once.
    id: String,
    salt: String,
    proof: String,
}

/// Makes one. Returns the one-time password and the file.
pub fn make(key: &SigningKey) -> (String, String) {
    let (code, Proof { salt, proof, .. }) = Proof::one_time(0);
    let letter = Letter { what: WHAT.into(), id: crate::hex(&crate::random::<8>()), salt, proof };
    let line = serde_json::to_string(&letter).expect("plain text can be written as JSON");
    let signature = crate::hex(&key.sign(line.as_bytes()).to_bytes());
    (code, format!("{line}\n{signature}\n"))
}

/// The name of a file and its one-time password, if the right computer has
/// made it. It works for a day from `now` on.
pub fn open(file: &[u8], key: &VerifyingKey, now: i64) -> Option<(String, Proof)> {
    let mut lines = file.split(|b| *b == b'\n');
    let (first, second) = (lines.next()?, lines.next()?);
    let Letter { what, id, salt, proof } = serde_json::from_slice(first).ok()?;
    signed_by(first, second, key).ok()?;
    let once = Proof { salt, proof, temporary: true, until: now + 24 * 3600, used: false };
    (what == WHAT).then_some((id, once))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::update;

    #[test]
    fn only_the_right_computer_can_make_one() {
        let (ours, strange) = (SigningKey::from_bytes(&[7; 32]), SigningKey::from_bytes(&[8; 32]));
        let (code, file) = make(&ours);
        assert!(file.len() < LONGEST as usize && !file.contains(&code), "the password itself isn't in it");
        let (id, proof) = open(file.as_bytes(), &ours.verifying_key(), 1_000).unwrap();
        assert!(id.len() == 16 && proof.matches(&code.to_lowercase(), 1_000));
        assert!(!proof.matches(&code, 1_000 + 24 * 3600), "it ends after a day");
        assert!(open(file.replace('\n', "\r\n").as_bytes(), &ours.verifying_key(), 0).is_none());

        assert!(open(file.as_bytes(), &strange.verifying_key(), 0).is_none());
        let other = make(&ours).1;
        let mixed = format!("{}\n{}\n", other.lines().next().unwrap(), file.lines().nth(1).unwrap());
        for bad in ["", "\n\n", "{}\n00\n", &mixed, &file[..file.len() - 9]] {
            assert!(open(bad.as_bytes(), &ours.verifying_key(), 0).is_none(), "{bad}");
        }
    }

    #[test]
    fn nothing_else_that_is_signed_counts_as_one() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let line = r#"{"what":"Life Raft update 1","id":"1","salt":"00","proof":"00"}"#;
        let file = format!("{line}\n{}\n", crate::hex(&key.sign(line.as_bytes()).to_bytes()));
        assert!(open(file.as_bytes(), &key.verifying_key(), 0).is_none());
        let password = make(&key).1;
        assert!(update::open(password.as_bytes(), &key.verifying_key()).is_err(), "and it is no update");
    }
}
