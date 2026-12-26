//! The hub and a pretend Life Raft Command, from the pairing code to a restart.

use super::*;
use crate::link::{Line, Links};
use ed25519_dalek::{Signer, SigningKey};
use liferaft_core::link::{Link, Pairing, Server};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::time::Duration;

const ID: &str = "11111111-2222-4333-8444-555555555555";
const DEVICE: &str = "aaaaaaaa-2222-4333-8444-555555555555";

fn base64(bytes: &[u8]) -> String {
    const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for three in bytes.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        (0..=three.len()).for_each(|i| out.push(SIGNS[(n >> (18 - 6 * i) & 63) as usize] as char));
    }
    out + &"==="[..(3 - bytes.len() % 3) % 3]
}

struct Command {
    at: SocketAddr,
    key: SigningKey,
    /// What it was sent, and what it answers next.
    heard: Arc<Mutex<Vec<(String, Value)>>>,
    actions: Arc<Mutex<Value>>,
}

impl Command {
    fn der(key: &SigningKey) -> Vec<u8> {
        let front = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
        [&front[..], key.verifying_key().as_bytes()].concat()
    }

    fn start() -> Command {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (at, key) = (listener.local_addr().unwrap(), SigningKey::from_bytes(&[7; 32]));
        let (heard, actions) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(json!([]))));
        let command = Command { at, key: key.clone(), heard: Arc::clone(&heard), actions: Arc::clone(&actions) };
        std::thread::spawn(move || {
            for mut socket in listener.incoming().flatten() {
                let mut all = Vec::new();
                let mut piece = [0; 4096];
                let (path, body) = loop {
                    let n = socket.read(&mut piece).unwrap();
                    all.extend_from_slice(&piece[..n]);
                    let text = String::from_utf8_lossy(&all).into_owned();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
                    let long: usize =
                        head.split("content-length: ").nth(1).unwrap().split("\r\n").next().unwrap().parse().unwrap();
                    if body.len() == long {
                        break (head.split(' ').nth(1).unwrap().to_string(), body.to_string());
                    }
                };
                let sent: Value = serde_json::from_str(&body).unwrap();
                let (code, answer) = match path.rsplit('/').next().unwrap() {
                    "claim" => (202, json!({})),
                    "claimed" => (
                        200,
                        json!({ "state": "approved", "device_id": DEVICE, "server_key": base64(&Command::der(&key)) }),
                    ),
                    _ => (
                        200,
                        json!({ "schema": "liferaft.checkin-answer/1", "counter": sent["counter"], "server_time": 1_800_000_000, "actions": *actions.lock().unwrap() }),
                    ),
                };
                let silent = sent["acks"][0]["state"] == "accepted"
                    && sent["acks"][0]["id"].as_str().unwrap().starts_with("00000003");
                heard.lock().unwrap().push((path, sent));
                if silent {
                    continue;
                }
                let answer = answer.to_string();
                let signature =
                    base64(&key.sign(format!("liferaft-checkin-answer-v1\n{answer}").as_bytes()).to_bytes());
                write!(
                    socket,
                    "HTTP/1.1 {code} OK\r\nX-Life-Raft-Signature: {signature}\r\nConnection: close\r\n\r\n{answer}"
                )
                .unwrap();
            }
        });
        command
    }

    fn code(&self) -> String {
        let server = liferaft_core::hex(&Sha256::digest(Command::der(&self.key)));
        json!({ "id": ID, "code": "a".repeat(32), "server": server }).to_string()
    }

    fn last(&self) -> Value {
        self.heard.lock().unwrap().last().unwrap().1.clone()
    }
}

fn links(raft: &Raft) -> Arc<Links> {
    let Line::Here(links) = &raft.dashboard.link else { panic!("it is in here") };
    Arc::clone(links)
}

#[tokio::test]
async fn nothing_is_told_until_the_owner_adds_the_hub() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async || text(raft.see("/hub/command", &cookie).await).await;
    assert!(see().await.contains("This hub doesn't tell anything to any server."));
    assert!(raft.get("/hub/command").await.status() != StatusCode::OK, "guests have no such page");
    let command = Command::start();
    let join = async |address: &str, code: &str| {
        let form = [("key", key.as_str()), ("do", "join"), ("address", address), ("code", code)];
        location(&raft.send("/hub/command", &cookie, &form).await).to_string()
    };
    assert_eq!(join("command.example", &command.code()).await, "/hub/command?problem=command-address");
    assert_eq!(join("8.8.8.8:4318", &command.code()).await, "/hub/command?problem=command-home");
    assert_eq!(join("192.168.1.20:4318", "{}").await, "/hub/command?problem=command-code");
    assert!(see().await.contains("This hub doesn't tell anything to any server."));
    assert_eq!(join("192.168.1.20:4318", &command.code()).await, "/hub/command?done=command-joining");
    let page = see().await;
    assert!(page.contains("Looking for Command at 192.168.1.20:4318"), "{page}");
    assert!(!page.contains(&"a".repeat(32)), "the code isn't shown again");
    let form = [("key", key.as_str()), ("do", "leave")];
    assert_eq!(location(&raft.send("/hub/command", &cookie, &form).await), "/hub/command?done=command-left");
    assert!(see().await.contains("This hub doesn't tell anything to any server."));
    for file in std::fs::read_dir(raft.dir.path().join("link")).unwrap() {
        let kept = std::fs::read_to_string(file.unwrap().path()).unwrap();
        assert!(!kept.contains("seed"), "the key is gone too: {kept}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn command_asks_and_the_owner_decides() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async || text(raft.see("/hub/command", &cookie).await).await;
    let (command, links) = (Command::start(), links(&raft));
    let round = async || {
        let links = Arc::clone(&links);
        tokio::task::spawn_blocking(move || links.round(Duration::from_millis(50))).await.unwrap();
    };
    let SocketAddr::V4(at) = command.at else { panic!() };
    links.set(Link::new(Server { at }, Pairing::read(&command.code()).unwrap()));
    round().await;
    assert!(see().await.contains("Compare this number in Command"));
    round().await;
    round().await;
    assert!(links.joined());
    let page = see().await;
    assert!(page.contains("Connected") && page.contains("last answered a moment ago"), "{page}");
    let sent = command.last();
    assert_eq!((&sent["counter"], &sent["status"]["supports"]), (&json!(1), &json!(["refresh_status"])));
    for secret in [PASSWORD, "a private password", "Life Raft Guest", "192.168"] {
        assert!(!sent.to_string().contains(secret), "{secret}");
    }

    let ask = |id: &str| {
        let id = format!("{id}-2222-4333-8444-555555555555");
        *command.actions.lock().unwrap() = json!([{ "id": id, "type": "restart", "params": {}, "expires_in": 60 }]);
    };
    let now = async || {
        raft.send("/hub/command", &cookie, &[("key", &key), ("do", "now")]).await;
        round().await;
    };
    ask("00000001");
    now().await;
    now().await;
    assert_eq!(command.last()["acks"][0]["state"], "refused");
    assert!(!raft.hub.line.status().unwrap().notes.iter().any(|n| n.contains("estart")));

    let form = [("key", key.as_str()), ("do", "restarts"), ("on", "1")];
    assert_eq!(location(&raft.send("/hub/command", &cookie, &form).await), "/hub/command?done=saved");
    ask("00000002");
    round().await;
    let last = command.last();
    assert_eq!(last["acks"][0]["state"], "accepted", "Command hears of it before the hub goes: {last}");
    // Contact is lost just before a restart. Then the hub stays, and says so.
    let restarts = || raft.hub.line.status().unwrap().notes.iter().filter(|n| n.contains("estart")).count();
    let before = restarts();
    ask("00000003");
    now().await;
    assert_eq!(command.last()["acks"][0]["state"], "accepted");
    assert_eq!(restarts(), before, "it stays up");
    *command.actions.lock().unwrap() = json!([]);
    now().await;
    let last = command.last();
    assert!(last["acks"].as_array().unwrap().iter().any(|a| a["state"] == "failed"), "{last}");
    ask("00000004");
    now().await;
    // The hub is back, with another number for this start.
    let again = Links::open(&raft.dir.path().join("link"), "another start", raft.hub.line.clone());
    let again = Arc::new(again);
    let there = Arc::clone(&again);
    tokio::task::spawn_blocking(move || there.round(Duration::from_millis(50))).await.unwrap();
    assert_eq!(command.last()["acks"][0]["state"], "done");
    assert_eq!(command.last()["status"]["supports"], json!(["refresh_status", "restart"]));
}
