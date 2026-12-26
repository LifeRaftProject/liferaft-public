//! Music, audiobooks and videos: who may play them at the same time, how fast
//! they go out, and what is on a drive plugged into USB.
//!
//! The hub only ever sends files as they are. It never converts one, because
//! that would take all of the Pi's strength and much of its power.

use axum::body::{Body, Bytes};
use axum::response::Response;
use hyper::body::{Body as HttpBody, Frame, SizeHint};
use liferaft_core::own::Media;
use std::collections::HashMap;
use std::io;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

/// Goes out at full speed, so that playing begins at once.
const FIRST: u64 = 6 << 20;
/// Bytes in a second after that. It is enough for a film in full HD, and it
/// leaves most of the Wi-Fi to the guides.
const PACE: u64 = 1_500_000;

/// Files on a drive that are listed. More would make the page too long.
const MOST_FILES: usize = 2000;
/// Folders in folders on a drive.
const DEEP: usize = 4;

/// Phones that play something now, with the number of connections of each.
#[derive(Default)]
struct Playing {
    audio: HashMap<IpAddr, usize>,
    video: HashMap<IpAddr, usize>,
}

/// The places for phones that play something at the same time.
#[derive(Clone)]
pub struct Seats {
    audio: usize,
    video: usize,
    playing: Arc<Mutex<Playing>>,
}

impl Seats {
    pub fn new(audio: usize, video: usize) -> Seats {
        Seats { audio, video, playing: Arc::default() }
    }

    /// A phone that plays already always gets another connection, because
    /// browsers open a new one for each jump.
    fn take(&self, ip: IpAddr, media: Media) -> Option<Seat> {
        let mut playing = self.playing.lock().unwrap_or_else(|e| e.into_inner());
        let (all, most) = match media {
            Media::Audio => (&mut playing.audio, self.audio),
            Media::Video => (&mut playing.video, self.video),
        };
        if !all.contains_key(&ip) && all.len() >= most {
            return None;
        }
        *all.entry(ip).or_default() += 1;
        Some(Seat { playing: Arc::clone(&self.playing), ip, media })
    }

    /// Lets a file go out at a steady pace, or gives nothing if too many
    /// phones play something already.
    pub fn play(&self, ip: IpAddr, media: Media, answer: impl FnOnce() -> Response) -> Option<Response> {
        let seat = self.take(ip, media)?;
        Some(answer().map(|body| {
            let sleep = Box::pin(tokio::time::sleep(Duration::ZERO));
            Body::new(Paced { body, _seat: seat, began: Instant::now(), sent: 0, sleep })
        }))
    }
}

struct Seat {
    playing: Arc<Mutex<Playing>>,
    ip: IpAddr,
    media: Media,
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut playing = self.playing.lock().unwrap_or_else(|e| e.into_inner());
        let all = match self.media {
            Media::Audio => &mut playing.audio,
            Media::Video => &mut playing.video,
        };
        if let Some(n) = all.get_mut(&self.ip) {
            *n -= 1;
            if *n == 0 {
                all.remove(&self.ip);
            }
        }
    }
}

/// When this many bytes may have gone out, counted from the beginning.
fn due(sent: u64) -> Duration {
    Duration::from_millis(sent.saturating_sub(FIRST).saturating_mul(1000) / PACE)
}

struct Paced {
    body: Body,
    _seat: Seat,
    began: Instant,
    sent: u64,
    sleep: Pin<Box<tokio::time::Sleep>>,
}

impl HttpBody for Paced {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        let at = self.began + due(self.sent);
        if at > Instant::now() {
            self.sleep.as_mut().reset(at.into());
            if self.sleep.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
        }
        let next = Pin::new(&mut self.body).poll_frame(cx);
        if let Poll::Ready(Some(Ok(frame))) = &next {
            self.sent += frame.data_ref().map_or(0, |d| d.len() as u64);
        }
        next
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

/// One file on the drive.
pub struct Track {
    /// Its place on the drive, with a slash between folders.
    pub at: String,
    pub name: String,
    pub media: Media,
    pub bytes: u64,
}

/// What a drive holds, by folder.
#[derive(Default)]
pub struct Drive {
    pub folders: Vec<(String, Vec<Track>)>,
    /// There is more than the page can show.
    pub more: bool,
}

/// Numbers count as numbers, so that "2" comes before "10".
fn order(name: &str) -> Vec<(u64, String)> {
    let mut out: Vec<(u64, String)> = vec![(0, String::new())];
    for c in name.to_lowercase().chars() {
        let digit = c.to_digit(10).map(u64::from);
        let last = out.len() - 1;
        match digit {
            Some(d) if out[last].1.is_empty() && last > 0 => out[last].0 = out[last].0.saturating_mul(10) + d,
            Some(d) => out.push((d, String::new())),
            None => out[last].1.push(c),
        }
    }
    out
}

/// Looks at the names on the drive. Nothing is opened, so it is quick.
pub fn look(drive: &Path) -> Drive {
    let (mut out, mut found) = (Drive::default(), 0);
    let mut waiting = vec![(PathBuf::new(), 0)];
    while let Some((folder, depth)) = waiting.pop() {
        let Ok(entries) = std::fs::read_dir(drive.join(&folder)) else { continue };
        let mut tracks = Vec::new();
        for entry in entries.flatten() {
            let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string()) else { continue };
            if name.starts_with(['.', '$']) {
                continue;
            }
            if kind.is_dir() && depth < DEEP && waiting.len() < MOST_FILES {
                waiting.push((folder.join(&name), depth + 1));
            }
            let Some(media) = Media::of(&name).filter(|_| kind.is_file()) else { continue };
            if found == MOST_FILES {
                out.more = true;
                break;
            }
            found += 1;
            let at = folder.join(&name).to_string_lossy().replace('\\', "/");
            let bytes = entry.metadata().map_or(0, |m| m.len());
            let plain = name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem).replace('_', " ");
            tracks.push(Track { at, name: plain, media, bytes });
        }
        if !tracks.is_empty() {
            tracks.sort_by_cached_key(|t| order(&t.name));
            out.folders.push((folder.to_string_lossy().replace('\\', "/"), tracks));
        }
    }
    out.folders.sort_by_cached_key(|(name, _)| order(name));
    out
}

/// The file at a place on the drive. An address can't lead out of the drive,
/// also not over a link on it.
pub fn find(drive: &Path, at: &str) -> io::Result<(PathBuf, Media, u64)> {
    let gone = || io::Error::from(io::ErrorKind::NotFound);
    let media = Media::of(at).ok_or_else(gone)?;
    if !Path::new(at).components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(gone());
    }
    let path = drive.join(at).canonicalize()?;
    let about = path.metadata()?;
    if !path.starts_with(drive.canonicalize()?) || !about.is_file() || about.len() == 0 {
        return Err(gone());
    }
    Ok((path, media, about.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_that_plays_keeps_its_place() {
        let seats = Seats::new(1, 2);
        let ip = |n: u8| IpAddr::from([192, 168, 50, n]);
        let one = seats.take(ip(1), Media::Video).unwrap();
        let again = seats.take(ip(1), Media::Video).unwrap();
        let _two = seats.take(ip(2), Media::Video).unwrap();
        assert!(seats.take(ip(3), Media::Video).is_none());
        assert!(seats.take(ip(3), Media::Audio).is_some(), "music has places of its own");
        drop(one);
        assert!(seats.take(ip(3), Media::Video).is_none(), "the first one still has a connection");
        drop(again);
        assert!(seats.take(ip(3), Media::Video).is_some());
    }

    #[test]
    fn the_pace_leaves_room_for_the_guides() {
        assert_eq!(due(FIRST), Duration::ZERO);
        assert_eq!(due(FIRST + 3 * PACE), Duration::from_secs(3));
    }

    #[test]
    fn only_media_on_the_drive_can_be_reached() {
        let dir = tempfile::tempdir().unwrap();
        let drive = dir.path().join("drive");
        std::fs::create_dir_all(drive.join("Audiobooks/A book")).unwrap();
        for name in ["10 End.mp3", "2 Middle.mp3", "1 Start.mp3", "cover.jpg", "._1 Start.mp3"] {
            std::fs::write(drive.join("Audiobooks/A book").join(name), "x").unwrap();
        }
        std::fs::write(drive.join("Film.mp4"), "xy").unwrap();
        std::fs::write(dir.path().join("secret.mp3"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("secret.mp3"), drive.join("link.mp3")).unwrap();

        let all = look(&drive);
        let names = |n: usize| all.folders[n].1.iter().map(|t| t.name.as_str()).collect::<Vec<_>>();
        assert_eq!((all.folders[0].0.as_str(), names(0)), ("", vec!["Film"]));
        assert_eq!((all.folders[1].0.as_str(), names(1)), ("Audiobooks/A book", vec!["1 Start", "2 Middle", "10 End"]));
        assert_eq!(find(&drive, &all.folders[1].1[2].at).unwrap().2, 1);
        for bad in
            ["../secret.mp3", "/etc/passwd", "link.mp3", "Audiobooks/A book/cover.jpg", "no.mp3", "Audiobooks", ""]
        {
            assert!(find(&drive, bad).is_err(), "{bad}");
        }
        assert!(look(&dir.path().join("none")).folders.is_empty());
    }
}
