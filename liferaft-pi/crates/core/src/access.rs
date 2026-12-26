//! Signing in to the owner dashboard.
//!
//! Passwords are stored the way the first version of Life Raft stored them, so
//! an existing password keeps working after an import. The check for "too many
//! tries" runs before the slow password check, so guessing can't be used to
//! wear the hub out.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::hash::Hash;
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

/// scrypt settings: 128 MB of memory for each check, the same as version 1.
const COST: (u8, u32, u32) = (17, 8, 1);
/// For codes on paper: 16 MB. Nobody finds one of those by trying, and this
/// way a new set only takes a second or two.
const CODE_COST: (u8, u32, u32) = (14, 8, 1);

pub const SHORTEST_PASSWORD: usize = 15;
pub const LONGEST_PASSWORD: usize = 256;

/// The saved proof of a password. The password itself is never kept.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Proof {
    pub salt: String,
    pub proof: String,
    /// A one-time code instead of a password: must be changed right after use.
    #[serde(default)]
    pub temporary: bool,
    /// When a one-time code stops working, in seconds since 1970.
    #[serde(default)]
    pub until: i64,
    #[serde(default)]
    pub used: bool,
}

impl std::fmt::Debug for Proof {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Proof {{ temporary: {}, used: {} }}", self.temporary, self.used)
    }
}

/// Turns a password into a key. Takes 128 MB and most of a second on purpose.
pub(crate) fn derive(password: &str, salt: &[u8]) -> [u8; 32] {
    stretch(COST, password, salt)
}

fn stretch(cost: (u8, u32, u32), password: &str, salt: &[u8]) -> [u8; 32] {
    let params = scrypt::Params::new(cost.0, cost.1, cost.2).expect("fixed settings are valid");
    let mut out = [0u8; 32];
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut out).expect("fixed length is valid");
    out
}

/// Why a new password was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WeakPassword {
    TooShort,
    TooLong,
    SpacesAround,
    Unprintable,
    SameLetters,
}

pub fn acceptable(password: &str) -> Result<(), WeakPassword> {
    let length = password.chars().count();
    if length < SHORTEST_PASSWORD {
        Err(WeakPassword::TooShort)
    } else if password.len() > LONGEST_PASSWORD {
        Err(WeakPassword::TooLong)
    } else if password.trim() != password {
        Err(WeakPassword::SpacesAround)
    } else if password.chars().any(char::is_control) {
        Err(WeakPassword::Unprintable)
    } else if password.chars().collect::<std::collections::HashSet<_>>().len() < 5 {
        Err(WeakPassword::SameLetters)
    } else {
        Ok(())
    }
}

impl Proof {
    pub fn for_password(password: &str) -> Proof {
        let salt = crate::random::<16>();
        Proof {
            salt: crate::hex(&salt),
            proof: crate::hex(&derive(password, &salt)),
            temporary: false,
            until: 0,
            used: false,
        }
    }

    /// A code for the first time, or after a forgotten password. Works once,
    /// for a day.
    pub fn one_time(now: i64) -> (String, Proof) {
        let code = new_code();
        let proof = Proof { temporary: true, until: now + 24 * 3600, ..Proof::for_password(&code) };
        (code, proof)
    }

    /// Slow on purpose. Call it off the main thread, one at a time.
    pub fn matches(&self, password: &str, now: i64) -> bool {
        if password.len() > LONGEST_PASSWORD || (self.temporary && (self.used || now >= self.until)) {
            return false;
        }
        let (Some(salt), Some(proof)) = (crate::unhex(&self.salt), crate::unhex(&self.proof)) else { return false };
        let given = if self.temporary { as_code(password) } else { Some(password.to_string()) };
        proof.len() == 32 && given.is_some_and(|g| bool::from(derive(&g, &salt).ct_eq(&proof)))
    }
}

/// Four times four letters. Letters and digits that look alike are left out.
const LETTERS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// 80 random bits to write down, such as "7GQK-M2XW-…".
fn new_code() -> String {
    let four = |c: &[u8]| c.iter().map(|b| char::from(LETTERS[usize::from(b % 32)])).collect::<String>();
    crate::random::<16>().chunks(4).map(four).collect::<Vec<_>>().join("-")
}

/// What somebody typed, the way codes are written, or `None` if it can't be
/// one. Small letters, spaces and missing dashes are fine.
pub fn as_code(typed: &str) -> Option<String> {
    let letters: Vec<u8> =
        typed.bytes().filter(|b| !matches!(b, b'-' | b' ')).map(|b| b.to_ascii_uppercase()).take(17).collect();
    let fits = letters.len() == 16 && letters.iter().all(|b| LETTERS.contains(b));
    let four = |c: &[u8]| c.iter().map(|b| char::from(*b)).collect::<String>();
    fits.then(|| letters.chunks(4).map(four).collect::<Vec<_>>().join("-"))
}

/// How many recovery codes are in a set.
pub const CODES: usize = 8;

/// Codes on paper for the day when the password is forgotten. Each works once,
/// and only to choose a new password. The hub keeps nothing but their proofs.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Recovery {
    /// The same for the whole set, so that a try costs one slow check.
    salt: String,
    /// The ones that still work.
    left: Vec<String>,
    /// When the set was made, in seconds since 1970.
    pub made: i64,
}

impl std::fmt::Debug for Recovery {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Recovery {{ left: {} }}", self.left.len())
    }
}

impl Recovery {
    /// A new set. The old one stops working as soon as this takes its place.
    pub fn new(now: i64) -> (Vec<String>, Recovery) {
        let salt = crate::random::<16>();
        let codes: Vec<String> = (0..CODES).map(|_| new_code()).collect();
        let left = codes.iter().map(|c| crate::hex(&stretch(CODE_COST, c, &salt))).collect();
        (codes, Recovery { salt: crate::hex(&salt), left, made: now })
    }

    /// How many still work.
    pub fn left(&self) -> usize {
        self.left.len()
    }

    /// What [`spend`] needs to know about something that was typed, or `None`
    /// if it can't be a code. Slow on purpose, so it runs without the lock.
    ///
    /// [`spend`]: Recovery::spend
    pub fn prove(&self, typed: &str) -> Option<String> {
        let (code, salt) = (as_code(typed)?, crate::unhex(&self.salt)?);
        (!self.left.is_empty()).then(|| crate::hex(&stretch(CODE_COST, &code, &salt)))
    }

    /// Uses a code up. False if there is none like it, or not any more.
    pub fn spend(&mut self, proof: &str) -> bool {
        let before = self.left.len();
        self.left.retain(|p| !same_secret(p, proof));
        self.left.len() < before
    }
}

/// Slows down guessing: a few tries a minute from each place, and a few more
/// from everywhere together.
#[derive(Debug)]
pub struct Limiter<K> {
    each: usize,
    all: usize,
    window: Duration,
    failures: HashMap<K, Vec<Instant>>,
}

impl<K: Eq + Hash> Limiter<K> {
    pub fn new(each: usize, all: usize, window: Duration) -> Limiter<K> {
        Limiter { each, all, window, failures: HashMap::new() }
    }

    fn tidy(&mut self, now: Instant) {
        let window = self.window;
        self.failures.retain(|_, times| {
            times.retain(|t| now.duration_since(*t) < window);
            !times.is_empty()
        });
    }

    /// Seconds to wait before another try, or `None` to go ahead.
    pub fn wait(&mut self, who: &K, now: Instant) -> Option<u64> {
        self.tidy(now);
        let left = |times: &[Instant], most: usize| {
            (times.len() >= most).then(|| (self.window - now.duration_since(times[times.len() - most])).as_secs() + 1)
        };
        let mut everyone: Vec<Instant> = self.failures.values().flatten().copied().collect();
        everyone.sort();
        let own = self.failures.get(who).and_then(|t| left(t, self.each));
        own.max(left(&everyone, self.all))
    }

    /// Counts a try as failed. Call before the slow check, and [`clear`] after
    /// a success, so that tries sent at the same moment all count.
    ///
    /// [`clear`]: Limiter::clear
    pub fn failed(&mut self, who: K, now: Instant) {
        self.failures.entry(who).or_default().push(now);
    }

    pub fn clear(&mut self, who: &K) {
        self.failures.remove(who);
    }
}

/// Who is signed in. Kept in memory, so a restart signs everyone out.
#[derive(Debug)]
pub struct Sessions {
    /// How long a browser stays signed in while nobody uses it.
    pub idle: Duration,
    longest: Duration,
    open: HashMap<[u8; 32], Session>,
}

#[derive(Debug)]
struct Session {
    started: Instant,
    /// When somebody used it last. What a page asks for by itself doesn't
    /// count.
    seen: Instant,
    /// When the password was typed last.
    proved: Instant,
    form_key: String,
    must_change: bool,
}

/// A signed-in browser, as the pages see it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedIn {
    /// Goes into every form, so another website can't press buttons here.
    pub form_key: String,
    /// Signed in with a one-time code: only the password page is open.
    pub must_change: bool,
    /// The password was typed a short while ago, so whoever is there knows it.
    /// Forms that could lock the owner out or give keys away only show then.
    pub fresh: bool,
    /// The same for what such a form sends, which takes a while to fill in.
    pub recent: bool,
    /// Seconds until the hub signs this browser out, if nobody uses it.
    pub left: u64,
}

const MOST_SESSIONS: usize = 16;
/// How long after typing the password nobody has to type it again.
const FRESH: Duration = Duration::from_secs(600);

impl Sessions {
    pub fn new(idle: Duration, longest: Duration) -> Sessions {
        Sessions { idle, longest, open: HashMap::new() }
    }

    fn key(token: &str) -> [u8; 32] {
        Sha256::digest(token.as_bytes()).into()
    }

    /// Starts a session and returns the secret for the browser's cookie. Only
    /// a fingerprint of it is kept.
    pub fn start(&mut self, must_change: bool, now: Instant) -> String {
        self.tidy(now);
        if self.open.len() >= MOST_SESSIONS
            && let Some(oldest) = self.open.iter().min_by_key(|(_, s)| s.seen).map(|(k, _)| *k)
        {
            self.open.remove(&oldest);
        }
        let token = crate::hex(&crate::random::<32>());
        let form_key = crate::hex(&crate::random::<16>());
        self.open.insert(Self::key(&token), Session { started: now, seen: now, proved: now, form_key, must_change });
        token
    }

    /// Who this is. `used` is whether a person is behind it, and not only a
    /// page that looks for news by itself.
    pub fn check(&mut self, token: &str, used: bool, now: Instant) -> Option<SignedIn> {
        self.tidy(now);
        let (idle, longest) = (self.idle, self.longest);
        let s = self.open.get_mut(&Self::key(token))?;
        if used {
            s.seen = now;
        }
        let left = (idle.saturating_sub(now - s.seen)).min(longest.saturating_sub(now - s.started));
        Some(SignedIn {
            form_key: s.form_key.clone(),
            must_change: s.must_change,
            fresh: now - s.proved < FRESH,
            recent: now - s.proved < 2 * FRESH,
            left: left.as_secs(),
        })
    }

    /// Somebody has typed the password once more.
    pub fn prove(&mut self, token: &str, now: Instant) {
        if let Some(s) = self.open.get_mut(&Self::key(token)) {
            s.proved = now;
        }
    }

    pub fn end(&mut self, token: &str) {
        self.open.remove(&Self::key(token));
    }

    /// How many other browsers are signed in.
    pub fn others(&self, token: &str) -> usize {
        let own = Self::key(token);
        self.open.keys().filter(|k| **k != own).count()
    }

    pub fn end_others(&mut self, token: &str) {
        let own = Self::key(token);
        self.open.retain(|k, _| *k == own);
    }

    /// After a password change, everyone signs in again.
    pub fn end_all(&mut self) {
        self.open.clear();
    }

    fn tidy(&mut self, now: Instant) {
        let (idle, longest) = (self.idle, self.longest);
        self.open.retain(|_, s| now.duration_since(s.seen) < idle && now.duration_since(s.started) < longest);
    }
}

/// Compares two secrets without giving away how much of them matched.
pub fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_from_version_1_still_work() {
        // Made with Python's hashlib.scrypt(password, salt=bytes(range(16)),
        // n=131072, r=8, p=1, dklen=32, maxmem=256 MB), as owner_auth.py does.
        let old: Proof = serde_json::from_str(
            r#"{"salt":"000102030405060708090a0b0c0d0e0f","proof":"1b2946da71f41179e83b99dc33842d15741b87c4121c8c7f3781c1df864fb58b","version":1,"temporary":false,"until":0,"used":false}"#,
        )
        .unwrap();
        assert!(old.matches("correct horse battery staple", 0));
        assert!(!old.matches("correct horse battery stapler", 0));
    }

    #[test]
    fn a_new_password_is_salted_and_never_shown() {
        let a = Proof::for_password("a long enough password");
        assert!(a.matches("a long enough password", 0));
        assert!(!a.matches("A long enough password", 0));
        assert_ne!(a.proof, Proof::for_password("a long enough password").proof);
        assert!(!format!("{a:?}").contains(&a.proof));
    }

    #[test]
    fn a_one_time_code_expires_and_works_once() {
        let (code, mut proof) = Proof::one_time(1_000);
        assert_eq!(code.len(), 19);
        assert!(proof.matches(&code.to_lowercase(), 1_000), "typed in lower case");
        assert!(proof.matches(&format!(" {} ", code.replace('-', " ")), 1_000), "spaces instead of dashes");
        assert!(!proof.matches(&code, 1_000 + 24 * 3600));
        proof.used = true;
        assert!(!proof.matches(&code, 1_001));
    }

    #[test]
    fn recovery_codes_work_once_each() {
        let (codes, mut set) = Recovery::new(1_000);
        assert_eq!((codes.len(), set.left(), set.made), (CODES, CODES, 1_000));
        let saved = serde_json::to_string(&set).unwrap();
        assert!(codes.iter().all(|c| c.len() == 19 && !saved.contains(c.as_str())), "only proofs are kept");
        assert_eq!(codes.iter().collect::<std::collections::HashSet<_>>().len(), CODES);

        let proof = set.prove(&codes[3].to_lowercase().replace('-', "")).unwrap();
        let mut again = set.clone();
        assert!(set.spend(&proof) && set.left() == CODES - 1);
        assert!(!set.spend(&proof), "it is used up");
        assert!(set.spend(&set.prove(&codes[4]).unwrap()), "the others still work");
        assert!(again.spend(&proof), "in the copy it wasn't used yet");

        assert_eq!(set.prove("a usual password that is long"), None, "nothing slow happens for those");
        assert!(!set.spend(&set.prove("ABCD-EFGH-JKLM-NPQR").unwrap()));
        let (_, mut newer) = Recovery::new(2_000);
        assert!(!newer.spend(&newer.prove(&codes[0]).unwrap()), "a new set replaces the old one");
        assert_eq!(Recovery::default().prove(&codes[0]), None, "no set, no way in");
    }

    #[test]
    fn a_code_can_be_typed_in_many_ways() {
        let code = Some("ABCD-EFGH-JKLM-NP23".to_string());
        for typed in ["ABCD-EFGH-JKLM-NP23", "abcdefghjklmnp23", " abcd efgh jklm np23 ", "ABCD--EFGHJKLM-np23"] {
            assert_eq!(as_code(typed), code, "{typed}");
        }
        for typed in ["", "ABCD-EFGH-JKLM-NP2", "ABCD-EFGH-JKLM-NP234", "ABCD-EFGH-JKLM-NP10", "ABCD-EFGH-JKLM-NPñ"] {
            assert_eq!(as_code(typed), None, "{typed}");
        }
    }

    #[test]
    fn weak_passwords_are_refused() {
        assert_eq!(acceptable("fourteen chars"), Err(WeakPassword::TooShort));
        assert_eq!(acceptable("fifteen chars!!"), Ok(()));
        assert_eq!(acceptable(" fifteen chars!! "), Err(WeakPassword::SpacesAround));
        assert_eq!(acceptable("aaaaaaaaaaaaaaaaaaaa"), Err(WeakPassword::SameLetters));
        assert_eq!(acceptable("with a\ttab inside it"), Err(WeakPassword::Unprintable));
        assert_eq!(acceptable(&"long".repeat(65)), Err(WeakPassword::TooLong));
        assert_eq!(acceptable("contraseña larga"), Ok(()));
    }

    #[test]
    fn guessing_is_slowed_down() {
        let minute = Duration::from_secs(60);
        let mut limit = Limiter::new(5, 12, minute);
        let t0 = Instant::now();
        for i in 0..5 {
            assert_eq!(limit.wait(&"a", t0), None, "try {i}");
            limit.failed("a", t0);
        }
        assert_eq!(limit.wait(&"a", t0), Some(61));
        assert_eq!(limit.wait(&"b", t0), None, "someone else can still sign in");
        for other in ["b", "c", "d"] {
            (0..3).for_each(|_| limit.failed(other, t0));
        }
        assert!(limit.wait(&"e", t0).is_some(), "many addresses together are slowed too");
        assert_eq!(limit.wait(&"a", t0 + minute), None, "and it wears off");
        limit.failed("a", t0 + minute);
        limit.clear(&"a");
        assert!(limit.failures.is_empty());
    }

    #[test]
    fn sessions_end_by_themselves() {
        let hour = Duration::from_secs(3600);
        let mut s = Sessions::new(hour, 12 * hour);
        let t0 = Instant::now();
        let token = s.start(false, t0);
        assert_eq!(token.len(), 64);
        let who = s.check(&token, true, t0).unwrap();
        assert!(!who.must_change && who.form_key.len() == 32);
        assert!(s.check("something else", true, t0).is_none());
        assert!(s.check(&token, true, t0 + hour).is_none(), "idle for an hour");

        let token = s.start(false, t0);
        for i in 1..24 {
            assert!(s.check(&token, true, t0 + hour * i / 2).is_some(), "used every half hour");
        }
        assert!(s.check(&token, true, t0 + 12 * hour).is_none(), "but never longer than 12 hours");
    }

    #[test]
    fn a_page_that_looks_for_news_keeps_nobody_signed_in() {
        let minute = Duration::from_secs(60);
        let mut s = Sessions::new(15 * minute, 60 * minute);
        let t0 = Instant::now();
        let token = s.start(false, t0);
        for i in 1..15 {
            let who = s.check(&token, false, t0 + minute * i).unwrap();
            assert_eq!(who.left, u64::from(15 - i) * 60);
        }
        assert!(s.check(&token, false, t0 + 15 * minute).is_none());

        let token = s.start(false, t0);
        assert_eq!(s.check(&token, true, t0 + 14 * minute).unwrap().left, 15 * 60);
        for i in 2..5 {
            s.check(&token, true, t0 + 12 * i * minute).unwrap();
        }
        assert_eq!(s.check(&token, false, t0 + 50 * minute).unwrap().left, 10 * 60, "the longest time is an hour");
    }

    #[test]
    fn what_could_lock_the_owner_out_needs_the_password_again() {
        let mut s = Sessions::new(12 * FRESH, 12 * FRESH);
        let t0 = Instant::now();
        let token = s.start(false, t0);
        assert!(s.check(&token, true, t0 + FRESH / 2).unwrap().fresh);
        let who = s.check(&token, true, t0 + FRESH).unwrap();
        assert!(!who.fresh && who.recent, "a form from before still counts for a while");
        let later = t0 + 2 * FRESH;
        assert!(!s.check(&token, true, later).unwrap().recent);
        s.prove("somebody else", later);
        assert!(!s.check(&token, true, later).unwrap().recent);
        s.prove(&token, later);
        assert!(s.check(&token, true, later + FRESH / 2).unwrap().fresh);
    }

    #[test]
    fn the_others_can_be_signed_out() {
        let mut s = Sessions::new(FRESH, FRESH);
        let t0 = Instant::now();
        let (own, other) = (s.start(false, t0), s.start(false, t0));
        assert_eq!(s.others(&own), 1);
        s.end_others(&own);
        assert!(s.others(&own) == 0 && s.check(&own, true, t0).is_some() && s.check(&other, true, t0).is_none());
    }

    #[test]
    fn a_password_change_signs_everyone_out() {
        let mut s = Sessions::new(Duration::from_secs(60), Duration::from_secs(60));
        let t0 = Instant::now();
        let tokens: Vec<_> = (0..20).map(|_| s.start(true, t0)).collect();
        assert!(s.open.len() <= MOST_SESSIONS);
        s.end_all();
        assert!(tokens.iter().all(|t| s.check(t, true, t0).is_none()));
    }

    #[test]
    fn secrets_compare_whole() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abc", "abd") && !same_secret("abc", "ab") && !same_secret("", "a"));
    }
}
