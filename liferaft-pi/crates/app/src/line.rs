//! The line between the websites and the parts that touch the device.
//!
//! On the Pi each is a socket that only Life Raft's own users can open. In the
//! preview and the tests both ends are in one program. Each request is one
//! line of JSON, and so is each answer.

use liferaft_core::control::{Answer, Ask, Caller, Controller, Device, No, Setup, Status};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Longer than any request or answer.
const LONGEST: u64 = 256 * 1024;
/// Turning a network on can take most of a minute on a busy Pi.
const PATIENCE: Duration = Duration::from_secs(120);

/// The device part, with the clock it counts by.
pub struct Desk {
    controller: Mutex<Controller<Box<dyn Device + Send>>>,
    started: Instant,
}

impl Desk {
    pub fn new(device: Box<dyn Device + Send>, setup: Setup) -> Desk {
        Desk { controller: Mutex::new(Controller::start(device, setup, 0)), started: Instant::now() }
    }

    fn lock(&self) -> MutexGuard<'_, Controller<Box<dyn Device + Send>>> {
        // A fault may have left a network half switched. Starting again puts
        // everything back into a known state.
        self.controller.lock().unwrap_or_else(|_| {
            eprintln!("a change stopped halfway, so the device part starts again");
            std::process::exit(70)
        })
    }

    pub fn answer(&self, ask: Ask) -> Answer {
        let mut controller = self.lock();
        controller.answer(ask, self.started.elapsed().as_secs())
    }

    pub fn tick(&self) {
        let mut controller = self.lock();
        controller.tick(self.started.elapsed().as_secs());
    }

    /// What it does that much later.
    #[cfg(test)]
    pub fn tick_after(&self, seconds: u64) {
        self.lock().tick(self.started.elapsed().as_secs() + seconds);
    }
}

/// How to reach the device part.
#[derive(Clone)]
pub enum Line {
    Here(Arc<Desk>),
    Socket(PathBuf),
}

impl Line {
    /// Waits for the answer. Never fails: a device part that doesn't answer is
    /// one of the answers.
    pub fn ask(&self, ask: Ask) -> Answer {
        match self {
            Line::Here(desk) => desk.answer(ask),
            Line::Socket(path) => call(path, &ask, PATIENCE).unwrap_or_else(|e| {
                eprintln!("the device part did not answer: {e}");
                Answer::No { why: No::Silent }
            }),
        }
    }

    pub async fn ask_from_page(&self, ask: Ask) -> Answer {
        let line = self.clone();
        let answer = tokio::task::spawn_blocking(move || line.ask(ask)).await;
        answer.unwrap_or(Answer::No { why: No::Silent })
    }

    pub fn status(&self) -> Option<Status> {
        self.status_within(PATIENCE)
    }

    /// The same for somebody who can do without it.
    pub fn status_within(&self, patience: Duration) -> Option<Status> {
        let answer = match self {
            Line::Here(desk) => desk.answer(Ask::Status),
            Line::Socket(path) => call(path, &Ask::Status, patience)
                .inspect_err(|e| eprintln!("the device part did not say how it is: {e}"))
                .ok()?,
        };
        if let Answer::Status(status) = answer { Some(*status) } else { None }
    }
}

/// One question and its answer.
pub fn call<A: DeserializeOwned>(path: &Path, ask: &impl Serialize, patience: Duration) -> io::Result<A> {
    let mut socket = UnixStream::connect(path)?;
    socket.set_read_timeout(Some(patience))?;
    socket.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut line = serde_json::to_vec(ask)?;
    line.push(b'\n');
    socket.write_all(&line)?;
    let mut answer = String::new();
    BufReader::new(socket.take(LONGEST)).read_line(&mut answer)?;
    serde_json::from_str(&answer).map_err(io::Error::other)
}

/// Which part a user is, by the names from when the system was built.
struct Parts(Vec<(u32, Caller)>);

impl Parts {
    fn from_users(list: &str) -> Parts {
        let number = |name: &str| {
            let line = list.lines().find_map(|l| l.strip_prefix(name)?.strip_prefix(':'))?;
            line.split(':').nth(1)?.parse().ok()
        };
        let known = [
            ("liferaft-owner", Caller::Dashboard),
            ("liferaft-screen", Caller::Screen),
            ("liferaft-radio", Caller::Radio),
            ("liferaft-link", Caller::Link),
        ];
        let mut parts: Vec<_> = known.into_iter().filter_map(|(name, who)| Some((number(name)?, who))).collect();
        // Whoever answers may also ask itself, and so may the one who can do
        // everything anyway.
        let own = rustix::process::getuid().as_raw();
        parts.retain(|(id, _)| *id != own);
        parts.extend([(own, Caller::Device), (0, Caller::Device)]);
        Parts(parts)
    }

    fn who(&self, socket: &UnixStream) -> Option<Caller> {
        let user = rustix::net::sockopt::socket_peercred(socket).ok()?.uid.as_raw();
        self.0.iter().find(|(id, _)| *id == user).map(|(_, who)| *who)
    }
}

/// Answers one line with another. `None` if the question made no sense.
type Answering = dyn Fn(Caller, &str) -> Option<Vec<u8>> + Send + Sync;

/// Answers questions about the device until the program ends.
pub fn listen(desk: Arc<Desk>, path: &Path) -> io::Result<()> {
    let answer = move |who: Caller, line: &str| {
        let ask: Ask = serde_json::from_str(line).ok()?;
        let answer = if who.may(&ask) { desk.answer(ask) } else { Answer::No { why: No::NotYours } };
        serde_json::to_vec(&answer).ok()
    };
    open(path, Arc::new(answer))
}

/// Opens a socket and lets every question have a thread of its own.
pub fn open(path: &Path, answering: Arc<Answering>) -> io::Result<()> {
    let _ = std::fs::remove_file(path);
    let listener = UnixListener::bind(path)?;
    // The folder belongs to a group that only the dashboard and the screen
    // are in.
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o660))?;
    let parts = Parts::from_users(&std::fs::read_to_string("/etc/passwd").unwrap_or_default());
    std::thread::Builder::new().name("line".into()).spawn(move || {
        for socket in listener.incoming().flatten() {
            let Some(who) = parts.who(&socket) else { continue };
            let answering = Arc::clone(&answering);
            let answer = move || {
                if let Err(e) = respond(&*answering, who, socket) {
                    eprintln!("a request was dropped: {e}");
                }
            };
            let _ = std::thread::Builder::new().name("request".into()).spawn(answer);
        }
    })?;
    Ok(())
}

fn respond(answering: &Answering, who: Caller, mut socket: UnixStream) -> io::Result<()> {
    socket.set_read_timeout(Some(Duration::from_secs(5)))?;
    socket.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut line = String::new();
    BufReader::new((&socket).take(LONGEST)).read_line(&mut line)?;
    // The text itself isn't repeated in the log. It may hold a password.
    let mut answer = answering(who, &line).ok_or(io::Error::other("it made no sense"))?;
    answer.push(b'\n');
    socket.write_all(&answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use liferaft_core::net::Pretend;

    fn desk(dir: &Path) -> Arc<Desk> {
        Arc::new(Desk::new(Box::new(Pretend::with_radios(1)), Setup::without_updates(dir)))
    }

    #[test]
    fn the_socket_carries_requests_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("control.sock");
        listen(desk(dir.path()), &path).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o660);
        let line = Line::Socket(path.clone());
        assert!(line.status().unwrap().network.guest.is_none());
        assert_eq!(line.ask(Ask::Welcome { on: false }), Answer::Done);
        assert!(!line.status().unwrap().welcome);

        for nonsense in ["\n", "{\"ask\":\"run\"}\n", "\u{0}\u{1}\n", "x"] {
            let mut socket = UnixStream::connect(&path).unwrap();
            socket.write_all(nonsense.as_bytes()).unwrap();
            socket.shutdown(std::net::Shutdown::Write).unwrap();
            let mut back = String::new();
            socket.read_to_string(&mut back).unwrap();
            assert_eq!(back, "", "{nonsense:?}");
        }
        assert!(line.status().is_some(), "still answering");
    }

    #[test]
    fn parts_are_known_by_their_users() {
        let list = "root:x:0:0:root:/root:/bin/bash\nliferaft-owner:x:971:971::/:/bin/false\nliferaft-screen:x:974:974::/:/bin/false\n";
        let parts = Parts::from_users(list);
        let me = rustix::process::getuid().as_raw();
        let expected = [(971, Caller::Dashboard), (974, Caller::Screen), (me, Caller::Device), (0, Caller::Device)];
        assert_eq!(parts.0, expected);
        let (here, _there) = UnixStream::pair().unwrap();
        assert_eq!(parts.who(&here), Some(Caller::Device));
        assert_eq!(Parts(vec![(me + 1, Caller::Device)]).who(&here), None, "strangers get no answer");
    }

    #[test]
    fn a_missing_device_part_is_an_answer_too() {
        let line = Line::Socket("/nowhere/control.sock".into());
        assert_eq!(line.ask(Ask::CloseGuests), Answer::No { why: No::Silent });
        assert!(line.status().is_none());
    }
}
