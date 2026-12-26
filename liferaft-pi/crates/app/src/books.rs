//! Wikipedia and other large archives, through the Kiwix reader.
//!
//! The reader is a separate program that takes a lot of memory. It is started
//! when somebody opens a book and stopped when nobody has read for a while.
//! Guests never talk to it directly. Books get a port of their own, so that a
//! page inside an archive can't look at anything on the main site.

use crate::guest::Posted;
use crate::web::{self, Side, Texts};
use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::Response;
use liferaft_core::catalog::Kind;
use liferaft_core::lang::Lang;
use liferaft_core::shelf::Shelf;
use minijinja::context;
use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::Mutex;

/// The reader rests after this long, and sooner when the hub saves power.
const QUIET: Duration = Duration::from_secs(10 * 60);
const QUIET_SAVING: Duration = Duration::from_secs(2 * 60);

/// How long somebody looks at an empty screen before a page says that the
/// books are being opened.
const PATIENCE: Duration = Duration::from_secs(4);
/// Pictures and the like can't say anything, so they wait.
const LONG_PATIENCE: Duration = Duration::from_secs(60);
/// Several archives of some gigabytes can take a while on a busy memory card.
/// After this long, something is wrong.
const LONGEST: Duration = Duration::from_secs(180);

/// Only this device can reach it. Kiwix accepts this one but not 127.0.0.1.
const HERE: &str = "::1";

pub struct Books {
    texts: Texts,
    program: PathBuf,
    /// Where the reader listens, on this device only.
    port: u16,
    share: PathBuf,
    patience: Duration,
    running: Mutex<Option<Running>>,
}

struct Running {
    child: tokio::process::Child,
    files: Vec<PathBuf>,
    since: Instant,
    /// It has opened them all, and answers.
    open: bool,
    used: Instant,
}

impl Books {
    pub fn new(texts: Texts, program: PathBuf, port: u16, share: PathBuf) -> Books {
        Books { texts, program, port, share, patience: PATIENCE, running: Mutex::default() }
    }

    fn archives(&self) -> Vec<PathBuf> {
        let shelf = Shelf::best(&self.share);
        shelf.manifest.items.iter().filter(|i| i.item.kind == Kind::Archive).map(|i| shelf.path(i)).collect()
    }

    /// Makes sure the reader runs with exactly the archives guests may read.
    /// `false` if it is still opening them.
    async fn ready(&self, patience: Duration) -> io::Result<bool> {
        let files = self.archives();
        if files.is_empty() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "no archive is shared"));
        }
        let asked = Instant::now();
        loop {
            if self.look(&files).await? {
                return Ok(true);
            }
            if asked.elapsed() >= patience {
                return Ok(false);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// Whether the reader answers. Starts it if it doesn't run.
    async fn look(&self, files: &[PathBuf]) -> io::Result<bool> {
        let mut running = self.running.lock().await;
        if let Some(r) = running.as_mut().filter(|r| r.files == files) {
            match r.child.try_wait()? {
                None => {
                    r.used = Instant::now();
                    r.open = r.open || TcpStream::connect((HERE, self.port)).await.is_ok();
                    if !r.open && r.since.elapsed() > LONGEST {
                        *running = None;
                        return Err(io::Error::new(io::ErrorKind::TimedOut, "the book reader did not answer"));
                    }
                    return Ok(r.open);
                }
                Some(end) if !r.open => {
                    *running = None;
                    return Err(io::Error::other(format!("the book reader stopped at once ({end})")));
                }
                Some(end) => eprintln!("the book reader stopped ({end}) and starts again"),
            }
        }
        // Dropping the old one stops it.
        if let Some(mut old) = running.take() {
            let _ = old.child.kill().await;
        }
        let child = tokio::process::Command::new(&self.program)
            .args(["--threads=2", "--blockexternal", "--nolibrarybutton", "--skipInvalid"])
            .arg(format!("--address={HERE}"))
            .arg(format!("--port={}", self.port))
            .arg(format!("--attachToProcess={}", std::process::id()))
            .args(files)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let now = Instant::now();
        *running = Some(Running { child, files: files.to_vec(), since: now, open: false, used: now });
        Ok(false)
    }

    /// Stops the reader once it has been quiet for a while. Also when the
    /// owner has taken a file away that it still holds, because the card only
    /// gets the room back after that. Runs forever.
    pub async fn rest(self: Arc<Self>) {
        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            let mut running = self.running.lock().await;
            let Some(r) = running.as_ref() else { continue };
            let quiet = if Posted::read(&self.share).power.saving { QUIET_SAVING } else { QUIET };
            if (r.used.elapsed() > quiet || r.files != self.archives())
                && let Some(mut r) = running.take()
            {
                let _ = r.child.kill().await;
            }
        }
    }

    /// Passes a request on. `None` if the reader is still opening the books.
    async fn forward(
        &self,
        mut request: Request,
        patience: Duration,
    ) -> Result<Option<Response>, Box<dyn std::error::Error + Send + Sync>> {
        if !self.ready(patience).await? {
            return Ok(None);
        }
        let socket = TcpStream::connect((HERE, self.port)).await?;
        let (mut send, connection) =
            hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(socket)).await?;
        tokio::spawn(connection);
        let path = request.uri().path_and_query().map_or("/", |p| p.as_str()).to_string();
        *request.uri_mut() = path.parse()?;
        for name in [header::CONNECTION, header::UPGRADE, header::COOKIE, header::AUTHORIZATION] {
            request.headers_mut().remove(name);
        }
        let mut reply = send.send_request(request).await?.map(Body::new);
        let h = reply.headers_mut();
        h.remove(header::CONNECTION);
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
            ),
        );
        h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
        Ok(Some(reply))
    }

    /// Says that the books are being opened, or that something is wrong with
    /// them. The page asks again by itself.
    fn wait_page(&self, lang: Lang, opening: bool, home: &str) -> Response {
        let site = self.texts.now();
        let t = site.words(lang);
        let page =
            site.render("books_wait.html", context! { lang => lang.code(), t, opening, home }).unwrap_or_else(|why| {
                eprintln!("a page could not be made: {why}");
                site.word(lang, if opening { "books_opening" } else { "books_stuck" }).into()
            });
        let mut r = web::html(StatusCode::SERVICE_UNAVAILABLE, page);
        let h = r.headers_mut();
        h.insert(header::RETRY_AFTER, HeaderValue::from_static("3"));
        // Nothing in it is from anybody else.
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
            ),
        );
        r
    }
}

/// The language of somebody who looks at a page. `None` for pictures and the
/// like.
fn looks_at_it(headers: &HeaderMap, usual: Lang) -> Option<Lang> {
    let said = |name| headers.get(name).and_then(|h: &HeaderValue| h.to_str().ok()).unwrap_or("");
    said(header::ACCEPT).contains("text/html").then(|| Lang::negotiate(said(header::ACCEPT_LANGUAGE), usual))
}

pub fn router(books: Arc<Books>, side: Arc<Side>) -> Router {
    Router::new().fallback(read).layer(axum::middleware::from_fn(crate::fair::share)).with_state((books, side))
}

async fn read(State((books, side)): State<(Arc<Books>, Arc<Side>)>, request: Request) -> Response {
    if !web::is_ours(request.headers(), &side.names) || request.uri().path() == "/" {
        return web::redirect(&side.home);
    }
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return web::html(StatusCode::METHOD_NOT_ALLOWED, "Books can only be read.".into());
    }
    let usual = books.texts.now().content.locale.language;
    let lang = looks_at_it(request.headers(), usual);
    let patience = if lang.is_some() { books.patience } else { LONG_PATIENCE };
    let (lang, opening) = match books.forward(request, patience).await {
        Ok(Some(reply)) => return reply,
        Ok(None) => (lang, true),
        Err(why) => {
            if why.downcast_ref::<io::Error>().is_some_and(|e| e.kind() == io::ErrorKind::NotFound) {
                return web::redirect(&side.home);
            }
            eprintln!("book reader: {why}");
            (lang, false)
        }
    };
    books.wait_page(lang.unwrap_or(usual), opening, &side.home)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;

    /// Guests may read one archive, with a small program in place of the
    /// reader.
    fn books(dir: &std::path::Path, program: &str, port: u16) -> Arc<Books> {
        use liferaft_core::catalog::{Catalog, Folders};
        use liferaft_core::shelf::{Place, Store};
        use std::os::unix::fs::PermissionsExt;
        let at = |name: &str| dir.join(name);
        for folder in ["docs", "archives", "share"] {
            std::fs::create_dir_all(at(folder)).unwrap();
        }
        std::fs::write(at("archives/wiki.zim"), b"ZIM\x04").unwrap();
        let texts = Texts::open(&at("share")).unwrap();
        let folders = Folders { documents: at("docs"), archives: Some(at("archives")), ..Folders::default() };
        let catalog = Catalog::scan(&texts.now().content, &folders).unwrap();
        Store::new(at("share"), Place::Link).publish(&catalog, &["archive-wiki".into()].into(), None).unwrap();
        std::fs::write(at("reader"), program).unwrap();
        std::fs::set_permissions(at("reader"), std::fs::Permissions::from_mode(0o755)).unwrap();
        let books = Books::new(texts, at("reader"), port, at("share"));
        Arc::new(Books { patience: Duration::from_millis(400), ..books })
    }

    async fn open(books: &Arc<Books>, accept: &str) -> (StatusCode, String) {
        let request = Request::get("/viewer")
            .header(header::HOST, "hub:8091")
            .header(header::ACCEPT, accept)
            .header(header::ACCEPT_LANGUAGE, "es-MX,es;q=0.9");
        let side = Side { names: vec!["hub".into()], home: "http://hub/".into(), books: None };
        let app = router(Arc::clone(books), Arc::new(side));
        let reply = app.oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let status = reply.status();
        let body = axum::body::to_bytes(reply.into_body(), 1 << 20).await.unwrap();
        (status, String::from_utf8(body.to_vec()).unwrap())
    }

    #[tokio::test]
    async fn nobody_looks_at_an_empty_page_while_the_books_are_opened() {
        const PAGE: &str = "text/html,application/xhtml+xml";
        let dir = tempfile::tempdir().unwrap();
        let place = std::net::TcpListener::bind((HERE, 0)).unwrap();
        let port = place.local_addr().unwrap().port();
        drop(place);
        // This reader takes its time.
        let slow = books(dir.path(), "#!/bin/sh\nexec sleep 60\n", port);
        let (status, page) = open(&slow, PAGE).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert!(page.contains("Se están abriendo los libros") && page.contains("location.reload()"), "{page}");
        // It answers now. A picture that came too early has waited for it.
        let reader = async move {
            tokio::time::sleep(Duration::from_millis(600)).await;
            let answer = async || "a page from a book";
            let listener = tokio::net::TcpListener::bind((HERE, port)).await.unwrap();
            axum::serve(listener, Router::new().fallback(answer)).await.unwrap();
        };
        let reader = tokio::spawn(reader);
        assert_eq!(open(&slow, "image/webp,*/*").await, (StatusCode::OK, "a page from a book".into()));
        assert_eq!(open(&slow, PAGE).await, (StatusCode::OK, "a page from a book".into()));
        reader.abort();

        // One that can't run says so, instead of starting over and over.
        let broken = books(&dir.path().join("broken"), "#!/bin/sh\nexit 3\n", port);
        for _ in 0..2 {
            let (status, page) = open(&broken, PAGE).await;
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
            assert!(page.contains("Los libros no se pueden abrir en este momento"), "{page}");
        }
    }
}
