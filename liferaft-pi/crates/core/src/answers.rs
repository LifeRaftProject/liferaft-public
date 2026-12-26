//! What the hub answers over LoRa to somebody who sends it "?" and a word.
//!
//! People who are miles away don't have the hub's Wi-Fi, but their radio may
//! still reach it, with a few short texts. Every answer is the short form of a
//! guide, written beforehand in both languages. This finds the one that
//! somebody asks for, and sees to it that the hub doesn't use up the air that
//! all radios share.

use crate::alarm;
use crate::bulletin::{Board, Notice, cut};
use crate::content::{Contact, Contacts, Evidence, GuidePage, Steps, is_id};
use crate::lang::{Both, Lang};
use crate::locale::Numbers;
use crate::roll::{self, Is};
use crate::search::{fold, one_slip, stem};
use jiff::Timestamp;
use serde::Deserialize;
use std::collections::{BTreeMap, VecDeque};
use std::time::{Duration, Instant};

/// Bytes in one text. MeshCore takes 160, and "1/3 " goes in front.
pub const ROOM: usize = 156;
/// Texts in one answer.
const MOST_TEXTS: usize = 3;
/// Notices in one answer. Each gets a text of its own.
const MOST_NOTICES: usize = 4;
/// Texts for all of one notice.
const WHOLE_NOTICE: usize = 6;
/// Words with a meaning of their own, in English and Spanish. Not everybody
/// gets an answer to them.
const SPECIAL: [(About<'static>, [&[&str]; 2]); 4] = [
    (About::Status, [&["status"], &["estado"]]),
    (About::Say(Is::Well), [&["ok"], &["ok", "bien"]]),
    (About::Say(Is::Trouble), [&["sos"], &["sos", "socorro"]]),
    (About::Group, [&["who"], &["quién", "quiénes"]]),
];

/// Words that people send, and what they get back.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    #[serde(default)]
    pub id: String,
    /// The list of all words names the first one.
    pub words: Steps,
    /// The sections that it is the short form of, by page and heading.
    #[serde(default)]
    pub from: Vec<(String, String)>,
    /// Where the rest is from.
    #[serde(default)]
    pub sources: Vec<Evidence>,
    /// The phone numbers in it.
    #[serde(default)]
    pub numbers: Vec<String>,
    pub en: Vec<String>,
    pub es: Vec<String>,
    /// The country that this is for, if it isn't right everywhere.
    pub only: Option<String>,
    /// Whether all numbers that the pages know follow after the texts.
    #[serde(default)]
    pub contacts: bool,
}

impl Answer {
    /// Puts in whom to call, in as few texts as that fits in.
    pub fn add(&mut self, contacts: &Contacts) {
        let known = &contacts.contacts;
        let line = |of: fn(&Contact) -> &String| known.iter().map(move |c| format!("{}: {}.", of(c), c.number));
        self.en.extend(packed(line(|c| &c.en), MOST_TEXTS.saturating_sub(self.en.len())));
        self.es.extend(packed(line(|c| &c.es), MOST_TEXTS.saturating_sub(self.es.len())));
    }

    pub fn texts(&self, lang: Lang) -> &[String] {
        match lang {
            Lang::En => &self.en,
            Lang::Es => &self.es,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answers {
    /// All words. For a question mark alone, and for a call for help.
    pub list: Answer,
    pub unknown: Both,
    /// For when the owner hasn't posted any.
    pub notices: Answer,
    /// Short texts about the hub itself, with gaps. See [`alarm::TEXTS`].
    pub say: BTreeMap<String, Both>,
    /// What the parts of the hub are called.
    pub parts: BTreeMap<String, Both>,
    #[serde(rename = "answer")]
    pub answers: Vec<Answer>,
}

/// What somebody wants to know.
#[derive(Clone, Copy, Debug)]
pub enum About<'a> {
    /// Which words there are.
    List,
    /// What the owner has posted.
    Notices,
    /// How the hub is. Only for the person whom it warns.
    Status,
    /// How the sender is. Only from people in the owner's group.
    Say(Is),
    /// How everybody in the group is. Only for them.
    Group,
    Answer(&'a Answer),
    /// None of the words means anything here.
    Unknown,
}

impl<'a> About<'a> {
    pub fn name(self) -> &'a str {
        match self {
            About::List => "list",
            About::Notices => "notices",
            About::Status => "status",
            About::Say(Is::Well) => "ok",
            About::Say(Is::Trouble) => "sos",
            About::Group => "who",
            About::Answer(answer) => &answer.id,
            About::Unknown => "unknown",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Question<'a> {
    pub about: About<'a>,
    /// The language it was asked in, if anything tells.
    pub lang: Option<Lang>,
    /// Which of several, such as the second notice.
    pub number: Option<usize>,
}

impl Answers {
    pub fn load(text: &str) -> Result<Answers, String> {
        toml::from_str(text).map_err(|e| format!("answers.toml: {e}"))
    }

    /// Every word that means something, with its language.
    fn known(&self) -> impl Iterator<Item = (About<'_>, Lang, &str)> {
        let special = [(About::List, &self.list), (About::Notices, &self.notices)];
        let all = special.into_iter().chain(self.answers.iter().map(|a| (About::Answer(a), a)));
        let words = all.flat_map(|(about, answer)| {
            let of = move |lang: Lang| answer.words.get(lang).iter().map(move |w| (about, lang, w.as_str()));
            of(Lang::En).chain(of(Lang::Es))
        });
        let own = SPECIAL.into_iter().flat_map(|(about, words)| {
            let of = move |lang: Lang| words[lang as usize].iter().map(move |w| (about, lang, *w));
            of(Lang::En).chain(of(Lang::Es))
        });
        words.chain(own)
    }

    /// What the words that fit are about. Nothing if that could be two things:
    /// with "hear", heat and heart are too far apart for a guess.
    fn find(&self, fits: impl Fn(&str) -> bool) -> Option<Question<'_>> {
        let mut found: Option<Question> = None;
        for (about, lang, _) in self.known().filter(|(.., word)| fits(&stem(fold(word)))) {
            match &mut found {
                None => found = Some(Question { about, lang: Some(lang), number: None }),
                Some(first) if first.about.name() == about.name() => first.lang = first.lang.filter(|l| *l == lang),
                Some(_) => return None,
            }
        }
        found
    }

    /// What a text asks the hub. `None` if it isn't meant for the hub, but for
    /// its owner.
    pub fn question(&self, text: &str) -> Option<Question<'_>> {
        let text = fold(text.trim_start());
        let spanish = text.starts_with('¿');
        if !spanish && !text.starts_with('?') {
            return None;
        }
        let words = text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty());
        let words: Vec<String> = words.take(20).map(|w| stem(w.into())).collect();
        if words.is_empty() {
            return Some(Question { about: About::List, lang: spanish.then_some(Lang::Es), number: None });
        }
        let number = words.iter().find_map(|w| w.parse().ok());
        // Between people, every question in Spanish begins like this.
        if spanish && words.len() > 1 + usize::from(number.is_some()) {
            return None;
        }
        // Nobody is OK because of a word that was only close.
        let close = |word: &String| {
            let letters: Vec<char> = word.chars().collect();
            let found = (letters.len() >= 4).then(|| self.find(|known| one_slip(&letters, known))).flatten();
            found.filter(|q| !matches!(q.about, About::Say(Is::Well)))
        };
        // "?ok" says how somebody is, and "?is everybody ok" doesn't.
        let first = |at: usize, q: &Question| at == 0 || !matches!(q.about, About::Say(_));
        let known = words.iter().enumerate().find_map(|(at, word)| {
            let found = self.find(|known| known == word);
            found.filter(|q| first(at, q))
        });
        match known.or_else(|| words.iter().find_map(close)) {
            None if spanish => None,
            None => Some(Question { about: About::Unknown, lang: None, number }),
            Some(found) => Some(Question { number, ..found }),
        }
    }

    /// One of the short texts about the hub itself, with its gap filled in.
    pub fn say(&self, name: &str, lang: Lang, gap: &str) -> String {
        let text = self.say.get(name).map(|both| both.get(lang)).unwrap_or_default();
        match text.split_once('{') {
            Some((before, after)) => format!("{before}{gap}{}", after.split_once('}').map_or("", |(_, rest)| rest)),
            None => text.into(),
        }
    }

    /// Whether this is one of these texts. Another hub may have sent it.
    pub fn own(&self, text: &str) -> bool {
        self.say.values().any(|both| both.en == text || both.es == text)
    }

    /// A part of the hub, in the words of this language.
    pub fn part<'a>(&'a self, name: &'a str, lang: Lang) -> &'a str {
        self.parts.get(name).map_or(name, |both| both.get(lang))
    }

    /// The notices that count now, or all of the one with this number. `when`
    /// writes when something was seen.
    pub fn notices(
        &self,
        board: &Board,
        now: Timestamp,
        number: Option<usize>,
        lang: Lang,
        when: &dyn Fn(&Notice) -> String,
    ) -> Vec<String> {
        let showing = board.showing(now);
        if let Some(one) = number.and_then(|n| showing.get(n.checked_sub(1)?)) {
            return split(&one.as_answer(lang, &when(one), usize::MAX), WHOLE_NOTICE);
        }
        if showing.is_empty() {
            return self.notices.texts(lang).to_vec();
        }
        let shown = showing.iter().take(MOST_NOTICES).map(|n| (n.as_answer(lang, &when(n), ROOM), *n));
        let (mut out, mut whole) = (Vec::new(), true);
        for (text, notice) in shown {
            whole &= text.len() == notice.as_answer(lang, &when(notice), usize::MAX).len();
            out.push(text);
        }
        let more = showing.len() > MOST_NOTICES;
        let in_all = more.then(|| self.say("in-all", lang, &showing.len().to_string()));
        let how = (more || !whole).then(|| self.say("whole", lang, ""));
        out.extend(packed(in_all.into_iter().chain(how), 1));
        out
    }

    /// For words that nobody knows. In both languages, until somebody has used
    /// one of them.
    pub fn unknown(&self, lang: Option<Lang>) -> String {
        lang.map_or_else(|| format!("{} {}", self.unknown.en, self.unknown.es), |l| self.unknown.get(l).into())
    }

    /// What is wrong with the file. `typed` are the numbers that the owner has
    /// said, which may look like anything.
    pub fn problems(&self, pages: &[GuidePage], contacts: &Contacts, typed: &Numbers) -> Vec<String> {
        let mut out = Vec::new();
        let mut owners: BTreeMap<String, &str> = BTreeMap::new();
        for (about, _, word) in self.known() {
            let bare = stem(fold(word));
            if bare.is_empty() || !bare.chars().all(char::is_alphanumeric) {
                out.push(format!("{word:?} isn't a word that somebody can send"));
            }
            if *owners.entry(bare).or_insert(about.name()) != about.name() {
                out.push(format!("answers.toml: {word:?} stands for two things"));
            }
        }
        let headings = |(page, heading): &(String, String)| {
            pages.iter().any(|p| p.id == *page && p.sections.iter().any(|s| s.heading.en == *heading))
        };
        let numbers: Vec<_> = contacts.contacts.iter().map(|c| (&c.id, &c.number)).collect();
        // "?CPR" in a text sends people on. "?Can't" doesn't occur.
        let nowhere = |text: &str| {
            let words = text.split('?').skip(1).filter(|w| w.starts_with(char::is_alphanumeric));
            let mut words = words.map(|w| w.split(|c: char| !c.is_alphanumeric()).next().unwrap_or_default());
            words.find(|word| self.find(|known| known == stem(fold(word))).is_none()).map(str::to_string)
        };
        for answer in [&self.list, &self.notices].into_iter().chain(&self.answers) {
            let own = !std::ptr::eq(answer, &self.list) && !std::ptr::eq(answer, &self.notices);
            let id = if own { &answer.id } else { "list or notices" };
            let mut wrong = |what: String| out.push(format!("answer {id}: {what}"));
            if own && !is_id(id) {
                wrong("its id may only use a-z, 0-9 and -".into());
            }
            if own && answer.from.is_empty() && answer.sources.is_empty() && answer.numbers.is_empty() {
                wrong("say which guide it comes from".into());
            }
            for from in answer.from.iter().filter(|from| !headings(from)) {
                wrong(format!("there is no section {:?} in {:?}", from.1, from.0));
            }
            if answer.words.en.is_empty() || answer.words.es.is_empty() {
                wrong("it needs a word in both languages".into());
            }
            // The names of contacts may take more texts in one language.
            let same = answer.contacts || answer.en.len() == answer.es.len();
            if answer.en.is_empty() || !same || answer.en.len().max(answer.es.len()) > MOST_TEXTS {
                wrong(format!("it needs the same texts in both languages, at most {MOST_TEXTS}"));
            }
            for lang in Lang::ALL {
                let texts = answer.texts(lang);
                for text in texts {
                    wrong_text(text).into_iter().for_each(&mut wrong);
                    nowhere(text).into_iter().for_each(|w| wrong(format!("nobody gets an answer to \"?{w}\"")));
                }
                let texts = texts.join(" ");
                let given = answer.numbers.iter().map(|id| numbers.iter().find(|(known, _)| *known == id));
                for number in given {
                    match number {
                        None => wrong("it names a phone number that isn't in contacts.toml".into()),
                        Some((id, number)) if !texts.contains(number.as_str()) => {
                            wrong(format!("the number of {id} isn't in it"));
                        }
                        Some(_) => {}
                    }
                }
                let listed = |word: &str| numbers.iter().any(|(id, n)| *n == word && answer.numbers.contains(id));
                let named = |word: &str| answer.contacts || listed(word) || typed.all().iter().any(|(_, n)| *n == word);
                let phone = |word: &&str| word.len() == 12 && word.bytes().filter(|b| *b == b'-').count() == 2;
                let words = texts.split(|c: char| !(c.is_ascii_digit() || c == '-')).filter(phone);
                words.filter(|w| !named(w)).for_each(|w| wrong(format!("{w} isn't one of its phone numbers")));
            }
        }
        if self.unknown.is_blank() || self.unknown(None).len() > ROOM {
            out.push("answers.toml: the answer to unknown words has to be short, in both languages".into());
        }
        let known = || alarm::TEXTS.into_iter().chain(roll::TEXTS);
        for (name, gap) in known() {
            let gap = gap.map(|g| format!("{{{g}}}")).unwrap_or_default();
            let good = |text: &str| {
                let rest = text.replacen(&gap, "", 1);
                let whole = text.contains(&gap) && !rest.contains(['{', '}']);
                whole && wrong_text(text).is_none() && nowhere(text).is_none()
            };
            if !self.say.get(name).is_some_and(|both| good(&both.en) && good(&both.es)) {
                out.push(format!("answers.toml: {name:?} under [say] has to be there in both languages, with {gap:?}"));
            }
        }
        let unused = self.say.keys().filter(|name| !known().any(|(known, _)| known == name.as_str()));
        out.extend(unused.map(|name| format!("answers.toml: nothing says {name:?}")));
        out.extend(self.parts.iter().filter(|(_, both)| both.is_blank()).map(|(name, _)| format!("{name:?} is blank")));
        out
    }
}

fn wrong_text(text: &str) -> Option<String> {
    match text {
        _ if text.trim() != text || text.is_empty() => Some(format!("{text:?} is blank, or begins or ends blank")),
        _ if text.len() > ROOM => Some(format!("{} bytes are too long, of {ROOM}: {text:?}", text.len())),
        // Two hubs would never stop asking each other. In Spanish a text may
        // begin with a question of several words.
        _ if text.starts_with('?') => Some(format!("{text:?} looks like a question to a hub")),
        _ => None,
    }
}

/// Several texts say how many there are, so that nobody waits for more.
pub fn numbered(texts: Vec<String>) -> Vec<String> {
    match texts.len() {
        0 | 1 => texts,
        all => texts.into_iter().enumerate().map(|(i, text)| format!("{}/{all} {text}", i + 1)).collect(),
    }
}

/// Short pieces, put together in as few texts as they fit in.
pub fn packed(pieces: impl IntoIterator<Item = String>, most: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for piece in pieces {
        let piece = cut(&piece.split_whitespace().collect::<Vec<_>>().join(" "), ROOM);
        let full = out.len() == most;
        match out.last_mut() {
            Some(last) if last.len() + 1 + piece.len() <= ROOM => *last = format!("{last} {piece}"),
            _ if full => break,
            _ => out.push(piece),
        }
    }
    out
}

/// All of a long text, in pieces that end between two words.
pub fn split(text: &str, most: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = text.trim();
    while !rest.is_empty() {
        if rest.len() <= ROOM || out.len() + 1 == most {
            out.push(cut(rest, ROOM));
            break;
        }
        let space = rest.char_indices().take_while(|(at, _)| *at <= ROOM).filter(|(_, c)| *c == ' ').last();
        // A word that is longer than a whole text gets cut.
        let within = || (0..=ROOM).rev().find(|at| rest.is_char_boundary(*at)).unwrap_or(ROOM);
        let end = space.map_or_else(within, |(at, _)| at);
        out.push(rest[..end].trim_end().into());
        rest = rest[end..].trim_start();
    }
    out
}

/// A question that has waited in the radio while the hub was off. Nobody
/// expects an answer to it any more. A clock that is months off is wrong, and
/// says nothing.
pub fn stale(sent: Option<i64>, now: i64) -> bool {
    sent.is_some_and(|sent| (3600..60 * 86400).contains(&(now - sent)))
}

const SPELL: Duration = Duration::from_secs(600);
const EACH: usize = 10;
/// Answers that say that the hub doesn't know a word. Another machine may
/// answer every one of them.
const EACH_UNKNOWN: usize = 3;
const HOUR: Duration = Duration::from_secs(3600);
const EACH_HOUR: usize = 20;
const IN_ALL: usize = 40;

/// Keeps one radio from having the hub talk all day.
#[derive(Debug)]
pub struct Limits {
    given: VecDeque<Given>,
    /// Answers in an hour, for everybody together.
    in_all: usize,
}

impl Default for Limits {
    fn default() -> Limits {
        Limits::new(IN_ALL)
    }
}

#[derive(Debug)]
struct Given {
    at: Instant,
    who: String,
    known: bool,
}

impl Limits {
    pub fn new(in_all: usize) -> Limits {
        Limits { given: VecDeque::new(), in_all }
    }

    /// Whether `who` gets an answer now. Counts it if so. `known` says whether
    /// the hub knows what they mean.
    pub fn allow(&mut self, who: &str, known: bool, now: Instant) -> bool {
        self.given.retain(|g| now.saturating_duration_since(g.at) < HOUR);
        let theirs: Vec<&Given> = self.given.iter().filter(|g| g.who == who).collect();
        let lately = theirs.iter().filter(|g| now.saturating_duration_since(g.at) < SPELL);
        let unknown = lately.clone().filter(|g| !g.known).count();
        let allowed = self.given.len() < self.in_all
            && theirs.len() < EACH_HOUR
            && lately.count() < EACH
            && (known || unknown < EACH_UNKNOWN);
        if allowed {
            self.given.push_back(Given { at: now, who: who.into(), known });
        }
        allowed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::tests::real;

    #[test]
    fn a_question_finds_its_answer() {
        let content = real();
        let answers = &content.answers;
        let asked = |text: &str| answers.question(text).map(|q| (q.about.name().to_string(), q.lang));
        let gives = |text: &str, name: &str, lang: Option<Lang>| {
            assert_eq!(asked(text), Some((name.to_string(), lang)), "{text:?}");
        };
        let (en, es) = (Some(Lang::En), Some(Lang::Es));
        for text in ["?", " ? ", "??", "?!", "? 👍"] {
            gives(text, "list", None);
        }
        gives("¿", "list", es);
        gives("¿?", "list", es);
        gives("?help", "list", en);
        gives("?AYUDA", "list", es);
        gives("?water", "water", en);
        gives("? Water, please", "water", en);
        gives("?is the water safe to drink", "water", en);
        gives("?agua", "water", es);
        gives("¿Agua?", "water", es);
        gives("?avisos", "notices", es);
        gives("?noticias", "notices", es);
        gives("?NEWS", "notices", en);
        gives("?corazon", "heart", es);
        gives("?TELÉFONOS", "phones", es);
        // Endings, and one slip.
        gives("?floods", "flood", en);
        gives("?burning", "burn", en);
        gives("?dogs", "bite", en);
        gives("?bleding", "bleeding", en);
        gives("?tornad", "tornado", None);
        gives("?snake bite", "bite", en);
        gives("?no respira", "breathing", es);
        // The same word in both languages says nothing about the language.
        gives("?radio", "radio", None);
        gives("?tornado", "tornado", None);
        gives("?status", "status", en);
        gives("?estado", "status", es);
        gives("?911", "hurt", en);
        gives("?911?", "hurt", en);
        gives("?hear", "unknown", None);
        gives("?blorp", "unknown", None);
        gives("?are you there", "unknown", None);
        // What people write to each other isn't for the hub.
        for text in ["", "water", "Water?", "Are you OK?", "¿Cómo estás?", "¿Tienes agua?", "¿Vienes?", "1/3 ?"] {
            assert_eq!(asked(text), None, "{text:?}");
        }
    }

    #[test]
    fn every_word_in_a_text_works_when_somebody_sends_it() {
        let content = real();
        let answers = &content.answers;
        for lang in Lang::ALL {
            let list = answers.list.texts(lang).join(" ");
            let capitals = |w: &&str| w.chars().count() >= 3 && w.chars().all(char::is_uppercase);
            let words: Vec<_> = list.split(|c: char| !c.is_alphanumeric()).filter(capitals).collect();
            assert!(words.len() == answers.answers.len() + 1, "{} of {}", words.len(), answers.answers.len());
            for word in words {
                let found = answers.question(&format!("?{word}")).unwrap();
                assert!(found.about.name() != "unknown" && found.lang.is_none_or(|l| l == lang), "{word}");
            }
            // The first word of every answer is in the list.
            for answer in answers.answers.iter().chain([&answers.notices]) {
                let first = answer.words.get(lang)[0].to_uppercase();
                assert!(list.contains(&first), "{first}");
            }
        }
    }

    #[test]
    fn two_hubs_never_go_on_asking_each_other() {
        let content = real();
        let answers = &content.answers;
        let all = [&answers.list, &answers.notices].into_iter().chain(&answers.answers);
        for answer in all {
            for lang in Lang::ALL {
                let whole = answer.texts(lang).to_vec();
                for text in whole.iter().cloned().chain(numbered(whole.clone())) {
                    assert!(answers.question(&text).is_none(), "{text}");
                    assert!(text.len() <= 160, "{text}");
                }
            }
        }
        for lang in [None, Some(Lang::En), Some(Lang::Es)] {
            assert!(answers.question(&answers.unknown(lang)).is_none());
        }
    }

    #[test]
    fn a_wrong_file_is_refused() {
        use crate::content::tests::edited;
        let wrong = |from: &str, to: &str, says: &str| {
            let Err(e) = edited("answers.toml", from, to) else { panic!("{to:?} was taken") };
            assert!(e.contains(says), "{says:?} isn't in {e:?}");
        };
        wrong("[\"power\", \"Keep food safe\"]", "[\"power\", \"Keep food warm\"]", "no section \"Keep food warm\"");
        wrong("\"fridge\"", "\"water\"", "\"water\" stands for two things");
        wrong("\"fridge\"", "\"the fridge\"", "isn't a word that somebody can send");
        wrong("Not breathing: ?CPR", "Not breathing: ?CRP", "nobody gets an answer to \"?CRP\"");
        wrong(
            "    \"Small burn, skin not broken",
            "    \"?Small burn, skin not broken",
            "looks like a question to a hub",
        );
        wrong("Boiling is better.", "Boiling is better, and it takes less time than waiting.", "bytes are too long");
        wrong(
            "    \"Anote a qué hora empezó. Una medicina contra los coágulos solo ayuda en las primeras 4 1/2 horas.\",\n",
            "",
            "the same texts in both languages",
        );
        wrong("from = [[\"firstaid\", \"Stroke\"]]\n", "", "which guide it comes from");
        wrong("es = [\"derrame\", \"embolia\"]", "es = []", "a word in both languages");
        let unknown = "[unknown]\nen = \"";
        wrong(unknown, "[unknown]\nen = \" \" # \"", "short, in both languages");
        wrong(unknown, &format!("{unknown}{}", "word ".repeat(16)), "short, in both languages");
    }

    #[test]
    fn texts_go_together_as_far_as_they_fit() {
        assert_eq!(numbered(vec!["One.".into()]), ["One."]);
        assert_eq!(numbered(vec!["One.".into(), "Two.".into()]), ["1/2 One.", "2/2 Two."]);
        let long = "a word ".repeat(20);
        let made = packed(["Life Raft:".into(), "all  good.".into(), long.clone(), long.clone(), long.clone()], 3);
        assert_eq!(made.len(), 3);
        assert!(made[0].starts_with("Life Raft: all good.") && made.iter().all(|t| t.len() <= ROOM), "{made:?}");
        assert!(packed([], 3).is_empty());
        let huge = packed(["ñ".repeat(200)], 3);
        assert!(huge.len() == 1 && huge[0].len() <= ROOM);
    }

    #[test]
    fn a_long_text_can_be_read_to_its_end() {
        let words: Vec<String> = (0..60).map(|i| format!("wórd{i}")).collect();
        let whole = words.join(" ");
        let pieces = split(&whole, 6);
        assert!(pieces.len() > 2 && pieces.iter().all(|p| p.len() <= ROOM), "{pieces:?}");
        assert_eq!(pieces.join(" "), whole);
        let short = split(&whole, 2);
        assert!(short.len() == 2 && short[1].ends_with("...") && short[1].len() <= ROOM, "{short:?}");
        let odd = split(&"ñ".repeat(200), 6);
        assert!(odd.concat() == "ñ".repeat(200) && odd.iter().all(|p| p.len() <= ROOM));
        assert_eq!(split(" all of it ", 6), ["all of it"]);
        assert!(split(" ", 6).is_empty());
    }

    #[test]
    fn notices_can_be_read_far_away() {
        use crate::bulletin::{Clock, Draft};
        let answers = &real().answers;
        let now: Timestamp = "2026-12-23T12:00:00Z".parse().unwrap();
        let mut board = Board::default();
        let mut post = |minute: i64, text: String| {
            let draft = Draft {
                message_en: text.clone(),
                message_es: format!("{text} (es)"),
                area_en: "Willowbrook".into(),
                source: "Oakdale Water".into(),
                hours: 6,
                ..Draft::default()
            };
            board.post(draft, now + jiff::SignedDuration::from_mins(minute), Clock::Owner).unwrap();
            board.clone()
        };
        let when = |_: &Notice| "7:05 AM".to_string();
        let ask = |board: &Board, number, lang| answers.notices(board, now, number, lang, &when);
        assert_eq!(ask(&Board::default(), None, Lang::Es), answers.notices.es);
        assert_eq!(ask(&Board::default(), Some(1), Lang::En), answers.notices.en);
        let one = post(0, "Boil water.".into());
        let short = "Willowbrook: Boil water. (Oakdale Water, 7:05 AM)";
        assert_eq!(ask(&one, None, Lang::En), [short]);
        assert_eq!(ask(&one, Some(1), Lang::En), [short]);
        assert_eq!(ask(&one, Some(0), Lang::En), [short], "there is no such number, so all of them");

        // A long one comes with the word that brings all of it.
        let long = (0..80).map(|i| format!("word{i}")).collect::<Vec<_>>().join(" ");
        let two = post(1, long.clone());
        let list = ask(&two, None, Lang::En);
        assert!(list.len() == 3 && list[0].contains("... (7:05 AM)") && list[1] == short, "{list:?}");
        assert_eq!(list[2], answers.say("whole", Lang::En, ""));
        let whole = ask(&two, Some(1), Lang::En);
        assert_eq!(whole.join(" "), format!("Willowbrook: {long} (Oakdale Water, 7:05 AM)"));

        let many = (2..7).map(|i| post(i, format!("Notice {i}."))).last().unwrap();
        let list = ask(&many, None, Lang::Es);
        assert_eq!(list.len(), MOST_NOTICES + 1);
        assert!(list[0].contains("Notice 6. (es)") && list[4].starts_with("Hay 7 en total."), "{list:?}");
        assert!(list.iter().chain(&whole).all(|t| t.len() <= ROOM), "{list:?}");
        assert_eq!(ask(&many, Some(7), Lang::En), [short]);
    }

    #[test]
    fn nobody_has_the_hub_talk_all_day() {
        let (mut limits, start) = (Limits::default(), Instant::now());
        let after = |minutes: u64| start + Duration::from_secs(minutes * 60);
        for _ in 0..EACH {
            assert!(limits.allow("alex", true, after(0)));
        }
        assert!(!limits.allow("alex", true, after(9)) && limits.allow("robin", true, after(9)));
        assert!((0..EACH).all(|_| limits.allow("alex", true, after(10))));
        assert!(!limits.allow("alex", true, after(30)), "{EACH_HOUR} an hour are enough");
        for i in 0..100 {
            limits.allow(&format!("p{i}"), true, after(31));
        }
        assert_eq!(limits.given.len(), IN_ALL);
        assert!(!limits.allow("sam", true, after(59)) && limits.allow("sam", true, after(60)));

        // A machine that answers every "I don't know that word" with another one.
        let mut limits = Limits::default();
        let given = (0..60).filter(|minute| limits.allow("machine", false, after(*minute))).count();
        assert_eq!(given, 6 * EACH_UNKNOWN);
        assert!(limits.allow("machine", true, after(59)));
    }

    #[test]
    fn old_questions_get_no_answer() {
        let now = 1_798_000_000;
        assert!(!stale(None, now) && !stale(Some(now), now) && !stale(Some(now - 3599), now));
        assert!(stale(Some(now - 3600), now) && stale(Some(now - 30 * 86400), now));
        // A radio that has never heard the time, or the hub itself.
        assert!(!stale(Some(1_715_770_351), now) && !stale(Some(now + 86400), now) && !stale(Some(0), now));
    }
}
