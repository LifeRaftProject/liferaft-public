//! A fair share of the Wi-Fi for each guest's phone. Pages always go out at
//! once. Whoever takes a large file gets the first part at full speed and the
//! rest at a steady pace, so that the guides stay quick for everybody else.

use crate::web::Peer;
use axum::body::{Body, Bytes};
use axum::extract::Request;
use axum::http::header;
use axum::middleware::Next;
use axum::response::Response;
use hyper::body::{Body as HttpBody, Frame, SizeHint};
use std::collections::HashMap;
use std::net::IpAddr;
use std::pin::Pin;
use std::sync::{LazyLock, Mutex};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

/// Bytes at full speed for each phone. They come back while it rests.
const FIRST: f64 = 12.0 * 1024.0 * 1024.0;
/// Bytes in a second after that. It is enough for a film in full HD.
const MOST: f64 = 1_500_000.0;
/// What all phones with large files share. The Pi's own radio sends two to
/// four million bytes in a second, and pages need some of them.
const ALL: f64 = 3_000_000.0;
/// Nobody gets less than this, so that every file arrives in the end.
const LEAST: f64 = 150_000.0;
/// Smaller answers are never held up. Every page of a guide is one.
const SMALL: u64 = 512 << 10;

struct Phone {
    /// Large answers on their way.
    open: usize,
    /// Bytes that may still go out at full speed. Below zero it has to wait.
    left: f64,
    at: Instant,
}

/// The phones that took something large lately. They are forgotten as soon as
/// they have rested.
#[derive(Default)]
struct Phones(HashMap<IpAddr, Phone>);

impl Phones {
    fn pace(&self) -> f64 {
        let busy = self.0.values().filter(|p| p.open > 0).count().max(1);
        #[allow(clippy::cast_precision_loss)]
        (ALL / busy as f64).clamp(LEAST, MOST)
    }

    fn begin(&mut self, ip: IpAddr, now: Instant) {
        self.0.retain(|_, p| p.open > 0 || now.duration_since(p.at).as_secs_f64() * MOST + p.left < FIRST);
        self.0.entry(ip).or_insert(Phone { open: 0, left: FIRST, at: now }).open += 1;
    }

    fn end(&mut self, ip: IpAddr) {
        if let Some(phone) = self.0.get_mut(&ip) {
            phone.open = phone.open.saturating_sub(1);
        }
    }

    /// Counts what went out and says how long to wait before the next part.
    fn sent(&mut self, ip: IpAddr, bytes: usize, now: Instant) -> Duration {
        let pace = self.pace();
        let Some(phone) = self.0.get_mut(&ip) else { return Duration::ZERO };
        let rested = now.saturating_duration_since(phone.at).as_secs_f64() * pace;
        #[allow(clippy::cast_precision_loss)]
        let bytes = bytes as f64;
        phone.left = (phone.left + rested).min(FIRST) - bytes;
        phone.at = now;
        Duration::from_secs_f64((-phone.left / pace).max(0.0))
    }
}

static PHONES: LazyLock<Mutex<Phones>> = LazyLock::new(Mutex::default);

fn phones() -> std::sync::MutexGuard<'static, Phones> {
    PHONES.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Goes around both sites for guests.
pub async fn share(request: Request, next: Next) -> Response {
    let peer = request.extensions().get::<Peer>().map(|p| p.0);
    let answer = next.run(request).await;
    let length = answer.headers().get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()?.parse::<u64>().ok());
    let length = length.or(answer.body().size_hint().exact());
    let Some(ip) = peer.filter(|_| length.is_none_or(|n| n > SMALL)) else { return answer };
    phones().begin(ip, Instant::now());
    answer.map(|body| Body::new(Shared { body, ip, wait: None }))
}

struct Shared {
    body: Body,
    ip: IpAddr,
    wait: Option<Pin<Box<tokio::time::Sleep>>>,
}

impl Drop for Shared {
    fn drop(&mut self) {
        phones().end(self.ip);
    }
}

impl HttpBody for Shared {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        if let Some(wait) = &mut self.wait {
            if wait.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
            self.wait = None;
        }
        let next = Pin::new(&mut self.body).poll_frame(cx);
        if let Poll::Ready(Some(Ok(frame))) = &next
            && let Some(data) = frame.data_ref()
        {
            let wait = phones().sent(self.ip, data.len(), Instant::now());
            self.wait = (!wait.is_zero()).then(|| Box::pin(tokio::time::sleep(wait)));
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

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(n: u8) -> IpAddr {
        IpAddr::from([192, 168, 50, n])
    }

    /// Takes a file in parts of 64 KB, the way they go out, and says how long
    /// that took.
    fn take(phones: &mut Phones, who: IpAddr, bytes: usize, mut now: Instant) -> Instant {
        for _ in 0..bytes / 65536 {
            now += phones.sent(who, 65536, now);
        }
        now
    }

    #[test]
    fn one_phone_gets_a_quick_start_and_then_its_pace() {
        let (mut phones, now) = (Phones::default(), Instant::now());
        phones.begin(ip(1), now);
        assert_eq!(take(&mut phones, ip(1), 12 << 20, now), now, "the first part goes out at once");
        let end = take(&mut phones, ip(1), 15 << 20, now);
        let seconds = end.duration_since(now).as_secs_f64();
        assert!((10.0..11.0).contains(&seconds), "{seconds}");
        // A second connection of the same phone brings no more.
        phones.begin(ip(1), end);
        let more = take(&mut phones, ip(1), 15 << 20, end).duration_since(end).as_secs_f64();
        assert!((10.0..11.0).contains(&more), "{more}");
    }

    #[test]
    fn many_phones_share_and_nobody_is_left_out() {
        let (mut phones, now) = (Phones::default(), Instant::now());
        for n in 1..=4 {
            phones.begin(ip(n), now);
        }
        assert!((phones.pace() - ALL / 4.0).abs() < 1.0);
        for n in 5..=100 {
            phones.begin(ip(n), now);
        }
        assert!((phones.pace() - LEAST).abs() < 1.0);
        for n in 3..=100 {
            phones.end(ip(n));
        }
        assert!((phones.pace() - MOST).abs() < 1.0);
    }

    #[test]
    fn a_phone_that_rested_is_forgotten() {
        let (mut phones, now) = (Phones::default(), Instant::now());
        phones.begin(ip(1), now);
        take(&mut phones, ip(1), 12 << 20, now);
        phones.end(ip(1));
        phones.begin(ip(2), now + Duration::from_secs(4));
        assert!(phones.0.contains_key(&ip(1)), "it can't start afresh by asking again");
        phones.begin(ip(3), now + Duration::from_secs(9));
        assert!(!phones.0.contains_key(&ip(1)));
        assert_eq!(phones.0.len(), 2);
    }

    /// Pages and small files don't go through any of this.
    #[tokio::test]
    async fn only_large_answers_count() {
        use tower::ServiceExt;
        let size = async |axum::extract::Path(n): axum::extract::Path<usize>| vec![0u8; n];
        let app = axum::Router::new().route("/{n}", axum::routing::get(size)).layer(axum::middleware::from_fn(share));
        let who = IpAddr::from([192, 168, 50, 240]);
        let ask = async |n: usize| {
            let mut request = Request::get(format!("/{n}")).body(Body::empty()).unwrap();
            request.extensions_mut().insert(Peer(who));
            app.clone().oneshot(request).await.unwrap()
        };
        let page = ask(400_000).await;
        assert!(!phones().0.contains_key(&who));
        drop(page);
        let file = ask(2_000_000).await;
        assert_eq!(phones().0[&who].open, 1);
        let bytes = axum::body::to_bytes(file.into_body(), usize::MAX).await.unwrap();
        assert_eq!(bytes.len(), 2_000_000);
        assert_eq!(phones().0[&who].open, 0, "the phone has its file");
    }
}
