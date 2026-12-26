//! Search that opens a guide at the right page.
//!
//! Built for worried people on phone keyboards: accents and capitals don't
//! matter, a missing or wrong letter is forgiven, English words find Spanish
//! guides and the other way round. The whole index lives in memory and is
//! rebuilt from the text copies when the shelf changes, so there is no index
//! file to go stale.

use crate::lang::{Both, Lang};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::ops::Range;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// One thing to search in.
pub struct Entry {
    pub key: String,
    pub language: String,
    pub title: Both,
    /// Empty when there is no text copy. The title is searched either way.
    pub pages: Vec<String>,
    /// What each page is about, where that is known. Otherwise empty.
    pub headings: Vec<String>,
}

struct Doc {
    key: String,
    language: String,
    title_terms: HashSet<u32>,
    first_page: u32,
    pages: u32,
}

struct Page {
    doc: u32,
    /// Counted in words, for ranking.
    words: u32,
    text: String,
    heading: HashSet<u32>,
}

/// The index. Cheap to query, a few megabytes for the whole library.
#[derive(Default)]
pub struct Index {
    terms: HashMap<Box<str>, u32>,
    names: Vec<Box<str>>,
    /// For each term, the pages it is on and how often.
    postings: Vec<Vec<(u32, u16)>>,
    docs: Vec<Doc>,
    pages: Vec<Page>,
    mean_words: f32,
    synonyms: HashMap<Box<str>, Vec<Box<str>>>,
}

/// A piece of a snippet. `hit` marks a word that was searched for.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Piece {
    pub text: String,
    pub hit: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct Hit {
    pub key: String,
    /// From 1. Zero when only the title matched.
    pub page: u32,
    pub snippet: Vec<Piece>,
    /// Other good pages in the same document, best first.
    pub more: Vec<u32>,
    #[serde(skip)]
    pub score: f32,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Results {
    pub hits: Vec<Hit>,
    /// Set when nothing matched as typed: what was searched for instead.
    pub corrected: Option<String>,
}

const K1: f32 = 1.2;
const B: f32 = 0.6;
const LONGEST_QUERY: usize = 200;

impl Index {
    pub fn build(entries: Vec<Entry>, synonyms: &[Vec<String>]) -> Index {
        let mut index = Index::default();
        for group in synonyms {
            let words: Vec<Box<str>> = group.iter().flat_map(|w| words(w).map(|t| t.term)).collect();
            for w in &words {
                let others = index.synonyms.entry(w.clone()).or_default();
                for o in &words {
                    if o != w && !others.contains(o) {
                        others.push(o.clone());
                    }
                }
            }
        }
        let mut total = 0u64;
        for entry in entries {
            let doc = index.docs.len() as u32;
            let mut title_terms = index.terms_of(&entry.title.en);
            title_terms.extend(index.terms_of(&entry.title.es));
            let first_page = index.pages.len() as u32;
            let count = entry.pages.len() as u32;
            let mut headings = entry.headings.into_iter();
            for text in entry.pages {
                let heading = headings.next().map(|h| index.terms_of(&h)).unwrap_or_default();
                let page = index.pages.len() as u32;
                let mut counts: BTreeMap<u32, u16> = BTreeMap::new();
                let mut length = 0;
                for w in words(&text) {
                    length += 1;
                    if !is_stop(&w.term) {
                        let id = index.term(&w.term);
                        let n = counts.entry(id).or_default();
                        *n = n.saturating_add(1);
                    }
                }
                for (id, n) in counts {
                    index.postings[id as usize].push((page, n));
                }
                total += u64::from(length);
                index.pages.push(Page { doc, words: length, text, heading });
            }
            index.docs.push(Doc { key: entry.key, language: entry.language, title_terms, first_page, pages: count });
        }
        index.mean_words = (total as f32 / index.pages.len().max(1) as f32).max(1.0);
        index
    }

    fn term(&mut self, text: &str) -> u32 {
        if let Some(id) = self.terms.get(text) {
            return *id;
        }
        let id = self.names.len() as u32;
        self.terms.insert(text.into(), id);
        self.names.push(text.into());
        self.postings.push(Vec::new());
        id
    }

    /// The words of a title or a heading that tell something.
    fn terms_of(&mut self, text: &str) -> HashSet<u32> {
        words(text).filter(|w| !is_stop(&w.term)).map(|w| self.term(&w.term)).collect()
    }

    pub fn page_count(&self) -> usize {
        self.pages.len()
    }

    /// Finds the best documents for a reader of `lang`.
    pub fn search(&self, query: &str, lang: Lang, limit: usize) -> Results {
        let query: String = query.chars().take(LONGEST_QUERY).collect();
        let typed: Vec<Word> = words(&query).collect();
        let mut wanted: Vec<&Word> = typed.iter().filter(|w| !is_stop(&w.term)).collect();
        if wanted.is_empty() {
            wanted = typed.iter().collect();
        }
        wanted.truncate(12);
        if wanted.is_empty() {
            return Results::default();
        }
        // For each word typed, the terms that count as finding it.
        let mut spelled = Vec::new();
        let mut guessed = false;
        let mut sets: Vec<Vec<(u32, f32)>> = Vec::new();
        for (i, w) in wanted.iter().enumerate() {
            let mut set = self.matches(&w.term, i + 1 == wanted.len());
            let mut shown = query[w.range.clone()].to_string();
            if set.is_empty()
                && let Some(id) = self.nearest(&w.term)
            {
                set = self.matches(&self.names[id as usize], false);
                shown = self.names[id as usize].to_string();
                guessed = true;
            }
            spelled.push(shown);
            sets.push(set);
        }

        let typed_language = self.language_of(&wanted);

        let mut scores: HashMap<u32, (f32, u32)> = HashMap::new();
        for (i, set) in sets.iter().enumerate() {
            let mut best: HashMap<u32, f32> = HashMap::new();
            for &(term, weight) in set {
                let postings = &self.postings[term as usize];
                let rare = ((self.pages.len() as f32 - postings.len() as f32 + 0.5) / (postings.len() as f32 + 0.5)
                    + 1.0)
                    .ln();
                for &(page, n) in postings {
                    let n = f32::from(n);
                    let length = self.pages[page as usize].words as f32 / self.mean_words;
                    let s = weight * rare * n * (K1 + 1.0) / (n + K1 * (1.0 - B + B * length));
                    let slot = best.entry(page).or_default();
                    *slot = slot.max(s);
                }
            }
            for (page, s) in best {
                let slot = scores.entry(page).or_default();
                slot.0 += s;
                slot.1 |= 1 << i;
            }
        }

        // Pages with every word come first, then titles and headings, then
        // language.
        let all = sets.len() as f32;
        let share = |of: &HashSet<u32>| {
            let named = |set: &&Vec<(u32, f32)>| set.iter().any(|(t, w)| *w >= 0.6 && of.contains(t));
            sets.iter().filter(named).count() as f32 / all
        };
        let mut by_doc: HashMap<u32, Vec<(f32, u32)>> = HashMap::new();
        for (page, (score, mask)) in scores {
            let covered = mask.count_ones() as f32 / all;
            let Page { doc, heading, .. } = &self.pages[page as usize];
            let score = score * covered * covered + 3.0 * share(heading) * share(heading);
            by_doc.entry(*doc).or_default().push((score, page));
        }
        let mut hits = Vec::new();
        for (d, doc) in self.docs.iter().enumerate() {
            let in_title = share(&doc.title_terms);
            let mut pages = by_doc.remove(&(d as u32)).unwrap_or_default();
            if pages.is_empty() && in_title == 0.0 {
                continue;
            }
            pages.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
            let top = pages.first().map_or(0.0, |p| p.0);
            let language = match doc.language.as_str() {
                l if l == lang.code() || Some(l) == typed_language => 1.0,
                "en" => 0.55,
                "es" => 0.4,
                _ => 0.35,
            };
            let score = (top + 6.0 * in_title * in_title) * language;
            let page = pages.first().map_or(0, |p| p.1 - doc.first_page + 1);
            let more =
                pages.iter().skip(1).filter(|p| p.0 >= top * 0.6).take(3).map(|p| p.1 - doc.first_page + 1).collect();
            let snippet = pages.first().map_or_else(Vec::new, |p| self.snippet(&self.pages[p.1 as usize].text, &sets));
            hits.push(Hit { key: doc.key.clone(), page, snippet, more, score });
        }
        hits.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.key.cmp(&b.key)));
        hits.truncate(limit);
        let corrected = (guessed && !hits.is_empty()).then(|| spelled.join(" "));
        Results { hits, corrected }
    }

    /// The language someone is typing in, when the library makes it clear.
    /// A person may read the English page and still search in Spanish.
    fn language_of(&self, typed: &[&Word]) -> Option<&str> {
        let mut pages: BTreeMap<&str, usize> = BTreeMap::new();
        for word in typed {
            for (page, _) in self.terms.get(&word.term).map_or(&[][..], |id| &self.postings[*id as usize]) {
                *pages.entry(&self.docs[self.pages[*page as usize].doc as usize].language).or_default() += 1;
            }
        }
        let total: usize = pages.values().sum();
        pages.into_iter().find(|(_, n)| *n * 5 > total * 4).map(|(language, _)| language)
    }

    /// Terms that count as finding a word, and how much each is worth.
    fn matches(&self, word: &str, last: bool) -> Vec<(u32, f32)> {
        let mut out: Vec<(u32, f32)> = Vec::new();
        let mut push = |id: u32, weight: f32| match out.iter_mut().find(|(t, _)| *t == id) {
            Some(found) => found.1 = found.1.max(weight),
            None => out.push((id, weight)),
        };
        if let Some(&id) = self.terms.get(word) {
            push(id, 1.0);
        }
        for other in self.synonyms.get(word).into_iter().flatten() {
            if let Some(&id) = self.terms.get(other) {
                push(id, 0.75);
            }
        }
        // The last word may be half typed.
        if last && word.chars().count() >= 3 {
            let mut longer: Vec<u32> = (0..self.names.len() as u32)
                .filter(|&id| self.names[id as usize].len() > word.len() && self.names[id as usize].starts_with(word))
                .collect();
            longer.sort_by_key(|&id| std::cmp::Reverse(self.postings[id as usize].len()));
            longer.into_iter().take(12).for_each(|id| push(id, 0.5));
        }
        out
    }

    /// The commonest known word one slip away from a word nobody wrote. Words
    /// that are only in a title, such as names of apps, count last.
    fn nearest(&self, word: &str) -> Option<u32> {
        let letters: Vec<char> = word.chars().collect();
        if letters.len() < 4 {
            return None;
        }
        (0..self.names.len() as u32)
            .filter(|&id| one_slip(&letters, &self.names[id as usize]))
            .max_by_key(|&id| (self.postings[id as usize].len(), std::cmp::Reverse(id)))
    }

    /// The few words of a page around what was searched for.
    fn snippet(&self, text: &str, sets: &[Vec<(u32, f32)>]) -> Vec<Piece> {
        const BEFORE: usize = 50;
        const LENGTH: usize = 190;
        let mut found: Vec<(Range<usize>, usize)> = Vec::new();
        for w in words(text) {
            if let Some(id) = self.terms.get(&*w.term)
                && let Some(i) = sets.iter().position(|s| s.iter().any(|(t, _)| t == id))
            {
                found.push((w.range, i));
            }
        }
        let Some(first) = found.first() else { return Vec::new() };
        // The window with the most different words wins, earliest on a tie.
        let mut start = first.0.start;
        let mut most = 0;
        for (i, (range, _)) in found.iter().enumerate() {
            let seen: HashSet<usize> = found[i..]
                .iter()
                .take_while(|(r, _)| r.end <= range.start + LENGTH - BEFORE)
                .map(|(_, w)| *w)
                .collect();
            if seen.len() > most {
                most = seen.len();
                start = range.start;
            }
        }
        let from = word_start(text, start.saturating_sub(BEFORE));
        let to = word_end(text, (from + LENGTH).min(text.len()));
        let mut out: Vec<Piece> = Vec::new();
        let mut add = |text: &str, hit: bool| {
            let text = squeeze(text);
            if !text.is_empty() {
                match out.last_mut() {
                    Some(p) if p.hit == hit => p.text.push_str(&text),
                    _ => out.push(Piece { text, hit }),
                }
            }
        };
        if from > 0 {
            add("… ", false);
        }
        let mut at = from;
        for (range, _) in found.iter().filter(|(r, _)| r.start >= from && r.end <= to) {
            if range.start >= at {
                add(&text[at..range.start], false);
                add(&text[range.clone()], true);
                at = range.end;
            }
        }
        add(&text[at..to], false);
        if to < text.len() {
            add(" …", false);
        }
        out
    }

    /// Pages in a document, for reading on from a result.
    pub fn pages_of(&self, key: &str) -> u32 {
        self.docs.iter().find(|d| d.key == key).map_or(0, |d| d.pages)
    }
}

/// Runs of spaces, line ends and checkbox marks become one space.
fn squeeze(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let c = if c.is_whitespace()
            || c.is_control()
            || matches!(c, '❏' | '•' | '#' | '\u{fffd}' | '\u{e000}'..='\u{f8ff}')
        {
            ' '
        } else {
            c
        };
        if c != ' ' || !out.ends_with(' ') {
            out.push(c);
        }
    }
    out
}

fn word_start(text: &str, mut at: usize) -> usize {
    while at > 0 && !text.is_char_boundary(at) {
        at -= 1;
    }
    // Step forward to the next word, unless there are no spaces to find.
    match text[at..].char_indices().take(30).find(|(_, c)| c.is_whitespace()) {
        Some((i, c)) if at > 0 => at + i + c.len_utf8(),
        _ => at,
    }
}

fn word_end(text: &str, mut at: usize) -> usize {
    while at < text.len() && !text.is_char_boundary(at) {
        at += 1;
    }
    if at >= text.len() {
        return text.len();
    }
    match text[..at].char_indices().rev().take(30).find(|(_, c)| c.is_whitespace()) {
        Some((i, _)) => i,
        None => at,
    }
}

/// A word in a text, ready to compare.
struct Word {
    range: Range<usize>,
    term: Box<str>,
}

/// Splits text into words. Chinese, Japanese and Korean are cut into pairs of
/// characters, which finds words without a dictionary.
fn words(text: &str) -> impl Iterator<Item = Word> + '_ {
    let mut chars = text.char_indices().peekable();
    let mut pending: VecDeque<Word> = VecDeque::new();
    std::iter::from_fn(move || {
        loop {
            if let Some(word) = pending.pop_front() {
                return Some(word);
            }
            let (start, first) = *chars.peek()?;
            if !first.is_alphanumeric() {
                chars.next();
                continue;
            }
            let paired = is_paired(first);
            let mut end = start;
            let mut run = Vec::new();
            while let Some(&(at, c)) = chars.peek() {
                if (!c.is_alphanumeric() && !is_combining_mark(c)) || (c.is_alphanumeric() && is_paired(c) != paired) {
                    break;
                }
                end = at + c.len_utf8();
                run.push((at, c));
                chars.next();
            }
            if paired && run.len() > 1 {
                for pair in run.windows(2) {
                    let range = pair[0].0..pair[1].0 + pair[1].1.len_utf8();
                    let term = fold(&text[range.clone()]).into_boxed_str();
                    pending.push_back(Word { range, term });
                }
            } else {
                let term = stem(fold(&text[start..end])).into_boxed_str();
                if !term.is_empty() {
                    return Some(Word { range: start..end, term });
                }
            }
        }
    })
}

fn is_paired(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{ac00}'..='\u{d7a3}' | '\u{f900}'..='\u{faff}')
}

/// Lower case, no accents, one form for letters that have several.
pub fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    // Korean syllables must stay whole, so letters are put back together.
    text.nfkd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'ى' | 'ی' => 'ي',
            'ک' => 'ك',
            'ة' => 'ه',
            'đ' => 'd',
            // Some PDFs in the library store "fi" as this letter.
            'ÿ' => 'y',
            c => c,
        })
        .nfc()
        .collect()
}

/// Cuts endings so that "floods" and "flooding" find "flood", and "huracanes"
/// finds "huracán". Both sides of a comparison go through it.
pub(crate) fn stem(mut word: String) -> String {
    if word.starts_with(is_arabic) {
        return cut_arabic(&word).to_string();
    }
    // "News" isn't about something new, such as New Carrollton.
    if !word.is_ascii() || word.bytes().any(|b| b.is_ascii_digit()) || word == "news" {
        return word;
    }
    let vowel = |s: &str| s.bytes().any(|b| b"aeiouy".contains(&b));
    for ending in ["ing", "ed"] {
        if let Some(rest) = word.strip_suffix(ending)
            && rest.len() >= 3
            && vowel(rest)
        {
            word.truncate(rest.len());
            return word;
        }
    }
    if word.len() > 3 && word.ends_with('s') && !word.ends_with("ss") {
        word.pop();
    }
    if word.len() > 3 && word.ends_with('e') {
        word.pop();
    }
    if word.len() > 3 && word.ends_with('y') {
        word.pop();
        word.push('i');
    }
    word
}

fn is_arabic(c: char) -> bool {
    matches!(c, '\u{0600}'..='\u{06ff}')
}

/// Arabic writes "and", "in" and "the" as part of the next word.
fn cut_arabic(word: &str) -> &str {
    let long = |s: &str| s.chars().count() >= 3;
    let bare = word.strip_prefix(['و', 'ف', 'ب', 'ك']).filter(|rest| rest.starts_with("ال")).unwrap_or(word);
    bare.strip_prefix("ال").filter(|rest| long(rest)).unwrap_or(bare)
}

/// Words too common to say anything, in their cut form.
fn is_stop(term: &str) -> bool {
    const STOP: [&str; 58] = [
        "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "for", "from", "how", "i", "if", "in", "is",
        "it", "my", "not", "of", "on", "or", "the", "thi", "to", "we", "what", "when", "wher", "with", "you", "your",
        "al", "como", "con", "de", "del", "el", "en", "es", "la", "las", "lo", "los", "mi", "no", "o", "para", "por",
        "que", "se", "si", "su", "un", "una", "y", "donde",
    ];
    STOP.contains(&term)
}

/// One letter missing, added, wrong or swapped with its neighbor. The first
/// letter must be right, which people rarely miss and which keeps guesses sane.
pub(crate) fn one_slip(a: &[char], b: &str) -> bool {
    let b: Vec<char> = b.chars().collect();
    if b.len() < 4 || a.len().abs_diff(b.len()) > 1 || a.first() != b.first() {
        return false;
    }
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let (x, y) = (&a[same..], &b[same..]);
    match a.len().cmp(&b.len()) {
        std::cmp::Ordering::Equal => {
            x.is_empty() || x[1..] == y[1..] || (x.len() >= 2 && x[0] == y[1] && x[1] == y[0] && x[2..] == y[2..])
        }
        std::cmp::Ordering::Less => x == &y[1..],
        std::cmp::Ordering::Greater => &x[1..] == y,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: &str, en: &str, es: &str, pages: &[&str]) -> Entry {
        let language = key.rsplit_once('-').unwrap().1.to_string();
        Entry {
            key: key.into(),
            language,
            title: Both::new(en, es),
            pages: pages.iter().map(|p| p.to_string()).collect(),
            headings: vec![],
        }
    }

    fn library() -> Index {
        let synonyms = crate::content::tests::real().synonyms;
        Index::build(
            vec![
                entry(
                    "guide-en",
                    "Emergency guide",
                    "Guía de emergencias",
                    &[
                        "Welcome to this guide. It covers many hazards.",
                        "Power outage. ❏ Never run a generator inside a home or garage.\n❏ Keep the freezer closed.",
                        "Flooding. Do not drive through flood water. Turn around.",
                    ],
                ),
                entry(
                    "guide-es",
                    "Emergency guide",
                    "Guía de emergencias",
                    &[
                        "Bienvenido a esta guía.",
                        "Apagón. Nunca encienda un generador dentro de una casa o garaje.",
                        "Inundaciones. No conduzca por agua de inundación.",
                    ],
                ),
                entry(
                    "water-en",
                    "Making water safe",
                    "Cómo hacer que el agua sea segura",
                    &["Boil your water for 1 minute. Let the water cool."],
                ),
                entry(
                    "first-aid-en",
                    "Medical emergency card",
                    "Ficha de emergencia médica",
                    &["Call 911. If you are trained, start CPR."],
                ),
                entry(
                    "water-zh",
                    "Making water safe",
                    "Cómo hacer que el agua sea segura",
                    &["紧急情况下如何保证饮用水安全。将水煮沸一分钟。"],
                ),
                entry("services-ko", "Local assistance", "Asistencia local", &["비상 연락처 전화번호 안내"]),
                entry("plan-ar", "Preparedness guide", "Guía de preparación", &["دليل الاستعداد لحالات الطوارئ والإخلاء"]),
                entry("rail-en", "Riverline map", "Mapa de Riverline", &[]),
            ],
            &synonyms,
        )
    }

    fn first(query: &str, lang: Lang) -> (String, u32) {
        let r = library().search(query, lang, 10);
        r.hits.first().map_or((String::new(), 0), |h| (h.key.clone(), h.page))
    }

    #[test]
    fn opens_the_right_page() {
        assert_eq!(first("generator garage", Lang::En), ("guide-en".into(), 2));
        assert_eq!(first("flood", Lang::En), ("guide-en".into(), 3));
        assert_eq!(first("boiling water", Lang::En), ("water-en".into(), 1));
    }

    #[test]
    fn a_heading_says_what_a_page_is_about() {
        let mut guide = entry(
            "first-en",
            "First aid",
            "Primeros auxilios",
            &["Burns can cause shock, and shock is a danger.", "Pale skin, a weak pulse and dizziness.", "Poison."],
        );
        guide.headings = ["Burns", "Shock", "Poison"].map(String::from).to_vec();
        guide.pages[1].insert_str(0, "Shock. ");
        let found = |g: &Entry| {
            let copy = Entry {
                key: g.key.clone(),
                language: g.language.clone(),
                title: g.title.clone(),
                pages: g.pages.clone(),
                headings: g.headings.clone(),
            };
            Index::build(vec![copy], &[]).search("shock", Lang::En, 5).hits.remove(0)
        };
        let hit = found(&guide);
        assert_eq!((hit.page, hit.more), (2, vec![]));
        // Without headings, the page that has the word twice wins.
        guide.headings.clear();
        let hit = found(&guide);
        assert_eq!((hit.page, hit.more), (1, vec![2]));
    }

    #[test]
    fn accents_capitals_and_endings_do_not_matter() {
        for q in ["inundación", "INUNDACION", "inundaciones", "inundacion"] {
            assert_eq!(first(q, Lang::Es), ("guide-es".into(), 3), "{q}");
        }
        assert_eq!(first("generators", Lang::En), ("guide-en".into(), 2));
        assert_eq!([stem("news".into()), stem("new".into()), stem("radios".into())], ["news", "new", "radio"]);
    }

    #[test]
    fn words_cross_languages() {
        // Spanish words on an English-only library page, and the reverse.
        assert_eq!(first("RCP", Lang::Es).0, "first-aid-en");
        assert_eq!(first("blackout", Lang::Es), ("guide-es".into(), 2));
        assert_eq!(first("apagon", Lang::En).0, "guide-es");
    }

    #[test]
    fn slips_are_forgiven_and_admitted() {
        for q in ["genrator", "generatro", "genetator", "generattor"] {
            let r = library().search(q, Lang::En, 10);
            assert_eq!(r.hits[0].key, "guide-en", "{q}");
            assert!(r.corrected.is_some(), "{q}");
        }
        assert!(library().search("generator", Lang::En, 10).corrected.is_none());
        assert!(library().search("xyzzyx", Lang::En, 10).hits.is_empty());
    }

    #[test]
    fn half_typed_words_work() {
        assert_eq!(first("free", Lang::En), ("guide-en".into(), 2));
        assert_eq!(first("gen", Lang::En), ("guide-en".into(), 2));
    }

    #[test]
    fn other_alphabets_work() {
        assert_eq!(first("煮沸", Lang::En), ("water-zh".into(), 1));
        assert_eq!(first("전화번호", Lang::En), ("services-ko".into(), 1));
        assert_eq!(first("الطوارئ", Lang::En), ("plan-ar".into(), 1));
        // "And the evacuation" in the text, typed as "the evacuation",
        // "evacuation", and without the hamza.
        for q in ["الإخلاء", "إخلاء", "الاخلاء"] {
            assert_eq!(first(q, Lang::En), ("plan-ar".into(), 1), "{q}");
        }
    }

    #[test]
    fn titles_are_found_without_any_text() {
        assert_eq!(first("riverline", Lang::En), ("rail-en".into(), 0));
        assert_eq!(first("mapa del tren", Lang::Es), ("rail-en".into(), 0));
        let slipped = library().search("rievrlien", Lang::En, 10);
        assert!(slipped.hits.is_empty(), "two slips are too many");
        let slipped = library().search("riverlien", Lang::En, 10);
        assert_eq!((slipped.hits[0].key.as_str(), slipped.corrected.is_some()), ("rail-en", true));
    }

    #[test]
    fn results_follow_the_language_of_the_reader_and_of_the_words() {
        // The same title words in both guides: the reader's language decides.
        assert_eq!(first("Emergency guide", Lang::En).0, "guide-en");
        assert_eq!(first("Guía de emergencias", Lang::Es).0, "guide-es");
        // Typed in one language on a page in the other: the words decide, and
        // the other guide is still in the list.
        for (query, lang, expected, other) in
            [("generador", Lang::En, "guide-es", "guide-en"), ("generator", Lang::Es, "guide-en", "guide-es")]
        {
            let r = library().search(query, lang, 10);
            assert_eq!(r.hits[0].key, expected, "{query}");
            assert!(r.hits.iter().any(|h| h.key == other), "{query}");
        }
    }

    #[test]
    fn snippets_show_the_words_in_place() {
        let r = library().search("garage", Lang::En, 10);
        let text: String = r.hits[0].snippet.iter().map(|p| p.text.as_str()).collect();
        assert!(text.contains("inside a home or garage"), "{text}");
        assert!(!text.contains('❏'), "{text}");
        let hits: Vec<_> = r.hits[0].snippet.iter().filter(|p| p.hit).map(|p| p.text.as_str()).collect();
        assert_eq!(hits, ["garage"]);
    }

    #[test]
    fn long_pages_give_short_snippets_at_word_edges() {
        let long = format!("{} needle in the middle {}", "palabra ".repeat(200), "ñandú ".repeat(200));
        let index = Index::build(vec![entry("long-en", "Long", "Largo", &[&long])], &[]);
        let r = index.search("needle", Lang::En, 1);
        let text: String = r.hits[0].snippet.iter().map(|p| p.text.as_str()).collect();
        assert!(text.len() < 260 && text.starts_with("… palabra") && text.ends_with("ñandú …"), "{text}");
    }

    #[test]
    fn nothing_typed_or_nonsense_is_safe() {
        let index = library();
        for q in ["", "   ", "???", "\u{0}", "the", "a", "🙂", "é", "\u{301}\u{301}"] {
            index.search(q, Lang::En, 10);
        }
        assert!(index.search("", Lang::En, 10).hits.is_empty());
        index.search(&"generator ".repeat(5000), Lang::En, 10);
        Index::build(vec![], &[]).search("water", Lang::En, 10);
    }

    #[test]
    fn one_slip_means_one() {
        let slip = |a: &str, b: &str| one_slip(&a.chars().collect::<Vec<_>>(), b);
        assert!(slip("water", "wter") && slip("water", "waater") && slip("water", "wader") && slip("water", "waetr"));
        assert!(slip("water", "waters") && slip("waters", "water"));
        assert!(!slip("water", "wetar") && !slip("water", "later") && !slip("water", "watery2"));
    }
}
