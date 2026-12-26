//! The owner's group, and whether everybody in it is OK. The rules are in
//! [`liferaft_core::roll`]. This puts them on the air.

use super::Radios;
use super::air::{Air, Allowed, Key, Why};
use liferaft_core::answers::{About, split};
use liferaft_core::chat::{Kind, Message, Person, Reach, State, person_in, with_person};
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Group, InGroup, No, Warned};
use liferaft_core::roll::{Asked, Is, MOST, Member, Reply, how};
use std::cmp::Reverse;

/// Questions on their way over one radio at the same time. What the owner
/// writes meanwhile goes out in between.
const AT_ONCE: usize = 3;
/// People to choose from.
const MOST_OTHERS: usize = 200;
/// Two taps on a button within so many seconds are one.
const TWICE: i64 = 20;

impl Radios {
    /// Somebody has written to the hub alone. If they are in the group, that
    /// may say how they are.
    pub(super) fn heard_in_group(
        &self,
        air: &mut Air,
        key: &Key,
        text: &str,
        about: Option<About>,
        sent: Option<i64>,
    ) -> Option<Reply> {
        let (now, seconds) = ((self.now)(), self.seconds(air));
        let mut inner = self.lock();
        let roll = &mut inner.notes.roll;
        let before = roll.member(key)?.clone();
        air.turns.reachable(roll, key, seconds);
        let word = match about {
            Some(About::Say(is)) => Some(is),
            // "?help" alone asks for the list of words.
            Some(About::List) if text.split_whitespace().count() > 1 => how(text).filter(|is| *is == Is::Trouble),
            _ => None,
        };
        // "?water" doesn't say how somebody is. Neither does another hub that
        // is in the group and answers by itself.
        let known = about.is_some_and(|about| !matches!(about, About::Unknown));
        if known && word.is_none() || self.voice.site().content.answers.own(text) {
            return None;
        }
        let reply = roll.heard(key, text, word, sent, now);
        if roll.member(key) != Some(&before) {
            // They may be quicker than the confirmation of their radio.
            if let Some(at) = air.series.iter().position(|s| s.key == *key && s.asks()) {
                air.series.remove(at);
                roll.arrived(key, now);
            }
            self.save_notes(&inner);
        }
        reply
    }

    /// By now it is clear whether a question has reached somebody.
    pub(super) fn asked_one(&self, air: &mut Air, key: &Key, arrived: bool) {
        let seconds = self.seconds(air);
        let mut inner = self.lock();
        let roll = &mut inner.notes.roll;
        if arrived {
            roll.arrived(key, (self.now)());
        } else {
            roll.missed(key);
        }
        air.turns.tried(roll, key, seconds);
        self.save_notes(&inner);
    }

    /// Asks those whose turn it is, a few at a time.
    pub(super) fn ask_around(&self, air: &mut Air) {
        let seconds = self.seconds(air);
        let due: Vec<(Key, Lang, bool)> = {
            let mut inner = self.lock();
            if inner.notes.roll.over((self.now)()) {
                inner.notes.roll.on = false;
                self.save_notes(&inner);
            }
            let again = |m: &Member| m.asked.as_ref().is_some_and(|a| a.arrived > 0);
            let due = air.turns.due(&inner.notes.roll, seconds);
            due.into_iter().map(|m| (m.key(), m.lang, again(m))).collect()
        };
        for (key, lang, again) in due {
            let asking = air.series.iter().filter(|s| s.key.0 == key.0 && s.asks()).count();
            if asking >= AT_ONCE || air.talks_to(&key) || !self.line_is_open(&key.0) {
                continue;
            }
            let text = self.voice.site().content.answers.say(if again { "ask-again" } else { "ask" }, lang, "");
            if self.begin(air, key.clone(), "ask", vec![text], Why::Question).is_err() {
                // The radio doesn't know them or their key any more.
                self.asked_one(air, &key, false);
            }
        }
    }

    /// Whoever hears about trouble with the hub also hears when somebody in
    /// the group needs help, and when that is over.
    pub(super) fn cry(&self, air: &mut Air, allowed: &Allowed) {
        let seconds = self.seconds(air);
        for (radio, on) in allowed {
            let Some(Warned { whom, .. }) = &on.warns else { continue };
            let key = (radio.clone(), whom.chat.clone());
            // They know how they are themselves.
            let news = |m: &Member| m.news(radio).filter(|_| m.key() != key).map(|is| (m.clone(), is));
            let Some((member, is)) = self.lock().notes.roll.members.iter().find_map(news) else { continue };
            let watch = air.watches.entry(key.clone()).or_insert_with(|| on.watch());
            if watch.rests(seconds) || air.talks_to(&key) || !self.line_is_open(radio) {
                continue;
            }
            let texts = split(&self.about_member(&member, is, whom.lang), 2);
            if self.begin(air, key.clone(), "cry", texts, Why::Cry(member.key(), is)).is_err() {
                air.watches.get_mut(&key).into_iter().for_each(|w| w.lost(seconds));
            }
        }
    }

    fn about_member(&self, member: &Member, is: Is, lang: Lang) -> String {
        let site = self.voice.site();
        let say = |name: &str, gap: &str| site.content.answers.say(name, lang, gap);
        if is == Is::Well {
            return say("cry-over", &member.name);
        }
        // "2" says no more than that.
        let more = member.said.last().filter(|s| s.text.split_whitespace().count() > 1);
        let more = more.map(|s| format!(" {}", say("cry-text", &s.text)));
        say("cry", &member.name) + &more.unwrap_or_default()
    }

    /// Somebody knows how a person in the group is.
    pub(super) fn knows_about(&self, who: &Key, radio: &str, is: Is) {
        let mut inner = self.lock();
        if let Some(member) = inner.notes.roll.change(who) {
            member.known.insert(radio.into(), is);
            self.save_notes(&inner);
        }
    }

    // -------------------------------------------------------------- requests

    pub(super) fn group(&self) -> Group {
        let stations = self.chats().stations;
        let air = self.air();
        let seconds = self.seconds(&air);
        let inner = self.lock();
        let roll = &inner.notes.roll;
        let shown = |m: &Member| InGroup {
            member: m.clone(),
            next: air.turns.left(roll, m, seconds),
            going: air.series.iter().any(|s| s.asks() && s.key == m.key()),
        };
        let mut people: Vec<InGroup> = roll.members.iter().map(shown).collect();
        people.sort_by_cached_key(|p| (p.member.stands(), p.member.name.to_lowercase()));
        let mut others: Vec<(String, Person)> = Vec::new();
        for radio in inner.radios.values() {
            let Some(id) = radio.id.as_ref().filter(|id| inner.notes.used.contains(*id)) else { continue };
            let new = |p: &&Person| {
                let key = (id.clone(), with_person(&p.id));
                p.kind == Kind::Person && p.reach == Reach::Yes && roll.member(&key).is_none()
            };
            others.extend(radio.people.iter().filter(new).map(|p| (id.clone(), p.clone())));
        }
        others.sort_by_key(|(_, p)| (!p.favorite, Reverse(p.heard)));
        others.truncate(MOST_OTHERS);
        let (tally, keys) = (roll.tally(), roll.members.iter().map(Member::key).collect::<Vec<_>>());
        drop(inner);
        let room = keys.iter().filter_map(|(radio, chat)| self.room(radio, chat)).min().unwrap_or(0);
        let store = self.store();
        let told: Vec<Message> = store.last_lot().into_iter().cloned().collect();
        let mut going = store.going();
        going.retain(|g| told.iter().any(|m| m.id == g.id));
        Group { people, tally, stations, others, told, going, room }
    }

    /// Bytes that fit into one text for somebody, if one can go out.
    fn room(&self, radio: &str, chat: &str) -> Option<usize> {
        self.page(radio, chat, Some(0)).ok().map(|page| page.room).filter(|room| *room > 0)
    }

    /// Puts somebody into the group. They get to know that at once, so the
    /// owner sees whether something can get there.
    pub(super) fn join(&self, key: Key, lang: Lang) -> Result<(), No> {
        person_in(&key.1).ok_or(No::NoChat)?;
        let hello = self.voice.site().content.answers.say("group", lang, "");
        let name = self.fits(&key.0, &key.1, &hello)?;
        let mut air = self.air();
        {
            let mut inner = self.lock();
            let roll = &mut inner.notes.roll;
            if roll.members.len() >= MOST && roll.member(&key).is_none() {
                return Err(No::Crowd);
            }
            if let Some(member) = roll.change(&key) {
                member.name = name;
                if std::mem::replace(&mut member.lang, lang) == lang {
                    return Ok(());
                }
            } else {
                // Everybody else has just been asked.
                let asked = roll.on.then(Asked::default);
                roll.members.push(Member { asked, ..Member::new(key.clone(), &name, lang) });
            }
            if !self.save_notes(&inner) {
                return Err(No::Full);
            }
        }
        self.begin(&mut air, key, "group", vec![hello], Why::Group)
    }

    pub(super) fn leave(&self, key: &Key) -> Result<(), No> {
        let mut air = self.air();
        self.call_back(&mut air, Some(key));
        let mut inner = self.lock();
        let roll = &mut inner.notes.roll;
        roll.members.retain(|m| m.key() != *key);
        roll.on &= !roll.members.is_empty();
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    /// Asks everybody from the beginning, or only one of them.
    pub(super) fn ask_group(&self, only: Option<&Key>) -> Result<(), No> {
        let (mut air, now) = (self.air(), (self.now)());
        {
            let inner = self.lock();
            let roll = &inner.notes.roll;
            let new = |m: &Member| m.asked.as_ref().is_some_and(|a| *a == Asked::default()) && m.said.is_empty();
            let twice = match only {
                Some(key) => roll.on && new(roll.member(key).ok_or(No::NoChat)?),
                None if roll.members.is_empty() => return Err(No::NoChat),
                None => roll.on && roll.began.is_some_and(|began| (0..TWICE).contains(&(now - began))),
            };
            if twice {
                return Ok(());
            }
        }
        self.call_back(&mut air, only);
        air.turns.again(only);
        let mut inner = self.lock();
        let names: Vec<(Key, String)> = {
            let named = |m: &Member| {
                let radio = inner.with_id(&m.radio)?;
                let person = radio.people.iter().find(|p| person_in(&m.chat) == Some(&p.id))?;
                Some((m.key(), person.name.clone()))
            };
            inner.notes.roll.members.iter().filter_map(named).collect()
        };
        let roll = &mut inner.notes.roll;
        for (key, name) in names.into_iter().filter(|(_, name)| !name.is_empty()) {
            roll.change(&key).into_iter().for_each(|m| m.name.clone_from(&name));
        }
        roll.begin(only, now);
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    pub(super) fn stop_asking(&self) -> Result<(), No> {
        let mut air = self.air();
        self.call_back(&mut air, None);
        let mut inner = self.lock();
        inner.notes.roll.on = false;
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    pub(super) fn safe(&self, key: &Key) -> Result<(), No> {
        let mut air = self.air();
        self.call_back(&mut air, Some(key));
        let mut inner = self.lock();
        if !inner.notes.roll.mark(key, (self.now)()) {
            return Err(No::NoChat);
        }
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    /// Questions that are on their way don't count any more, and those that
    /// the radio doesn't have yet stay here.
    fn call_back(&self, air: &mut Air, only: Option<&Key>) {
        let mut store = self.store();
        air.series.retain(|one| {
            let ends = one.asks() && only.is_none_or(|key| one.key == *key);
            if ends && store.message(one.last).is_some_and(|m| m.state == State::Waiting) {
                store.remove(one.last);
            }
            !ends
        });
    }
}
