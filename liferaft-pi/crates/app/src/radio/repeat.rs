//! Announcements that the owner lets the hub say more than once, and one text
//! for everybody in the group. The rules are in [`liferaft_core::repeat`] and
//! [`liferaft_core::chat`].

use super::air::Key;
use super::{Radios, SOON};
use liferaft_core::chat::{Care, MOST_GOING, clean};
use liferaft_core::radios::No;
use liferaft_core::repeat::{MOST, Pace, Repeat};
use liferaft_core::roll::Member;

/// Two taps on a button within so many seconds are one.
const TWICE: i64 = 20;

impl Radios {
    /// Whether one more announcement can go on. `at` is its radio, if the hub
    /// keeps the line to it open.
    pub(super) fn may_repeat(&self, id: Option<&String>) -> Result<(), No> {
        id.ok_or(No::NotReady)?;
        // Without the right time, nobody knows when to stop.
        self.right_time(SOON).ok_or(No::Clock)?;
        if self.lock().notes.repeats.len() >= MOST { Err(No::Repeats) } else { Ok(()) }
    }

    /// Goes on with an announcement that has just gone out as `message`.
    pub(super) fn repeat(&self, message: u64, pace: Pace) -> Result<(), No> {
        let first = self.store().message(message).cloned().ok_or(No::NoChat)?;
        let name = self.store().name(&first.radio, &first.chat).unwrap_or_default().to_string();
        let one = Repeat::new(message, (&first.radio, &first.chat, &name), &first.text, pace, (self.now)());
        let mut inner = self.lock();
        let all = &mut inner.notes.repeats;
        // The same words on the same channel only go on once, at the new pace.
        all.retain(|r| (&r.radio, &r.chat, &r.text) != (&one.radio, &one.chat, &one.text));
        all.push(one);
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    pub(super) fn no_more(&self, id: u64) -> Result<(), No> {
        let mut inner = self.lock();
        let before = inner.notes.repeats.len();
        inner.notes.repeats.retain(|r| r.id != id);
        if inner.notes.repeats.len() == before {
            return Err(No::Late);
        }
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    /// Says again what is due. Part of every look around. Without its radio,
    /// something waits, and goes out later if there is time left.
    pub(super) fn say_again(&self) {
        let now = (self.now)();
        if !self.lock().notes.repeats.iter().any(|r| r.is_over(now) || r.is_due(now)) {
            return;
        }
        let Some(now) = self.right_time(SOON) else { return };
        let due: Vec<Repeat> = {
            let mut inner = self.lock();
            let before = inner.notes.repeats.len();
            inner.notes.repeats.retain(|r| !r.is_over(now));
            if inner.notes.repeats.len() < before {
                self.save_notes(&inner);
            }
            inner.notes.repeats.iter().filter(|r| r.is_due(now)).cloned().collect()
        };
        for one in due {
            if !self.line_is_open(&one.radio) {
                continue;
            }
            let Ok(name) = self.fits(&one.radio, &one.chat, &one.text) else { continue };
            {
                let mut inner = self.lock();
                let Some(known) = inner.notes.repeats.iter_mut().find(|r| r.id == one.id) else { continue };
                known.went(now);
                // First this, or a power cut could make it go out twice. What
                // can't be noted isn't said.
                if !self.save_notes(&inner) {
                    continue;
                }
            }
            self.store().write_anew((&one.radio, &one.chat, &name), &one.text, now);
        }
    }

    /// The same text for everybody in the group, each on their own. Whoever
    /// can't be reached at all right now doesn't get it.
    pub(super) fn tell(&self, text: &str, care: Care) -> Result<(), No> {
        let (text, now) = (clean(text, 1000), (self.now)());
        let members: Vec<Key> = self.lock().notes.roll.members.iter().map(Member::key).collect();
        let (mut to, mut why) = (Vec::new(), No::NoChat);
        for (radio, chat) in members {
            match self.fits(&radio, &chat, &text) {
                Ok(name) => to.push((radio, chat, name)),
                Err(No::Text) => return Err(No::Text),
                Err(no) => why = no,
            }
        }
        if to.is_empty() {
            return Err(why);
        }
        let mut store = self.store();
        let twice = store.last_lot().first().is_some_and(|m| m.text == text && (0..TWICE).contains(&(now - m.at)));
        if twice {
            return Ok(());
        }
        if matches!(care, Care::Hours(_)) && store.going().len() + to.len() > MOST_GOING {
            return Err(No::Queue);
        }
        store.write_to_all(&to, &text, now, care);
        Ok(())
    }
}
