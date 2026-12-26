//! The pack people save to a phone.
//!
//! Files go in uncompressed, because PDFs barely shrink. That way the size and
//! position of every byte is known before sending the first one: the phone
//! shows honest progress, a broken download can continue where it stopped, and
//! the hub never has to build or store the ZIP.

use std::ops::Range;

/// What goes into the pack.
pub struct Member<B> {
    /// Path inside the ZIP, with forward slashes.
    pub name: String,
    pub bytes: u64,
    pub crc32: u32,
    pub body: B,
}

/// A stretch of the finished ZIP.
#[derive(Debug, PartialEq, Eq)]
pub enum Part {
    Bytes(Vec<u8>),
    /// Part of the member with this index.
    Body(usize, Range<u64>),
}

pub struct Layout {
    parts: Vec<(u64, Part)>,
    pub length: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TooBig {
    Size,
    Count,
    Name,
}

impl Layout {
    pub fn new<B>(members: &[Member<B>]) -> Result<Layout, TooBig> {
        if members.len() > 60_000 {
            return Err(TooBig::Count);
        }
        let mut parts = Vec::new();
        let mut at = 0u64;
        let mut index = Vec::new();
        let small = |n: u64| u32::try_from(n).ok().filter(|n| *n < u32::MAX).ok_or(TooBig::Size);
        for (i, m) in members.iter().enumerate() {
            let name = m.name.as_bytes();
            if name.is_empty()
                || name.len() > 512
                || m.name.starts_with('/')
                || m.name.split('/').any(|p| p == ".." || p.is_empty())
            {
                return Err(TooBig::Name);
            }
            let size = small(m.bytes)?;
            let mut shared = Vec::new();
            // Version 1.0, names in UTF-8, stored, dated 1 January 2026.
            for v in [10u16, 0x0800, 0, 0, 0x5c21] {
                shared.extend(v.to_le_bytes());
            }
            for v in [m.crc32, size, size] {
                shared.extend(v.to_le_bytes());
            }
            shared.extend((name.len() as u16).to_le_bytes());
            shared.extend(0u16.to_le_bytes());

            index.extend(b"PK\x01\x02");
            index.extend(10u16.to_le_bytes());
            index.extend(&shared);
            index.extend([0u8; 10]);
            index.extend(small(at)?.to_le_bytes());
            index.extend(name);

            let mut head = b"PK\x03\x04".to_vec();
            head.extend(&shared);
            head.extend(name);
            let length = head.len() as u64;
            parts.push((at, Part::Bytes(head)));
            at += length;
            if m.bytes > 0 {
                parts.push((at, Part::Body(i, 0..m.bytes)));
            }
            at += m.bytes;
        }
        let start = small(at)?;
        let count = (members.len() as u16).to_le_bytes();
        let mut tail = index;
        let size = small(tail.len() as u64)?;
        tail.extend(b"PK\x05\x06\0\0\0\0");
        tail.extend(count);
        tail.extend(count);
        tail.extend(size.to_le_bytes());
        tail.extend(start.to_le_bytes());
        tail.extend(0u16.to_le_bytes());
        let length = at + tail.len() as u64;
        small(length)?;
        parts.push((at, Part::Bytes(tail)));
        Ok(Layout { parts, length })
    }

    /// The parts that make up one stretch of the ZIP, in order.
    pub fn slice(&self, wanted: Range<u64>) -> Vec<Part> {
        let mut out = Vec::new();
        for (at, part) in &self.parts {
            let length = match part {
                Part::Bytes(b) => b.len() as u64,
                Part::Body(_, r) => r.end,
            };
            let from = wanted.start.max(*at);
            let to = wanted.end.min(at + length);
            if from < to {
                let range = from - at..to - at;
                out.push(match part {
                    Part::Bytes(b) => Part::Bytes(b[range.start as usize..range.end as usize].to_vec()),
                    Part::Body(i, _) => Part::Body(*i, range),
                });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn members() -> Vec<Member<&'static [u8]>> {
        [
            ("index.html", &b"<h1>Hola</h1>"[..]),
            ("documentos/gu\u{ed}a.pdf", b"%PDF-1.7 not really"),
            ("empty.txt", b""),
        ]
        .into_iter()
        .map(|(name, body)| Member { name: name.into(), bytes: body.len() as u64, crc32: crc32fast::hash(body), body })
        .collect()
    }

    fn bytes(members: &[Member<&[u8]>], parts: Vec<Part>) -> Vec<u8> {
        parts
            .into_iter()
            .flat_map(|p| match p {
                Part::Bytes(b) => b,
                Part::Body(i, r) => members[i].body[r.start as usize..r.end as usize].to_vec(),
            })
            .collect()
    }

    #[test]
    fn other_programs_can_open_it() {
        let m = members();
        let zip = Layout::new(&m).unwrap();
        let whole = bytes(&m, zip.slice(0..zip.length));
        assert_eq!(whole.len() as u64, zip.length);
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("pack.zip");
        std::fs::write(&file, &whole).unwrap();
        // Python's zipfile checks every header, name and checksum.
        let script = "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('|'.join(z.namelist())); print(z.read('index.html').decode())";
        let run = std::process::Command::new("python3")
            .args(["-I", "-c", script])
            .arg(&file)
            .env("PYTHONIOENCODING", "utf-8")
            .output()
            .unwrap();
        assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
        assert_eq!(
            String::from_utf8(run.stdout).unwrap(),
            "index.html|documentos/gu\u{ed}a.pdf|empty.txt\n<h1>Hola</h1>\n"
        );
    }

    #[test]
    fn a_download_can_continue_anywhere() {
        let m = members();
        let zip = Layout::new(&m).unwrap();
        let whole = bytes(&m, zip.slice(0..zip.length));
        for cut in 0..=zip.length {
            let mut joined = bytes(&m, zip.slice(0..cut));
            joined.extend(bytes(&m, zip.slice(cut..zip.length)));
            assert_eq!(joined, whole, "cut at {cut}");
        }
        assert!(zip.slice(5..5).is_empty());
    }

    #[test]
    fn unsafe_names_and_sizes_are_refused() {
        let one =
            |name: &str, bytes: u64| Layout::new(&[Member { name: name.into(), bytes, crc32: 0, body: () }]).err();
        for bad in ["", "/etc/passwd", "../up", "a/../../b", "a//b"] {
            assert_eq!(one(bad, 1), Some(TooBig::Name), "{bad:?}");
        }
        assert_eq!(one("big.zim", 5 << 30), Some(TooBig::Size));
        assert_eq!(one("ok.pdf", 1 << 30), None);
    }
}
