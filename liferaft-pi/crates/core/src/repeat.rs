//! Announcements that go out on a channel more than once.
//!
//! The owner sees the exact words, chooses the channel, how often and for how
//! long, and agrees once. From then on the hub says the same words again until
//! that end. It never begins one by itself, and an end is always part of it.

use serde::{Deserialize, Serialize};

/// Announcements at the same time. The air belongs to everybody.
pub const MOST: usize = 4;
/// Seconds that the last one may be late.
const LATE: i64 = 60;

/// How often something goes out, and for how long.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pace {
    /// Minutes from one time to the next.
    pub every: u16,
    pub hours: u8,
}

impl Pace {
    /// What somebody can choose. Even the longest pause fits into the shortest
    /// time.
    pub const EVERY: [u16; 3] = [30, 60, 180];
    pub const HOURS: [u8; 4] = [3, 6, 12, 24];

    /// The choice, as a form sends it. `None` for what the form doesn't offer.
    pub fn read(every: &str, hours: &str) -> Option<Pace> {
        let every = every.parse().ok().filter(|m| Pace::EVERY.contains(m))?;
        let hours = hours.parse().ok().filter(|h| Pace::HOURS.contains(h))?;
        Some(Pace { every, hours })
    }

    /// How often it goes out altogether.
    pub fn times(self) -> u32 {
        1 + u32::from(self.hours) * 60 / u32::from(self.every.max(1))
    }
}

/// An announcement that goes on. This stays on the card.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Repeat {
    /// The number of the message that went out first.
    pub id: u64,
    pub radio: String,
    pub chat: String,
    /// What the channel is called.
    pub name: String,
    pub text: String,
    pub pace: Pace,
    /// The end, in seconds since 1970.
    pub until: i64,
    /// When it went out last, and how often so far.
    pub last: i64,
    pub times: u32,
}

impl Repeat {
    /// It has just gone out for the first time.
    pub fn new(id: u64, to: (&str, &str, &str), text: &str, pace: Pace, now: i64) -> Repeat {
        let (radio, chat, name) = to;
        Repeat {
            id,
            radio: radio.into(),
            chat: chat.into(),
            name: name.into(),
            text: text.into(),
            pace,
            until: now + i64::from(pace.hours) * 3600,
            last: now,
            times: 1,
        }
    }

    /// When it goes out again. `None` if it was the last time.
    pub fn next(&self) -> Option<i64> {
        let next = self.last + i64::from(self.pace.every) * 60;
        // Somebody may turn the clock back. It doesn't go out more often then.
        (next <= self.until && self.times < self.pace.times()).then_some(next)
    }

    pub fn is_over(&self, now: i64) -> bool {
        self.next().is_none() || now > self.until + LATE
    }

    pub fn is_due(&self, now: i64) -> bool {
        !self.is_over(now) && self.next().is_some_and(|next| next <= now)
    }

    pub fn went(&mut self, now: i64) {
        self.last = now;
        self.times += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_798_000_000;

    fn water(every: u16, hours: u8) -> Repeat {
        Repeat::new(7, ("m1", "k1", "Family"), "Water at the school", Pace { every, hours }, NOW)
    }

    /// Looks every second for two days. Returns after how many minutes it went
    /// out.
    fn run(mut one: Repeat, clock: impl Fn(i64) -> i64) -> Vec<i64> {
        let mut went = vec![];
        for second in 0..2 * 24 * 3600 {
            let now = clock(NOW + second);
            if one.is_due(now) {
                one.went(now);
                went.push(second / 60);
            }
        }
        went
    }

    #[test]
    fn only_what_the_form_offers_counts() {
        assert_eq!(Pace::read("60", "6"), Some(Pace { every: 60, hours: 6 }));
        for (every, hours) in [("", "6"), ("1", "6"), ("60", "240"), ("60", ""), ("-60", "6"), ("x", "6"), ("0", "6")] {
            assert_eq!(Pace::read(every, hours), None, "{every} {hours}");
        }
        for every in Pace::EVERY {
            for hours in Pace::HOURS {
                let pace = Pace { every, hours };
                assert!((2..=49).contains(&pace.times()), "{pace:?} goes out {} times", pace.times());
            }
        }
    }

    #[test]
    fn it_goes_out_as_often_as_agreed_and_then_ends() {
        assert_eq!(run(water(60, 3), |now| now), [60, 120, 180]);
        assert_eq!(run(water(180, 3), |now| now), [180]);
        assert_eq!(run(water(30, 24), |now| now).len(), 48);
        let one = water(60, 3);
        assert_eq!((one.next(), one.is_due(NOW + 3599), one.is_due(NOW + 3600)), (Some(NOW + 3600), false, true));
        assert!(one.is_due(one.until) && one.is_over(one.until + LATE + 1));
    }

    #[test]
    fn a_wrong_clock_never_makes_it_more() {
        // The clock runs behind all the time, or somebody turns it back.
        for back in [600, 7200, 20 * 3600] {
            let turned = |now: i64| if now > NOW + 4000 { now - back } else { now };
            assert!(run(water(60, 3), turned).len() <= 3, "{back}");
        }
        // It may also jump ahead, and that ends it early.
        let ahead = |now: i64| if now > NOW + 4000 { now + 86400 } else { now };
        assert_eq!(run(water(60, 3), ahead), [60]);
    }

    #[test]
    fn one_that_was_late_does_not_catch_up() {
        // The hub was off for two hours.
        let mut one = water(30, 6);
        let later = NOW + 2 * 3600;
        assert!(one.is_due(later));
        one.went(later);
        assert_eq!((one.is_due(later + 60), one.next()), (false, Some(later + 1800)));
        let kept = serde_json::to_string(&one).unwrap();
        assert_eq!(serde_json::from_str::<Repeat>(&kept).unwrap(), one);
    }
}
