//! Messages over LoRa radio on the hub's own screen, for when no phone is at
//! hand: with a keyboard, the hub alone is enough to write to others.

use super::{Act, BAD, DIM, KEY, LOOK, PLAIN, STRONG, Screen, View, wrapped};
use crate::owner::messages::{brief, connection, fate, sender, way};
use crate::owner::radios::{doing, why_not};
use crate::radio;
use jiff::Timestamp;
use liferaft_core::chat::{Care, Message, person_in};
use liferaft_core::radios::{self, Answer, Ask, Chats, End, Job, Link, No, Page};
use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line as Row, Span};
use ratatui::widgets::Paragraph;

/// What the radio part has told this screen.
#[derive(Default)]
pub struct Mesh {
    view: Option<radios::View>,
    chats: Option<Chats>,
    page: Option<Page>,
    /// Up to this message the owner has seen everything.
    seen: u64,
}

/// One conversation that is open.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Talk {
    radio: String,
    chat: String,
    typed: String,
    /// What is shown came before this message.
    before: Option<u64>,
    /// Rows below that don't fit, and how many could be above.
    up: usize,
    most: usize,
    /// Its place in the list.
    at: usize,
}

/// A row in the list.
#[derive(Clone, Debug, PartialEq)]
struct Entry {
    radio: String,
    /// `None` for a radio that isn't used for messages yet.
    chat: Option<String>,
    name: String,
    unread: usize,
    last: String,
}

impl Mesh {
    /// Whether there is a radio that can be used for messages, or something to
    /// read.
    pub fn there(&self) -> bool {
        self.view.as_ref().is_some_and(|v| v.unread > 0 || v.group.help > 0 || v.radios.iter().any(|r| r.id.is_some()))
    }

    /// Whether the password would open messages here.
    pub fn may_open(&self) -> bool {
        self.view.as_ref().is_some_and(|v| v.screen_messages)
    }

    /// Forgets everything private.
    fn forget(&mut self) {
        (self.chats, self.page, self.seen) = (None, None, 0);
        self.view = self.view.take().map(radios::View::for_a_stranger);
    }

    /// The first view has a few rows about radios, if there are any.
    pub fn news(&self) -> Vec<Row<'static>> {
        let Some(view) = &self.view else { return vec![] };
        let mut rows: Vec<Row> = view.job.iter().filter_map(work).collect();
        for radio in &view.radios {
            if radio.link == Link::Silent {
                let name = plain(&radio.usb);
                rows.push(Row::styled(format!("! Radio \"{name}\": it doesn't answer. The hub keeps trying."), LOOK));
            }
        }
        let how = if view.screen_messages { "Press M to read." } else { "Open the dashboard to read." };
        // Everybody can see this screen, so it doesn't say who.
        match view.group.help {
            0 => {}
            1 => rows.push(Row::styled(format!("! Somebody in your group needs help. {how}"), BAD)),
            n => rows.push(Row::styled(format!("! {n} people in your group need help. {how}"), BAD)),
        }
        match view.unread {
            0 if view.radios.iter().any(|r| r.link == Link::Open) => {
                rows.push(Row::from("Radio messages: nothing new"))
            }
            0 => {}
            n => rows.push(Row::styled(format!("Radio messages: {n} new. {how}"), LOOK)),
        }
        rows
    }

    fn entries(&self, now: Timestamp) -> Vec<Entry> {
        let mut out = Vec::new();
        let chats = self.chats.iter().flat_map(|c| &c.chats);
        let stations: Vec<_> = self.chats.iter().flat_map(|c| &c.stations).collect();
        let several = stations.len() > 1;
        for s in &stations {
            let named = |name: &str| plain(&if several { format!("{name} ({})", s.name) } else { name.into() });
            for c in chats.clone().filter(|c| c.radio == s.id) {
                let name = s.channels.iter().find(|n| n.chat == c.id).map_or(&c.name, |n| &n.name);
                let who = match &c.last.from {
                    Some(author) if person_in(&c.id).is_none() => format!("{}: ", author.name),
                    Some(_) => String::new(),
                    None => format!("{}: ", sender(&c.last)),
                };
                out.push(Entry {
                    radio: s.id.clone(),
                    chat: Some(c.id.clone()),
                    name: named(name),
                    unread: c.unread,
                    last: plain(&format!("{}  {who}{}", brief(c.last.at, now), c.last.text.replace('\n', " "))),
                });
            }
            let quiet = s.channels.iter().filter(|n| !chats.clone().any(|c| c.radio == s.id && c.id == n.chat));
            out.extend(quiet.map(|n| Entry {
                radio: s.id.clone(),
                chat: Some(n.chat.clone()),
                name: named(&n.name),
                unread: 0,
                last: "Nobody has written here yet".into(),
            }));
        }
        // The newest first, and what waits to be read before everything else.
        out.sort_by_key(|e| e.unread == 0);
        let idle = self.view.iter().flat_map(|v| &v.radios).filter(|r| r.link == Link::Off);
        for (id, r) in idle.filter_map(|r| Some((r.id.clone()?, r))) {
            let name = plain(r.name.as_deref().unwrap_or(&r.usb));
            let last = "Press Enter to use this radio for messages".into();
            out.push(Entry { radio: id, chat: None, name, unread: 0, last });
        }
        out
    }
}

/// What is being done to a radio, for somebody who watches the screen and not
/// a phone.
fn work(job: &Job) -> Option<Row<'static>> {
    let name = plain(&job.name);
    let (title, text) = doing(job);
    let percent = job.percent.map_or(String::new(), |p| format!(", {p} percent"));
    Some(match &job.end {
        None if job.harmless => Row::from(format!("Radio \"{name}\": {title}{percent}. {text}")),
        None => Row::styled(format!("! Radio \"{name}\": {title}{percent}. {text}"), LOOK),
        Some(End::Cancelled) => return None,
        Some(End::Good { .. }) => Row::from(format!("Radio \"{name}\": the work is done. The dashboard has more.")),
        Some(End::Failed { .. }) => {
            Row::styled(format!("X Radio \"{name}\": that didn't work. The dashboard says what to do."), BAD)
        }
    })
}

/// The letters of a text screen don't cover everything that phones can write.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let word = match c {
            '\u{a0}' | '\u{202f}' => " ",
            ' '..='\u{24f}' | '\u{391}'..='\u{3c9}' | '\u{401}'..='\u{45f}' | '\n' => {
                out.push(c);
                continue;
            }
            '–' | '—' | '\u{2010}'..='\u{2012}' => "-",
            '‘' | '’' => "'",
            '“' | '”' => "\"",
            '…' => "...",
            '•' => "*",
            '€' => "EUR",
            // What people answer with.
            '👍' => "[thumbs up]",
            '👎' => "[thumbs down]",
            '❤' | '💙' | '💚' => "[heart]",
            '😀' | '😃' | '😄' | '😁' | '🙂' | '😊' => "[smile]",
            '😂' | '🤣' | '😆' => "[laughing]",
            '😢' | '😭' | '🙁' | '😞' => "[sad]",
            '🙏' => "[thank you]",
            '👋' => "[waving]",
            '👌' | '✅' | '✔' => "[OK]",
            '❌' | '✖' => "[X]",
            '❗' | '‼' => "[!]",
            '❓' => "[?]",
            '⚠' => "[warning]",
            '🆘' => "[SOS]",
            '🚨' => "[alarm]",
            '🔥' => "[fire]",
            '💧' | '🚰' => "[water]",
            // Only change how the sign before them looks.
            '\u{200b}'..='\u{200f}' | '\u{fe00}'..='\u{fe0f}' | '\u{1f3fb}'..='\u{1f3ff}' => "",
            _ => "?",
        };
        out.push_str(word);
    }
    out
}

/// Why nothing can go out here.
fn hindrance(page: &Page) -> &'static str {
    match page.station.link {
        Link::Gone => "This radio isn't plugged in, so nothing can go out.",
        Link::Off => "The hub doesn't use this radio for messages now.",
        _ if page.station.silent => {
            "This radio has no region yet, so it can't send. Set it up on the dashboard, under Radios."
        }
        _ if person_in(&page.chat).is_some() => "This person can't get messages through this radio now.",
        _ => "This channel isn't on the radio any more.",
    }
}

/// The messages in rows, the newest at the bottom.
fn rows(page: &Page, width: usize, now: Timestamp) -> Vec<Row<'static>> {
    let mut out = Vec::new();
    for m in &page.messages {
        let name = m.from.as_ref().map_or_else(|| sender(m).into(), |a| plain(&a.name));
        let about = |m: &Message| page.messages.iter().find(|o| o.packet.is_some() && o.packet == m.reply);
        let mut head =
            vec![Span::styled(format!("{:>8}  ", plain(&brief(m.at, now))), DIM), Span::styled(name, STRONG)];
        if let Some(about) = about(m).filter(|o| o.id != m.id) {
            let start: String = plain(&about.text).chars().take(30).collect();
            head.push(Span::styled(format!("  to \"{}\"", start.replace('\n', " ")), DIM));
        }
        let more = match &m.from {
            Some(_) => m.hops.map_or(String::new(), way),
            None => plain(&fate(m, &page.going, now)),
        };
        let style = if m.state.may_repeat() { LOOK } else { DIM };
        head.push(Span::styled(format!("  {more}"), style));
        out.push(Row::from(head));
        let text = wrapped(&plain(&m.text), width.saturating_sub(10).max(10));
        out.extend(text.into_iter().map(|row| Row::styled(format!("{}{row}", " ".repeat(10)), PLAIN)));
    }
    out
}

impl Screen {
    /// Asks the radio part what this view needs. Without a radio part, it has
    /// nothing to show.
    pub fn wonder(&mut self, radio: &radio::Line) {
        for ask in self.wonders() {
            let answer = radio.glance(&ask);
            if let Some(next) = self.told(&ask, answer) {
                radio.glance(&next);
            }
        }
    }

    /// What this view has to ask the radio part again and again.
    pub fn wonders(&self) -> Vec<Ask> {
        match &self.view {
            View::Chats { .. } => vec![Ask::View, Ask::Chats],
            View::Talk(t) => vec![Ask::Chat { radio: t.radio.clone(), chat: t.chat.clone(), before: t.before }],
            _ => vec![Ask::View],
        }
    }

    /// Takes what the radio part says. Sometimes that leads to something else
    /// that it should know.
    pub fn told(&mut self, ask: &Ask, answer: Answer) -> Option<Ask> {
        let private = matches!(self.view, View::Chats { .. } | View::Talk(_));
        match (ask, answer) {
            // The time is up, or the owner has closed it from the dashboard.
            (_, Answer::No { why: No::NotYours }) if private => {
                self.shut();
                self.said = Some("The messages are closed again. Press M and type the password to go on.".into());
            }
            (Ask::View, Answer::View(view)) => {
                let closed = private && !view.screen_open;
                self.mesh.view = Some(*view);
                if closed {
                    self.shut();
                }
            }
            // Too late for a screen that shows something else by now.
            (Ask::Chats | Ask::Chat { .. }, _) if !private => {}
            (Ask::View, _) => self.mesh.view = None,
            (Ask::Chats, Answer::Chats(chats)) => self.mesh.chats = Some(*chats),
            (Ask::Chat { radio, chat, before }, Answer::Chat(page)) => {
                let View::Talk(t) = &self.view else { return None };
                if (&t.radio, &t.chat, &t.before) != (radio, chat, before) {
                    return None;
                }
                let last = page.messages.iter().rfind(|m| m.from.is_some()).map(|m| m.id);
                self.mesh.page = Some(*page);
                // Only what was on the screen counts as read.
                let id = last.filter(|id| *id > self.mesh.seen && before.is_none() && t.up == 0)?;
                self.mesh.seen = id;
                return Some(Ask::Read { radio: radio.clone(), chat: chat.clone(), id });
            }
            (Ask::Chat { .. }, Answer::No { why: why @ (No::NoChat | No::Gone) }) => {
                self.view = View::Chats { at: 0 };
                self.said = Some(why_not(why).into());
            }
            (Ask::Send { .. }, Answer::Done) => {
                if let View::Talk(t) = &mut self.view {
                    (t.typed, t.before, t.up) = (String::new(), None, 0);
                }
            }
            (Ask::Use { .. }, Answer::Done) => {
                self.said = Some("The hub is getting to know this radio. That takes up to 12 seconds.".into());
            }
            (Ask::Send { .. } | Ask::Use { .. }, Answer::No { why }) => self.said = Some(why_not(why).into()),
            _ => {}
        }
        None
    }

    /// Back to the first view, with nothing private left in it.
    pub(super) fn shut(&mut self) {
        self.view = View::Now;
        self.mesh.forget();
    }

    pub(super) fn open_chats(&mut self) {
        self.mesh.chats = None;
        self.view = View::Chats { at: 0 };
    }

    /// Takes a key in the list or in a conversation.
    pub(super) fn press_mesh(&mut self, key: KeyCode, page: usize) -> Option<Act> {
        match &mut self.view {
            View::Chats { at } => {
                let entries = self.mesh.entries(Timestamp::now());
                let last = entries.len().saturating_sub(1);
                match key {
                    KeyCode::Esc => {
                        self.shut();
                        return Some(Act::Radio(Ask::ScreenLock));
                    }
                    KeyCode::Up => *at = at.saturating_sub(1),
                    KeyCode::Down => *at = (*at + 1).min(last),
                    KeyCode::PageUp | KeyCode::Home => *at = 0,
                    KeyCode::PageDown | KeyCode::End => *at = last,
                    KeyCode::Enter => {
                        let entry = entries.into_iter().nth(*at)?;
                        let Some(chat) = entry.chat else {
                            return Some(Act::Radio(Ask::Use { radio: entry.radio, on: true }));
                        };
                        (self.mesh.page, self.mesh.seen) = (None, 0);
                        self.view = View::Talk(Talk { radio: entry.radio, chat, at: *at, ..Talk::default() });
                    }
                    _ => {}
                }
            }
            View::Talk(t) => {
                let room = self.mesh.page.as_ref().map_or(0, |p| p.room);
                match key {
                    KeyCode::Esc => self.view = View::Chats { at: t.at },
                    KeyCode::PageUp if t.up < t.most => t.up = (t.up + page).min(t.most),
                    KeyCode::PageUp => {
                        // What came before all that is shown.
                        let older = self.mesh.page.take_if(|p| p.more)?;
                        t.before = older.messages.first().map(|m| m.id);
                        (t.up, t.most) = (0, 0);
                    }
                    KeyCode::PageDown if t.up > 0 => t.up = t.up.saturating_sub(page),
                    KeyCode::PageDown | KeyCode::End => (t.up, t.before) = (0, None),
                    KeyCode::Backspace => {
                        t.typed.pop();
                    }
                    KeyCode::Enter if room > 0 && !t.typed.trim().is_empty() => {
                        let (radio, chat, text) = (t.radio.clone(), t.chat.clone(), t.typed.trim().to_string());
                        return Some(Act::Radio(Ask::Send { radio, chat, text, care: Care::Plain }));
                    }
                    KeyCode::Char(c) if !c.is_control() && t.typed.len() + c.len_utf8() <= room => t.typed.push(c),
                    KeyCode::Char(_) if room > 0 => self.said = Some("No more fits into one text.".into()),
                    _ => {}
                }
            }
            _ => {}
        }
        None
    }

    pub(super) fn mesh_keys(&self) -> Vec<(&'static str, &'static str)> {
        match &self.view {
            View::Talk(_) => vec![("Enter", "send"), ("Page Up", "older"), ("Page Down", "newer"), ("Esc", "back")],
            _ => vec![("Enter", "open"), ("Up Down", "choose"), ("Esc", "close messages")],
        }
    }

    /// What stands above a conversation.
    pub(super) fn mesh_title(&self) -> String {
        match (&self.view, &self.mesh.page) {
            (View::Talk(_), Some(p)) if p.name == p.station.name => plain(&p.name),
            (View::Talk(_), Some(p)) => plain(&format!("{}, on {}", p.name, p.station.name)),
            _ => "Radio messages".into(),
        }
    }

    pub(super) fn draw_mesh(&mut self, frame: &mut Frame, area: Rect) {
        let now = Timestamp::now();
        match &mut self.view {
            View::Chats { at } => {
                let entries = self.mesh.entries(now);
                *at = (*at).min(entries.len().saturating_sub(1));
                if entries.is_empty() {
                    let text = match self.mesh.chats {
                        Some(_) => "There are no conversations yet, and no radio is plugged in.",
                        None => "One moment...",
                    };
                    return frame.render_widget(Paragraph::new(text), area);
                }
                // Each one takes two rows.
                let room = (usize::from(area.height) / 2).max(1);
                let shown = entries.iter().enumerate().skip(*at / room * room).take(room);
                let rows = shown.flat_map(|(n, e)| {
                    let mut head = vec![Span::styled(format!(" {} ", e.name), if n == *at { KEY } else { STRONG })];
                    if e.unread > 0 {
                        head.push(Span::styled(format!("  {} new", e.unread), LOOK));
                    }
                    [Row::from(head), Row::styled(format!("   {}", e.last), DIM)]
                });
                frame.render_widget(Paragraph::new(rows.collect::<Vec<_>>()), area);
            }
            View::Talk(t) => {
                let Some(page) = &self.mesh.page else {
                    return frame.render_widget(Paragraph::new("One moment..."), area);
                };
                let width = usize::from(area.width).max(12);
                let mut below = if page.room == 0 {
                    wrapped(hindrance(page), width).into_iter().map(|r| Row::styled(r, LOOK)).collect()
                } else {
                    let left = page.room - t.typed.len().min(page.room);
                    let mut typed: Vec<Row> = letters(&format!("> {}_", t.typed), width).map(Row::from).collect();
                    if left < 40 {
                        typed.push(Row::styled(format!("  room for {left} more"), DIM));
                    }
                    typed
                };
                let high = usize::from(area.height);
                below.truncate(high.saturating_sub(2).max(1));
                let sizes = [Constraint::Min(1), Constraint::Length(1), Constraint::Length(below.len() as u16)];
                let [above, line, input] = Layout::vertical(sizes).areas(area);
                let rows = rows(page, width, now);
                let room = usize::from(above.height);
                t.most = rows.len().saturating_sub(room);
                t.up = t.up.min(t.most);
                let from = t.most - t.up;
                let mut shown: Vec<Row> = rows.into_iter().skip(from).take(room).collect();
                if shown.is_empty() {
                    shown.push(Row::styled("Nobody has written here yet.", DIM));
                }
                frame.render_widget(Paragraph::new(shown), above);
                let state = match (page.station.link, t.up > 0 || t.before.is_some()) {
                    (_, true) => "Older messages. Page Down leads back to the newest.".to_string(),
                    (Link::Open, _) if page.open => "Everybody around can read this channel.".into(),
                    (Link::Open, _) => String::new(),
                    (link, _) => format!("{}.", connection(link)),
                };
                frame.render_widget(Paragraph::new(Row::styled(state, DIM)), line);
                frame.render_widget(Paragraph::new(below), input);
            }
            _ => {}
        }
    }
}

/// What somebody types is cut at the edge, and not between words, so that
/// nothing jumps.
fn letters(text: &str, width: usize) -> impl Iterator<Item = String> {
    let all: Vec<char> = plain(text).chars().collect();
    all.chunks(width).map(|row| row.iter().collect()).collect::<Vec<String>>().into_iter()
}

#[cfg(test)]
mod tests {
    use super::*;
    use liferaft_core::radios::{Press, Step, Trouble, Work};

    #[test]
    fn every_letter_can_be_shown() {
        assert_eq!(plain("¿Está abierto? Sí, hasta las 5\u{202f}p. m."), "¿Está abierto? Sí, hasta las 5 p. m.");
        assert_eq!(plain("It\u{2019}s “open” – 5 € 👍🏽"), "It's \"open\" - 5 EUR [thumbs up]");
        assert_eq!(plain("\u{4e2d}\u{6587} \u{1b}[2J\nПривет"), "?? ?[2J\nПривет");
    }

    /// Anybody can stand in front of this screen, so it names nobody.
    #[test]
    fn the_first_look_says_when_somebody_needs_help() {
        let mut mesh = Mesh::default();
        let mut news = |help, allowed| {
            let mut view = radios::View::default();
            view.group.help = help;
            view.screen_messages = allowed;
            mesh.view = Some(view);
            (mesh.there(), mesh.may_open(), mesh.news().iter().map(ToString::to_string).collect::<Vec<_>>())
        };
        assert_eq!(news(0, false), (false, false, vec![]));
        assert_eq!(
            news(1, false),
            (true, false, vec!["! Somebody in your group needs help. Open the dashboard to read.".into()])
        );
        assert_eq!(news(3, true), (true, true, vec!["! 3 people in your group need help. Press M to read.".into()]));
    }

    #[test]
    fn work_on_a_radio_is_told_in_one_row() {
        let job = |step, harmless, end| Job {
            radio: "1-1.1".into(),
            name: "Robin's house".into(),
            work: Work::Write,
            step,
            percent: Some(45),
            harmless,
            end,
        };
        let row = |job: &Job| work(job).map(|r| (r.to_string(), r.style));
        let (text, style) = row(&job(Step::Writing, false, None)).unwrap();
        assert_eq!(
            text,
            "! Radio \"Robin's house\": Writing the new software, 45 percent. Leave the radio and the hub plugged in."
        );
        assert_eq!(style, LOOK);
        assert_eq!(row(&job(Step::Reading, true, None)).unwrap().1, PLAIN);
        assert!(row(&job(Step::Press(Press::ResetTwice), false, None)).unwrap().0.contains("reset button twice"));
        assert!(
            row(&job(Step::Naming, false, Some(End::Good { running: None, settings: None, copy: None }))).is_some()
        );
        assert_eq!(row(&job(Step::Reading, true, Some(End::Cancelled))), None);
        let failed = End::Failed { why: Trouble::Writing, changed: true, copy: None };
        assert_eq!(row(&job(Step::Writing, false, Some(failed))).unwrap().1, BAD);
    }
}
