//! Protocol buffers: how Meshtastic radios write their messages, and maps what
//! is on them. Only as much of the format as those two need.
//!
//! The format: https://protobuf.dev/programming-guides/encoding/

/// One value of a message.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Value<'a> {
    Number(u64),
    Four(u32),
    Bytes(&'a [u8]),
}

/// The fields of a message, one after the other. Ends at the first odd one.
pub struct Fields<'a>(pub &'a [u8]);

pub fn varint(bytes: &mut &[u8]) -> Option<u64> {
    let mut value = 0u64;
    for i in 0..10 {
        let (first, rest) = bytes.split_first()?;
        *bytes = rest;
        value |= u64::from(first & 0x7F).checked_shl(i * 7)?;
        if first & 0x80 == 0 {
            return Some(value);
        }
    }
    None
}

impl<'a> Iterator for Fields<'a> {
    type Item = (u32, Value<'a>);

    fn next(&mut self) -> Option<Self::Item> {
        let mut rest = self.0;
        self.0 = &[];
        if rest.is_empty() {
            return None;
        }
        let key = varint(&mut rest)?;
        let take = |rest: &mut &'a [u8], n: usize| {
            let (now, later) = rest.split_at_checked(n)?;
            *rest = later;
            Some(now)
        };
        let value = match key & 7 {
            0 => Value::Number(varint(&mut rest)?),
            1 => Value::Bytes(take(&mut rest, 8)?),
            2 => {
                let n = usize::try_from(varint(&mut rest)?).ok()?;
                Value::Bytes(take(&mut rest, n)?)
            }
            5 => Value::Four(u32::from_le_bytes(take(&mut rest, 4)?.try_into().ok()?)),
            _ => return None,
        };
        self.0 = rest;
        Some((u32::try_from(key >> 3).ok()?, value))
    }
}

pub fn bytes(message: &[u8], field: u32) -> Option<&[u8]> {
    Fields(message).find_map(|(n, v)| if let Value::Bytes(b) = v { (n == field).then_some(b) } else { None })
}

pub fn number(message: &[u8], field: u32) -> Option<u64> {
    Fields(message).find_map(|(n, v)| match v {
        Value::Number(x) if n == field => Some(x),
        Value::Four(x) if n == field => Some(x.into()),
        _ => None,
    })
}

/// Writes a message.
#[derive(Default)]
pub struct Message(pub Vec<u8>);

impl Message {
    pub fn varint(&mut self, mut value: u64) {
        while value >= 0x80 {
            self.0.push(value as u8 | 0x80);
            value >>= 7;
        }
        self.0.push(value as u8);
    }

    pub fn number(mut self, field: u32, value: u64) -> Message {
        self.varint(u64::from(field) << 3);
        self.varint(value);
        self
    }

    pub fn four(mut self, field: u32, value: u32) -> Message {
        self.varint(u64::from(field) << 3 | 5);
        self.0.extend(value.to_le_bytes());
        self
    }

    pub fn bytes(mut self, field: u32, value: &[u8]) -> Message {
        self.varint(u64::from(field) << 3 | 2);
        self.varint(value.len() as u64);
        self.0.extend(value);
        self
    }
}
