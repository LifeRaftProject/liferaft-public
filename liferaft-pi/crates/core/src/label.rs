//! A text file on the part of the card that any computer can read. It says how
//! the hub got on, for the day when nothing else of it can be reached.
//!
//! The Pi also starts from that part, so nothing on it may ever break. That's
//! why the file has a fixed size and a fixed place, far from everything else.
//! image/build.py puts it there. The hub writes over what is in the file and
//! never touches the list of files. If the system on the card can't start at
//! all, the start-up script (image/init) writes the first lines instead.

/// Where it begins, counted from the start of the boot part.
pub const AT: u64 = 128 << 20;
pub const SIZE: usize = 256 << 10;

const TITLE: &str = "Life Raft: what happened\r\n";
/// The last line and its end.
const LAST: usize = 32;
const FACTS: &str = "For whoever looks into it. There are no passwords in this.";
const BEFORE: &str = "What was wrong before:";
const STOP: &str = "(That's all. The rest of this file is empty.)";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    /// The hub hasn't started from this card yet.
    New,
    /// The private Wi-Fi is on, and nobody has joined it so far.
    Alone,
    /// Somebody has.
    Fine,
    /// Something keeps people out.
    Trouble,
}

impl State {
    fn last_line(self) -> String {
        let word = match self {
            State::New => "new",
            State::Alone => "alone",
            State::Fine => "fine",
            State::Trouble => "trouble",
        };
        format!("{:<30}\r\n", format!("End of this file ({word})."))
    }
}

/// The whole file.
pub fn page(state: State, text: &str) -> Vec<u8> {
    let text = text.trim().replace("\r\n", "\n").replace('\n', "\r\n");
    let room = SIZE - TITLE.len() - LAST - STOP.len() - 6;
    let mut end = text.len().min(room);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut page = format!("{TITLE}\r\n{}\r\n{STOP}\r\n", &text[..end]).into_bytes();
    let gap = SIZE - LAST - page.len();
    page.extend(std::iter::repeat_n(b' ', gap % 2));
    page.extend(b"\r\n".repeat(gap / 2));
    page.extend(state.last_line().into_bytes());
    page
}

/// What it says, or `None` if this isn't it.
pub fn read(page: &[u8]) -> Option<(State, String)> {
    let text = page.strip_prefix(TITLE.as_bytes()).filter(|_| page.len() == SIZE)?;
    let (text, last) = text.split_at_checked(text.len() - LAST)?;
    let states = [State::New, State::Alone, State::Fine, State::Trouble];
    let state = states.into_iter().find(|s| s.last_line().as_bytes() == last)?;
    let text = String::from_utf8_lossy(text).replace("\r\n", "\n");
    let text = text.split_once(STOP).map_or(&text[..], |(before, _)| before);
    Some((state, text.trim().to_string()))
}

/// The next text. What went wrong before stays, because that is what somebody
/// will ask about. The facts about a hub that works don't matter then.
pub fn next(state: State, words: &str, old: &(State, String), facts: impl FnOnce() -> String) -> String {
    let before = match old {
        (State::Trouble, text) => Some(&text[..]),
        (_, text) => text.split_once(BEFORE).map(|(_, before)| before),
    };
    match before.filter(|_| state != State::Trouble) {
        Some(before) => format!("{words}\n\n\n{BEFORE}\n\n{}", before.trim()),
        // Whoever has joined can look at the dashboard instead.
        None if state == State::Fine => words.into(),
        None => format!("{words}\n\n\n{FACTS}\n\n{}", facts().trim()),
    }
}

/// Whether it says that something was wrong, now or before.
pub fn complains(old: &(State, String)) -> bool {
    old.0 == State::Trouble || old.1.contains(BEFORE)
}

/// Makes it new again, in a piece of the boot part that is being copied to
/// another card.
pub fn renew(piece: &mut [u8]) {
    if let Some(there) = piece.get_mut(..SIZE).filter(|p| read(p).is_some()) {
        there.copy_from_slice(&new());
    }
}

/// As it is on a new card.
pub fn new() -> Vec<u8> {
    let words = include_str!("../../../image/what-happened.txt");
    page(State::New, words.split_once('\n').map_or("", |(_, text)| text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_can_be_read_again() {
        for state in [State::New, State::Alone, State::Fine, State::Trouble] {
            let page = page(state, "One line\nand another one, with an ñ\n");
            assert_eq!(page.len(), SIZE);
            assert_eq!(read(&page), Some((state, "One line\nand another one, with an ñ".into())));
            assert!(!page.windows(2).any(|w| w[1] == b'\n' && w[0] != b'\r'), "Windows ends its lines with two signs");
        }
        let new = new();
        let (state, text) = read(&new).unwrap();
        assert!(state == State::New && text.starts_with("Nothing yet.") && text.ends_with("wrong."), "{text}");
    }

    #[test]
    fn nothing_else_is_taken_for_it() {
        let page = page(State::Fine, "Fine");
        assert_eq!(read(&page[..SIZE - 1]), None);
        assert_eq!(read(&[&page[..], b"x"].concat()), None);
        for at in [0, 20, SIZE - 30, SIZE - 1] {
            let mut other = page.clone();
            other[at] = b'x';
            assert_eq!(read(&other), None, "{at}");
        }
        assert_eq!(read(&vec![0; SIZE]), None);
        assert_eq!(read(b""), None);
    }

    #[test]
    fn long_texts_are_cut_off() {
        for text in ["ñ".repeat(SIZE), "x\n".repeat(SIZE), format!("x{}", "ñ".repeat(SIZE))] {
            let page = page(State::Trouble, &text);
            assert_eq!(page.len(), SIZE);
            let (state, read) = read(&page).unwrap();
            assert!(state == State::Trouble && read.len() > SIZE / 2 && text.starts_with(&read));
        }
    }

    #[test]
    fn what_was_wrong_stays() {
        let facts = || "== Device\nmany lines".to_string();
        let never = || -> String { panic!("nobody needs these") };
        let first = next(State::Alone, "The Wi-Fi is on.", &read(&new()).unwrap(), facts);
        assert!(first.starts_with("The Wi-Fi is on.\n") && first.ends_with("many lines"), "{first}");
        assert!(!first.contains("Nothing yet") && !complains(&(State::Alone, first.clone())));

        let bad = next(State::Trouble, "It isn't on.", &(State::Alone, first), facts);
        assert!(
            bad.starts_with("It isn't on.") && !bad.contains("is on.") && complains(&(State::Trouble, bad.clone()))
        );
        let again = next(State::Alone, "It is on again.", &(State::Trouble, bad.clone()), never);
        assert!(again.starts_with("It is on again.") && again.ends_with(&bad), "{again}");
        let good = next(State::Fine, "Somebody came.", &(State::Alone, again), never);
        assert!(good.ends_with(&bad) && !good.contains("on again") && complains(&(State::Fine, good.clone())));
        assert_eq!(next(State::Fine, "Somebody came.", &(State::New, String::new()), never), "Somebody came.");
        let worse = next(State::Trouble, "Off once more.", &(State::Fine, good), facts);
        assert!(!worse.contains(BEFORE) && !worse.contains("It isn't on."), "only the newest trouble: {worse}");
    }

    #[test]
    fn the_start_script_writes_the_same_file() {
        use std::os::unix::fs::FileExt;
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("part");
        let file = std::fs::File::create_new(&part).unwrap();
        file.set_len(AT + SIZE as u64 + 4096).unwrap();
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/init");
        let run = || {
            let words = "The system on this memory card is damaged.";
            let out = std::process::Command::new("sh").arg(script).arg("label").arg(&part).arg(words).output().unwrap();
            assert!(out.stdout.is_empty() && out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
            let mut there = vec![0; SIZE + 4096];
            file.read_exact_at(&mut there, AT).unwrap();
            assert_eq!(file.metadata().unwrap().len(), AT + SIZE as u64 + 4096);
            there
        };
        assert!(run().iter().all(|b| *b == 0), "there is no such file on this card");

        file.write_all_at(&page(State::Fine, "Somebody came.\n\nMany more words"), AT).unwrap();
        let there = run();
        let (state, text) = read(&there[..SIZE]).unwrap();
        assert_eq!(state, State::Trouble);
        assert!(text.starts_with("The hub tried to start. The system on this memory card is damaged.\nUse"), "{text}");
        assert!(!text.contains("Somebody came") && there[SIZE..].iter().all(|b| *b == 0));
        assert!(run() == there, "the same again changes nothing");
        assert!(next(State::Alone, "On.", &(state, text), || panic!()).contains("tried to start"));
    }

    #[test]
    fn a_copy_begins_anew() {
        let mut piece = page(State::Fine, "Somebody came.");
        piece.extend([7; 100]);
        renew(&mut piece);
        assert!(piece[..SIZE] == new()[..] && piece[SIZE..] == [7; 100]);
        let mut other = vec![7; SIZE + 100];
        renew(&mut other);
        assert!(other.iter().all(|b| *b == 7));
        renew(&mut other[..100]);
    }
}
