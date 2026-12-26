//! The part that checks in with Life Raft Command, if the owner wants that.
//!
//! It runs as a user of its own, can't read anything else on the hub, and the
//! firewall lets it out to addresses in the home network only, by cable. The
//! rules are in [`liferaft_core::link`].

use crate::line;
use liferaft_core::control::{Answer, Ask, Caller, Power, Secret};
use liferaft_core::keep::{self, Found};
use liferaft_core::link::{Action, Letter, Link, LinkAnswer, LinkAsk, Outcome, Pairing, Server, Trouble, View, pause};
use std::io::{self, Read, Write};
use std::net::{SocketAddrV4, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// Longer than any answer to a check-in.
const LONGEST: u64 = 256 * 1024;
const PATIENCE: Duration = Duration::from_secs(10);

/// How the dashboard reaches this part.
#[derive(Clone)]
pub enum Line {
    Here(Arc<Links>),
    Socket(PathBuf),
}

impl Line {
    pub async fn ask_from_page(&self, ask: LinkAsk) -> LinkAnswer {
        let line = self.clone();
        let ask = move || match line {
            Line::Here(links) => links.answer(ask),
            Line::Socket(path) => line::call(&path, &ask, PATIENCE).unwrap_or(LinkAnswer::Silent),
        };
        tokio::task::spawn_blocking(ask).await.unwrap_or(LinkAnswer::Silent)
    }
}

/// Answers the dashboard until the program ends.
pub fn listen(links: Arc<Links>, path: &Path) -> io::Result<()> {
    let answer = move |who: Caller, line: &str| {
        let ask: LinkAsk =
            serde_json::from_str(line).ok().filter(|_| matches!(who, Caller::Dashboard | Caller::Device))?;
        serde_json::to_vec(&links.answer(ask)).ok()
    };
    line::open(path, Arc::new(answer))
}

#[derive(Default)]
struct Now {
    link: Option<Link>,
    /// When Command last answered.
    heard: Option<Instant>,
    trouble: Option<Trouble>,
    failures: u32,
    /// `None` is right now.
    due: Option<Instant>,
}

pub struct Links {
    file: PathBuf,
    boot: String,
    control: line::Line,
    now: Mutex<Now>,
    changed: Condvar,
}

impl Links {
    pub fn open(folder: &Path, boot: &str, control: line::Line) -> Links {
        let file = folder.join("command.json");
        let (link, older) = match keep::load_json::<Option<Link>>(&file) {
            Ok(Found::Newest(link)) => (link, false),
            Ok(Found::Older(link)) => (link, true),
            Ok(Found::Nothing) => (None, false),
            Ok(Found::Damaged) | Err(_) => {
                eprintln!("what this hub knows about Command could not be read, so it no longer checks in");
                (None, false)
            }
        };
        let mut link = link.filter(Link::is_sound);
        if let Some(link) = &mut link {
            if older {
                link.in_doubt();
            }
            link.started(boot);
        }
        let now = Mutex::new(Now { link, ..Now::default() });
        Links { file, boot: boot.into(), control, now, changed: Condvar::new() }
    }

    fn lock(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Nothing counts before it is on the card.
    fn save(&self, link: &Option<Link>) -> Result<(), Trouble> {
        keep::save_json(&self.file, link, true).map_err(|e| {
            eprintln!("what this hub knows about Command could not be saved: {e}");
            Trouble::Card
        })
    }

    pub fn answer(&self, ask: LinkAsk) -> LinkAnswer {
        let mut now = self.lock();
        let done = match ask {
            LinkAsk::View => {
                let heard = now.heard.map(|t| t.elapsed().as_secs());
                let off = || View { stage: "off".into(), ..View::default() };
                return LinkAnswer::View(now.link.as_ref().map_or_else(off, |l| l.view(heard, now.trouble)));
            }
            LinkAsk::Join { address, code: Secret(code) } => Server::read(&address).and_then(|server| {
                let link = Some(Link::new(server, Pairing::read(&code)?));
                self.save(&link)?;
                *now = Now { link, ..Now::default() };
                Ok(())
            }),
            // Twice, because the file before is kept as well.
            LinkAsk::Leave => self.save(&None).and_then(|()| self.save(&None)).map(|()| *now = Now::default()),
            LinkAsk::Restarts { on } => {
                let mut link = now.link.clone();
                link.iter_mut().for_each(|l| l.may_restart = on);
                self.save(&link).map(|()| {
                    now.link = link;
                    now.due = None;
                })
            }
            LinkAsk::Now => {
                now.due = None;
                Ok(())
            }
        };
        self.changed.notify_all();
        done.map_or_else(|why| LinkAnswer::No { why }, |()| LinkAnswer::Done)
    }

    /// Waits until a check-in is due, but no longer than this. Then does it.
    pub fn round(&self, longest: Duration) {
        let until = Instant::now() + longest;
        let mut now = self.lock();
        loop {
            let due = now.link.as_ref().map(|_| now.due.unwrap_or_else(Instant::now));
            if due.is_some_and(|d| d <= Instant::now()) {
                break;
            }
            let left = due.map_or(until, |d| d.min(until)).saturating_duration_since(Instant::now());
            if left.is_zero() {
                return;
            }
            now = self.changed.wait_timeout(now, left).unwrap_or_else(PoisonError::into_inner).0;
        }
        drop(now);
        self.check_in();
    }

    fn check_in(&self) {
        let (act, joined) = match self.once() {
            Ok(done) => done,
            Err(trouble) => {
                let mut now = self.lock();
                now.trouble = Some(trouble);
                now.failures += 1;
                let wait = now.link.as_ref().map_or(60, |l| pause(&l.stage, now.failures));
                now.due = Some(Instant::now() + Duration::from_secs(wait.into()));
                return;
            }
        };
        let mut again = joined;
        for (id, action) in act {
            match action {
                Action::RefreshStatus => again = true,
                Action::Restart => {
                    // Command hears that it was accepted before the hub goes.
                    if self.once().is_ok() {
                        self.restart(&id);
                    } else {
                        self.stays(&id);
                    }
                    again = true;
                }
            }
        }
        if again {
            self.lock().due = None;
        }
    }

    /// Command didn't answer, so the hub doesn't restart, and says so later.
    fn stays(&self, id: &str) {
        let mut now = self.lock();
        if let Some(link) = now.link.as_mut() {
            link.answer(id, Outcome::Failed, "lost contact before the restart");
        }
        let _ = self.save(&now.link.clone());
    }

    fn restart(&self, id: &str) {
        let mut now = self.lock();
        let Some(mut link) = now.link.clone() else { return };
        link.going(id, &self.boot);
        if self.save(&Some(link.clone())).is_err() {
            return;
        }
        now.link = Some(link.clone());
        drop(now);
        if !matches!(self.control.ask(Ask::Power { to: Power::Restart }), Answer::Done | Answer::Soon) {
            link.started(&self.boot);
            let mut now = self.lock();
            let _ = self.save(&Some(link.clone()));
            now.link = Some(link);
        }
    }

    /// One message and its answer. Says what is to be done, and whether the
    /// next message can follow at once.
    fn once(&self) -> Result<(Vec<(String, Action)>, bool), Trouble> {
        let brief = if let Answer::Brief(brief) = self.control.ask(Ask::Brief) { Some(brief) } else { None };
        let (letter, to, number, before) = {
            let mut now = self.lock();
            let mut link = now.link.clone().ok_or(Trouble::Denied)?;
            let before = link.stage.clone();
            let letter = link.next(brief.as_ref(), Some(crate::pi::now()));
            self.save(&Some(link.clone()))?;
            let (to, number) = (link.server.at, link.number());
            now.link = Some(link);
            (letter, to, number, before)
        };
        let reply = send(to, &letter).map_err(|_| Trouble::Nobody)?;
        let mut now = self.lock();
        // The owner may have left Command in the meantime.
        let Some(mut link) = now.link.clone().filter(|l| l.number() == number) else { return Ok((vec![], false)) };
        let heard = link.heard(reply.code, reply.signature.as_deref(), &reply.body);
        self.save(&Some(link.clone()))?;
        let on = link.stage != before;
        let wait = pause(&link.stage, 0);
        now.link = Some(link);
        let heard = heard?;
        now.heard = Some(Instant::now());
        now.trouble = None;
        now.failures = 0;
        now.due = Some(Instant::now() + Duration::from_secs(wait.into()));
        Ok((heard.act, on))
    }
}

struct Reply {
    code: u16,
    signature: Option<String>,
    body: Vec<u8>,
}

/// Sends one message. HTTP/1.0, so the answer ends when the line does.
fn send(to: SocketAddrV4, letter: &Letter) -> io::Result<Reply> {
    let mut socket = TcpStream::connect_timeout(&to.into(), PATIENCE)?;
    socket.set_read_timeout(Some(PATIENCE))?;
    socket.set_write_timeout(Some(PATIENCE))?;
    let more: String = letter.headers.iter().map(|(name, value)| format!("{name}: {value}\r\n")).collect();
    let head = format!(
        "POST {} HTTP/1.0\r\nhost: {to}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n{more}\r\n",
        letter.path,
        letter.body.len()
    );
    socket.write_all(&[head.as_bytes(), &letter.body].concat())?;
    let mut all = Vec::new();
    // Nobody can keep this waiting by sending one letter at a time.
    let until = Instant::now() + 2 * PATIENCE;
    let mut piece = [0; 4096];
    loop {
        let n = socket.read(&mut piece)?;
        all.extend_from_slice(&piece[..n]);
        if n == 0 {
            break;
        }
        if all.len() as u64 > LONGEST || Instant::now() > until {
            return Err(io::Error::other("too long"));
        }
    }
    read(&all).ok_or_else(|| io::Error::other("that isn't an answer"))
}

fn read(all: &[u8]) -> Option<Reply> {
    let end = all.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&all[..end]).ok()?;
    let mut lines = head.split("\r\n");
    let code = lines.next()?.strip_prefix("HTTP/1.")?.split(' ').nth(1)?.parse().ok()?;
    let header = |name: &str| {
        let fits = |l: &str| {
            l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string())
        };
        head.split("\r\n").skip(1).find_map(fits)
    };
    let body = all[end + 4..].to_vec();
    // Cut off on the way.
    if header("content-length").and_then(|n| n.parse().ok()).is_some_and(|n: usize| n != body.len()) {
        return None;
    }
    Some(Reply { code, signature: header("x-life-raft-signature"), body })
}

#[cfg(test)]
impl Links {
    /// For tests, whose pretend Command is on this computer.
    pub fn set(&self, link: Link) {
        *self.lock() = Now { link: Some(link), ..Now::default() };
    }

    pub fn joined(&self) -> bool {
        matches!(self.lock().link.as_ref().map(|l| &l.stage), Some(liferaft_core::link::Stage::Joined { .. }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_read_whole_or_not_at_all() {
        let good = b"HTTP/1.1 200 OK\r\nX-Life-Raft-Signature: abc\r\nContent-Length: 2\r\n\r\n{}";
        let reply = read(good).unwrap();
        assert_eq!((reply.code, reply.signature.as_deref(), &reply.body[..]), (200, Some("abc"), &b"{}"[..]));
        assert_eq!(read(b"HTTP/1.0 409 No\r\n\r\n").unwrap().code, 409);
        for bad in [
            &good[..good.len() - 1],
            b"",
            b"HTTP/1.1 200 OK\r\n",
            b"SSH-2.0-x\r\n\r\n",
            b"HTTP/1.1 x\r\n\r\n",
            b"\xff\r\n\r\n",
        ] {
            assert!(read(bad).is_none());
        }
    }
}
