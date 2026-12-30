//! What the owner's side knows and may change: what is shared, the notices
//! and who is signed in. Networks, clock and power are asked for over the
//! [`Line`].

use crate::check::{Checker, Extras};
use crate::guest::{Posted, Power, is_file};
use crate::line::Line;
use crate::map::{Maps, Start};
use crate::tls;
use crate::web::{LOCALE, Site, Texts};
use liferaft_core::access::{Limiter, Proof, Recovery, Sessions};
use liferaft_core::backup::Parts;
use liferaft_core::bulletin::{Board, Clock, Draft, Problem};
use liferaft_core::catalog::{Catalog, Folders, Item, Kind, app_family};
use liferaft_core::check;
use liferaft_core::content::Group;
use liferaft_core::control::{Answer, Ask, FirstOwner, Keepsake, No};
use liferaft_core::health;
use liferaft_core::keep::{self, Found};
use liferaft_core::locale::Locale;
use liferaft_core::mode::Mode;
use liferaft_core::notebook;
use liferaft_core::own::{self, Own};
use liferaft_core::radios::Asked;
use liferaft_core::search::{Entry, Index};
use liferaft_core::shelf::{self, Selection, Store, read_pages};
use liferaft_core::supplies::Supplies;
use liferaft_core::vault;
use serde::{Deserialize, Serialize};
use std::io;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, RwLock};
use std::time::{Duration, Instant};

/// Kept between restarts. The password isn't in here, only what is needed to
/// check it. New fields need a default, because an update that fails goes back
/// to the version before.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub selection: Selection,
    /// Previously shared choices that are unavailable or awaiting owner review.
    /// Never copied to the guest shelf or guest notices.
    pub pending_selection: Selection,
    /// This card has recorded a current-only sharing authority. Old settings
    /// or an absent authority can no longer be mistaken for a first start.
    selection_guarded: bool,
    pub board: Board,
    pub owner: Option<Proof>,
    /// Codes on paper for a forgotten password.
    pub recovery: Recovery,
    /// Minutes without use until the dashboard signs a browser out. Zero is
    /// the usual time.
    idle: u32,
    /// Where distances on the map count from.
    pub start: Option<Start>,
    /// Whether they do for guests too.
    pub start_for_guests: bool,
    /// What the owner said in the setup. Nothing before that, and nothing if
    /// the texts are about one place anyway.
    pub locale: Option<Locale>,
    /// Where the hub is, in the owner's words. Only the dashboard has it.
    pub region: String,
    /// The setup has to wait.
    pub later: bool,
    /// Guests usually need no password.
    pub open_guests: bool,
}

/// Separate private, current-only upper bound on guest sharing. It is not a
/// backup part: a deliberate restore establishes a new authority instead.
const SELECTION_AUTHORITY: &str = "selection-authority.json";

#[derive(Serialize, Deserialize)]
struct SelectionAuthority {
    selection: Selection,
    pending: Selection,
}

impl SelectionAuthority {
    fn record(places: &Places, selection: &Selection, pending: &Selection) -> io::Result<()> {
        let path = places.state.join(SELECTION_AUTHORITY);
        // Confirmed corruption can be replaced; uncertain I/O or a foreign
        // file shape must not be overwritten by automatic retry.
        match keep::load_current_json::<Self>(&path) {
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::InvalidData => (),
            Err(e) => return Err(e),
        }
        keep::save_json(&path, &Self { selection: selection.clone(), pending: pending.clone() }, true)
    }
}

fn no_selection_history(places: &Places) -> bool {
    let missing = |path: PathBuf| matches!(std::fs::symlink_metadata(path), Err(e) if e.kind() == io::ErrorKind::NotFound);
    ["shelves", "current", shelf::SAFE_PREVIOUS, "previous"].into_iter().all(|name| missing(places.share.join(name)))
        && ["hub.damaged", ".hub.json.damaged"].into_iter().all(|name| missing(places.state.join(name)))
}

/// The times that the owner can choose from, the usual one first.
pub const IDLE: [u32; 3] = [15, 60, 240];
/// Nobody stays signed in for longer, however busy they are.
const LONGEST_SESSION: Duration = Duration::from_secs(12 * 3600);

impl Saved {
    /// Preserve intent, but do not share a returned file without a new choice.
    fn retain_available(&mut self, catalog: &Catalog) {
        self.pending_selection.extend(
            self.selection.iter().filter(|key| catalog.get(key).is_none()).cloned(),
        );
        // Legacy app choices and superseded revisions are reminders only.
        self.pending_selection = self.pending_selection.iter().map(|k| app_family(k).to_owned()).collect();
        self.selection.retain(|key| catalog.get(key).is_some() && !self.pending_selection.contains(app_family(key)));
    }

    pub fn idle(&self) -> u32 {
        *IDLE.iter().find(|m| **m == self.idle).unwrap_or(&IDLE[0])
    }

    fn sessions(&self) -> Sessions {
        Sessions::new(Duration::from_secs(60 * u64::from(self.idle())), LONGEST_SESSION)
    }
}

/// Where everything is.
#[derive(Clone, Debug)]
pub struct Places {
    /// The saved state. Only the owner's side may read it.
    pub state: PathBuf,
    /// The guest shelf and the notices.
    pub share: PathBuf,
    /// Text copies of the documents.
    pub text: PathBuf,
    pub extras: Extras,
}

/// The library as it is now. When the owner adds a file, a new one takes its
/// place, and pages that are being made meanwhile go on with the old one.
pub struct Library {
    pub catalog: Catalog,
    site: Arc<Site>,
    text: PathBuf,
    index: OnceLock<Index>,
    /// Always the same ones, because maps only come with the card.
    maps: Arc<OnceLock<Maps>>,
}

impl Library {
    /// All maps, for the owner only.
    pub fn maps(&self) -> &Maps {
        self.maps.get_or_init(|| {
            let list = |key: &str| Some(self.text.join(format!("{key}.txt"))).filter(|p| p.is_file());
            Maps::open(self.catalog.iter().filter(|i| i.kind == Kind::Map).map(|i| (i.path.clone(), list(&i.key))))
        })
    }

    /// A search index of everything, for the owner only.
    pub fn index(&self) -> &Index {
        self.index.get_or_init(|| {
            let guides = self.catalog.iter().filter(|i| is_file(i.kind) || i.kind == Kind::App);
            let entry = |i: &Item| Entry {
                key: i.key.clone(),
                language: i.language.clone(),
                title: i.title.clone(),
                pages: read_pages(&self.text.join(format!("{}.txt", i.key))),
                headings: vec![],
            };
            Index::build(guides.map(entry).collect(), &self.site.content.synonyms)
        })
    }
}

pub(crate) mod incident_module;
pub(crate) mod supply_module;

pub struct Hub {
    pub(crate) incident: incident_module::Gate,
    texts: Texts,
    folders: Folders,
    library: RwLock<Arc<Library>>,
    /// Files that the owner adds, one step at a time.
    own: Option<Mutex<Own>>,
    pub places: Places,
    pub line: Line,
    store: Store,
    /// What the owner keeps at home.
    pub(crate) inventory: supply_module::Gate,
    supplies: Mutex<Supplies>,
    /// Whether the card still has everything as it was.
    pub check: Checker,
    /// One new shelf at a time.
    publishing: Mutex<()>,
    inner: Mutex<Inner>,
    /// Do not replace saved choices when the card could not be read.
    state_unreadable: bool,
    /// Checking a password takes 128 MB, so one at a time.
    pub password_check: tokio::sync::Semaphore,
    started: Instant,
}

pub struct Inner {
    pub saved: Saved,
    pub clock: Clock,
    power: Power,
    mode: Mode,
    crowded: bool,
    /// LoRa radios that answer people.
    radios: Vec<Asked>,
    pub sessions: Sessions,
    pub limiter: Limiter<IpAddr>,
    /// What went wrong at the start, for the owner.
    pub notes: Vec<String>,
    /// Wall clock minus steady clock, to notice when the date is set.
    offset: i64,
}

const SUPPLIES: &str = "supplies.json";
pub const VAULT: &str = "vault.kdbx";
pub const NOTEBOOK: &str = "incident.lrf";
/// Files of their own that go into a backup as they are.
const BESIDES: [&str; 4] = ["certificates.json", VAULT, NOTEBOOK, SUPPLIES];

/// What the owner has to know about the vault's file. The hub can't open it,
/// but every copy carries its checksum.
fn vault_trouble(places: &Places) -> Option<&'static str> {
    match keep::load(&places.state.join(VAULT)) {
        Ok(Found::Newest(_) | Found::Nothing) => None,
        Ok(Found::Older(_)) => Some(
            "The newest copy of your vault was damaged on the memory card. The vault is as it was before your last change to it.",
        ),
        Ok(Found::Damaged) | Err(_) => Some(
            "Your vault could not be read from the memory card. Restore a backup, or bring a copy of the vault that you saved.",
        ),
    }
}

/// Folders of the library under the names that the check has for them.
fn library_folders(folders: &Folders, places: &Places) -> Vec<(String, PathBuf)> {
    let all = [
        ("documents", Some(&folders.documents)),
        ("text", Some(&places.text)),
        ("archives", folders.archives.as_ref()),
        ("books", folders.books.as_ref()),
        ("maps", folders.maps.as_ref()),
        ("apps", folders.apps.as_ref()),
        ("own", folders.own.as_ref()),
    ];
    all.into_iter().filter_map(|(name, path)| Some((name.to_string(), path?.clone()))).collect()
}

/// Puts back the most important guides that the card has lost, and says so.
fn bring_back(folders: &Folders, places: &Places) -> Option<String> {
    let (second, library) = (places.extras.second.as_ref()?, folders.documents.parent()?);
    let back = check::bring_back(second, library)
        .inspect_err(|e| eprintln!("the most important guides could not be put back: {e}"))
        .ok()
        .filter(|many| *many > 0)?;
    eprintln!("{back} guides were gone and are back from the second copy");
    Some(match back {
        1 => "One of the most important guides was gone from the memory card. The hub put it back from its second copy. Make a spare card soon, because a card that loses files usually gets worse.".into(),
        many => format!("{many} of the most important guides were gone from the memory card. The hub put them back from its second copy. Make a spare card soon, because a card that loses files usually gets worse."),
    })
}

impl Hub {
    /// Always opens. A dashboard that says what is wrong is worth more than
    /// one that refuses to start.
    pub fn open(texts: Texts, folders: Folders, places: Places, store: Store, line: Line, first: FirstOwner) -> Hub {
        Self::open_with(texts, folders, places, store, line, |catalog| {
            // What guests could read before, or else the essentials. Version 1 had
            // no street maps, so nobody has decided against them.
            let first_day = |i: &&Item| {
                let before = first.selection.as_ref().map(|chosen| chosen.contains(&i.key));
                i.kind == Kind::Map || before.unwrap_or(i.group == Group::Essentials)
            };
            Saved {
                selection: catalog.iter().filter(first_day).map(|i| i.key.clone()).chain(
                    first.selection.iter().flatten().cloned(),
                ).collect(),
                owner: first.owner,
                ..Saved::default()
            }
        })
    }

    /// Preview has no first-day grants. Existing choices use the same recovery path as the card.
    pub fn open_preview(texts: Texts, folders: Folders, places: Places, store: Store, line: Line) -> Hub {
        Self::open_with(texts, folders, places, store, line, |_| Saved::default())
    }

    fn open_with(
        texts: Texts,
        folders: Folders,
        places: Places,
        store: Store,
        line: Line,
        initial: impl FnOnce(&Catalog) -> Saved,
    ) -> Hub {
        let site = texts.now();
        let mut notes = Vec::new();
        let loaded = keep::load_json::<Saved>(&places.state.join("hub.json"));
        let state_unreadable = loaded.is_err();
        let rolled_back = matches!(&loaded, Ok(Found::Older(_) | Found::Damaged));
        let never_saved = matches!(&loaded, Ok(Found::Nothing));
        let was_restricted = shelf::state_reads_restricted(&places.share);
        let was_uncertain = shelf::selection_reads_uncertain(&places.share);
        let authority = if state_unreadable { Ok(None) } else {
            keep::load_current_json::<SelectionAuthority>(&places.state.join(SELECTION_AUTHORITY))
        };
        // If the saved authority and existing visible shelf can already be
        // seen to disagree, block guest reads before a possibly long repair
        // or catalogue scan. A separate guest process may still be running.
        let known_restriction = match (&loaded, &authority) {
            (Ok(Found::Newest(saved)), Ok(Some(guard))) => {
                !saved.selection_guarded || saved.selection != guard.selection || saved.pending_selection != guard.pending
                    || shelf::Shelf::best(&places.share).manifest.items.iter().any(|i| {
                        let key = &i.item.key;
                        !saved.selection.contains(key) || !guard.selection.contains(key)
                            || saved.pending_selection.contains(key) || guard.pending.contains(key)
                    })
            }
            (Ok(Found::Nothing), Ok(None)) => !no_selection_history(&places),
            _ => true,
        };
        if state_unreadable || known_restriction {
            if let Err(e) = liferaft_core::shelf::restrict_state_reads(&places.share) {
                eprintln!("guest read-only restriction could not be recorded: {e}");
                notes.push("The guest read-only restriction could not be recorded.".into());
            }
        }
        if !state_unreadable {
            notes.extend(bring_back(&folders, &places));
        }
        let catalog = Catalog::scan(&site.content, &folders).unwrap_or_else(|e| {
            eprintln!("the library could not be read: {e}");
            notes.push(
                "The library could not be read from the memory card. Guests still have the built-in guides.".into(),
            );
            Catalog::default()
        });
        let mut saved = match loaded {
            Ok(Found::Newest(saved)) => saved,
            Ok(Found::Nothing) => initial(&catalog),
            Ok(Found::Older(saved)) => {
                notes.push("Your last change was damaged on the memory card, so the hub went back to the one before it. Check what is shared and your notices.".into());
                saved
            }
            Ok(Found::Damaged) => {
                notes.push("What you had chosen could not be read from the memory card, so the hub is back to its first day. Choose what to share and a new password again, or restore a backup.".into());
                initial(&catalog)
            }
            Err(e) => {
                eprintln!("saved hub settings could not be read: {e}");
                notes.push("Saved hub settings could not be read. Make the memory card readable and restart the hub. Settings have not been replaced.".into());
                Saved::default()
            }
        };
        // A later version may have written what this one doesn't know.
        saved.locale = saved.locale.take().map(Locale::checked);
        let supplies = match keep::load_json(&places.state.join(SUPPLIES)) {
            Ok(Found::Newest(list)) => list,
            Ok(Found::Nothing) => Supplies::default(),
            Ok(Found::Older(list)) => {
                notes.push("Your last change to the supplies was damaged on the memory card, so the hub went back to the list before it.".into());
                list
            }
            Ok(Found::Damaged) | Err(_) => {
                notes.push(
                    "Your list of supplies could not be read from the memory card. A backup still has it.".into(),
                );
                Supplies::default()
            }
        };
        notes.extend(vault_trouble(&places).map(String::from));
        // The settings backup is not a sharing authority. A current-only
        // private record bounds any old settings, even after a failed save.
        // A verified preceding shelf is also evidence for legacy recovery,
        // but is never evidence of a new choice.
        if !state_unreadable {
            let before = saved.selection.clone();
            let published = || store.current().ok().map(|s| s.manifest.items.into_iter().map(|i| i.item.key).collect::<Selection>()).unwrap_or_default();
            if was_uncertain {
                // Neither private write recorded the lost choice. Even an
                // intact current shelf may still contain an unavailable item
                // which has since returned. All older choices await review.
                saved.pending_selection.append(&mut saved.selection);
                if let Ok(Some(guard)) = authority {
                    saved.pending_selection.extend(guard.selection);
                    saved.pending_selection.extend(guard.pending);
                }
            } else {
                match authority {
                    Ok(Some(guard)) => {
                        // A newest settings copy and the current guard that
                        // agree can prove an explicit restore, even when the
                        // preceding guest shelf has different keys.
                        let agreed = saved.selection_guarded && saved.selection == guard.selection && saved.pending_selection == guard.pending;
                        saved.selection.retain(|key| guard.selection.contains(key));
                        saved.pending_selection.extend(guard.pending);
                        if rolled_back || was_restricted && !agreed {
                            let current = published();
                            saved.selection.retain(|key| current.contains(key));
                        }
                    }
                    // Only a genuine first start has no settings or shelf
                    // history. A pre-authority card may have an intact but
                    // stale settings file after its earlier shelf switched.
                    Ok(None) if !saved.selection_guarded && never_saved && !was_restricted && no_selection_history(&places) => (),
                    Ok(None) if !saved.selection_guarded && !was_restricted => {
                        let current = published();
                        saved.selection.retain(|key| current.contains(key));
                    }
                    Ok(None) | Err(_) => saved.pending_selection.append(&mut saved.selection),
                }
            }
            saved.selection_guarded = true;
            // Files can leave the library while the hub is off.
            saved.retain_available(&catalog);
            let visible: Selection = shelf::Shelf::best(&places.share).manifest.items.into_iter().map(|i| i.item.key).collect();
            if was_uncertain || rolled_back || before != saved.selection || visible.difference(&saved.selection).next().is_some() {
                if let Err(e) = shelf::restrict_state_reads(&places.share) {
                    eprintln!("guest sharing restriction could not be recorded: {e}");
                    notes.push("The guest sharing restriction could not be recorded. Check what guests can see.".into());
                }
                notes.push("Some guest sharing choices could not be confirmed. Check what is shared; choose any missing items again.".into());
            }
        }
        let inner = Inner {
            sessions: saved.sessions(),
            saved,
            clock: Clock::Unchecked,
            power: Power::default(),
            mode: Mode::default(),
            crowded: false,
            radios: vec![],
            limiter: Limiter::new(5, 20, Duration::from_secs(60)),
            notes,
            offset: jiff::Timestamp::now().as_second(),
        };
        let library =
            Library { catalog, site, text: places.text.clone(), index: OnceLock::new(), maps: Arc::default() };
        let check = Checker::open(library_folders(&folders, &places), places.extras.clone(), &places.state);
        let own = folders.own.clone().map(Own::new);
        if !state_unreadable {
            own.iter().for_each(Own::tidy);
        }
        Hub {
            texts,
            library: RwLock::new(Arc::new(library)),
            own: own.map(Mutex::new),
            folders,
            incident: incident_module::Gate::open(&places.state),
            inventory: supply_module::Gate::open(&places.state),
            places,
            line,
            store,
            supplies: Mutex::new(supplies),
            check,
            publishing: Mutex::new(()),
            inner: Mutex::new(inner),
            state_unreadable,
            password_check: tokio::sync::Semaphore::new(1),
            started: Instant::now(),
        }
    }

    /// The words and guides, as the owner wants them now.
    pub fn site(&self) -> Arc<Site> {
        self.texts.now()
    }

    /// Whether nobody has said yet where this hub is.
    pub fn is_new_here(&self) -> bool {
        self.site().content.region.usual.is_none() && self.lock().saved.locale.is_none()
    }

    /// Reads the library once a month, beginning some time after the start,
    /// and at once when the owner asks for it. Never comes back.
    pub fn watch_the_library(&self, start: Option<Duration>) {
        const PAUSE: Duration = Duration::from_secs(600);
        // Without a start it only happens when it is asked for.
        let mut wait = start.unwrap_or(Duration::MAX);
        loop {
            let asked = self.check.rest(wait.min(Duration::from_secs(86_400 * 365)));
            wait = start.map_or(Duration::MAX, |_| PAUSE);
            self.look_at_the_library(asked);
        }
    }

    /// By itself the hub takes its time, and leaves it when the power is low.
    pub fn look_at_the_library(&self, asked: bool) -> Vec<String> {
        let rest = || match asked || self.check.wanted() {
            true => Some(0.3),
            false => {
                let power = self.lock().power;
                (!power.saving && !power.low).then_some(2.0)
            }
        };
        let named = self.check.round(crate::pi::now, rest);
        // The vault is read at every start, and now that the hub is at it.
        if let Some(words) = vault_trouble(&self.places) {
            let mut inner = self.lock();
            if !inner.notes.iter().any(|n| n == words) {
                inner.notes.push(words.into());
            }
        }
        named
    }

    /// The hub is short of power, so whatever can wait has to.
    #[cfg(test)]
    pub fn saving(&self) -> bool {
        self.lock().power.saving
    }

    /// Music and videos have to wait for more power.
    pub fn quiet(&self) -> bool {
        self.lock().power.quiet
    }

    pub fn supplies(&self) -> Supplies {
        self.supplies.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Changes the list of supplies. It only counts once it is saved.
    pub fn change_supplies<E>(&self, change: impl FnOnce(&mut Supplies) -> Result<(), E>) -> io::Result<Result<(), E>> {
        self.require_readable_state()?;
        let mut list = self.supplies.lock().unwrap_or_else(|e| e.into_inner());
        let mut next = list.clone();
        if let Err(why) = change(&mut next) {
            return Ok(Err(why));
        }
        keep::save_json(&self.places.state.join(SUPPLIES), &next, true)?;
        *list = next;
        Ok(Ok(()))
    }

    pub fn library(&self) -> Arc<Library> {
        Arc::clone(&self.library.read().unwrap_or_else(|e| e.into_inner()))
    }

    /// Looks through the folders again, after a file has come or gone.
    fn look_again(&self) -> io::Result<()> {
        self.require_readable_state()?;
        let _one = self.publishing.lock();
        let site = self.site();
        let catalog = Catalog::scan(&site.content, &self.folders)?;
        let old = self.library();
        let new = Arc::new(
            Library { catalog, site, text: old.text.clone(), index: OnceLock::new(), maps: Arc::clone(&old.maps) },
        );
        *self.library.write().unwrap_or_else(|e| e.into_inner()) = Arc::clone(&new);
        let selection = {
            let mut inner = self.lock();
            inner.saved.retain_available(&new.catalog);
            if inner.saved.pending_selection.is_empty() {
                return Ok(());
            }
            // Restrict guests before touching any fallback. A damaged earlier
            // pointer must not leave a hard-linked lost item readable.
            let restricted = self.restrict_pending_reads();
            if !restricted {
                inner.notes.push("The guest sharing restriction could not be recorded. Check what guests can see.".into());
            }
            // The current or fallback shelf may still hold hard links to lost
            // files. Withdraw those references before attempting a new shelf.
            // Try to persist pending intent first, but withdraw regardless if
            // the state write fails. Retry both on each later rescan.
            let authority = SelectionAuthority::record(&self.places, &inner.saved.selection, &inner.saved.pending_selection);
            let saved = self.save(&inner);
            self.recorded_pending(restricted, &authority, &saved);
            let withdrawn = self.store.withdraw_pending(&inner.saved.selection, &inner.saved.pending_selection);
            if withdrawn.is_err() {
                inner.notes.push("Could not withdraw the old guest shelf. Check what guests can see.".into());
            }
            withdrawn?;
            authority?;
            saved?;
            inner.saved.selection.clone()
        };
        // A previous publication may have failed after the choices were saved.
        // Compare against the actual shelf, not just the changed saved selection.
        if !self.store.current().is_ok_and(|s| {
            s.manifest.items.iter().map(|i| i.item.key.clone()).collect::<Selection>() == selection
        }) {
            self.store.publish(&new.catalog, &selection, Some(&self.places.text))?;
        }
        self.allow_guest_reads()
    }

    /// The owner's own files, or nothing if this hub has no place for them.
    pub fn own(&self) -> Option<MutexGuard<'_, Own>> {
        self.own.as_ref().map(|own| own.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Bytes that are free for the owner's own files.
    pub fn room(&self) -> u64 {
        let folder = self.folders.own.as_deref().filter(|f| f.is_dir()).unwrap_or(&self.places.state);
        rustix::fs::statvfs(folder).map_or(0, |s| s.f_bavail * s.f_frsize)
    }

    /// Begins to take a file, or goes on with one.
    pub fn begin_own(
        &self,
        name: &str,
        size: u64,
        title: &str,
        language: &str,
        expected: Option<[u8; 32]>,
    ) -> Result<own::Coming, own::Refused> {
        self.require_readable_state().map_err(|_| own::Refused::Save)?;
        let taken = |name: &str| self.has_file(name);
        let about = |name: &str| own::About::new(title, language, name, jiff::Timestamp::now().as_second());
        let own = self.own().ok_or(own::Refused::Save)?;
        own.begin_checked(name, size, about, self.room(), taken, expected)
    }

    /// Whether the library has a file with this name, or one that would get the
    /// same address.
    pub fn has_file(&self, name: &str) -> bool {
        let (library, key) = (self.library(), own::key(name).unwrap_or_default());
        library.catalog.get(&key).is_some() || library.catalog.iter().any(|i| i.file == name)
    }

    /// Changes something about the owner's own files, and then looks again.
    pub fn change_own<T>(&self, change: impl FnOnce(&Own) -> Result<T, own::Refused>) -> Result<T, own::Refused> {
        self.require_readable_state().map_err(|_| own::Refused::Save)?;
        let done = change(&*self.own().ok_or(own::Refused::Save)?)?;
        self.look_again().map_err(|_| own::Refused::Save)?;
        Ok(done)
    }

    /// Another title or language for a file, for guests too.
    pub fn describe_own(&self, name: &str, about: own::About) -> Result<(), own::Refused> {
        self.change_own(|own| own.describe(name, about))?;
        let selection = self.lock().saved.selection.clone();
        match own::key(name) {
            Some(key) if selection.contains(&key) => self.publish(selection).map_err(|_| own::Refused::Save),
            _ => Ok(()),
        }
    }

    /// Takes a file out of the library. Guests lose it first.
    pub fn remove_own(&self, name: &str) -> Result<(), own::Refused> {
        self.require_readable_state().map_err(|_| own::Refused::Save)?;
        let key = own::key(name).ok_or(own::Refused::Unknown)?;
        let mut selection = self.lock().saved.selection.clone();
        if selection.remove(&key) {
            self.publish(selection).map_err(|_| own::Refused::Save)?;
        }
        self.store.forget(&key);
        self.change_own(|own| own.remove(name))
    }

    /// Makes sure that guests see what was chosen, even if the shelf was
    /// damaged. Reading a large library for the first time takes a while, so
    /// the dashboard doesn't wait for this.
    pub fn state_unreadable(&self) -> bool {
        self.state_unreadable
    }

    fn require_readable_state(&self) -> io::Result<()> {
        if self.state_unreadable {
            return Err(io::Error::other("saved hub settings could not be read"));
        }
        Ok(())
    }

    pub fn prepare(&self) {
        if self.state_unreadable {
            return;
        }
        let _one = self.publishing.lock();
        let (selection, pending) = {
            let inner = self.lock();
            (inner.saved.selection.clone(), inner.saved.pending_selection.clone())
        };
        // Keep pending intent and restrict old references even if a private
        // write fails. The successful build records authority before switch.
        let authority = if pending.is_empty() { Ok(()) } else {
            let restricted = self.restrict_pending_reads();
            if !restricted {
                self.lock().notes.push("The guest sharing restriction could not be recorded. Check what guests can see.".into());
            }
            let guard = SelectionAuthority::record(&self.places, &selection, &pending);
            let saved = self.save(&self.lock());
            if let Err(e) = &saved { eprintln!("could not save pending choices: {e}"); }
            self.recorded_pending(restricted, &guard, &saved);
            guard
        };
        let ready = self.store.withdraw_pending(&selection, &pending).and(authority).and_then(|_| {
            self.store.publish_with(&self.library().catalog, &selection, Some(&self.places.text),
                || SelectionAuthority::record(&self.places, &selection, &pending))
        });
        if let Err(e) = &ready {
            eprintln!("could not make the guest shelf: {e}");
            let note = if pending.is_empty() {
                "The guides for guests could not be prepared, so guests see the ones from before. The memory card may be full or worn out."
            } else {
                "The guest shelf could not be prepared after a file was lost. Check what guests can see. The memory card may be full or worn out."
            };
            self.lock().notes.push(note.into());
        }
        let saved = self.save(&self.lock());
        if let Err(e) = &saved {
            eprintln!("could not save: {e}");
        }
        if ready.is_ok() && saved.is_ok() && let Err(e) = self.allow_guest_reads() {
            eprintln!("guest read-only restriction could not be cleared: {e}");
        }
    }

    /// Mark uncertainty before either private write: a cut or failed card
    /// must not turn old settings and an unwithdrawn shelf into new authority.
    fn restrict_pending_reads(&self) -> bool {
        let uncertain = shelf::restrict_selection_reads(&self.places.share);
        let restricted = shelf::restrict_state_reads(&self.places.share);
        if let Err(e) = &uncertain { eprintln!("guest selection uncertainty could not be recorded: {e}"); }
        if let Err(e) = &restricted { eprintln!("guest sharing restriction could not be recorded: {e}"); }
        uncertain.is_ok() && restricted.is_ok()
    }

    fn recorded_pending(&self, restricted: bool, authority: &io::Result<()>, saved: &io::Result<()>) {
        // At least one durable private record now bounds lost intent. Keep
        // ordinary guest reads restricted until the old shelf is withdrawn
        // and a verified current shelf is ready.
        if restricted && (authority.is_ok() || saved.is_ok()) {
            if let Err(e) = shelf::allow_selection_reads(&self.places.share) {
                eprintln!("guest selection uncertainty could not be cleared: {e}");
            }
        }
    }

    fn allow_guest_reads(&self) -> io::Result<()> {
        if shelf::state_reads_restricted(&self.places.share) {
            shelf::allow_state_reads(&self.places.share)?;
            shelf::allow_selection_reads(&self.places.share)?;
        }
        Ok(())
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        // A fault may have left a change half done. The safe way back is to
        // start again from what is saved.
        self.inner.lock().unwrap_or_else(|_| {
            eprintln!("a change stopped halfway, so the dashboard starts again");
            std::process::exit(70)
        })
    }

    /// Saves the state, and tells the guest side what it should know.
    pub fn save(&self, inner: &Inner) -> io::Result<()> {
        self.require_readable_state()?;
        keep::save_json(&self.places.state.join("hub.json"), &inner.saved, true)?;
        self.save_guest_settings(inner)
    }

    fn save_guest_settings(&self, inner: &Inner) -> io::Result<()> {
        let saved = &inner.saved;
        // What stays private doesn't even get to the part for guests.
        let home = !inner.mode.hides_home();
        let posted = Posted {
            clock: inner.clock,
            board: saved.board.clone(),
            mode: inner.mode,
            power: inner.power,
            crowded: inner.crowded,
            start: saved.start.clone().filter(|_| home && saved.start_for_guests),
            radios: if home { inner.radios.clone() } else { vec![] },
        };
        keep::save_json(&self.places.share.join("notices.json"), &posted, false)?;
        // Every part takes new texts when this file changes, so it only does
        // when there is something new in it.
        let file = self.places.share.join(LOCALE);
        if saved.locale == Texts::chosen(&file) {
            return Ok(());
        }
        keep::save_json(&file, &saved.locale, false)
    }

    /// Compare the form with the current shelf before saving any answers.
    /// Keep the lock through publication so another choice cannot slip in.
    /// As before, a failed map publication leaves the other settings saved.
    pub fn save_setup(
        &self,
        current: impl FnOnce(&Selection) -> bool,
        chosen: Selection,
        change: impl FnOnce(&mut Saved),
    ) -> Result<bool, &'static str> {
        let _one = self.publishing.lock();
        let before = self.lock().saved.selection.clone();
        if !current(&before) {
            return Err("changed");
        }
        self.change_access(change).ok_or("save")?;
        let mut selection = before.clone();
        for map in self.library().catalog.iter().filter(|i| i.kind == Kind::Map) {
            if chosen.contains(&map.key) {
                selection.insert(map.key.clone());
            } else {
                selection.remove(&map.key);
            }
        }
        if selection == before {
            return Ok(true);
        }
        Ok(self.publish_locked(selection).inspect_err(|e| eprintln!("could not share: {e}")).is_ok())
    }

    /// Makes a new guest shelf. Guests keep the old one if anything fails.
    pub fn publish(&self, selection: Selection) -> io::Result<()> {
        self.require_readable_state()?;
        let _one = self.publishing.lock();
        self.publish_locked(selection)
    }

    /// A rescan can replace the catalog and move choices to pending review.
    /// Take the form's complete snapshot on one side of that change.
    pub fn share_snapshot(&self) -> (Arc<Library>, Arc<Site>, Selection, Selection) {
        let _one = self.publishing.lock();
        let library = self.library();
        let site = self.site();
        let inner = self.lock();
        (library, site, inner.saved.selection.clone(), inner.saved.pending_selection.clone())
    }

    /// Check the Share form after its worker acquires the same lock as setup.
    /// A stale form must leave both the saved choices and the shelf alone.
    pub fn publish_if_current(&self, selection: Selection, current: impl FnOnce(&Selection) -> bool) -> io::Result<bool> {
        self.require_readable_state()?;
        let _one = self.publishing.lock();
        let library = self.library();
        if !current(&self.lock().saved.selection)
            || selection.iter().any(|key| key.starts_with("app-") && library.catalog.get(key).is_none())
        {
            return Ok(false);
        }
        self.publish_locked(selection)?;
        Ok(true)
    }

    /// The caller holds the publication lock through the change of shelf.
    fn publish_locked(&self, selection: Selection) -> io::Result<()> {
        let (active, pending) = {
            let inner = self.lock();
            (inner.saved.selection.clone(), inner.saved.pending_selection.clone())
        };
        if let Err(e) = self.store.withdraw_pending(&active, &pending) {
            if let Err(mark) = shelf::restrict_state_reads(&self.places.share) {
                eprintln!("guest sharing restriction could not be recorded: {mark}");
            }
            return Err(e);
        }
        let mut next_pending = pending;
        for key in &selection {
            next_pending.remove(app_family(key));
        }
        self.store.publish_with(&self.library().catalog, &selection, Some(&self.places.text),
            || SelectionAuthority::record(&self.places, &selection, &next_pending))?;
        let mut inner = self.lock();
        // Only a successful explicit publication removes pending intent.
        inner.saved.pending_selection = next_pending;
        inner.saved.selection = selection;
        inner.saved.selection_guarded = true;
        self.save(&inner)?;
        drop(inner);
        self.allow_guest_reads()
    }

    pub fn post(&self, draft: Draft) -> Result<(), Vec<Problem>> {
        let mut inner = self.lock();
        let clock = inner.clock;
        inner.saved.board.post(draft, jiff::Timestamp::now(), clock)?;
        self.keep(&inner);
        Ok(())
    }

    pub fn remove_notice(&self, id: &str) {
        let mut inner = self.lock();
        if inner.saved.board.remove(id) {
            self.keep(&inner);
        }
    }

    /// Everything the owner would miss, for a backup.
    pub fn pack(&self) -> Option<Parts> {
        self.require_readable_state().ok()?;
        let Answer::Keepsake(device) = self.line.ask(Ask::Keepsake) else { return None };
        let about = serde_json::json!({ "made": jiff::Timestamp::now(), "version": env!("CARGO_PKG_VERSION") });
        let mut parts = Parts::new();
        parts.insert("about.json".into(), serde_json::to_vec(&about).ok()?);
        parts.insert("device.json".into(), serde_json::to_vec(&device).ok()?);
        parts.insert("hub.json".into(), serde_json::to_vec(&self.lock().saved).ok()?);
        for name in BESIDES {
            if let Some(bytes) = keep::load(&self.places.state.join(name)).ok()?.into_option() {
                parts.insert(name.into(), bytes);
            }
        }
        Some(parts)
    }

    /// Puts a backup back. Everything is checked before anything is replaced,
    /// and it counts from the next start on.
    pub fn unpack(&self, parts: Parts) -> Result<(), &'static str> {
        self.require_readable_state().map_err(|_| "save")?;
        let _one = self.publishing.lock();
        fn part<T: serde::de::DeserializeOwned>(parts: &Parts, name: &str) -> Result<T, &'static str> {
            parts.get(name).and_then(|b| serde_json::from_slice(b).ok()).ok_or("not-a-backup")
        }
        let kept: Keepsake = part(&parts, "device.json")?;
        let mut saved: Saved = part(&parts, "hub.json")?;
        if parts.get("certificates.json").is_some_and(|b| !tls::usable(b))
            || parts.get(VAULT).is_some_and(|b| vault::check(b).is_err())
            || parts.get(NOTEBOOK).is_some_and(|b| notebook::check(b).is_err())
        {
            return Err("not-a-backup");
        }
        // Backups from before there was a list don't have it.
        let supplies = parts.contains_key(SUPPLIES).then(|| part::<Supplies>(&parts, SUPPLIES)).transpose()?;
        let library = self.library();
        saved.retain_available(&library.catalog);
        saved.locale = saved.locale.take().map(Locale::checked);
        for name in BESIDES {
            if let Some(bytes) = parts.get(name) {
                keep::save(&self.places.state.join(name), bytes, true).map_err(|_| "save")?;
            }
        }
        if let Some(list) = supplies {
            *self.supplies.lock().unwrap_or_else(|e| e.into_inner()) = list;
        }
        if let Answer::No { why } = self.line.ask(Ask::TakeBack { kept }) {
            eprintln!("the device part did not take the backup: {}", why.code());
            return Err(if why == No::Silent { "silent" } else { "save" });
        }
        let mut inner = self.lock();
        // The codes on paper are the ones that were made last, and a code that
        // was used stays used.
        if inner.saved.recovery.made >= saved.recovery.made {
            saved.recovery = inner.saved.recovery.clone();
        }
        saved.selection_guarded = true;
        SelectionAuthority::record(&self.places, &saved.selection, &saved.pending_selection).map_err(|_| "save")?;
        // The backup is an explicit new choice, not an older settings fallback.
        // Commit its private state before replacing the live owner settings.
        keep::save_json(&self.places.state.join("hub.json"), &saved, true).map_err(|_| "save")?;
        inner.saved = saved;
        self.save_guest_settings(&inner).map_err(|_| "save")?;
        // A successfully committed explicit restore supersedes older unknown
        // lost-file intent, but keep guests restricted until its new shelf is
        // verified at the next start. Never clear uncertainty on a partial save.
        if shelf::selection_reads_uncertain(&self.places.share) {
            shelf::restrict_state_reads(&self.places.share).map_err(|_| "save")?;
            shelf::allow_selection_reads(&self.places.share).map_err(|_| "save")?;
        }
        inner.sessions.end_all();
        Ok(())
    }

    /// Changes something about the way in. It only counts once it is saved.
    pub fn change_access<T>(&self, change: impl FnOnce(&mut Saved) -> T) -> Option<T> {
        let mut inner = self.lock();
        let before = inner.saved.clone();
        let done = change(&mut inner.saved);
        if let Err(e) = self.save(&inner) {
            eprintln!("could not save: {e}");
            inner.saved = before;
            return None;
        }
        Some(done)
    }

    /// Minutes without use until a browser is signed out.
    pub fn set_idle(&self, minutes: u32) -> bool {
        let done = IDLE.contains(&minutes) && self.change_access(|saved| saved.idle = minutes).is_some();
        if done {
            self.lock().sessions.idle = Duration::from_secs(60 * u64::from(minutes));
        }
        done
    }

    /// Takes the time from the owner's phone, in seconds since 1970.
    pub fn set_clock(&self, seconds: i64) -> Result<(), No> {
        let answer = self.line.ask(Ask::SetClock { seconds });
        self.tick();
        match answer {
            Answer::No { why } => Err(why),
            _ => Ok(()),
        }
    }

    fn keep(&self, inner: &Inner) {
        if let Err(e) = self.save(inner) {
            eprintln!("could not save: {e}");
        }
    }

    /// Runs every few seconds. Notices whether the clock was set or checked,
    /// how the power is, which mode the hub is in, and whether the guest Wi-Fi
    /// is full.
    pub fn tick(&self) {
        let status = self.line.status();
        let power = status.as_ref().map(|s| {
            let quiet = s.modes.quiet(s.saving);
            Power { saving: s.saving, quiet, low: !health::lasts(&s.health) }
        });
        let mode = status.as_ref().map(|s| s.modes.now);
        let clock = status.as_ref().map(|s| s.clock);
        let crowd = status.and_then(|s| s.network.guest?.crowd);
        let mut inner = self.lock();
        let power = power.unwrap_or(inner.power);
        let mode = mode.unwrap_or(inner.mode);
        let crowded = crowd.is_some_and(|c| c.nearly_full(inner.crowded));
        let offset = jiff::Timestamp::now().as_second() - self.started.elapsed().as_secs() as i64;
        let moved = offset - inner.offset;
        let clock = clock.unwrap_or(inner.clock);
        let same = clock == inner.clock && power == inner.power && mode == inner.mode && crowded == inner.crowded;
        if moved.abs() <= 90 && same {
            return;
        }
        inner.power = power;
        inner.mode = mode;
        inner.crowded = crowded;
        let checked = clock.checked() && !inner.clock.checked();
        inner.clock = clock;
        if moved.abs() > 90 || checked {
            inner.offset = offset;
            inner.saved.board.clock_moved(jiff::SignedDuration::from_secs(moved));
        }
        self.keep(&inner);
    }

    /// Guests learn which radios answer people right now.
    pub fn answering(&self, radios: Vec<Asked>) {
        let mut inner = self.lock();
        if inner.radios != radios {
            inner.radios = radios;
            self.keep(&inner);
        }
    }

    pub fn set_start(&self, start: Option<Start>, for_guests: bool) {
        let mut inner = self.lock();
        inner.saved.start_for_guests = for_guests && start.is_some();
        inner.saved.start = start;
        self.keep(&inner);
    }
}
