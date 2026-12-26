//! The two languages of the screens, and the twelve languages of the documents.

use serde::{Deserialize, Serialize};

/// A language the guest and owner screens are written in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    #[default]
    En,
    Es,
}

impl Lang {
    pub const ALL: [Lang; 2] = [Lang::En, Lang::Es];

    pub fn code(self) -> &'static str {
        match self {
            Lang::En => "en",
            Lang::Es => "es",
        }
    }

    pub fn from_code(code: &str) -> Option<Lang> {
        Lang::ALL.into_iter().find(|l| l.code() == code)
    }

    pub fn other(self) -> Lang {
        match self {
            Lang::En => Lang::Es,
            Lang::Es => Lang::En,
        }
    }

    /// Picks a language from a phone's `Accept-Language` header, or the usual
    /// one of the hub when the phone asks for neither.
    pub fn negotiate(header: &str, usual: Lang) -> Lang {
        let mut best: Option<(f32, Lang)> = None;
        for part in header.split(',').take(32) {
            let mut bits = part.split(';');
            let tag = bits.next().unwrap_or("").trim().to_ascii_lowercase();
            let weight =
                bits.find_map(|b| b.trim().strip_prefix("q=").and_then(|q| q.parse::<f32>().ok())).unwrap_or(1.0);
            let Some(lang) = tag.split('-').next().and_then(Lang::from_code) else { continue };
            if weight > 0.0 && best.is_none_or(|(w, _)| weight > w) {
                best = Some((weight, lang));
            }
        }
        best.map_or(usual, |(_, lang)| lang)
    }
}

/// A sentence in both languages. Both are required, so nothing can be shown in
/// one language only.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Both {
    pub en: String,
    pub es: String,
}

impl Both {
    pub fn new(en: impl Into<String>, es: impl Into<String>) -> Both {
        Both { en: en.into(), es: es.into() }
    }

    pub fn get(&self, lang: Lang) -> &str {
        match lang {
            Lang::En => &self.en,
            Lang::Es => &self.es,
        }
    }

    pub fn is_blank(&self) -> bool {
        self.en.trim().is_empty() || self.es.trim().is_empty()
    }
}

/// A language that documents in the library are written in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DocLang {
    pub code: &'static str,
    /// The language's own name for itself, so its readers can find it.
    pub native: &'static str,
    /// Written right to left.
    pub rtl: bool,
}

pub const DOC_LANGS: [DocLang; 12] = [
    DocLang { code: "en", native: "English", rtl: false },
    DocLang { code: "es", native: "Español", rtl: false },
    DocLang { code: "ko", native: "한국어", rtl: false },
    DocLang { code: "vi", native: "Tiếng Việt", rtl: false },
    DocLang { code: "zh", native: "中文", rtl: false },
    DocLang { code: "am", native: "አማርኛ", rtl: false },
    DocLang { code: "ar", native: "العربية", rtl: true },
    DocLang { code: "fr", native: "Français", rtl: false },
    DocLang { code: "fa", native: "فارسی", rtl: true },
    DocLang { code: "ur", native: "اردو", rtl: true },
    DocLang { code: "ru", native: "Русский", rtl: false },
    DocLang { code: "tl", native: "Tagalog", rtl: false },
];

pub fn doc_lang(code: &str) -> Option<DocLang> {
    DOC_LANGS.into_iter().find(|l| l.code == code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_get_their_language() {
        let gets = |header| Lang::negotiate(header, Lang::En);
        assert_eq!(gets("es-MX,es;q=0.9,en;q=0.8"), Lang::Es);
        assert_eq!(gets("es-419"), Lang::Es);
        assert_eq!(gets("en-US,en;q=0.9,es;q=0.8"), Lang::En);
        // Neither language first: take the one the phone would rather read.
        assert_eq!(gets("ko-KR,ko;q=0.9,es;q=0.7,en;q=0.3"), Lang::Es);
        for neither in ["ko", "", "es;q=0", ";;;,,q=x"] {
            assert_eq!(gets(neither), Lang::En, "{neither:?}");
            assert_eq!(Lang::negotiate(neither, Lang::Es), Lang::Es, "{neither:?} where most people speak Spanish");
        }
    }

    #[test]
    fn document_languages_are_unique() {
        for (i, a) in DOC_LANGS.iter().enumerate() {
            assert!(DOC_LANGS[i + 1..].iter().all(|b| a.code != b.code && a.native != b.native));
        }
        assert!(doc_lang("ar").unwrap().rtl);
        assert!(doc_lang("xx").is_none());
    }
}
