//! Asking a group of people over LoRa whether they are OK, and keeping what
//! they answer.
//!
//! The owner asks everybody at once. Each person gets a short text of their
//! own and answers with a number or in their own words, and the dashboard
//! shows who needs help, who is on the way and who hasn't answered. Whoever
//! couldn't be reached is asked again later and later. People in the group can also say how they
//! are without being asked, and ask how the others are. The texts are in
//! `content/answers.toml`.

use crate::answers::{Answers, split};
use crate::chat::clean;
use crate::lang::Lang;
use crate::search::fold;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// People in the group. Asking them all takes a few minutes on the air.
pub const MOST: usize = 30;
/// Texts of one person that the hub shows next to their name.
const MOST_SAID: usize = 5;
/// Letters of each.
const LONGEST_SAID: usize = 300;
/// Texts for somebody who asks how the others are.
const MOST_TEXTS: usize = 4;

/// How somebody is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Is {
    Well,
    /// They need help.
    Trouble,
}

/// "Not OK" is something else than "OK", and "no help needed" than "help".
const NOT: [&str; 14] = [
    "no", "not", "don", "dont", "isn", "aren", "never", "without", "nobody", "nothing", "sin", "nadie", "nada",
    "ningun",
];
const HELP: [&str; 22] = [
    "help",
    "sos",
    "112",
    "911",
    "999",
    "emergency",
    "urgent",
    "hurt",
    "injured",
    "trapped",
    "stuck",
    "bleeding",
    "ayuda",
    "ayudame",
    "auxilio",
    "socorro",
    "emergencia",
    "urgente",
    "herido",
    "herida",
    "atrapado",
    "atrapada",
];
const GOOD: [&str; 7] = ["ok", "okay", "okey", "fine", "safe", "bien", "salvo"];

/// How the sender of a text is, if it says that. When it isn't clear whether
/// somebody needs help, they do. A person reads every text anyway.
pub fn how(text: &str) -> Option<Is> {
    let text = fold(text);
    // "No power, but we are OK" has two parts, and the "no" belongs to one.
    let mut parts: Vec<Vec<&str>> = Vec::new();
    for part in text.split([',', '.', ';', ':', '!', '?', '\n']) {
        let words: Vec<&str> = part.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
        parts.extend(words.split(|w| matches!(*w, "but" | "pero")).filter(|p| !p.is_empty()).map(<[&str]>::to_vec));
    }
    let first = parts.first().map_or(&[][..], Vec::as_slice);
    if text.contains('🆘') || first.first() == Some(&"2") || matches!(first, ["no" | "nope" | "mal" | "bad"]) {
        return Some(Is::Trouble);
    }
    let mut good = text.contains(['👍', '👌', '✅'])
        || matches!(first.first(), Some(&("1" | "yes" | "yeah" | "yep" | "si" | "good")))
        || parts.iter().any(|p| p.ends_with(&["all", "good"]));
    for words in &parts {
        let thanks = words.iter().any(|w| w.starts_with("thank") || *w == "gracias");
        for (at, word) in words.iter().enumerate() {
            let not = |reach: usize| words[at.saturating_sub(reach)..at].iter().any(|w| NOT.contains(w));
            if (HELP.contains(word) && !not(4) && !thanks) || (GOOD.contains(word) && not(2)) {
                return Some(Is::Trouble);
            }
            good |= GOOD.contains(word);
        }
    }
    good.then_some(Is::Well)
}

/// Whether somebody says that they are on their way, with the number for it or
/// in their own words.
fn moves(text: &str) -> bool {
    const WAYS: [&[&str]; 10] = [
        &["on", "my", "way"],
        &["on", "our", "way"],
        &["on", "the", "way"],
        &["omw"],
        &["heading", "home"],
        &["coming", "home"],
        &["driving", "home"],
        &["en", "camino"],
        &["voy", "para"],
        &["vamos", "para"],
    ];
    let text = fold(text);
    let words: Vec<&str> = text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let is = |at: usize, way: &[&str]| words[at..].starts_with(way);
    let not = |at: usize| words[at.saturating_sub(3)..at].iter().any(|w| NOT.contains(w));
    words.first() == Some(&"3") || (0..words.len()).any(|at| WAYS.iter().any(|way| is(at, way)) && !not(at))
}

/// Whether somebody calls for help and says nothing else, as in "help me" but
/// not in "can you help me with the sofa". This counts at any time.
fn calls(text: &str) -> bool {
    const AROUND: [&str; 10] = ["i", "we", "need", "me", "please", "now", "necesito", "necesitamos", "por", "favor"];
    let text = fold(text);
    let words: Vec<&str> = text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    text.contains('🆘')
        || words.iter().any(|w| HELP.contains(w)) && words.iter().all(|w| HELP.contains(w) || AROUND.contains(w))
}

/// The radio of the hub that reaches somebody, and the conversation with them.
pub type Key = (String, String);

/// Something that somebody wrote.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Said {
    pub text: String,
    /// By the hub's clock.
    pub at: i64,
}

/// How far the hub has come with asking somebody.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Asked {
    /// Questions that arrived, and when the last one did.
    pub arrived: usize,
    pub at: Option<i64>,
    /// Questions since then that didn't.
    pub missed: usize,
}

/// Somebody in the group.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Member {
    pub radio: String,
    pub chat: String,
    pub name: String,
    pub lang: Lang,
    #[serde(default)]
    pub is: Option<Is>,
    /// They are OK, and on their way. This stands apart, so that an older
    /// version of the hub still reads that they are OK.
    #[serde(default)]
    pub way: bool,
    /// When they said how they are, or when the owner did.
    #[serde(default)]
    pub since: Option<i64>,
    /// The owner knows from somewhere else that they are OK.
    #[serde(default)]
    pub marked: bool,
    /// What they wrote, the newest last.
    #[serde(default)]
    pub said: Vec<Said>,
    #[serde(default)]
    pub asked: Option<Asked>,
    /// What those know about them whom the hub tells when something is wrong,
    /// by radio.
    #[serde(default)]
    pub known: BTreeMap<String, Is>,
}

/// What the owner should look at first comes first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stands {
    Trouble,
    /// They wrote something that doesn't say how they are.
    Unclear,
    /// They have the question.
    Silent,
    /// The question hasn't arrived.
    Unreached,
    Unasked,
    /// They are OK, and on their way.
    Way,
    Well,
}

impl Member {
    pub fn new(key: Key, name: &str, lang: Lang) -> Member {
        let (radio, chat) = key;
        Member {
            radio,
            chat,
            name: name.into(),
            lang,
            is: None,
            way: false,
            since: None,
            marked: false,
            said: vec![],
            asked: None,
            known: BTreeMap::new(),
        }
    }

    pub fn key(&self) -> Key {
        (self.radio.clone(), self.chat.clone())
    }

    fn has(&self, key: &Key) -> bool {
        self.radio == key.0 && self.chat == key.1
    }

    pub fn stands(&self) -> Stands {
        match (self.is, &self.asked) {
            (Some(Is::Trouble), _) => Stands::Trouble,
            (Some(Is::Well), _) if self.way => Stands::Way,
            (Some(Is::Well), _) => Stands::Well,
            _ if !self.said.is_empty() => Stands::Unclear,
            (None, Some(asked)) if asked.arrived > 0 => Stands::Silent,
            (None, Some(_)) => Stands::Unreached,
            (None, None) => Stands::Unasked,
        }
    }

    /// Whether they should get the question, now or later.
    fn waits(&self) -> bool {
        let left = self.asked.as_ref().is_some_and(|a| a.arrived <= REMIND.len());
        left && matches!(self.stands(), Stands::Silent | Stands::Unreached)
    }

    /// What somebody should hear about them who gets told over this radio when
    /// something is wrong.
    pub fn news(&self, radio: &str) -> Option<Is> {
        let known = self.known.get(radio).copied();
        self.is.filter(|is| known != Some(*is) && (*is == Is::Trouble || known.is_some()))
    }
}

/// Seconds until somebody is asked again whom the question didn't reach. The
/// last number also counts for all times after that.
const AGAIN: [u64; 6] = [300, 900, 1800, 3600, 3600, 7200];
/// Seconds until somebody is reminded who has the question.
const REMIND: [u64; 2] = [1800, 7200];
/// Seconds until the hub stops asking by itself.
const LONGEST: i64 = 24 * 3600;

/// Seconds to wait after so many texts that didn't arrive.
pub fn pause(missed: usize) -> u64 {
    AGAIN[missed.saturating_sub(1).min(AGAIN.len() - 1)]
}

/// The group, and what the hub knows about it. This stays on the card.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Roll {
    pub members: Vec<Member>,
    /// When the owner last asked everybody.
    pub began: Option<i64>,
    /// Whether that goes on.
    pub on: bool,
}

/// The group in numbers.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Tally {
    pub people: usize,
    pub help: usize,
    pub way: usize,
    pub well: usize,
    pub unclear: usize,
    pub began: Option<i64>,
    pub on: bool,
}

/// What the hub says to somebody in the group.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reply {
    /// It has understood.
    Noted(Is),
    /// It has understood that they are on their way.
    Way,
    /// How to answer.
    How,
}

impl Reply {
    /// The name of the text.
    pub fn text(self) -> &'static str {
        match self {
            Reply::Noted(Is::Well) => "noted-ok",
            Reply::Noted(Is::Trouble) => "noted-help",
            Reply::Way => "noted-way",
            Reply::How => "how",
        }
    }
}

impl Roll {
    pub fn member(&self, key: &Key) -> Option<&Member> {
        self.members.iter().find(|m| m.has(key))
    }

    pub fn change(&mut self, key: &Key) -> Option<&mut Member> {
        self.members.iter_mut().find(|m| m.has(key))
    }

    pub fn tally(&self) -> Tally {
        let count = |stands| self.members.iter().filter(|m| m.stands() == stands).count();
        Tally {
            people: self.members.len(),
            help: count(Stands::Trouble),
            way: count(Stands::Way),
            well: count(Stands::Well),
            unclear: count(Stands::Unclear),
            began: self.began,
            on: self.on,
        }
    }

    /// Everybody is asked from the beginning, or only one of them.
    pub fn begin(&mut self, only: Option<&Key>, now: i64) {
        for m in self.members.iter_mut().filter(|m| only.is_none_or(|key| m.has(key))) {
            *m = Member { asked: Some(Asked::default()), ..Member::new(m.key(), &m.name, m.lang) };
        }
        if only.is_none() || !self.on {
            self.began = Some(now);
        }
        self.on = true;
    }

    /// Nobody is asked any more after a day. The clock may have been wrong.
    pub fn over(&self, now: i64) -> bool {
        self.on && self.began.is_none_or(|began| !(0..LONGEST).contains(&(now - began)))
    }

    /// Somebody has written. `word` is what they said with "?ok" or "?sos",
    /// which counts at any time and always gets an answer. `sent` is when they
    /// wrote it, by their own clock.
    pub fn heard(&mut self, key: &Key, text: &str, word: Option<Is>, sent: Option<i64>, now: i64) -> Option<Reply> {
        let (on, began) = (self.on, self.began);
        let word = word.or(calls(text).then_some(Is::Trouble));
        // A radio may hand on late what was written before the question. A
        // clock that is months off is wrong, and says nothing.
        let earlier = |began: i64| sent.is_some_and(|sent| (60..60 * 86400).contains(&(began - sent)));
        if word.is_none() && (!on || began.is_some_and(earlier)) {
            return None;
        }
        let member = self.change(key)?;
        let before = (member.is, member.way);
        let is = word.or_else(|| how(text)).or_else(|| moves(text).then_some(Is::Well));
        let way = is == Some(Is::Well) && moves(text);
        let first = member.said.is_empty();
        if is.is_some() {
            (member.is, member.way, member.since, member.marked) = (is, way, Some(now), false);
        }
        member.said.push(Said { text: clean(text, LONGEST_SAID), at: now });
        if member.said.len() > MOST_SAID {
            member.said.remove(0);
        }
        match is {
            Some(is) => {
                let reply = if way { Reply::Way } else { Reply::Noted(is) };
                (before != (Some(is), way) || word.is_some()).then_some(reply)
            }
            None => (before.0.is_none() && first).then_some(Reply::How),
        }
    }

    /// The owner knows that somebody is OK.
    pub fn mark(&mut self, key: &Key, now: i64) -> bool {
        let member = self.change(key);
        member.map(|m| (m.is, m.way, m.since, m.marked) = (Some(Is::Well), false, Some(now), true)).is_some()
    }

    /// The question is there, or something came back that shows it.
    pub fn arrived(&mut self, key: &Key, now: i64) {
        if let Some(asked) = self.change(key).and_then(|m| m.asked.as_mut()) {
            *asked = Asked { arrived: asked.arrived + 1, at: Some(now), missed: 0 };
        }
    }

    pub fn missed(&mut self, key: &Key) {
        self.change(key).and_then(|m| m.asked.as_mut()).into_iter().for_each(|asked| asked.missed += 1);
    }

    /// How everybody is, for somebody in the group.
    pub fn all(&self, words: &Answers, lang: Lang, now: i64) -> Vec<String> {
        let named = |m: &Member| match m.since.filter(|_| m.is.is_some()) {
            Some(since) => format!("{} ({})", m.name, ago(now - since, lang)),
            None => m.name.clone(),
        };
        let of = |name: &str, is: Option<Is>, way: bool| {
            let who: Vec<String> = self.members.iter().filter(|m| (m.is, m.way) == (is, way)).map(named).collect();
            (!who.is_empty()).then(|| words.say(name, lang, &who.join(", ")))
        };
        let parts = [
            of("who-help", Some(Is::Trouble), false),
            of("who-way", Some(Is::Well), true),
            of("who-ok", Some(Is::Well), false),
            of("who-none", None, false),
        ];
        split(&format!("Life Raft: {}", parts.into_iter().flatten().collect::<Vec<_>>().join(" ")), MOST_TEXTS)
    }
}

/// "5 min ago". A clock that is wrong still counts right.
fn ago(seconds: i64, lang: Lang) -> String {
    let long = match seconds.max(0) {
        s @ ..5400 => format!("{} min", (s / 60).max(1)),
        s @ ..172_800 => format!("{} h", (s + 1800) / 3600),
        s => format!("{} {}", s / 86400, if lang == Lang::En { "days" } else { "días" }),
    };
    match lang {
        Lang::En => format!("{long} ago"),
        Lang::Es => format!("hace {long}"),
    }
}

/// When whose turn is. After a restart of the hub this begins again.
#[derive(Debug, Default)]
pub struct Turns {
    next: BTreeMap<Key, u64>,
}

impl Turns {
    /// Somebody who has the question already isn't reminded just because the
    /// hub was off for a moment. `now` counts seconds from anywhere.
    pub fn new(roll: &Roll, now: u64) -> Turns {
        let mut turns = Turns::default();
        roll.members.iter().for_each(|m| turns.after(m, now));
        turns
    }

    /// When the next text for this person goes out at the earliest.
    fn after(&mut self, m: &Member, now: u64) {
        let Some(asked) = &m.asked else { return };
        let pause = match (asked.missed, asked.arrived) {
            (0, 0) => 0,
            (0, arrived) => REMIND.get(arrived - 1).copied().unwrap_or(0),
            (missed, _) => pause(missed),
        };
        self.next.insert(m.key(), now + pause);
    }

    /// A question has gone out to them, and by now it is clear whether it
    /// arrived.
    pub fn tried(&mut self, roll: &Roll, key: &Key, now: u64) {
        roll.member(key).into_iter().for_each(|m| self.after(m, now));
    }

    /// Something came from there, so something can get there.
    pub fn reachable(&mut self, roll: &Roll, key: &Key, now: u64) {
        let asked = roll.member(key).and_then(|m| m.asked.as_ref());
        if asked.is_some_and(|a| a.missed > 0 || a.arrived == 0) {
            self.next.insert(key.clone(), now);
        }
    }

    /// They are asked from the beginning.
    pub fn again(&mut self, only: Option<&Key>) {
        match only {
            Some(key) => drop(self.next.remove(key)),
            None => self.next.clear(),
        }
    }

    /// Everybody whose turn it is to be asked.
    pub fn due<'a>(&self, roll: &'a Roll, now: u64) -> Vec<&'a Member> {
        let turn = |m: &&Member| m.waits() && self.next.get(&m.key()).is_none_or(|at| now >= *at);
        roll.members.iter().filter(|_| roll.on).filter(turn).collect()
    }

    /// Seconds until somebody is asked the next time.
    pub fn left(&self, roll: &Roll, m: &Member, now: u64) -> Option<u64> {
        let at = self.next.get(&m.key()).copied().unwrap_or(now);
        (roll.on && m.waits()).then(|| at.saturating_sub(now))
    }
}

/// The short texts that this file needs, with the gaps in them.
pub const TEXTS: [(&str, Option<&str>); 14] = [
    ("group", None),
    ("ask", None),
    ("ask-again", None),
    ("noted-ok", None),
    ("noted-help", None),
    ("noted-way", None),
    ("how", None),
    ("who-help", Some("names")),
    ("who-way", Some("names")),
    ("who-ok", Some("names")),
    ("who-none", Some("names")),
    ("cry", Some("name")),
    ("cry-text", Some("text")),
    ("cry-over", Some("name")),
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::answers::ROOM;
    use crate::content::tests::real;

    const NOW: i64 = 1_798_131_600;

    fn key(chat: &str) -> Key {
        ("m1".into(), chat.into())
    }

    fn roll(names: &[&str]) -> Roll {
        let member = |name: &&str| Member::new(key(&name.to_lowercase()), name, Lang::En);
        Roll { members: names.iter().map(member).collect(), ..Roll::default() }
    }

    #[test]
    fn a_text_says_how_somebody_is() {
        let well = [
            "1",
            "1.",
            "1 all good here",
            "ok",
            "OK!",
            "Okay",
            "we're ok",
            "yes",
            "Yes, all of us",
            "I'm fine",
            "all good",
            "No power, but we are OK",
            "no power. all ok",
            "ok, don't need help",
            "we are safe, no help needed",
            "ok thanks for your help",
            "sí",
            "Si, estamos todos",
            "Estoy bien",
            "todo bien, sin luz",
            "sanos y a salvo",
            "👍",
        ];
        let trouble = [
            "2",
            "2 broken leg, garage",
            "no",
            "No, send somebody",
            "help",
            "HELP!!",
            "1 but Dan is hurt",
            "ok here but my neighbor needs help",
            "not ok",
            "we are not really OK",
            "don't know where we are, need help",
            "stuck in the elevator",
            "Is help coming?",
            "ayuda",
            "necesito ayuda",
            "no estoy bien",
            "mal",
            "hay un herido",
            "SOS",
            "🆘",
        ];
        let neither =
            ["who is this", "¿Quién es?", "where are you", "the road is closed", "no water here", "4", "", "…"];
        for text in well {
            assert_eq!(how(text), Some(Is::Well), "{text}");
        }
        for text in trouble {
            assert_eq!(how(text), Some(Is::Trouble), "{text}");
        }
        for text in neither {
            assert_eq!(how(text), None, "{text}");
        }
        for text in
            ["Help!", "help me please", "I need help now", "SOS", "¡Ayuda por favor!", "911", "112!", "🆘 garage"]
        {
            assert!(calls(text), "{text}");
        }
        for text in ["", "please", "can you help me with the sofa", "no help needed", "helpful", "I need water"] {
            assert!(!calls(text), "{text}");
        }
    }

    #[test]
    fn somebody_on_the_way_is_known_to_be_well() {
        let way = [
            "3",
            "3 bus 29",
            "On my way",
            "we're on our way home",
            "omw",
            "heading home now",
            "Voy en camino",
            "vamos para la casa",
            "ok, on the way",
        ];
        for text in way {
            assert!(moves(text) && how(text) != Some(Is::Trouble), "{text}");
        }
        for text in ["", "ok", "13", "not on my way yet", "no way", "way too hot here", "el camino está cerrado", "30"]
        {
            assert!(!moves(text), "{text}");
        }
        let mut roll = roll(&["Ana"]);
        roll.begin(None, NOW);
        let says = |roll: &mut Roll, text: &str, word| roll.heard(&key("ana"), text, word, None, NOW + 60);
        assert_eq!(says(&mut roll, "3 by bike", None), Some(Reply::Way));
        assert_eq!((roll.members[0].stands(), roll.members[0].is), (Stands::Way, Some(Is::Well)));
        assert_eq!((roll.tally().way, roll.tally().well), (1, 0));
        assert_eq!(says(&mut roll, "still on my way", None), None, "that isn't new");
        // They have arrived, or something has happened to them.
        assert_eq!(says(&mut roll, "1", None), Some(Reply::Noted(Is::Well)));
        assert_eq!(roll.members[0].stands(), Stands::Well);
        assert_eq!(says(&mut roll, "?ok on my way", Some(Is::Well)), Some(Reply::Way));
        assert_eq!(says(&mut roll, "on my way but hurt", None), Some(Reply::Noted(Is::Trouble)));
        assert_eq!((roll.members[0].stands(), roll.members[0].way), (Stands::Trouble, false));
        says(&mut roll, "3", None);
        let words = real().answers;
        assert_eq!(roll.all(&words, Lang::En, NOW + 120), ["Life Raft: On the way: Ana (1 min ago)."]);
        assert_eq!(roll.all(&words, Lang::Es, NOW + 120), ["Life Raft: En camino: Ana (hace 1 min)."]);
        // Whoever goes back to an older version still sees that she is well.
        let kept = serde_json::to_value(&roll.members[0]).unwrap();
        assert_eq!((&kept["is"], &kept["way"]), (&"well".into(), &true.into()));
        assert!(roll.mark(&key("ana"), NOW + 200) && roll.members[0].stands() == Stands::Well);
    }

    #[test]
    fn everybody_is_asked_until_they_answer() {
        let mut roll = roll(&["Ana", "Ben", "Carla"]);
        let (ana, ben, carla) = (key("ana"), key("ben"), key("carla"));
        let mut turns = Turns::new(&roll, 0);
        let due = |turns: &Turns, roll: &Roll, now| -> Vec<String> {
            turns.due(roll, now).iter().map(|m| m.name.clone()).collect()
        };
        assert!(due(&turns, &roll, 0).is_empty(), "nobody asks by itself");
        assert_eq!(roll.heard(&ana, "ok", None, None, NOW), None, "just a chat");
        assert_eq!(roll.members[0].stands(), Stands::Unasked);
        roll.begin(None, NOW);
        assert_eq!(due(&turns, &roll, 10), ["Ana", "Ben", "Carla"]);

        // Ana and Ben get it, Carla doesn't.
        for who in [&ana, &ben] {
            roll.arrived(who, NOW + 5);
            turns.tried(&roll, who, 15);
        }
        roll.missed(&carla);
        turns.tried(&roll, &carla, 60);
        assert_eq!(due(&turns, &roll, 61), Vec::<String>::new());
        assert_eq!(turns.left(&roll, &roll.members[2], 61), Some(299));
        assert_eq!(roll.heard(&ana, "ok see you", None, Some(NOW - 90), NOW + 80), None, "that was before");
        assert_eq!(roll.members[0].stands(), Stands::Silent);
        assert_eq!(roll.heard(&ana, "1 all good", None, Some(NOW + 85), NOW + 90), Some(Reply::Noted(Is::Well)));
        assert_eq!(roll.heard(&ana, "how are you?", None, None, NOW + 95), None, "she has said it");
        let stands: Vec<Stands> = roll.members.iter().map(Member::stands).collect();
        assert_eq!(stands, [Stands::Well, Stands::Silent, Stands::Unreached]);

        // Later and later for Carla, and Ben gets two reminders.
        let (mut asked_carla, mut asked_ben) = (vec![], vec![]);
        for now in (60..86_400).step_by(60) {
            for who in due(&turns, &roll, now) {
                let who = key(&who.to_lowercase());
                if who == carla {
                    asked_carla.push(now / 60);
                    roll.missed(&who);
                } else {
                    asked_ben.push(now / 60);
                    roll.arrived(&who, NOW + now as i64);
                }
                turns.tried(&roll, &who, now);
            }
        }
        assert_eq!(asked_ben, [31, 151]);
        assert_eq!(&asked_carla[..7], [6, 21, 51, 111, 171, 291, 411]);

        // She comes back into reach.
        turns.reachable(&roll, &carla, 86_400);
        assert_eq!(due(&turns, &roll, 86_400), ["Carla"]);
        assert!(!roll.over(NOW + 86_000) && roll.over(NOW + 86_400) && roll.over(NOW - 10));
        // After a restart, whoever has the question isn't asked at once.
        roll.begin(None, NOW);
        roll.arrived(&ben, NOW);
        roll.missed(&carla);
        let turns = Turns::new(&roll, 0);
        assert_eq!(due(&turns, &roll, 0), ["Ana"]);
        let left = |at: usize| turns.left(&roll, &roll.members[at], 0);
        assert_eq!((left(0), left(1), left(2)), (Some(0), Some(1800), Some(300)));
    }

    #[test]
    fn the_last_word_counts_and_nothing_gets_lost() {
        let mut roll = roll(&["Ana", "Ben"]);
        let (ana, ben) = (key("ana"), key("ben"));
        roll.begin(None, NOW);
        roll.arrived(&ana, NOW);
        let mut says = |text: &str| roll.heard(&ana, text, None, None, NOW + 1);
        assert_eq!(says("who is this"), Some(Reply::How));
        assert_eq!(says("I don't know you"), None, "only once");
        assert_eq!(says("2 broken leg"), Some(Reply::Noted(Is::Trouble)));
        assert_eq!(says("in the garage"), None);
        assert_eq!(roll.members[0].stands(), Stands::Trouble);
        let mut says = |text: &str| roll.heard(&ana, text, None, None, NOW + 2);
        assert_eq!(says("1 somebody is here now"), Some(Reply::Noted(Is::Well)));
        for i in 0..4 {
            assert_eq!(says(&format!("text {i}")), None);
        }
        let texts: Vec<&str> = roll.members[0].said.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(texts, ["1 somebody is here now", "text 0", "text 1", "text 2", "text 3"]);
        assert_eq!((roll.members[0].stands(), roll.members[0].since), (Stands::Well, Some(NOW + 2)));
        assert_eq!(roll.heard(&key("dan"), "2", None, None, NOW), None, "not in the group");

        // Without a question, only the words for that count. They get an
        // answer every time.
        roll.on = false;
        assert_eq!(roll.heard(&ben, "2", None, None, NOW + 9), None);
        for _ in 0..2 {
            let reply = roll.heard(&ben, "?sos the cellar is full", Some(Is::Trouble), Some(NOW - 900), NOW + 9);
            assert_eq!(reply, Some(Reply::Noted(Is::Trouble)));
        }
        assert_eq!((roll.members[1].stands(), roll.tally().help), (Stands::Trouble, 1));
        // One of them can be asked alone.
        roll.begin(Some(&ana), NOW + 100);
        assert_eq!((roll.members[0].stands(), roll.members[1].stands()), (Stands::Unreached, Stands::Trouble));
        let kept: Roll = serde_json::from_str(&serde_json::to_string(&roll).unwrap()).unwrap();
        assert_eq!(kept, roll);
        assert_eq!(serde_json::from_str::<Roll>("{}").unwrap(), Roll::default());
        // The owner has been there.
        assert!(roll.mark(&ben, NOW + 200) && !roll.mark(&key("dan"), NOW));
        assert_eq!((roll.members[1].stands(), roll.members[1].marked), (Stands::Well, true));
        // A call for help counts at any time, with or without a question mark.
        roll.on = false;
        assert_eq!(roll.heard(&ben, "HELP", None, None, NOW + 300), Some(Reply::Noted(Is::Trouble)));
        assert_eq!((roll.members[1].stands(), roll.members[1].marked), (Stands::Trouble, false));
        let tally = Tally { people: 2, help: 1, began: Some(NOW + 100), ..Tally::default() };
        assert_eq!(roll.tally(), tally);
    }

    #[test]
    fn who_gets_told_about_trouble_hears_it_once() {
        let mut roll = roll(&["Ana"]);
        roll.begin(None, NOW);
        let says = |roll: &mut Roll, text: &str| roll.heard(&key("ana"), text, None, None, NOW);
        let news = |roll: &Roll| roll.members[0].news("m1");
        says(&mut roll, "1");
        assert_eq!(news(&roll), None, "that isn't news");
        says(&mut roll, "2");
        assert_eq!(news(&roll), Some(Is::Trouble));
        roll.members[0].known.insert("m1".into(), Is::Trouble);
        says(&mut roll, "2 hurry");
        assert_eq!((news(&roll), roll.members[0].news("c2")), (None, Some(Is::Trouble)));
        says(&mut roll, "1 all good again");
        assert_eq!((news(&roll), roll.members[0].news("c2")), (Some(Is::Well), None));
        assert_eq!([0, 1, 2, 9].map(pause), [300, 300, 900, 7200]);
    }

    #[test]
    fn people_in_the_group_can_ask_about_each_other() {
        let content = real();
        let mut roll = roll(&["Ana", "Ben", "Carla", "Dan"]);
        roll.begin(None, NOW);
        for (who, text, at) in [("ana", "1", 0), ("carla", "2 help", 5000), ("dan", "hello?", 5400)] {
            roll.heard(&key(who), text, None, None, NOW + at);
        }
        let all = |lang| roll.all(&content.answers, lang, NOW + 7200);
        assert_eq!(
            all(Lang::En),
            ["Life Raft: Need help: Carla (36 min ago). OK: Ana (2 h ago). No word yet: Ben, Dan."]
        );
        assert_eq!(
            all(Lang::Es),
            ["Life Raft: Necesitan ayuda: Carla (hace 36 min). Están bien: Ana (hace 2 h). Sin noticias: Ben, Dan."]
        );
        let names: Vec<String> = (0..MOST).map(|i| format!("Somebody number {i}")).collect();
        let many = super::tests::roll(&names.iter().map(String::as_str).collect::<Vec<_>>());
        let all = many.all(&content.answers, Lang::En, NOW);
        assert!(all.len() == MOST_TEXTS && all.iter().all(|t| t.len() <= ROOM), "{all:#?}");
        // What the hub's own texts tell people to write is understood.
        for lang in Lang::ALL {
            for name in ["ask", "ask-again", "how"] {
                let text = content.answers.say(name, lang, "");
                assert!(["1 ", "2 ", "3 "].iter().all(|n| text.contains(n)) && text.starts_with("Life Raft"), "{text}");
            }
        }
    }
}
