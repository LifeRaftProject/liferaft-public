//! Reading a guide as plain text, one page at a time.
//!
//! The text copies are made by `tools/make_text.py`. It marks pages where
//! columns or tables could put words in the wrong order. Those can be searched
//! but are never shown as text: a safety instruction with two halves swapped
//! is worse than none.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Text,
    Item,
    Heading,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Block {
    pub kind: Kind,
    pub text: String,
}

const SEARCH_ONLY: char = '\u{1}';

/// The page as headings, list items and paragraphs. `None` when it may only be
/// read in the original.
pub fn blocks(page: &str) -> Option<Vec<Block>> {
    if page.starts_with(SEARCH_ONLY) {
        return None;
    }
    let block = |line: &str| {
        let (kind, text) = match (line.strip_prefix("• "), line.strip_prefix("# ")) {
            (Some(rest), _) => (Kind::Item, rest),
            (_, Some(rest)) => (Kind::Heading, rest),
            _ => (Kind::Text, line),
        };
        Block { kind, text: text.trim().to_string() }
    };
    Some(page.lines().map(block).filter(|b| !b.text.is_empty()).collect())
}

/// Whether any page of a guide can be read as text.
pub fn readable(pages: &[String]) -> bool {
    pages.iter().any(|p| !p.trim().is_empty() && !p.starts_with(SEARCH_ONLY))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_becomes_blocks() {
        let page = "# WHAT TO DO\nBefore\n• Keep a radio.\n\n• Fill a bucket.";
        let kinds: Vec<_> = blocks(page).unwrap().into_iter().map(|b| (b.kind, b.text)).collect();
        assert_eq!(
            kinds,
            [
                (Kind::Heading, "WHAT TO DO".into()),
                (Kind::Text, "Before".into()),
                (Kind::Item, "Keep a radio.".into()),
                (Kind::Item, "Fill a bucket.".into()),
            ]
        );
        assert_eq!(blocks(""), Some(vec![]));
    }

    #[test]
    fn doubtful_pages_are_never_shown() {
        assert_eq!(blocks("\u{1}Add 8 minutes. Wait 30 drops."), None);
        assert!(!readable(&["\u{1}table".into(), " ".into()]));
        assert!(readable(&["\u{1}table".into(), "Boil water.".into()]));
    }
}
