//! A screen and a keyboard on the hub itself, for when Wi-Fi or every phone is
//! down. It shows how the hub is doing, opens guest Wi-Fi, and the guides can
//! be read right here. Standing here isn't enough to get into the dashboard:
//! for a forgotten password it only says what helps.

mod mesh;
mod start;

use crate::line::Line;
use crate::owner::keyboard::{Unlock, Unlocked};
use crate::watch::Watch;
use crate::{Args, Outcome, radio, web};
use liferaft_core::content::Content;
use liferaft_core::control::{Answer, Ask, No, Opening, Power, Rescue, Secret, Status};
use liferaft_core::health::{self, Finding, Level};
use liferaft_core::lang::Lang;
use liferaft_core::mode::Mode;
use liferaft_core::net::{self, SHORT_NAME, Zone};
use liferaft_core::qr;
use liferaft_core::radios;
use liferaft_core::shelf::{Shelf, read_pages};
use ratatui::Frame;
use ratatui::crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line as Row, Span};
use ratatui::widgets::{Paragraph, Wrap};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const PLAIN: Style = Style::new();
const DIM: Style = Style::new().fg(Color::Gray);
const GOOD: Style = Style::new().fg(Color::LightGreen);
const LOOK: Style = Style::new().fg(Color::LightYellow);
const BAD: Style = Style::new().fg(Color::LightRed);
const STRONG: Style = Style::new().fg(Color::White).add_modifier(Modifier::BOLD);
const KEY: Style = Style::new().fg(Color::Black).bg(Color::Cyan);

/// Something to read on this screen.
#[derive(Clone, Debug, PartialEq)]
pub struct Guide {
    pub title: String,
    /// What tells two editions or kinds apart.
    pub kind: &'static str,
    pub text: Text,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Text {
    /// Built into the program, always there.
    Here(String),
    /// A text copy of a shared document.
    File(PathBuf),
}

enum View {
    Now,
    /// How to reach the hub with a phone.
    Phone,
    /// The ways back in after the password was forgotten.
    Forgot,
    Guests,
    Power,
    Guides {
        filter: String,
        at: usize,
    },
    Reading {
        title: String,
        text: String,
        top: usize,
        back: (String, usize),
    },
    /// All conversations over radio.
    Chats {
        at: usize,
    },
    Talk(mesh::Talk),
    /// The password comes before them.
    Unlock {
        typed: String,
    },
    /// The owner wants no messages on this screen.
    MessagesOff,
}

/// What the keys lead to, for the loop outside to carry out.
#[derive(Debug, PartialEq)]
pub enum Act {
    Ask(Ask),
    Radio(radios::Ask),
    /// Have the dashboard look at this password.
    Unlock(String),
    /// Read this guide's file and show it.
    Open(usize),
}

pub struct Screen {
    /// Comes before every view, while the hub starts.
    start: Option<start::Start>,
    view: View,
    status: Option<Status>,
    /// Of the dashboard's certificate, to compare with what a phone shows.
    pub fingerprint: String,
    pub guides: Vec<Guide>,
    /// The password for the next time guest Wi-Fi is opened.
    password: String,
    mesh: mesh::Mesh,
    /// The answer to the last thing that was asked for.
    said: Option<String>,
    /// Rows that fit, from the last time something was drawn.
    room: usize,
}

const HOURS: [(char, u32, &str); 3] = [('1', 60, "1 hour"), ('2', 120, "2 hours"), ('4', 240, "4 hours")];

impl Screen {
    pub fn new(guides: Vec<Guide>) -> Screen {
        Screen {
            start: None,
            view: View::Now,
            status: None,
            fingerprint: String::new(),
            guides,
            password: net::suggest_password(),
            mesh: mesh::Mesh::default(),
            said: None,
            room: 20,
        }
    }

    pub fn update(&mut self, status: Option<Status>) {
        self.status = status;
    }

    fn matching(&self, filter: &str) -> Vec<usize> {
        let wanted = filter.to_lowercase();
        let fits = |g: &Guide| wanted.split_whitespace().all(|w| g.title.to_lowercase().contains(w));
        (0..self.guides.len()).filter(|i| fits(&self.guides[*i])).collect()
    }

    /// Takes a key. Everything that changes the hub needs two of them.
    pub fn press(&mut self, key: KeyCode) -> Option<Act> {
        if self.start.take().is_some() {
            return None;
        }
        self.said = None;
        let letter = if let KeyCode::Char(c) = key { c.to_ascii_lowercase() } else { '\0' };
        let guests = self.guests_on();
        let found = if let View::Guides { filter, .. } = &self.view { self.matching(filter) } else { Vec::new() };
        let page = self.room.saturating_sub(1).max(1);
        match (&mut self.view, key) {
            (View::Guides { filter, at }, _) => {
                match key {
                    KeyCode::Esc => self.view = View::Now,
                    KeyCode::Up => *at = at.saturating_sub(1),
                    KeyCode::Down => *at = (*at + 1).min(found.len().saturating_sub(1)),
                    KeyCode::PageUp => *at = at.saturating_sub(page),
                    KeyCode::PageDown => *at = (*at + page).min(found.len().saturating_sub(1)),
                    KeyCode::Enter => return found.get(*at).map(|i| Act::Open(*i)),
                    KeyCode::Backspace => {
                        filter.pop();
                        *at = 0;
                    }
                    KeyCode::Char(c) if filter.chars().count() < 40 => {
                        filter.push(c);
                        *at = 0;
                    }
                    _ => {}
                }
                None
            }
            (View::Reading { top, back, .. }, _) => {
                match key {
                    KeyCode::Esc | KeyCode::Backspace => {
                        let (filter, at) = std::mem::take(back);
                        self.view = View::Guides { filter, at };
                    }
                    KeyCode::Up => *top = top.saturating_sub(1),
                    KeyCode::Down => *top += 1,
                    KeyCode::PageUp => *top = top.saturating_sub(page),
                    KeyCode::PageDown | KeyCode::Enter | KeyCode::Char(' ') => *top += page,
                    KeyCode::Home => *top = 0,
                    KeyCode::End => *top = usize::MAX,
                    _ => {}
                }
                None
            }
            (View::Chats { .. } | View::Talk(_), _) => self.press_mesh(key, page),
            (View::Unlock { typed }, _) => {
                match key {
                    KeyCode::Esc => self.view = View::Now,
                    KeyCode::Enter if !typed.is_empty() => return Some(Act::Unlock(std::mem::take(typed))),
                    KeyCode::Backspace => {
                        typed.pop();
                    }
                    KeyCode::Char(c) if !c.is_control() && typed.chars().count() < 256 => typed.push(c),
                    _ => {}
                }
                None
            }
            (View::Now, _) if letter == 'm' && self.mesh.there() => {
                self.view =
                    if self.mesh.may_open() { View::Unlock { typed: String::new() } } else { View::MessagesOff };
                None
            }
            (View::Now, _) => {
                self.view = match letter {
                    'g' => View::Guests,
                    'c' => View::Phone,
                    'b' => View::Guides { filter: String::new(), at: 0 },
                    'r' => View::Forgot,
                    'p' => View::Power,
                    _ => return None,
                };
                None
            }
            (View::Guests, _) if guests && letter == 'x' => Some(Act::Ask(Ask::CloseGuests)),
            (View::Guests, KeyCode::Char(c)) if !guests => {
                let (_, minutes, _) = HOURS.iter().find(|(k, ..)| *k == c)?;
                let password = Some(Secret(self.password.clone()));
                let opening =
                    Opening { password, confirmed: false, minutes: Some(*minutes), again: false, wait: false };
                Some(Act::Ask(Ask::OpenGuests(opening)))
            }
            (View::Power, _) if letter == 'r' => Some(Act::Ask(Ask::Power { to: Power::Restart })),
            (View::Power, _) if letter == 'o' => Some(Act::Ask(Ask::Power { to: Power::Off })),
            _ => {
                self.view = View::Now;
                None
            }
        }
    }

    /// Shows what came of a request.
    pub fn answered(&mut self, ask: &Ask, answer: Answer) {
        self.said = match (ask, answer) {
            (Ask::OpenGuests(_), Answer::Done) => {
                self.password = net::suggest_password();
                None
            }
            (Ask::Power { to: Power::Off }, Answer::Done) => {
                Some("Switching off. Wait half a minute before you unplug it.".into())
            }
            (Ask::Power { .. }, Answer::Done) => Some("Restarting. This takes about a minute.".into()),
            (_, Answer::No { why }) => Some(refusal(why).into()),
            _ => None,
        };
    }

    /// Nobody has been here for a while, so nothing private stays on the
    /// screen.
    pub fn rest(&mut self) {
        if !matches!(self.view, View::Now | View::Guides { .. } | View::Reading { .. }) {
            self.shut();
            // An answer to somebody who has left would only puzzle the next.
            self.said = None;
        }
    }

    /// What came of the password.
    pub fn unlocked(&mut self, problem: Option<String>) {
        if !matches!(self.view, View::Unlock { .. }) {
            return;
        }
        match problem {
            None => self.open_chats(),
            Some(why) => self.said = Some(why),
        }
    }

    pub fn read(&mut self, guide: usize, text: String) {
        let View::Guides { filter, at } = &mut self.view else { return };
        let back = (std::mem::take(filter), *at);
        self.view = View::Reading { title: self.guides[guide].title.clone(), text, top: 0, back };
    }

    // ------------------------------------------------------------- drawing

    pub fn draw(&mut self, frame: &mut Frame, time: &str) {
        if let Some(start) = &self.start {
            return start.draw(frame, Instant::now());
        }
        // The keys take a second row on a narrow screen.
        let mut bar = vec![(0, Vec::new())];
        for (key, what) in self.keys() {
            let long = key.len() + what.len() + 4;
            if bar.last().is_none_or(|(used, _)| used + long > usize::from(frame.area().width)) {
                bar.push((0, Vec::new()));
            }
            if let Some((used, row)) = bar.last_mut() {
                *used += long + 1;
                row.extend([Span::styled(format!(" {key} "), KEY), Span::raw(format!(" {what}  "))]);
            }
        }
        let bar: Vec<Row> = bar.into_iter().filter(|(used, _)| *used > 0).map(|(_, row)| Row::from(row)).collect();
        let more = u16::from(self.said.is_some());
        let parts =
            [Constraint::Length(2), Constraint::Min(1), Constraint::Length(more), Constraint::Length(bar.len() as u16)];
        let [head, body, below, keys] = Layout::vertical(parts).areas(frame.area());
        let title = match &self.view {
            View::Reading { title, .. } => title.clone(),
            View::Guides { .. } => "Life Raft: guides".into(),
            View::Chats { .. } | View::Talk(_) => self.mesh_title(),
            _ => "Life Raft".into(),
        };
        let gap = usize::from(head.width).saturating_sub(title.chars().count() + time.chars().count());
        let top = vec![Span::styled(title, STRONG), Span::raw(" ".repeat(gap.max(2))), Span::styled(time, DIM)];
        frame.render_widget(Paragraph::new(Row::from(top)), head);
        if let Some(said) = &self.said {
            frame.render_widget(Paragraph::new(said.as_str()).style(LOOK), below);
        }
        self.room = usize::from(body.height);
        self.body(frame, body);
        frame.render_widget(Paragraph::new(bar), keys);
    }

    fn guests_on(&self) -> bool {
        self.status.as_ref().is_some_and(|s| s.network.guest.is_some())
    }

    /// The keys that do something now.
    fn keys(&self) -> Vec<(&'static str, &'static str)> {
        let back = ("Esc", "back");
        match &self.view {
            View::Now => {
                let mut keys = vec![("G", "guest Wi-Fi"), ("C", "connect a phone"), ("B", "books")];
                keys.extend((self.mesh.there() && self.mesh.may_open()).then_some(("M", "messages")));
                keys.extend([("R", "forgot password"), ("P", "power")]);
                keys
            }
            View::Chats { .. } | View::Talk(_) => self.mesh_keys(),
            View::Unlock { .. } => vec![("Enter", "open messages"), back],
            View::Phone | View::Forgot | View::MessagesOff => vec![back],
            View::Guests if self.guests_on() => vec![("X", "turn it off"), back],
            View::Guests => vec![("1", HOURS[0].2), ("2", HOURS[1].2), ("4", HOURS[2].2), back],
            View::Power => vec![("R", "restart"), ("O", "switch off"), back],
            View::Guides { .. } => vec![("Enter", "read"), ("Up Down", "choose"), ("A-Z", "find"), back],
            View::Reading { .. } => vec![("Space", "next page"), ("Page Up", "back a page"), ("Esc", "all guides")],
        }
    }

    fn body(&mut self, frame: &mut Frame, area: Rect) {
        let guests = self.guests_on();
        match &mut self.view {
            View::Now => self.now(frame, area),
            View::Phone => {
                let steps = [
                    format!("1. On your phone, join the Wi-Fi \"{}\" with your private password.", Zone::Owner.ssid()),
                    format!("2. Open http://{SHORT_NAME}/ and follow the steps there once."),
                    format!("   If your phone doesn't know that name, open http://{}/", Zone::Owner.address()),
                    "3. Compare this with the number that your phone shows for the certificate:".into(),
                ];
                let mut rows: Vec<Row> = steps.into_iter().flat_map(|s| [Row::from(s), Row::default()]).collect();
                let parts: Vec<&str> = self.fingerprint.split(':').collect();
                rows.extend(parts.chunks(8).map(|c| Row::styled(format!("     {}", c.join(" ")), STRONG)));
                frame.render_widget(Paragraph::new(rows).wrap(Wrap { trim: false }), area);
            }
            View::Forgot => {
                let mut rows = vec![
                    Row::styled("Did you forget the dashboard password?", STRONG),
                    Row::default(),
                    Row::from(format!(
                        "1. Open http://{SHORT_NAME}/ on your phone and type one of the recovery codes that you printed, instead of the password."
                    )),
                    Row::default(),
                    Row::from(if cfg!(helper) {
                        "2. No codes? On the computer that made this hub's card, open \"Forgot the password\" in the Life Raft folder. It puts a file on a USB drive. Plug that drive in here."
                    } else {
                        "2. No codes? Without the password and without codes nobody can open this hub, also not the person who made its card. Then only writing the card again helps, and everything that was saved on it is lost."
                    }),
                    Row::default(),
                ];
                rows.push(match rescue(self.status.as_ref()) {
                    Some(found) => finding(&found),
                    None => {
                        Row::styled("This screen can't change the password. Whoever stands here could be anybody.", DIM)
                    }
                });
                frame.render_widget(Paragraph::new(rows).wrap(Wrap { trim: false }), area);
            }
            View::Guests if guests => {
                frame.render_widget(Paragraph::new("Guest Wi-Fi is on. Turn it off for everyone?"), area);
            }
            View::Guests => {
                let shared = self.status.as_ref().is_some_and(|s| !s.network.two_radios);
                let mut text = format!(
                    "Open the Wi-Fi \"{}\" for guests. They can read what you share, and nothing else.\n\nPassword for this time:  {}\n\n",
                    Zone::Guest.ssid(),
                    self.password
                );
                if shared {
                    text += "This hub has one Wi-Fi radio, so your private Wi-Fi is off until guest Wi-Fi ends.\n\n";
                }
                frame.render_widget(Paragraph::new(text + "For how long?").wrap(Wrap { trim: false }), area);
            }
            View::Power => {
                let text = "Restarting takes about a minute. Phones have to join again.\n\nAfter switching off, unplug the power and plug it in again to start.";
                frame.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), area);
            }
            View::Guides { filter, at } => {
                let (filter, at) = (filter.clone(), *at);
                self.list(frame, area, &filter, at);
            }
            View::Reading { text, top, .. } => {
                let rows = wrapped(text, usize::from(area.width).clamp(10, 100));
                let room = usize::from(area.height).saturating_sub(1).max(1);
                *top = (*top).min(rows.len().saturating_sub(room));
                let shown = rows.iter().skip(*top).take(room).map(|r| Row::from(r.as_str()));
                let mut shown: Vec<Row> = shown.collect();
                shown.resize(room, Row::default());
                let seen = (100 * (*top + room).min(rows.len())) / rows.len().max(1);
                shown.push(Row::styled(format!("{seen}%"), DIM));
                frame.render_widget(Paragraph::new(shown), area);
            }
            View::Chats { .. } | View::Talk(_) => self.draw_mesh(frame, area),
            View::Unlock { typed } => {
                let stars = "*".repeat(typed.chars().count().min(usize::from(area.width).saturating_sub(12)));
                let rows = vec![
                    Row::styled("Type the dashboard's password to open the radio messages here.", STRONG),
                    Row::default(),
                    Row::from(format!("Password: {stars}_")),
                    Row::default(),
                    Row::styled(
                        "They close again when you go back, and after 5 minutes without a key. Nobody sees what you type, but look around first.",
                        DIM,
                    ),
                ];
                frame.render_widget(Paragraph::new(rows).wrap(Wrap { trim: false }), area);
            }
            View::MessagesOff => {
                let text = format!(
                    "The owner has turned off radio messages on this screen.\n\nTo read them, join \"{}\" with a phone or computer and open http://{SHORT_NAME}/. To allow them here with the password, open Settings on the dashboard.",
                    Zone::Owner.ssid()
                );
                frame.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), area);
            }
        }
    }

    fn now(&self, frame: &mut Frame, area: Rect) {
        let Some(status) = &self.status else {
            let text = "The part of the hub that runs the Wi-Fi isn't answering. It starts again by itself.\n\nIf this stays for more than five minutes, press P to restart the hub.";
            frame.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }).style(LOOK), area);
            return;
        };
        let mut rows = vec![network("Private Wi-Fi", status.network.owner)];
        rows.push(match status.network.owner {
            true => {
                let (name, number) = (Zone::Owner.ssid(), Zone::Owner.address());
                Row::from(format!("    Join \"{name}\" and open http://{SHORT_NAME}/ or http://{number}/"))
            }
            false if status.network.guest.as_ref().is_some_and(|g| g.shares_radio) => {
                Row::from("    Back when guest Wi-Fi ends. This hub has one radio.")
            }
            false => Row::styled("    It should be on. The hub keeps trying.", LOOK),
        });
        rows.push(network("Guest Wi-Fi", status.network.guest.is_some()));
        let mut code = None;
        if let Some(guest) = &status.network.guest {
            let password = status.guest_password.as_ref().map(|Secret(p)| p.as_str());
            let key = password.map_or("no password".to_string(), |p| format!("password {p}"));
            rows.push(Row::from(format!("    Join \"{}\", {key}", Zone::Guest.ssid())));
            rows.push(Row::from(format!("    and open http://{SHORT_NAME}/ or http://{}/", Zone::Guest.address())));
            if let Some(seconds) = guest.seconds_left {
                rows.push(Row::from(format!("    {} left", left(seconds))));
            }
            if let Some(crowd) = guest.crowd {
                let full = if crowd.nearly_full(false) { ", nearly full" } else { "" };
                rows.push(Row::from(format!("    Phones connected: {}{full}", crowd.now)));
            }
            code = qr::blocks(&qr::wifi(Zone::Guest.ssid(), password));
        }
        if status.modes.now != Mode::Normal {
            rows.push(Row::from(vec![Span::styled("Mode: ", STRONG), Span::styled(status.modes.now.name(), LOOK)]));
        }
        rows.push(Row::default());
        rows.extend(self.mesh.news());
        let now = web::moment(jiff::Timestamp::now(), Lang::En);
        let mut found = vec![health::clock(status.clock, &now)];
        found.extend(status.health.findings());
        found.extend(rescue(Some(status)));
        // The worst first, in case not everything fits.
        found.sort_by_key(|f| std::cmp::Reverse(f.level));
        rows.extend(found.iter().map(finding));
        rows.extend(status.notes.iter().map(|n| Row::styled(format!("! {n}"), LOOK)));

        // The code for phones goes beside it, if there is enough room.
        let mut left = area;
        if let Some(code) = code {
            let (wide, high) = (code[0].len() as u16, code.len() as u16);
            if area.width >= wide + 62 && area.height >= high {
                let [text, picture] = Layout::horizontal([Constraint::Min(1), Constraint::Length(wide)]).areas(area);
                left = text;
                frame.render_widget(Paragraph::new(code.iter().map(|r| squares(r)).collect::<Vec<_>>()), picture);
            }
        }
        frame.render_widget(Paragraph::new(rows).wrap(Wrap { trim: false }), left);
    }

    fn list(&self, frame: &mut Frame, area: Rect, filter: &str, at: usize) {
        let found = self.matching(filter);
        let room = usize::from(area.height).saturating_sub(2).max(1);
        let first = (at / room) * room;
        let mut rows = vec![match filter {
            "" => Row::styled(format!("{} guides. Type a word to find one.", found.len()), DIM),
            _ => Row::styled(format!("{} with \"{filter}\"", found.len()), DIM),
        }];
        rows.push(Row::default());
        for (place, guide) in found.iter().enumerate().skip(first).take(room) {
            let guide = &self.guides[*guide];
            let style = if place == at { KEY } else { PLAIN };
            rows.push(Row::from(vec![
                Span::styled(format!(" {} ", guide.title), style),
                Span::styled(guide.kind, DIM),
            ]));
        }
        frame.render_widget(Paragraph::new(rows), area);
    }
}

/// "2 h 5 min", rounded up, so that it never says zero while it is on.
fn left(seconds: u64) -> String {
    match seconds.div_ceil(60) {
        m if m < 60 => format!("{m} min"),
        m => format!("{} h {} min", m / 60, m % 60),
    }
}

/// Where a new password from the owner's computer stands.
fn rescue(status: Option<&Status>) -> Option<Finding> {
    let (level, text) = match status?.rescue {
        Rescue::None => return None,
        Rescue::Ready => (
            Level::Look,
            "the one-time password from your computer works now, for a day. Type it where the dashboard asks for the password.",
        ),
        Rescue::Refused => (
            Level::Bad,
            "the file on the USB drive was used before, or another computer made it. Make a new one with \"Forgot the password\".",
        ),
    };
    Some(Finding::new("New password", level, text))
}

fn network(name: &str, on: bool) -> Row<'static> {
    let state = if on { Span::styled("on", GOOD) } else { Span::styled("off", DIM) };
    Row::from(vec![Span::styled(format!("{name}: "), STRONG), state])
}

fn finding(f: &Finding) -> Row<'static> {
    let (mark, style) = match f.level {
        Level::Good => ("+", GOOD),
        Level::Look => ("!", LOOK),
        Level::Bad => ("X", BAD),
    };
    Row::from(vec![Span::styled(format!("{mark} {}: ", f.what), style), Span::raw(f.text.clone())])
}

/// Two squares of a code in one letter. The light ones are drawn, because a
/// text screen has a brighter white for letters than for what is behind them.
/// `half_blocks` in image/build.py puts two of these signs into the letters.
fn squares(row: &[(bool, bool)]) -> Row<'static> {
    let sign = |dark: &(bool, bool)| match dark {
        (true, true) => ' ',
        (false, true) => '\u{2580}',
        (true, false) => '\u{2584}',
        (false, false) => '\u{2588}',
    };
    Row::styled(row.iter().map(sign).collect::<String>(), Style::new().fg(Color::White).bg(Color::Black))
}

fn refusal(why: No) -> &'static str {
    match why {
        No::Radio => "There is no Wi-Fi radio that can do this.",
        No::Failed => "Guest Wi-Fi could not start. Your private Wi-Fi is back on.",
        No::Both => "Neither network is on right now. The hub keeps trying.",
        No::Power => "That didn't work. As a last resort, unplug the hub.",
        No::Silent => "The part of the hub that does this isn't answering. Try again in a minute.",
        _ => "That didn't work.",
    }
}

/// Breaks long lines between words. Short ones stay as they are, because they
/// may be part of a table.
fn wrapped(text: &str, width: usize) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim_end().replace('\t', "    ");
        if line.chars().count() <= width {
            out.push(line);
            continue;
        }
        let indent: String = line.chars().take_while(|c| *c == ' ').take(width / 2).collect();
        let mut row = indent.clone();
        let mut empty = true;
        for word in line.split_whitespace() {
            let mut word: Vec<char> = word.chars().collect();
            if !empty && row.chars().count() + 1 + word.len() > width {
                out.push(std::mem::replace(&mut row, indent.clone()));
                empty = true;
            }
            if !empty {
                row.push(' ');
            }
            // A web address can be longer than a line.
            while row.chars().count() + word.len() > width {
                let rest = word.split_off(width - row.chars().count());
                row.extend(word);
                out.push(std::mem::replace(&mut row, indent.clone()));
                word = rest;
            }
            row.extend(word);
            empty = false;
        }
        out.push(row);
    }
    out
}

/// Numbered channels go three in a row, places one below the other.
fn channels(list: &[(String, String)]) -> String {
    let numbers = list.iter().all(|(name, _)| name.len() <= 3);
    let rows = list.chunks(if numbers { 3 } else { 1 }).map(|row| {
        let one = |(name, mhz): &(String, String)| {
            if numbers { format!("{name:>3}  {mhz:<10}") } else { format!("{mhz:<9} {name}") }
        };
        format!("  {}\n", row.iter().map(one).collect::<String>().trim_end())
    });
    if list.is_empty() { String::new() } else { format!("\nMHz:\n{}", rows.collect::<String>()) }
}

/// The guides built into the program, then what is on the guest shelf.
pub fn guides(content: &Content, share: &Path) -> Vec<Guide> {
    use std::fmt::Write;
    let mut out = Vec::new();
    for (lang, kind) in [(Lang::En, "built in"), (Lang::Es, "español")] {
        for page in &content.pages {
            let mut text = format!("{}\n", page.lead.get(lang));
            for section in &page.sections {
                let _ = write!(text, "\n\n{}\n\n", section.heading.get(lang).to_uppercase());
                let steps = if lang == Lang::En { &section.steps.en } else { &section.steps.es };
                steps.iter().enumerate().for_each(|(n, step)| {
                    let _ = writeln!(text, "{}. {step}", n + 1);
                });
                text.push_str(&channels(&section.channels));
            }
            out.push(Guide { title: page.title.get(lang).into(), kind, text: Text::Here(text) });
        }
        let c = &content.contacts;
        fn choose<'a>(lang: Lang, en: &'a str, es: &'a str) -> &'a str {
            if lang == Lang::En { en } else { es }
        }
        let mut text = String::new();
        for contact in &c.contacts {
            let _ = write!(text, "{}\n  {}\n", contact.number, choose(lang, &contact.en, &contact.es));
        }
        for place in &c.places {
            let _ = write!(text, "\n{}\n  {}\n  {}\n", choose(lang, &place.en, &place.es), place.address, place.number);
        }
        for radio in &c.radios {
            let _ = write!(text, "\n{}\n  {}\n", radio.frequency, choose(lang, &radio.en, &radio.es));
        }
        let title = choose(lang, "Phone numbers, places and radio", "Teléfonos, lugares y radio");
        out.push(Guide { title: title.into(), kind, text: Text::Here(text) });
    }
    let shelf = Shelf::best(share);
    for item in &shelf.manifest.items {
        // The letters of a text screen only cover these two.
        let (lang, kind) = match item.item.language.as_str() {
            "en" => (Lang::En, "English"),
            "es" => (Lang::Es, "español"),
            _ => continue,
        };
        if item.readable {
            let file = shelf.dir.join("text").join(format!("{}.txt", item.item.key));
            out.push(Guide { title: item.item.title.get(lang).into(), kind, text: Text::File(file) });
        }
    }
    out
}

fn load(text: &Text) -> String {
    match text {
        Text::Here(text) => text.clone(),
        Text::File(path) => {
            let pages = read_pages(path);
            if pages.is_empty() {
                return "This guide can't be read right now. The card may be damaged, or you just changed what is shared. Go back and open it again.".into();
            }
            let count = pages.len();
            let page =
                |(n, text): (usize, &String)| format!("{}\n\n--- page {} of {count} ---\n", text.trim_end(), n + 1);
            pages.iter().enumerate().map(page).collect::<Vec<_>>().join("\n")
        }
    }
}

/// Shows the screen until the program ends.
pub fn run(args: &Args) -> Outcome {
    let at = |name: &str, usual: &str| args.folder(name).unwrap_or_else(|| usual.into());
    let (folder, share) = (at("--run", "/run/liferaft"), at("--data", "/var/lib/liferaft").join("share"));
    let line = Line::Socket(folder.join("control.sock"));
    let radio = radio::Line::Socket(folder.join("radio/radio.sock"));
    let texts = web::Texts::open(&share)?;
    let watch = Watch::from_systemd();
    let mut screen = Screen::new(guides(&texts.now().content, &share));
    let mut terminal = ratatui::try_init()?;
    if std::env::var("TERM").is_ok_and(|t| t == "linux") {
        use std::io::Write;
        let mut out = std::io::stdout();
        write!(out, "{}", start::palette()).and_then(|()| out.flush())?;
    }
    let result = (|| -> std::io::Result<()> {
        let mut last_key = Instant::now();
        // When the radio part was last told that somebody is here.
        let mut last_stay = Instant::now();
        let mut next_look = Instant::now();
        screen.start = start::Start::begin(start::look(), Instant::now());
        loop {
            if let Some(start) = &mut screen.start
                && Instant::now() >= next_look
            {
                start.parts = start::look().unwrap_or(start.parts);
                next_look = Instant::now() + Duration::from_secs(1);
                let noticed = || line.status().is_some_and(|s| s.health.stopped.is_empty());
                if start.is_over(Instant::now(), noticed) {
                    eprintln!(
                        "The start page was there for {} seconds: {:?}",
                        start.seconds(Instant::now()),
                        start.parts
                    );
                    screen.start = None;
                    next_look = Instant::now();
                }
            }
            if screen.start.is_none() && Instant::now() >= next_look {
                // When nobody is there, it only looks now and then.
                let quiet = last_key.elapsed() > Duration::from_secs(600);
                if quiet {
                    screen.rest();
                }
                screen.update(line.status());
                screen.wonder(&radio);
                screen.fingerprint = std::fs::read_to_string(folder.join("owner/fingerprint")).unwrap_or_default();
                let pause = match screen.view {
                    _ if quiet => 25,
                    View::Chats { .. } | View::Talk(_) => 2,
                    // A password that was typed halfway doesn't wait for the
                    // next person.
                    View::Unlock { .. } if last_key.elapsed() > Duration::from_secs(60) => {
                        screen.rest();
                        5
                    }
                    _ => 5,
                };
                next_look = Instant::now() + Duration::from_secs(pause);
            }
            // The clock follows the setup as well.
            let site = texts.now();
            let time = web::moment(jiff::Timestamp::now(), Lang::En);
            terminal.draw(|frame| screen.draw(frame, &time))?;
            watch.ready();
            watch.alive();
            if !event::poll(next_look.saturating_duration_since(Instant::now()))? {
                continue;
            }
            let Event::Key(key) = event::read()? else { continue };
            if key.kind != KeyEventKind::Press || key.modifiers.contains(KeyModifiers::CONTROL) {
                continue;
            }
            last_key = Instant::now();
            if screen.start.is_some() {
                next_look = Instant::now();
            } else if matches!(screen.view, View::Now) && matches!(key.code, KeyCode::Char('b' | 'B')) {
                screen.guides = guides(&site.content, &share);
            }
            let act = screen.press(key.code);
            if matches!(screen.view, View::Chats { .. } | View::Talk(_)) {
                next_look = Instant::now();
                if last_stay.elapsed() > Duration::from_secs(20) {
                    radio.glance(&radios::Ask::ScreenStay);
                    last_stay = Instant::now();
                }
            }
            match act {
                Some(Act::Radio(ask)) => {
                    let answer = radio.ask(ask.clone());
                    screen.told(&ask, answer);
                }
                Some(Act::Unlock(password)) => {
                    screen.said = Some("One moment...".into());
                    terminal.draw(|frame| screen.draw(frame, &time))?;
                    let ask = Unlock { password: Secret(password) };
                    let answer = crate::line::call(&folder.join("owner/screen.sock"), &ask, Duration::from_secs(60));
                    let problem = match answer {
                        Ok(Unlocked { problem }) => problem,
                        Err(e) => {
                            eprintln!("the dashboard did not look at the password: {e}");
                            Some("The dashboard isn't answering. Try again in a minute.".into())
                        }
                    };
                    screen.said = None;
                    screen.unlocked(problem);
                    (next_look, last_stay) = (Instant::now(), Instant::now());
                }
                Some(Act::Ask(ask)) => {
                    screen.said = Some("One moment...".into());
                    terminal.draw(|frame| screen.draw(frame, &time))?;
                    let answer = line.ask(ask.clone());
                    screen.answered(&ask, answer);
                    next_look = Instant::now();
                }
                Some(Act::Open(guide)) => {
                    let text = load(&screen.guides[guide].text);
                    screen.read(guide, text);
                }
                None => {}
            }
        }
    })();
    ratatui::restore();
    result.map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::line::Desk;
    use liferaft_core::control::Setup;
    use liferaft_core::net::{Pretend, Psk};
    use ratatui::Terminal;
    use ratatui::backend::TestBackend;
    use std::sync::Arc;

    struct Bench {
        screen: Screen,
        line: Line,
        _dir: tempfile::TempDir,
    }

    impl Bench {
        fn new() -> Bench {
            let dir = tempfile::tempdir().unwrap();
            let desk = Desk::new(Box::new(Pretend::with_radios(1)), Setup::without_updates(dir.path()));
            let line = Line::Here(Arc::new(desk));
            line.ask(Ask::PrivateWifi {
                key: Psk::from_password("a private password", Zone::Owner).unwrap(),
                wait: false,
            });
            let site = crate::tests::town(Some(&crate::tests::america())).unwrap();
            let mut screen = Screen::new(guides(&site.content, dir.path()));
            screen.fingerprint = vec!["AB"; 32].join(":");
            screen.update(line.status());
            Bench { screen, line, _dir: dir }
        }

        fn shown(&mut self, wide: u16, high: u16) -> String {
            let mut terminal = Terminal::new(TestBackend::new(wide, high)).unwrap();
            terminal.draw(|f| self.screen.draw(f, "December 23, 9:41 AM")).unwrap();
            let buffer = terminal.backend().buffer().clone();
            let row = |y| (0..wide).map(|x| buffer[(x, y)].symbol()).collect::<String>().trim_end().to_string();
            (0..high).map(row).collect::<Vec<_>>().join("\n")
        }

        fn press(&mut self, keys: &str) {
            for c in keys.chars() {
                let key = match c {
                    '\u{1b}' => KeyCode::Esc,
                    '\n' => KeyCode::Enter,
                    c => KeyCode::Char(c),
                };
                match self.screen.press(key) {
                    Some(Act::Ask(ask)) => {
                        let answer = self.line.ask(ask.clone());
                        self.screen.answered(&ask, answer);
                        self.screen.update(self.line.status());
                    }
                    Some(Act::Open(n)) => {
                        let text = load(&self.screen.guides[n].text);
                        self.screen.read(n, text);
                    }
                    Some(Act::Radio(ask)) => panic!("{ask:?} without a radio"),
                    Some(Act::Unlock(_)) => panic!("a password without a radio"),
                    None => {}
                }
            }
        }
    }

    #[test]
    fn the_first_look_says_what_is_on() {
        let mut b = Bench::new();
        let seen = b.shown(100, 30);
        assert!(
            seen.contains("Private Wi-Fi: on") && seen.contains("http://liferaft/ or http://192.168.51.1/"),
            "{seen}"
        );
        assert!(seen.contains("Guest Wi-Fi: off") && seen.contains("Clock:"), "{seen}");
        b.screen.update(None);
        assert!(b.shown(100, 30).contains("isn't answering"));
    }

    #[test]
    fn the_start_page_goes_away_with_any_key() {
        let mut b = Bench::new();
        b.screen.start = start::Start::begin(Some([start::Part::Starting; 4]), Instant::now());
        assert!(b.shown(120, 33).contains("Dashboard: starting"));
        // The key only opens the screen, so it can't start anything by accident.
        b.press("p");
        assert!(b.shown(120, 33).contains("Private Wi-Fi: on"));
    }

    #[test]
    fn guests_get_in_with_two_keys_and_a_code_for_their_camera() {
        let mut b = Bench::new();
        b.press("g");
        let password = b.screen.password.clone();
        assert!(b.shown(100, 30).contains(&password));
        b.press("9");
        assert!(b.line.status().unwrap().network.guest.is_none(), "only the keys that are shown do something");
        b.press("g2");
        let status = b.line.status().unwrap();
        assert_eq!(status.guest_password, Some(Secret(password.clone())));
        b.press("\u{1b}");
        let seen = b.shown(120, 33);
        assert!(seen.contains(&password) && seen.contains("left") && seen.contains('\u{2580}'), "{seen}");
        assert!(!b.shown(80, 25).contains('\u{2580}'), "no half codes");
        b.press("gx");
        assert!(b.line.status().unwrap().network.guest.is_none());
    }

    #[test]
    fn a_forgotten_password_has_a_way_back_that_nobody_finds_here() {
        let mut b = Bench::new();
        assert!(!b.shown(80, 25).contains("New password"));
        b.press("r");
        let seen = b.shown(80, 25).split_whitespace().collect::<Vec<_>>().join(" ");
        // Only a card that came from a helper computer has a way back from there.
        assert!(seen.contains("recovery codes"), "{seen}");
        assert_eq!(seen.contains("\"Forgot the password\""), cfg!(helper), "{seen}");
        assert!(seen.contains("can't change the password"), "{seen}");
        let mut with = |rescue: Rescue| {
            b.screen.update(b.line.status().map(|s| Status { rescue, ..s }));
            b.press("\u{1b}");
            let home = b.shown(80, 25);
            b.press("r");
            (home, b.shown(80, 25))
        };
        let (home, page) = with(Rescue::Ready);
        assert!(home.contains("works now") && page.contains("works now"), "{home}");
        let (home, page) = with(Rescue::Refused);
        assert!(home.contains("another computer") && page.contains("another computer"), "{page}");
    }

    #[test]
    fn guides_can_be_found_and_read() {
        let mut b = Bench::new();
        b.press("bsafe wat");
        assert!(b.shown(80, 25).contains("Safe water"));
        b.press("\n");
        let seen = b.shown(80, 25);
        assert!(seen.starts_with("Safe water") && seen.contains("BOIL-WATER ADVISORY"), "{seen}");
        b.screen.press(KeyCode::End);
        assert!(b.shown(80, 25).contains("100%"));
        b.press("\u{1b}");
        assert!(b.shown(80, 25).contains("with \"safe wat\""), "back where it was");
        b.press("\u{1b}");
        assert!(b.shown(80, 25).contains("Private Wi-Fi"));

        let mut b = Bench::new();
        b.press("bradio\n");
        let seen = b.shown(80, 200);
        assert!(seen.contains("99.900    Colby relay\n") && seen.contains("162.550 MHz"), "{seen}");
        assert!(seen.contains("    7  462.7125    8  467.5625    9  467.5875\n"), "{seen}");
    }

    #[test]
    fn every_view_fits_on_any_screen() {
        for keys in ["", "g", "g1\u{1b}", "g1\u{1b}g", "c", "r", "p", "b", "bzzz", "bphone\n"] {
            for (wide, high) in [(120, 33), (100, 30), (80, 25), (50, 15), (20, 5), (1, 1)] {
                let mut b = Bench::new();
                b.press(keys);
                let seen = b.shown(wide, high);
                assert!(
                    high < 15 || seen.lines().last().unwrap().contains("Esc") || keys.is_empty() || keys == "g1\u{1b}",
                    "{keys:?} {wide}: {seen}"
                );
            }
        }
    }

    #[test]
    fn long_lines_break_between_words() {
        assert_eq!(
            wrapped("one two three\n\n  four five six", 9),
            ["one two", "three", "", "  four", "  five", "  six"]
        );
        assert_eq!(wrapped("https://example.org/a-long-one", 12), ["https://exam", "ple.org/a-lo", "ng-one"]);
        assert_eq!(wrapped("a    b", 20), ["a    b"], "tables stay");
    }
}
