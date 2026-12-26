//! Checking in with Life Raft Command, a server that the owner may run at home.
//!
//! It is off until the owner turns it on, and nothing on the hub needs it. The
//! hub always begins: it says how it is doing and gets back what the owner has
//! asked for in Command. Both sides sign what they say. Nothing here opens a
//! connection; that is up to the program.
//!
//! The form of the messages is in `liferaft-shared/schemas/check-in.json` and
//! `check-in-answer.json`.

use crate::control::{Brief, Secret};
use crate::health::Supply;
use crate::mesh::unbase64;
use crate::net::Zone;
use crate::{hex, random, unhex};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::net::{Ipv4Addr, SocketAddrV4};

/// What stands in front of an Ed25519 key in the form that Command uses (DER,
/// SubjectPublicKeyInfo, RFC 8410).
const DER: [u8; 12] = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];

/// The port that Command has for devices unless its owner picks another.
pub const PORT: u16 = 4318;

/// So many numbers of actions are kept, to do each only once.
const REMEMBERED: usize = 32;

/// So far the counter goes ahead when Command has seen a higher one, which
/// happens when the card has lost the newest copy of this file.
const LEAP: u64 = 1000;

/// Seconds between two check-ins, and the longest wait after failures.
pub const EVERY: u32 = 300;
const LONGEST: u32 = 3600;

/// Where Command answers devices: its own port for them, in the home network.
/// What goes there is signed but not encrypted, and there is nothing in it that
/// would have to stay secret.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Server {
    pub at: SocketAddrV4,
}

impl Server {
    /// Reads "192.168.1.20", "192.168.1.20:4318" or that with "http://".
    pub fn read(text: &str) -> Result<Server, Trouble> {
        let text = text.trim().trim_end_matches('/');
        if text.starts_with("https://") {
            return Err(Trouble::Open);
        }
        let text = text.strip_prefix("http://").unwrap_or(text);
        let at = match text.parse::<Ipv4Addr>() {
            Ok(ip) => SocketAddrV4::new(ip, PORT),
            Err(_) => text.parse().map_err(|_| Trouble::Address)?,
        };
        if at.port() == 0 {
            return Err(Trouble::Address);
        }
        if at_home(*at.ip()) { Ok(Server { at }) } else { Err(Trouble::Open) }
    }
}

/// Whether an address belongs to a home network. The hub's own networks don't
/// count, so a guest can't pose as Command.
pub fn at_home(at: Ipv4Addr) -> bool {
    at.is_private() && ![Zone::Owner, Zone::Guest].iter().any(|z| z.contains(at))
}

/// What Command shows when the owner adds a device. It works once.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pairing {
    pub id: String,
    pub code: String,
    /// The SHA-256 of the server's key.
    pub server: String,
}

impl std::fmt::Debug for Pairing {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Pairing(hidden)")
    }
}

impl Pairing {
    pub fn read(text: &str) -> Result<Pairing, Trouble> {
        let p: Pairing = serde_json::from_str(text.trim()).map_err(|_| Trouble::Code)?;
        let code = p.code.len() == 32 && p.code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        let server = p.server.len() == 64 && unhex(&p.server).is_some();
        if is_id(&p.id) && code && server { Ok(p) } else { Err(Trouble::Code) }
    }
}

fn is_id(text: &str) -> bool {
    text.len() == 36 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f' | b'-'))
}

/// Why it doesn't work.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Trouble {
    /// That isn't an address.
    Address,
    /// Not an address in the home network.
    Open,
    /// That isn't the text from Command.
    Code,
    /// Nobody answers there.
    Nobody,
    /// Something answers, but it isn't the server that made the code.
    Stranger,
    /// Command doesn't take the code, or no longer knows this hub.
    Denied,
    /// Command answers something that the hub doesn't understand.
    Confused,
    /// The memory card didn't take it.
    Card,
}

impl Trouble {
    /// For the address of the page that explains it.
    pub fn code(self) -> &'static str {
        match self {
            Trouble::Address => "command-address",
            Trouble::Open => "command-home",
            Trouble::Code => "command-code",
            Trouble::Nobody => "command-nobody",
            Trouble::Stranger => "command-stranger",
            Trouble::Denied => "command-denied",
            Trouble::Confused => "command-confused",
            Trouble::Card => "save",
        }
    }
}

/// How far the two have come.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case", tag = "is")]
pub enum Stage {
    /// Command has yet to hear of the code.
    New { pairing: Pairing },
    /// The owner compares the number of the key in Command.
    Waiting { id: String, server: String },
    /// `key` is the server's, and `device` is what Command calls this hub.
    Joined { device: String, key: String },
}

/// Something the owner has asked for in Command.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    RefreshStatus,
    Restart,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ack {
    pub id: String,
    pub state: Outcome,
    pub detail: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Accepted,
    Done,
    Failed,
    Refused,
}

/// All that the hub keeps about this, in one private file.
#[derive(Clone, Serialize, Deserialize)]
pub struct Link {
    pub server: Server,
    /// Made here and never sent anywhere.
    seed: String,
    pub stage: Stage,
    /// The number of the last check-in. It only goes up.
    counter: u64,
    /// The last actions, so that none is done twice.
    handled: Vec<String>,
    /// What Command still has to hear.
    acks: Vec<Ack>,
    /// The owner lets Command restart the hub.
    pub may_restart: bool,
    /// The restart that is under way, and the start that it should end.
    going: Option<(String, String)>,
}

/// What came of a check-in.
#[derive(Debug, PartialEq, Eq)]
pub struct Heard {
    /// To be done now. The rest is answered already.
    pub act: Vec<(String, Action)>,
}

/// A request that is ready to go out: the path, the headers and the bytes.
#[derive(Debug, PartialEq, Eq)]
pub struct Letter {
    pub path: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Link {
    pub fn new(server: Server, pairing: Pairing) -> Link {
        Link {
            server,
            seed: hex(&random::<32>()),
            stage: Stage::New { pairing },
            counter: 0,
            handled: vec![],
            acks: vec![],
            may_restart: false,
            going: None,
        }
    }

    /// Whether a file that was read back makes sense.
    pub fn is_sound(&self) -> bool {
        unhex(&self.seed).is_some_and(|s| s.len() == 32)
    }

    fn key(&self) -> SigningKey {
        let mut seed = [0; 32];
        // `is_sound` was asked before.
        if let Some(bytes) = unhex(&self.seed).filter(|b| b.len() == 32) {
            seed.copy_from_slice(&bytes);
        }
        SigningKey::from_bytes(&seed)
    }

    fn der(&self) -> Vec<u8> {
        [&DER[..], self.key().verifying_key().as_bytes()].concat()
    }

    /// The number that the owner compares with the one in Command.
    pub fn number(&self) -> String {
        hex(&Sha256::digest(self.der()))
    }

    fn signed(&self, purpose: &str, body: &[u8]) -> String {
        let text = [format!("liferaft-{purpose}-v1\n").as_bytes(), body].concat();
        base64(&self.key().sign(&text).to_bytes())
    }

    /// The newest copy of the file was lost, so an action may be missing in
    /// it. Whatever Command still has open is turned down then, not repeated.
    pub fn in_doubt(&mut self) {
        self.counter += LEAP;
        self.handled.clear();
        self.handled.push(DOUBT.into());
    }

    /// The next thing to send. The counter has to be on the card before it
    /// goes out, so save this first.
    pub fn next(&mut self, status: Option<&Brief>, now: Option<i64>) -> Letter {
        match &self.stage {
            Stage::New { pairing } => {
                let proof = ["liferaft-command-v1", &pairing.id, &pairing.code, "Pi"].join("\n");
                let body = json!({
                    "token_id": pairing.id, "pairing_code": pairing.code, "public_key": base64(&self.der()),
                    "signature": base64(&self.key().sign(proof.as_bytes()).to_bytes()),
                });
                Letter { path: "/api/v1/enrollment/claim", headers: vec![], body: body.to_string().into_bytes() }
            }
            Stage::Waiting { id, .. } => {
                let body = json!({ "token_id": id }).to_string().into_bytes();
                let headers = vec![("x-life-raft-signature", self.signed("claim", &body))];
                Letter { path: "/api/v1/enrollment/claimed", headers, body }
            }
            Stage::Joined { device, .. } => {
                let device = device.clone();
                self.counter += 1;
                let body = report(self.counter, status, now, self.may_restart, &self.acks).to_string().into_bytes();
                let headers =
                    vec![("x-life-raft-device", device), ("x-life-raft-signature", self.signed("checkin", &body))];
                Letter { path: "/api/v1/device/checkin", headers, body }
            }
        }
    }

    /// What Command has answered. After this the link has to be saved, before
    /// any of the actions is done.
    pub fn heard(&mut self, code: u16, signature: Option<&str>, body: &[u8]) -> Result<Heard, Trouble> {
        let nothing = Heard { act: vec![] };
        let read = || serde_json::from_slice::<Value>(body).map_err(|_| Trouble::Confused);
        match self.stage.clone() {
            Stage::New { pairing } => match code {
                202 => {
                    self.stage = Stage::Waiting { id: pairing.id, server: pairing.server };
                    Ok(nothing)
                }
                403 | 410 => Err(Trouble::Denied),
                _ => Err(Trouble::Confused),
            },
            Stage::Waiting { server, .. } => match code {
                200 => {
                    let said = read()?;
                    match said["state"].as_str() {
                        Some("waiting") => return Ok(nothing),
                        Some("approved") => {}
                        _ => return Err(Trouble::Confused),
                    }
                    let text = |key: &str| said[key].as_str().unwrap_or_default().to_string();
                    let (device, key) = (text("device_id"), text("server_key"));
                    let der =
                        unbase64(&key).filter(|k| k.len() == 44 && k.starts_with(&DER)).ok_or(Trouble::Stranger)?;
                    if hex(&Sha256::digest(&der)) != server || !is_id(&device) {
                        return Err(Trouble::Stranger);
                    }
                    self.stage = Stage::Joined { device, key };
                    Ok(nothing)
                }
                403 | 410 => Err(Trouble::Denied),
                _ => Err(Trouble::Confused),
            },
            Stage::Joined { key, .. } => match code {
                200 => {
                    if !signed_by(&key, signature, body) {
                        return Err(Trouble::Stranger);
                    }
                    let said = read()?;
                    // An answer to an older check-in, kept by somebody.
                    if said["counter"].as_u64() != Some(self.counter) {
                        return Err(Trouble::Stranger);
                    }
                    self.acks.clear();
                    let asked = said["actions"].as_array().cloned().unwrap_or_default();
                    Ok(self.take(&asked))
                }
                403 => Err(Trouble::Denied),
                409 => {
                    self.counter += LEAP;
                    Err(Trouble::Confused)
                }
                _ => Err(Trouble::Confused),
            },
        }
    }

    fn take(&mut self, asked: &[Value]) -> Heard {
        let doubt = self.handled.first().is_some_and(|h| h == DOUBT);
        if doubt {
            self.handled.clear();
        }
        let mut act = vec![];
        for one in asked.iter().take(REMEMBERED) {
            let Some(id) = one["id"].as_str().filter(|id| is_id(id)) else { continue };
            if self.handled.iter().any(|h| h == id) {
                // Command hasn't heard yet that this was done.
                if !self.acks.iter().any(|a| a.id == id) {
                    self.answer(id, Outcome::Done, "done before");
                }
                continue;
            }
            self.handled.push(id.into());
            let over = one["expires_in"].as_i64().is_none_or(|s| s <= 0);
            let action = Action::deserialize(&one["type"]).ok();
            match action {
                _ if over => self.answer(id, Outcome::Refused, "too late"),
                _ if doubt => self.answer(id, Outcome::Refused, "the hub has lost its notes about earlier actions"),
                None => self.answer(id, Outcome::Refused, "this hub can't do that"),
                Some(Action::Restart) if !self.may_restart => {
                    self.answer(id, Outcome::Refused, "not allowed on this hub");
                }
                Some(Action::RefreshStatus) => {
                    self.answer(id, Outcome::Done, "");
                    act.push((id.to_string(), Action::RefreshStatus));
                }
                Some(Action::Restart) => {
                    self.answer(id, Outcome::Accepted, "");
                    act.push((id.to_string(), Action::Restart));
                }
            }
        }
        let extra = self.handled.len().saturating_sub(REMEMBERED);
        self.handled.drain(..extra);
        Heard { act }
    }

    /// Says how an action went. It goes out with the next check-in.
    pub fn answer(&mut self, id: &str, state: Outcome, detail: &str) {
        self.acks.retain(|a| a.id != id);
        self.acks.push(Ack { id: id.into(), state, detail: detail.into() });
    }

    /// The hub is about to restart, because Command asked for it.
    pub fn going(&mut self, id: &str, boot: &str) {
        self.going = Some((id.into(), boot.into()));
    }

    /// This part has started. `boot` tells one start of the hub from another.
    pub fn started(&mut self, boot: &str) {
        if let Some((id, before)) = self.going.take() {
            if before == boot {
                self.answer(&id, Outcome::Failed, "the hub didn't restart");
            } else {
                self.answer(&id, Outcome::Done, "");
            }
        }
    }

    /// Whether Command waits to hear something.
    pub fn has_news(&self) -> bool {
        !self.acks.is_empty()
    }
}

/// What the dashboard can ask the part that checks in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "kebab-case")]
pub enum LinkAsk {
    View,
    Join {
        address: String,
        code: Secret,
    },
    /// Forgets Command, and the key that it knows this hub by.
    Leave,
    Restarts {
        on: bool,
    },
    /// Checks in now instead of at the next time.
    Now,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "answer", rename_all = "kebab-case")]
pub enum LinkAnswer {
    Done,
    View(View),
    No {
        why: Trouble,
    },
    /// The part for this doesn't answer.
    Silent,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct View {
    /// "off", "new", "waiting" or "joined".
    pub stage: String,
    pub address: String,
    pub number: String,
    pub may_restart: bool,
    /// Seconds since Command last answered, since this start of the hub.
    pub heard: Option<u64>,
    pub trouble: Option<Trouble>,
}

impl Link {
    pub fn view(&self, heard: Option<u64>, trouble: Option<Trouble>) -> View {
        let stage = match self.stage {
            Stage::New { .. } => "new",
            Stage::Waiting { .. } => "waiting",
            Stage::Joined { .. } => "joined",
        };
        let (address, number) = (self.server.at.to_string(), self.number());
        View { stage: stage.into(), address, number, may_restart: self.may_restart, heard, trouble }
    }
}

/// Stands first in the list of actions when that list may have gaps.
const DOUBT: &str = "?";

/// Seconds until the next try, after so many failures in a row.
pub fn pause(stage: &Stage, failures: u32) -> u32 {
    let joined = matches!(stage, Stage::Joined { .. });
    match failures {
        0 if joined => EVERY,
        // After a start of the hub, the network needs a moment.
        1.. if joined => (30 << (failures - 1).min(9)).min(LONGEST),
        _ => (10 << failures.min(9)).min(LONGEST),
    }
}

/// The usual kind, which the server expects.
fn base64(bytes: &[u8]) -> String {
    const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for three in bytes.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        (0..4).for_each(|i| {
            out.push(if i > three.len() { '=' } else { SIGNS[(n >> (18 - 6 * i) & 63) as usize] as char })
        });
    }
    out
}

fn signed_by(key: &str, signature: Option<&str>, body: &[u8]) -> bool {
    let check = || {
        let der = unbase64(key)?;
        let key = VerifyingKey::from_bytes(der.get(DER.len()..)?.try_into().ok()?).ok()?;
        let signature = Signature::from_slice(&unbase64(signature?)?).ok()?;
        key.verify(&[b"liferaft-checkin-answer-v1\n", body].concat(), &signature).ok()
    };
    check().is_some()
}

/// What Command gets to know. Whatever isn't known is null. There are no
/// names, messages, places, passwords, addresses or numbers of guests in it.
fn report(counter: u64, status: Option<&Brief>, now: Option<i64>, may_restart: bool, acks: &[Ack]) -> Value {
    let health = status.map(|s| &s.health);
    let battery = health.and_then(|h| h.battery);
    let sure = status.is_some_and(|s| s.clock.checked());
    let time = now.filter(|t| sure && (1_577_836_800..=4_102_444_800).contains(t));
    let mut supports = vec![Action::RefreshStatus];
    if may_restart {
        supports.push(Action::Restart);
    }
    json!({
        "schema": "liferaft.checkin/1",
        "counter": counter,
        "clock": { "unix": time, "quality": if time.is_some() { "set" } else { "unverified" } },
        "next_seconds": EVERY,
        "sleeping": false,
        "status": {
            "firmware": status.map_or(env!("CARGO_PKG_VERSION"), |s| &s.version),
            "board": "raspberry-pi-4",
            "content_version": null,
            "supports": supports,
            "languages": ["en", "es"],
            "battery": {
                "percent": battery.map(|b| b.percent.min(100)),
                "state": battery.map_or("unknown", |b| if b.charging { "charging" } else { "discharging" }),
            },
            "undervoltage": health.and_then(|h| h.supply).map(|s| s == Supply::Low),
            "storage": health.and_then(|h| h.storage).filter(|(_, all)| *all > 0)
                .map(|(free, all)| json!({ "free_bytes": free, "total_bytes": all })),
            "selftest": null,
            "backup": null,
            "restore_tested": null,
            "radio": null,
            "guest_wifi": null,
            "returned_update": status.and_then(|s| s.failed.as_ref()),
        },
        "acks": acks.iter().map(|a| json!({ "id": a.id, "state": a.state, "detail": a.detail })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "11111111-2222-4333-8444-555555555555";
    const DEVICE: &str = "aaaaaaaa-2222-4333-8444-555555555555";

    fn der(key: &SigningKey) -> Vec<u8> {
        [&DER[..], key.verifying_key().as_bytes()].concat()
    }

    fn pairing(server: &SigningKey) -> Pairing {
        let text = json!({ "id": ID, "code": "a".repeat(32), "server": hex(&Sha256::digest(der(server))) });
        Pairing::read(&text.to_string()).unwrap()
    }

    fn joined(server: &SigningKey) -> Link {
        let mut link = Link::new(Server::read("192.168.1.20").unwrap(), pairing(server));
        assert_eq!(link.next(None, None).path, "/api/v1/enrollment/claim");
        link.heard(202, None, b"{}").unwrap();
        assert_eq!(link.next(None, None).path, "/api/v1/enrollment/claimed");
        link.heard(200, None, br#"{"state":"waiting"}"#).unwrap();
        assert!(matches!(link.stage, Stage::Waiting { .. }));
        let yes = json!({ "state": "approved", "device_id": DEVICE, "server_key": base64(&der(server)) });
        link.heard(200, None, yes.to_string().as_bytes()).unwrap();
        assert!(matches!(link.stage, Stage::Joined { .. }));
        link
    }

    /// Checks in once, and the server asks for these.
    fn ask(link: &mut Link, server: &SigningKey, actions: Value) -> (Value, Result<Heard, Trouble>) {
        let letter = link.next(None, None);
        let sent: Value = serde_json::from_slice(&letter.body).unwrap();
        let answer = json!({ "schema": "liferaft.checkin-answer/1", "counter": sent["counter"], "server_time": 1_800_000_000, "actions": actions });
        let body = answer.to_string().into_bytes();
        let signature = base64(&server.sign(&[b"liferaft-checkin-answer-v1\n", &body[..]].concat()).to_bytes());
        (sent, link.heard(200, Some(&signature), &body))
    }

    fn id(n: usize) -> String {
        format!("{n:08}-2222-4333-8444-555555555555")
    }

    #[test]
    fn only_addresses_at_home() {
        for good in ["192.168.1.20", "http://192.168.1.20:4318/", " 10.0.0.5:4318 "] {
            assert_eq!(Server::read(good).unwrap().at.port(), 4318, "{good}");
        }
        for (bad, why) in [
            ("8.8.8.8", Trouble::Open),
            ("127.0.0.1:4318", Trouble::Open),
            ("169.254.1.1", Trouble::Open),
            // Our own networks: a guest must not pose as Command.
            ("192.168.50.7", Trouble::Open),
            ("192.168.51.7:4318", Trouble::Open),
            ("https://192.168.1.20", Trouble::Open),
            ("192.168.1.20:0", Trouble::Address),
            ("192.168.1.20/x", Trouble::Address),
            ("example.com", Trouble::Address),
            ("", Trouble::Address),
        ] {
            assert_eq!(Server::read(bad), Err(why), "{bad}");
        }
    }

    #[test]
    fn a_code_has_to_be_whole() {
        let server = SigningKey::from_bytes(&[7; 32]);
        let good = serde_json::to_value(pairing(&server)).unwrap();
        for (key, value) in [("id", "x"), ("code", "short"), ("code", "a b"), ("server", "00"), ("more", "x")] {
            let mut bad = good.clone();
            bad[key] = value.into();
            assert_eq!(Pairing::read(&bad.to_string()), Err(Trouble::Code), "{key}");
        }
        assert!(!format!("{:?}", pairing(&server)).contains("aaaa"));
    }

    #[test]
    fn another_server_is_noticed() {
        let (server, other) = (SigningKey::from_bytes(&[7; 32]), SigningKey::from_bytes(&[8; 32]));
        let mut link = Link::new(Server::read("192.168.1.20").unwrap(), pairing(&server));
        link.heard(202, None, b"{}").unwrap();
        let yes = json!({ "state": "approved", "device_id": DEVICE, "server_key": base64(&der(&other)) });
        assert_eq!(link.heard(200, None, yes.to_string().as_bytes()), Err(Trouble::Stranger));
        assert!(matches!(link.stage, Stage::Waiting { .. }));

        let mut link = joined(&server);
        let (_, heard) =
            ask(&mut link, &other, json!([{ "id": id(1), "type": "refresh_status", "params": {}, "expires_in": 60 }]));
        assert_eq!(heard, Err(Trouble::Stranger));
        assert!(!link.has_news());
        // An older answer of the right one.
        let old = joined(&server).next(None, None);
        assert_eq!(old.headers.len(), 2);
        let body = br#"{"counter":99,"actions":[]}"#;
        let signature = base64(&server.sign(&[b"liferaft-checkin-answer-v1\n", &body[..]].concat()).to_bytes());
        link.next(None, None);
        assert_eq!(link.heard(200, Some(&signature), body), Err(Trouble::Stranger));
        assert_eq!(link.heard(200, None, body), Err(Trouble::Stranger));
    }

    #[test]
    fn each_action_once() {
        let server = SigningKey::from_bytes(&[7; 32]);
        let mut link = joined(&server);
        link.may_restart = true;
        let restart = json!([{ "id": id(1), "type": "restart", "params": {}, "expires_in": 60 }]);
        let (_, heard) = ask(&mut link, &server, restart.clone());
        assert_eq!(heard.unwrap().act, [(id(1), Action::Restart)]);
        // It goes off before the next check-in, and comes back from its file.
        let mut link: Link = serde_json::from_slice(&serde_json::to_vec(&link).unwrap()).unwrap();
        assert!(link.is_sound());
        link.going(&id(1), "first");
        link.started("second");
        let (sent, heard) = ask(&mut link, &server, restart.clone());
        assert_eq!(sent["acks"], json!([{ "id": id(1), "state": "done", "detail": "" }]));
        assert_eq!(heard.unwrap().act, []);
        let (sent, _) = ask(&mut link, &server, restart);
        assert_eq!(sent["acks"][0]["state"], "done");
        link.going(&id(2), "second");
        link.started("second");
        assert_eq!(link.acks.last().unwrap().state, Outcome::Failed);
        // Far more than it keeps
        for n in 10..60 {
            let one = json!([{ "id": id(n), "type": "refresh_status", "params": {}, "expires_in": 60 }]);
            assert_eq!(ask(&mut link, &server, one).1.unwrap().act.len(), 1);
        }
        assert_eq!(link.handled.len(), REMEMBERED);
    }

    #[test]
    fn what_the_owner_does_not_allow_is_refused() {
        let server = SigningKey::from_bytes(&[7; 32]);
        let mut link = joined(&server);
        let one =
            |n: usize, kind: &str, left: i64| json!({ "id": id(n), "type": kind, "params": {}, "expires_in": left });
        let asked =
            json!([one(1, "restart", 60), one(2, "factory_reset", 60), one(3, "refresh_status", 0), { "id": "x" }, 5]);
        assert_eq!(ask(&mut link, &server, asked).1.unwrap().act, []);
        assert_eq!(link.acks.len(), 3);
        assert!(link.acks.iter().all(|a| a.state == Outcome::Refused));
        // Without the notes about earlier actions, nothing old is done again.
        link.may_restart = true;
        let before = link.counter;
        link.in_doubt();
        assert!(link.counter > before);
        assert_eq!(ask(&mut link, &server, json!([one(4, "restart", 60)])).1.unwrap().act, []);
        assert_eq!(ask(&mut link, &server, json!([one(5, "restart", 60)])).1.unwrap().act.len(), 1);
    }

    #[test]
    fn what_is_unknown_is_null() {
        let sent = report(1, None, Some(1_800_000_000), false, &[]);
        assert_eq!(sent["clock"], json!({ "unix": null, "quality": "unverified" }));
        for key in ["storage", "undervoltage", "selftest", "radio", "guest_wifi"] {
            assert!(sent["status"][key].is_null(), "{key}");
        }
        assert_eq!(sent["status"]["battery"], json!({ "percent": null, "state": "unknown" }));
        assert_eq!(sent["status"]["supports"], json!(["refresh_status"]));
    }

    #[test]
    fn it_waits_longer_each_time() {
        let server = SigningKey::from_bytes(&[7; 32]);
        let link = joined(&server);
        assert_eq!([0, 1, 2, 3, 5, 8, 90].map(|n| pause(&link.stage, n)), [300, 30, 60, 120, 480, 3600, 3600]);
    }
}
