//! What this screen shows while the hub starts: the logo, and which parts are
//! ready. A part says so itself, after it has tried itself out, and systemd
//! keeps the list. Nothing here is guessed from the time that has passed.

use super::{BAD, DIM, GOOD, LOOK, STRONG};
use ratatui::Frame;
use ratatui::layout::{Constraint, Flex, Layout, Rect};
use ratatui::style::{Color, Style};
use ratatui::text::{Line as Row, Span};
use ratatui::widgets::{Paragraph, Wrap};
use std::process::Command;
use std::time::{Duration, Instant};

/// The parts of the hub, with their names for people.
const PARTS: [(&str, &str); 4] = [
    ("liferaft-control.service", "Wi-Fi, clock and power"),
    ("liferaft-owner.service", "Dashboard"),
    ("liferaft-guest.service", "Guest page and books"),
    ("liferaft-radio.service", "LoRa radios"),
];

/// Long enough to be read, and never in the way for long.
const LEAST: Duration = Duration::from_secs(3);
const SLOW: Duration = Duration::from_secs(45);
const MOST: Duration = Duration::from_secs(150);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Waiting,
    Starting,
    Ready,
    /// It stopped, and systemd starts it again.
    Again,
}

/// The page while the hub starts.
pub struct Start {
    since: Instant,
    pub parts: [Part; PARTS.len()],
}

impl Start {
    /// `None` when everything runs already, or when nobody knows.
    pub fn begin(parts: Option<[Part; PARTS.len()]>, now: Instant) -> Option<Start> {
        let parts = parts.filter(|p| !p.iter().all(|p| *p == Part::Ready))?;
        Some(Start { since: now, parts })
    }

    /// `noticed` tells whether the hub knows too that nothing is missing. The
    /// next page shows what it knows.
    pub fn is_over(&self, now: Instant, noticed: impl FnOnce() -> bool) -> bool {
        let here = now.saturating_duration_since(self.since);
        here >= MOST || (here >= LEAST && self.parts.iter().all(|p| *p == Part::Ready) && noticed())
    }

    pub fn seconds(&self, now: Instant) -> u64 {
        now.saturating_duration_since(self.since).as_secs()
    }

    pub fn draw(&self, frame: &mut Frame, now: Instant) {
        let mut rows = vec![
            Row::styled("Life Raft", STRONG),
            Row::styled(concat!("Version ", env!("CARGO_PKG_VERSION")), DIM),
            Row::default(),
        ];
        rows.extend(PARTS.iter().zip(self.parts).map(|((_, name), part)| {
            let (mark, state, style) = match part {
                Part::Waiting => (".", "waiting", DIM),
                Part::Starting => (".", "starting", LOOK),
                Part::Ready => ("+", "ready", GOOD),
                Part::Again => ("!", "trying again", BAD),
            };
            Row::from(vec![
                Span::styled(format!("{mark} "), style),
                Span::raw(format!("{name}: ")),
                Span::styled(state, style),
            ])
        }));
        let note = match now.saturating_duration_since(self.since) >= SLOW {
            true => "This takes longer than usual. The hub keeps trying. Press any key to see what it knows.",
            false => "The hub is starting.",
        };
        rows.extend([Row::default(), Row::from(note), Row::default(), Row::styled("Created by Robel", DIM)]);

        let area = frame.area();
        let (wide, high) = (RING[0].len() as u16, RING.len() as u16 / 2);
        let words = Paragraph::new(rows).wrap(Wrap { trim: false });
        if area.width < wide + 40 || area.height < high {
            return frame.render_widget(words, area);
        }
        let text = (area.width - wide - 6).min(48);
        let [middle] = Layout::vertical([Constraint::Length(high)]).flex(Flex::Center).areas(area);
        let columns = [Constraint::Length(wide), Constraint::Length(text)];
        let [left, right] = Layout::horizontal(columns).spacing(4).flex(Flex::Center).areas(middle);
        frame.render_widget(ring(), left);
        frame.render_widget(words, Rect { y: right.y + 1, height: right.height - 1, ..right });
    }
}

/// How far every part is, or `None` where systemd doesn't run this program.
pub fn look() -> Option<[Part; PARTS.len()]> {
    let names = PARTS.map(|(unit, _)| unit);
    // It ends with an error while anything isn't active, so only the words count.
    let said = Command::new("systemctl").arg("is-active").args(names).output().ok()?;
    read(&String::from_utf8_lossy(&said.stdout))
}

/// One word for each part, in the order in which they were asked for.
fn read(said: &str) -> Option<[Part; PARTS.len()]> {
    let parts: Vec<Part> = said
        .lines()
        .map(|word| match word.trim() {
            "active" | "reloading" => Some(Part::Ready),
            "activating" => Some(Part::Starting),
            "failed" | "deactivating" => Some(Part::Again),
            "inactive" => Some(Part::Waiting),
            _ => None,
        })
        .collect::<Option<_>>()?;
    parts.try_into().ok()
}

/// The colors of the brand for a text screen, which only has sixteen. Orange
/// takes the place of red, ivory that of brown, and dark teal that of blue.
/// The others get more contrast on black. https://man7.org/linux/man-pages/man4/console_codes.4.html
pub const COLORS: [(u8, u32); 8] = [
    (0x1, 0xFF662F),
    (0x3, 0xFFF7E6),
    (0x4, 0x083F42),
    (0x6, 0x45C7BD),
    (0x7, 0xD0D7DD),
    (0x9, 0xFFA3A8),
    (0xA, 0x8DFFBD),
    (0xB, 0xFFD68A),
];

/// What tells a text screen of Linux about them.
pub fn palette() -> String {
    COLORS.iter().map(|(place, color)| format!("\x1b]P{place:X}{color:06X}")).collect()
}

/// The lifebuoy of the logo, as the brand kit draws it, with 26 squares each
/// way: o is orange, c ivory and t dark teal.
const RING: [&[u8; 26]; 26] = [
    b"..........oooooo..........",
    b".......oooooooooooo.......",
    b"......oooooooooooooo......",
    b"....cccooooooooooooccc....",
    b"...cccccooooooooooccccc...",
    b"...ccccccottttttocccccc...",
    b"..occcccttttttttttccccco..",
    b".ooocccttttttttttttcccooo.",
    b".oooocttttttttttttttcoooo.",
    b".oooootttcccccccctttooooo.",
    b"oooootttcccttttccctttooooo",
    b"ooooottccttttttttccttooooo",
    b"ooooottttttccccttttttooooo",
    b"ooooottttccccccccttttooooo",
    b"ooooottttccttttccttttooooo",
    b"oooootttttttcctttttttooooo",
    b".ooooottttttccttttttooooo.",
    b".oooocttttttccttttttcoooo.",
    b".ooocccttttttttttttcccooo.",
    b"..occcccttttttttttccccco..",
    b"...ccccccottttttocccccc...",
    b"...cccccooooooooooccccc...",
    b"....cccooooooooooooccc....",
    b"......oooooooooooooo......",
    b".......oooooooooooo.......",
    b"..........oooooo..........",
];

/// Two squares in one letter: the upper one is the letter, the lower one is
/// what is behind it.
fn ring() -> Paragraph<'static> {
    let paint = |square: u8| match square {
        b'o' => Color::Red,
        b'c' => Color::Yellow,
        b't' => Color::Blue,
        _ => Color::Black,
    };
    let row = |pair: &[&[u8; 26]]| {
        let squares = pair[0].iter().zip(pair[1]);
        Row::from_iter(squares.map(|(up, down)| Span::styled("\u{2580}", Style::new().fg(paint(*up)).bg(paint(*down)))))
    };
    Paragraph::new(RING.chunks(2).map(row).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::Terminal;
    use ratatui::backend::TestBackend;

    fn shown(start: &Start, wide: u16, high: u16, now: Instant) -> String {
        let mut terminal = Terminal::new(TestBackend::new(wide, high)).unwrap();
        terminal.draw(|f| start.draw(f, now)).unwrap();
        terminal.backend().to_string()
    }

    #[test]
    fn it_says_only_what_the_parts_said() {
        use Part::{Again, Ready, Starting, Waiting};
        assert_eq!(read("active\nactivating\nfailed\ninactive\n"), Some([Ready, Starting, Again, Waiting]));
        // Too few answers, or an error in place of them
        assert_eq!((read("active\nactive\n"), read("")), (None, None));
        assert_eq!(read("active\nactive\nactive\nSystem has not been booted with systemd\n"), None);

        let now = Instant::now();
        assert!(Start::begin(None, now).is_none() && Start::begin(Some([Ready; 4]), now).is_none());
        let mut start = Start::begin(Some([Ready, Starting, Again, Waiting]), now).unwrap();
        let seen = shown(&start, 120, 33, now);
        for line in [
            "+ Wi-Fi, clock and power: ready",
            ". Dashboard: starting",
            "! Guest page and books: trying again",
            ". LoRa radios: waiting",
            "Created by Robel",
        ] {
            assert!(seen.contains(line), "{line}: {seen}");
        }
        assert!(seen.contains('\u{2580}') && !shown(&start, 60, 20, now).contains('\u{2580}'), "the logo needs room");
        assert!(shown(&start, 120, 33, now + SLOW).contains("longer than usual"));

        // It stays until every part is ready, but never forever.
        assert!(!start.is_over(now + SLOW, || true) && start.is_over(now + MOST, || false));
        start.parts = [Ready; 4];
        assert!(!start.is_over(now, || true) && start.is_over(now + LEAST, || true));
        assert!(!start.is_over(now + LEAST, || false), "the next page would still call a part missing");
    }

    #[test]
    fn it_fits_on_any_screen() {
        let start = Start::begin(Some([Part::Starting; 4]), Instant::now()).unwrap();
        for (wide, high) in [(240, 67), (120, 33), (80, 25), (66, 13), (65, 13), (66, 12), (20, 5), (1, 1)] {
            shown(&start, wide, high, Instant::now());
        }
        assert!(shown(&start, 80, 25, Instant::now()).contains("Created by Robel"));
    }

    #[test]
    fn the_logo_is_round_and_has_its_colors() {
        for (n, row) in RING.iter().enumerate() {
            assert!(row.iter().eq(row.iter().rev()), "row {n} is the same from both sides");
            assert!(row.iter().all(|c| b".oct".contains(c)));
        }
        let codes = palette();
        assert!(codes.starts_with("\x1b]P1FF662F\x1b]P3FFF7E6\x1b]P4083F42"), "{codes:?}");
        assert_eq!(codes.len(), COLORS.len() * 10);
    }
}
