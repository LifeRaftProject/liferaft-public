//! Local notices: one-way messages from the owner to everyone connected.
//!
//! An old notice can be worse than none, so every notice says where it came
//! from, when it was seen and when it stops counting, and it leaves the guest
//! page by itself once it has expired. When nobody has checked the clock since
//! the last power cut, the page says so instead of showing times as fact.

use crate::lang::{Both, Lang};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

/// Where the hub's idea of the time comes from. A Pi 4 forgets the time when
/// it loses power, so without a clock chip it starts out unchecked every time.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Clock {
    #[default]
    Unchecked,
    /// The owner compared it with a phone, radio or GPS.
    Owner,
    /// A clock chip with its own battery kept it.
    Chip,
    /// It came from the internet while the hub was at home.
    Internet,
}

impl Clock {
    pub fn checked(self) -> bool {
        self != Clock::Unchecked
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Notice {
    pub id: String,
    pub message: Both,
    pub area: Both,
    /// Who said it and how it was received.
    pub source: String,
    pub observed: Timestamp,
    pub posted: Timestamp,
    pub expires: Timestamp,
    /// Whether the clock had been checked when this was posted.
    pub clock: Clock,
    #[serde(default)]
    pub urgent: bool,
}

impl Notice {
    /// What it says and where, in one line, and who said so.
    fn line(&self, lang: Lang) -> (String, &str) {
        let urgent = match lang {
            _ if !self.urgent => "",
            Lang::En => "URGENT. ",
            Lang::Es => "URGENTE. ",
        };
        let text = format!("{urgent}{}: {}", self.area.get(lang), self.message.get(lang));
        (text.split_whitespace().collect::<Vec<_>>().join(" "), self.source.trim().trim_end_matches('.'))
    }

    /// The notice as one short message for radios. `when` is when it was seen.
    pub fn as_answer(&self, lang: Lang, when: &str, most: usize) -> String {
        let (text, source) = self.line(lang);
        let whole = format!("{text} ({source}, {when})");
        if whole.len() <= most {
            return whole;
        }
        // Without its time, nobody can tell whether it still counts.
        format!("{} ({when})", cut(&text, most.saturating_sub(when.len() + 3)))
    }
}

/// As much of a text as fits, cut between two words.
pub fn cut(text: &str, most: usize) -> String {
    if text.len() <= most {
        return text.into();
    }
    // Dots take less room than a real ellipsis.
    let room = most.saturating_sub(3);
    let end = (0..=room).rev().find(|i| text.is_char_boundary(*i)).unwrap_or(0);
    let end = text[..end].rfind(' ').unwrap_or(end);
    format!("{}...", text[..end].trim_end_matches([',', '.', ';', ':']))
}

/// What the owner types. Checked before it becomes a [`Notice`].
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Draft {
    pub message_en: String,
    pub message_es: String,
    #[serde(default)]
    pub area_en: String,
    #[serde(default)]
    pub area_es: String,
    pub source: String,
    /// Minutes between seeing it and posting it.
    #[serde(default)]
    pub age_minutes: u32,
    /// Hours until it stops being shown.
    pub hours: u32,
    #[serde(default)]
    pub urgent: bool,
}

/// What is wrong with a draft, by field.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    MessageBothLanguages,
    MessageTooLong,
    AreaBothLanguages,
    SourceMissing,
    HoursOutOfRange,
    AgeOutOfRange,
    TooManyNotices,
}

pub const LONGEST_MESSAGE: usize = 600;
pub const MOST_NOTICES: usize = 12;
pub const MOST_HOURS: u32 = 24 * 7;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Board {
    pub notices: Vec<Notice>,
}

impl Board {
    pub fn post(&mut self, draft: Draft, now: Timestamp, clock: Clock) -> Result<&Notice, Vec<Problem>> {
        let tidy = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
        let message = Both::new(tidy(&draft.message_en), tidy(&draft.message_es));
        let mut area = Both::new(tidy(&draft.area_en), tidy(&draft.area_es));
        let source = tidy(&draft.source);
        let mut problems = Vec::new();
        if message.is_blank() {
            problems.push(Problem::MessageBothLanguages);
        }
        if message.en.chars().count().max(message.es.chars().count()) > LONGEST_MESSAGE {
            problems.push(Problem::MessageTooLong);
        }
        // Place names are usually the same in both languages.
        if area.es.is_empty() {
            area.es.clone_from(&area.en);
        }
        if area.is_blank() || area.en.len().max(area.es.len()) > 200 {
            problems.push(Problem::AreaBothLanguages);
        }
        if source.is_empty() || source.len() > 200 {
            problems.push(Problem::SourceMissing);
        }
        if !(1..=MOST_HOURS).contains(&draft.hours) {
            problems.push(Problem::HoursOutOfRange);
        }
        if draft.age_minutes > 60 * 24 * 3 {
            problems.push(Problem::AgeOutOfRange);
        }
        self.notices.retain(|n| n.expires > now);
        if self.notices.len() >= MOST_NOTICES {
            problems.push(Problem::TooManyNotices);
        }
        if !problems.is_empty() {
            return Err(problems);
        }
        let span = |minutes: i64| jiff::SignedDuration::from_mins(minutes);
        self.notices.insert(
            0,
            Notice {
                id: crate::hex(&crate::random::<6>()),
                message,
                area,
                source,
                observed: now - span(i64::from(draft.age_minutes)),
                posted: now,
                expires: now + span(i64::from(draft.hours) * 60),
                clock,
                urgent: draft.urgent,
            },
        );
        Ok(&self.notices[0])
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let before = self.notices.len();
        self.notices.retain(|n| n.id != id);
        self.notices.len() != before
    }

    /// What guests see now: urgent first, then newest.
    pub fn showing(&self, now: Timestamp) -> Vec<&Notice> {
        let mut out: Vec<&Notice> = self.notices.iter().filter(|n| n.expires > now).collect();
        out.sort_by_key(|n| (!n.urgent, std::cmp::Reverse(n.posted)));
        out
    }

    /// Moves every time along when the owner corrects a clock that was wrong
    /// while the notices were posted, so a notice for six hours still lasts
    /// six hours. Notices posted with a checked clock are left alone.
    pub fn clock_moved(&mut self, by: jiff::SignedDuration) {
        for n in self.notices.iter_mut().filter(|n| !n.clock.checked()) {
            n.observed += by;
            n.posted += by;
            n.expires += by;
            n.clock = Clock::Owner;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::SignedDuration;

    fn now() -> Timestamp {
        "2026-12-23T12:00:00Z".parse().unwrap()
    }

    fn draft(text: &str) -> Draft {
        Draft {
            message_en: text.into(),
            message_es: format!("{text} (es)"),
            area_en: "Willowbrook".into(),
            source: "Oakdale Alerts, by radio".into(),
            hours: 6,
            age_minutes: 20,
            ..Draft::default()
        }
    }

    #[test]
    fn a_notice_fits_into_a_radio_message() {
        let mut board = Board::default();
        let n = board.post(draft("Water main\nbreak"), now(), Clock::Owner).unwrap().clone();
        let answer = |lang, most| n.as_answer(lang, "7:05 AM", most);
        assert_eq!(answer(Lang::En, 200), "Willowbrook: Water main break (Oakdale Alerts, by radio, 7:05 AM)");
        assert_eq!(answer(Lang::Es, 50), "Willowbrook: Water main break (es) (7:05 AM)");
        assert_eq!(answer(Lang::En, 38), "Willowbrook: Water main... (7:05 AM)");
        let n = Notice { urgent: true, message: Both { en: "é".repeat(200), ..n.message.clone() }, ..n };
        assert!(n.as_answer(Lang::Es, "7:05", 100).starts_with("URGENTE. Willowbrook: "));
        for most in 0..60 {
            assert!(n.as_answer(Lang::En, "7:05", most).len() <= most.max(10), "{most}");
        }
    }

    #[test]
    fn a_notice_leaves_when_it_expires() {
        let mut board = Board::default();
        let n = board.post(draft("Water main break"), now(), Clock::Owner).unwrap().clone();
        assert_eq!(n.observed, "2026-12-23T11:40:00Z".parse().unwrap());
        assert_eq!(n.area.es, "Willowbrook");
        assert_eq!(board.showing(now()).len(), 1);
        assert_eq!(board.showing(n.expires - SignedDuration::from_secs(1)).len(), 1);
        assert!(board.showing(n.expires).is_empty());
    }

    #[test]
    fn a_notice_in_one_language_is_refused() {
        let mut board = Board::default();
        let bad = Draft {
            message_es: "  ".into(),
            source: String::new(),
            hours: 0,
            area_en: String::new(),
            ..draft("Road closed")
        };
        assert_eq!(
            board.post(bad, now(), Clock::Owner).unwrap_err(),
            [
                Problem::MessageBothLanguages,
                Problem::AreaBothLanguages,
                Problem::SourceMissing,
                Problem::HoursOutOfRange
            ]
        );
        assert!(board.notices.is_empty());
        let long = Draft { message_en: "x".repeat(LONGEST_MESSAGE + 1), ..draft("x") };
        assert_eq!(board.post(long, now(), Clock::Owner).unwrap_err(), [Problem::MessageTooLong]);
    }

    #[test]
    fn urgent_notices_come_first() {
        let mut board = Board::default();
        board.post(Draft { urgent: true, ..draft("Evacuate") }, now(), Clock::Owner).unwrap();
        board.post(draft("Library open"), now() + SignedDuration::from_mins(5), Clock::Owner).unwrap();
        let shown: Vec<_> =
            board.showing(now() + SignedDuration::from_mins(6)).iter().map(|n| n.message.en.clone()).collect();
        assert_eq!(shown, ["Evacuate", "Library open"]);
    }

    #[test]
    fn the_board_has_room_again_once_notices_expire() {
        let mut board = Board::default();
        for i in 0..MOST_NOTICES {
            board.post(draft(&format!("n{i}")), now(), Clock::Owner).unwrap();
        }
        assert_eq!(board.post(draft("one more"), now(), Clock::Owner).unwrap_err(), [Problem::TooManyNotices]);
        board.post(draft("later"), now() + SignedDuration::from_hours(7), Clock::Owner).unwrap();
        assert_eq!(board.notices.len(), 1);
    }

    #[test]
    fn correcting_the_clock_keeps_a_notice_its_full_time() {
        let mut board = Board::default();
        let wrong: Timestamp = "2026-04-01T00:00:00Z".parse().unwrap();
        board.post(draft("posted before the clock was set"), wrong, Clock::Unchecked).unwrap();
        board.clock_moved(SignedDuration::from_secs(now().as_second() - wrong.as_second()));
        board.post(draft("posted with a good clock"), now(), Clock::Owner).unwrap();
        // A later correction leaves both alone: their times are right now.
        board.clock_moved(SignedDuration::from_hours(1));
        assert_eq!(board.notices[1].posted, now());
        assert_eq!(board.notices[1].expires, now() + SignedDuration::from_hours(6));
        assert_eq!(board.notices[0].posted, now());
        assert_eq!(board.showing(now() + SignedDuration::from_hours(5)).len(), 2);
    }

    #[test]
    fn notices_survive_being_saved() {
        let mut board = Board::default();
        board.post(draft("Road closed"), now(), Clock::Internet).unwrap();
        let text = serde_json::to_string(&board).unwrap();
        assert_eq!(serde_json::from_str::<Board>(&text).unwrap(), board);
    }
}
