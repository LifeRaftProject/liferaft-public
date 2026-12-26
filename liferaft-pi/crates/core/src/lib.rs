//! The rules of Life Raft: what may be shared, how search works, when a notice
//! has expired, who may sign in, and what the network and radios may do.
//!
//! Nothing in this crate opens a socket, starts a program or talks to
//! hardware. It decides; the `liferaft` program carries the decisions out.
//! That split is what lets every rule be tested on any computer.

pub mod access;
pub mod alarm;
pub mod answers;
pub mod backup;
pub mod bands;
pub mod bulletin;
pub mod catalog;
pub mod chat;
pub mod check;
pub mod checklists;
pub mod companion;
pub mod content;
pub mod control;
pub mod health;
pub mod keep;
pub mod label;
pub mod lang;
pub mod link;
pub mod locale;
pub mod logbook;
pub mod mesh;
pub mod mode;
pub mod net;
pub mod notebook;
pub mod own;
pub mod picture;
pub mod places;
mod proto;
pub mod qr;
pub mod radio;
pub mod radios;
pub mod reader;
pub mod ready;
pub mod repeat;
pub mod rescue;
pub mod roll;
pub mod search;
pub mod shelf;
pub mod spare;
pub mod square;
pub mod supplies;
pub mod tiles;
pub mod tools;
pub mod uf2;
pub mod update;
pub mod vault;
pub mod zip;

/// Lower-case hexadecimal, used for keys and checksums everywhere.
pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

/// Reads what [`hex`] writes. Returns `None` for anything else.
pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

/// Random bytes from the operating system.
pub fn random<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    getrandom::fill(&mut out).expect("the operating system provides random numbers");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_round_trip() {
        assert_eq!(hex(&[0, 15, 255]), "000fff");
        assert_eq!(unhex("000fff"), Some(vec![0, 15, 255]));
        assert_eq!(unhex("0"), None);
        assert_eq!(unhex("zz"), None);
        assert_eq!(unhex("é"), None);
    }
}
