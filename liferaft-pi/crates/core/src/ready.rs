//! Ready-made notices in both languages.
//!
//! Every notice has to be in English and Spanish, and without internet the
//! owner can't look up a translation. So the common ones are written
//! beforehand, in `content/notices.toml`. The owner picks one and says when,
//! and the time is put into both sentences here.

use crate::bulletin::{Draft, MOST_HOURS};
use crate::content::Evidence;
use crate::lang::{Both, Lang};
use jiff::ToSpan;
use jiff::civil::{DateTime, Time, Weekday};
use serde::Deserialize;

/// How long a notice can be shown, as the dashboard offers it.
pub const HOURS: [u32; 7] = [1, 3, 6, 12, 24, 72, MOST_HOURS];

/// Where the time goes in the sentences.
const SLOTS: [&str; 2] = ["{when}", "{at}"];

/// Where it stands in the list.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    /// What people can find.
    Here,
    /// Warnings, and what has changed.
    News,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ready {
    pub id: String,
    /// What the owner picks it by.
    pub name: String,
    pub group: Group,
    pub message: Both,
    /// How long it is shown if the owner doesn't say when.
    pub hours: u32,
    #[serde(default)]
    pub urgent: bool,
    /// The pages its advice comes from. Empty if it gives none.
    pub sources: Vec<Evidence>,
    /// The country that this is for, if it isn't right everywhere.
    pub only: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Day {
    Every,
    On(Weekday),
}

impl Day {
    /// The names in forms: "every", or "1" for Monday to "7" for Sunday.
    pub fn parse(text: &str) -> Option<Day> {
        match text {
            "every" => Some(Day::Every),
            _ => Weekday::from_monday_one_offset(text.parse().ok()?).ok().map(Day::On),
        }
    }
}

pub fn day_name(day: Weekday, lang: Lang) -> &'static str {
    const NAMES: [[&str; 7]; 2] = [
        ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"],
    ];
    NAMES[lang as usize][usize::from(day.to_monday_zero_offset().unsigned_abs())]
}

/// When something happens. Every part can be left open.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct When {
    pub day: Option<Day>,
    pub from: Option<Time>,
    pub until: Option<Time>,
    /// 6:30 PM, and not 18:30.
    pub twelve_hours: bool,
}

impl When {
    /// The words for a sentence, with a space before them, or nothing.
    /// `begins` is for a meeting, which has a time and not a duration.
    fn words(self, lang: Lang, begins: bool) -> String {
        let mut out = match (self.day, lang) {
            (None, _) => String::new(),
            (Some(Day::Every), Lang::En) => " every day".into(),
            (Some(Day::Every), Lang::Es) => " todos los días".into(),
            (Some(Day::On(d)), Lang::En) => format!(" on {}", day_name(d, lang)),
            (Some(Day::On(d)), Lang::Es) => format!(" el {}", day_name(d, lang)),
        };
        let english = |time| english(time, self.twelve_hours);
        let spanish = |before, time| spanish(before, time, self.twelve_hours);
        out += &match (self.from, self.until, lang) {
            (None, None, _) => String::new(),
            (Some(a), Some(b), Lang::En) => format!(" from {} to {}", english(a), english(b)),
            (Some(a), Some(b), Lang::Es) => format!(" {} {}", spanish("de", a), spanish("a", b)),
            (Some(a), None, Lang::En) => format!(" {} {}", if begins { "at" } else { "from" }, english(a)),
            (Some(a), None, Lang::Es) => format!(" {}", spanish(if begins { "a" } else { "desde" }, a)),
            (None, Some(b), Lang::En) => format!(" until {}", english(b)),
            (None, Some(b), Lang::Es) => format!(" {}", spanish("hasta", b)),
        };
        out
    }

    /// When it is over, for something that doesn't come back. A meeting counts
    /// as over an hour after it began.
    fn over(self, now: DateTime) -> Option<DateTime> {
        let end = |date: jiff::civil::Date| match (self.from, self.until) {
            // Past midnight: from 8 PM to 2 AM.
            (Some(a), Some(b)) if b <= a => date.to_datetime(b).checked_add(1.day()).ok(),
            (_, Some(b)) => Some(date.to_datetime(b)),
            (Some(a), None) => date.to_datetime(a).checked_add(1.hour()).ok(),
            (None, None) => date.to_datetime(Time::midnight()).checked_add(1.day()).ok(),
        };
        let (date, again) = match self.day {
            Some(Day::Every) => return None,
            None if self.from.is_none() && self.until.is_none() => return None,
            None => (now.date(), 1),
            Some(Day::On(day)) => (now.date().checked_add(i64::from(now.weekday().until(day)).days()).ok()?, 7),
        };
        // This time today may be over already, and then the next one is meant.
        end(date).filter(|end| *end > now).or_else(|| end(date.checked_add(i64::from(again).days()).ok()?))
    }
}

fn hour(time: Time) -> String {
    let hour = (time.hour() + 11) % 12 + 1;
    if time.minute() == 0 { hour.to_string() } else { format!("{hour}:{:02}", time.minute()) }
}

fn english(time: Time, twelve_hours: bool) -> String {
    match (time.hour(), time.minute()) {
        (0, 0) => "midnight".into(),
        (12, 0) => "noon".into(),
        (h, m) if !twelve_hours => format!("{h}:{m:02}"),
        (h, _) => format!("{} {}", hour(time), if h < 12 { "AM" } else { "PM" }),
    }
}

/// With the word before it, because the two depend on each other: "a las 2",
/// "a la 1", "al mediodía".
fn spanish(before: &str, time: Time, twelve_hours: bool) -> String {
    match (time.hour(), time.minute(), before) {
        (0, 0, _) => format!("{before} la medianoche"),
        (12, 0, "a") => "al mediodía".into(),
        (12, 0, "de") => "del mediodía".into(),
        (12, 0, _) => format!("{before} el mediodía"),
        (h, m, _) if !twelve_hours => format!("{before} {} {h}:{m:02}", if h == 1 { "la" } else { "las" }),
        (h, _, _) => {
            let article = if (h + 11) % 12 == 0 { "la" } else { "las" };
            format!("{before} {article} {} {}", hour(time), if h < 12 { "a. m." } else { "p. m." })
        }
    }
}

impl Ready {
    /// The start of a notice. Where it is and who says so are still missing.
    /// `now` is the time here, if somebody has checked the clock.
    pub fn draft(&self, when: When, now: Option<DateTime>) -> Draft {
        let told = |lang| {
            let text = SLOTS.iter().fold(self.message.get(lang).to_string(), |text, slot| {
                text.replace(slot, &when.words(lang, *slot == "{at}"))
            });
            // "p. m." brings its own full stop.
            text.replace("m..", "m.")
        };
        let hours = match (when.day, now) {
            (Some(Day::Every), _) => Some(self.hours.max(72)),
            // Nobody knows how far away that day is.
            (Some(Day::On(_)), None) => Some(MOST_HOURS),
            (_, now) => now.and_then(|now| {
                let minutes = when.over(now)?.duration_since(now).as_mins();
                HOURS.into_iter().find(|h| i64::from(*h) * 60 >= minutes)
            }),
        };
        Draft {
            message_en: told(Lang::En),
            message_es: told(Lang::Es),
            hours: hours.unwrap_or(self.hours),
            urgent: self.urgent,
            ..Draft::default()
        }
    }

    /// What is wrong with it, apart from its sources.
    pub fn problem(&self) -> Option<&'static str> {
        let count = |text: &str, slot| text.matches(slot).count();
        let braces = |text: &str| count(text, "{") + count(text, "}");
        let (en, es) = (&self.message.en, &self.message.es);
        let slots: usize = SLOTS.iter().map(|s| count(en, s)).sum();
        if self.name.trim().is_empty() || self.message.is_blank() {
            Some("write its name, and its text in both languages")
        } else if SLOTS.iter().any(|s| count(en, s) != count(es, s)) {
            Some("both languages need the same place for the time")
        } else if slots > 1 || braces(en) != slots * 2 || braces(es) != slots * 2 {
            Some("only one {when} or {at} can stand in the text")
        } else if !HOURS.contains(&self.hours) {
            Some("choose the hours from those the dashboard offers")
        } else if en.chars().count().max(es.chars().count()) > crate::bulletin::LONGEST_MESSAGE - 100 {
            Some("the text is too long")
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bulletin::{Board, Clock};
    use crate::content::tests::real;
    use jiff::civil::{date, time};

    fn at(hour: i8, minute: i8) -> Time {
        time(hour, minute, 0, 0)
    }

    fn when(day: &str, from: Option<Time>, until: Option<Time>) -> When {
        When { day: Day::parse(day), from, until, twelve_hours: true }
    }

    #[test]
    fn times_read_naturally_in_both_languages() {
        let said = |w: When| [w.words(Lang::En, false), w.words(Lang::Es, false)];
        assert_eq!(said(When::default()), ["", ""]);
        assert_eq!(
            said(when("4", Some(at(14, 0)), Some(at(18, 30)))),
            [" on Thursday from 2 PM to 6:30 PM", " el jueves de las 2 p. m. a las 6:30 p. m."]
        );
        assert_eq!(
            said(when("every", Some(at(1, 0)), Some(at(13, 15)))),
            [" every day from 1 AM to 1:15 PM", " todos los días de la 1 a. m. a la 1:15 p. m."]
        );
        assert_eq!(
            said(when("", Some(at(12, 0)), Some(at(0, 0)))),
            [" from noon to midnight", " del mediodía a la medianoche"]
        );
        assert_eq!(said(when("", None, Some(at(12, 0)))), [" until noon", " hasta el mediodía"]);
        assert_eq!(said(when("", Some(at(12, 30)), None)), [" from 12:30 PM", " desde las 12:30 p. m."]);
        // Where people count to 24.
        let all_day = |w: When| said(When { twelve_hours: false, ..w });
        assert_eq!(
            all_day(when("4", Some(at(14, 0)), Some(at(18, 30)))),
            [" on Thursday from 14:00 to 18:30", " el jueves de las 14:00 a las 18:30"]
        );
        assert_eq!(all_day(when("", Some(at(1, 5)), None)), [" from 1:05", " desde la 1:05"]);
        assert_eq!(all_day(when("", Some(at(13, 0)), None)), [" from 13:00", " desde las 13:00"]);
        assert_eq!(all_day(when("", None, Some(at(12, 0)))), [" until noon", " hasta el mediodía"]);
        let meeting = when("7", Some(at(12, 0)), None);
        assert_eq!(meeting.words(Lang::En, true), " on Sunday at noon");
        assert_eq!(meeting.words(Lang::Es, true), " el domingo al mediodía");
        for bad in ["", "0", "8", "Thursday", "-1"] {
            assert_eq!(Day::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_notice_stays_until_it_is_over() {
        // A Wednesday.
        let now = date(2026, 12, 23).at(16, 0, 0, 0);
        let lasts = |w: When| w.over(now).map(|end| end.duration_since(now).as_hours());
        assert_eq!(lasts(When::default()), None);
        assert_eq!(lasts(when("every", None, Some(at(18, 0)))), None);
        assert_eq!(lasts(when("", None, Some(at(18, 0)))), Some(2));
        // Nine in the morning is over, so tomorrow is meant.
        assert_eq!(lasts(when("", None, Some(at(9, 0)))), Some(17));
        // Through the night.
        assert_eq!(lasts(when("", Some(at(20, 0)), Some(at(2, 0)))), Some(10));
        assert_eq!(lasts(when("", Some(at(19, 0)), None)), Some(4));
        // Today, tomorrow, and in a week.
        assert_eq!(lasts(when("3", None, None)), Some(8));
        assert_eq!(lasts(when("4", Some(at(10, 0)), Some(at(12, 0)))), Some(20));
        assert_eq!(lasts(when("3", Some(at(8, 0)), Some(at(10, 0)))), Some(7 * 24 - 6));
    }

    #[test]
    fn every_ready_notice_can_be_posted() {
        let content = real();
        assert!(content.notices.len() >= 20);
        let now = date(2026, 12, 23).at(16, 0, 0, 0);
        for ready in &content.notices {
            for w in [When::default(), when("4", Some(at(9, 30)), Some(at(16, 30)))] {
                let draft = ready.draft(w, Some(now));
                assert!(!draft.message_en.contains(['{', '}']), "{}", ready.id);
                assert!(!draft.message_es.contains(['{', '}']), "{}", ready.id);
                for text in [&draft.message_en, &draft.message_es] {
                    assert!(!text.contains("..") && !text.contains("  ") && text.ends_with('.'), "{text}");
                }
                assert!(HOURS.contains(&draft.hours));
                let whole = Draft { area_en: "Willowbrook".into(), source: "Seen by me".into(), ..draft };
                Board::default().post(whole, jiff::Timestamp::UNIX_EPOCH, Clock::Owner).unwrap();
            }
        }
        let water = content.notices.iter().find(|n| n.id == "water-here").unwrap();
        let draft = water.draft(when("4", Some(at(14, 0)), Some(at(18, 0))), Some(now));
        assert_eq!(
            draft.message_en,
            "Free drinking water here on Thursday from 2 PM to 6 PM. Bring clean containers with lids."
        );
        assert_eq!(
            draft.message_es,
            "Agua potable gratis aquí el jueves de las 2 p. m. a las 6 p. m. Traiga recipientes limpios con tapa."
        );
        assert_eq!(draft.hours, 72);
        assert_eq!(water.draft(when("4", None, None), None).hours, MOST_HOURS);
        assert_eq!(water.draft(when("every", None, None), Some(now)).hours, 72);
        assert_eq!(water.draft(when("", None, Some(at(18, 0))), Some(now)).hours, 3);
        assert_eq!(water.draft(when("", None, Some(at(18, 0))), None).hours, water.hours);
    }

    #[test]
    fn a_ready_notice_with_a_mistake_is_found() {
        let good = real().notices[0].clone();
        assert_eq!(good.problem(), None);
        let text = |en: &str, es: &str| Ready { message: Both::new(en, es), ..good.clone() };
        assert!(text("Water{when}.", "Agua.").problem().unwrap().contains("same place"));
        assert!(text("Water{when}{at}.", "Agua{when}{at}.").problem().unwrap().contains("only one"));
        assert!(text("Water{whem}.", "Agua{whem}.").problem().unwrap().contains("only one"));
        assert!(text("Water.", " ").problem().unwrap().contains("both languages"));
        assert!(Ready { hours: 5, ..good.clone() }.problem().unwrap().contains("hours"));
    }
}
