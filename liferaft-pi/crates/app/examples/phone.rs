//! A pretend phone for the tests on the pretend Pi: a small web browser
//! without a screen. It keeps cookies, trusts only the certificate it is given,
//! and shows what came back.
//!
//!   phone [--jar FILE] [--trust FILE] [--out FILE] [--file NAME=PATH] URL [NAME=VALUE ...]
//!   phone [--jar FILE] [--trust FILE] --pieces PATH URL [NAME=VALUE ...]
//!   phone [--jar FILE] [--trust FILE] --sealed PATH URL key=VALUE
//!
//! With --sealed it hands over a file that the script on a page has encrypted,
//! such as the vault. With --pieces it adds a file to the library the way the script on the
//! dashboard does, and says after each piece how much the hub has.

use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

type Outcome<T> = Result<T, Box<dyn std::error::Error>>;

const FORM: &str = "application/x-www-form-urlencoded";

fn main() {
    if let Err(e) = browse() {
        println!("no answer: {e}");
        std::process::exit(1);
    }
}

fn escape(text: &str) -> String {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"-_.~".contains(&b);
    text.bytes().map(|b| if plain(b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn written(form: &[(&str, &str)]) -> Vec<u8> {
    let pairs = form.iter().map(|(k, v)| format!("{}={}", escape(k), escape(v)));
    pairs.collect::<Vec<_>>().join("&").into_bytes()
}

struct Phone {
    jar: Option<String>,
    trust: Option<String>,
}

struct Answer {
    head: String,
    content: Vec<u8>,
}

impl Answer {
    fn header(&self, wanted: &str) -> Option<String> {
        let mut lines = self.head.lines().filter_map(|l| l.split_once(": "));
        lines.find(|(k, _)| k.eq_ignore_ascii_case(wanted)).map(|(_, v)| v.to_string())
    }

    /// The number after a name in a short answer for a script.
    fn number(&self, name: &str) -> Option<u64> {
        let text = String::from_utf8_lossy(&self.content);
        let rest = text.split_once(&format!("\"{name}\":"))?.1;
        rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()
    }
}

impl Phone {
    /// Opens a page, or sends something: its kind and the bytes.
    fn ask(&self, url: &str, sends: Option<(&str, &[u8])>, more: &str) -> Outcome<Answer> {
        let (scheme, rest) = url.split_once("://").ok_or("not an address")?;
        let (host, path) = rest.split_once('/').map_or((rest, String::from("/")), |(h, p)| (h, format!("/{p}")));
        let secure = scheme == "https";
        let (name, port) =
            host.split_once(':').map_or((host, if secure { 443 } else { 80 }), |(n, p)| (n, p.parse().unwrap_or(0)));
        let cookies = self.jar.as_ref().and_then(|j| std::fs::read_to_string(j).ok()).unwrap_or_default();
        let mut request = format!(
            "{} {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nAccept: text/html\r\n{more}",
            if sends.is_some() { "POST" } else { "GET" }
        );
        if !cookies.trim().is_empty() {
            request += &format!("Cookie: {}\r\n", cookies.trim());
        }
        if let Some((kind, body)) = sends {
            let length = body.len();
            request += &format!("Origin: {scheme}://{host}\r\nContent-Type: {kind}\r\nContent-Length: {length}\r\n");
        }
        let mut request = (request + "\r\n").into_bytes();
        request.extend(sends.map_or(&[][..], |(_, body)| body));

        let address = (name, port).to_socket_addrs()?.next().ok_or("no address")?;
        let mut line = TcpStream::connect_timeout(&address, Duration::from_secs(8))?;
        line.set_read_timeout(Some(Duration::from_secs(120)))?;
        let mut answer = Vec::new();
        if secure {
            let mut roots = rustls::RootCertStore::empty();
            if let Some(path) = &self.trust {
                roots.add(std::fs::read(path)?.into())?;
            }
            #[allow(deprecated)]
            let settings = rustls::ClientConfig::builder().with_root_certificates(roots).with_no_client_auth();
            let mut session = rustls::ClientConnection::new(Arc::new(settings), name.to_string().try_into()?)?;
            let mut stream = rustls::Stream::new(&mut session, &mut line);
            stream.write_all(&request)?;
            stream.flush()?;
            read_all(&mut stream, &mut answer)?;
        } else {
            line.write_all(&request)?;
            read_all(&mut line, &mut answer)?;
        }

        let end = answer.windows(4).position(|w| w == b"\r\n\r\n").ok_or("half an answer")?;
        let content = answer.split_off(end + 4);
        let mut answer = Answer { head: String::from_utf8_lossy(&answer[..end]).into_owned(), content };
        if answer.header("transfer-encoding").is_some_and(|v| v.contains("chunked")) {
            answer.content = joined(&answer.content).ok_or("a broken answer")?;
        }
        if let (Some(jar), Some(cookie)) = (&self.jar, answer.header("set-cookie")) {
            std::fs::write(jar, cookie.split(';').next().unwrap_or(""))?;
        }
        Ok(answer)
    }

    fn send_in_pieces(&self, url: &str, path: &str, form: &[(&str, &str)]) -> Outcome<()> {
        let mut file = std::fs::File::open(path)?;
        let size = file.metadata()?.len();
        let name = path.rsplit('/').next().unwrap_or(path);
        let bytes = size.to_string();
        let begin = [&[("name", name), ("size", &bytes)][..], form].concat();
        let answer = self.ask(&format!("{url}/begin"), Some((FORM, &written(&begin))), "")?;
        let text = String::from_utf8_lossy(&answer.content).into_owned();
        let id = text.split_once("\"id\":\"").and_then(|(_, r)| r.split('"').next()).ok_or_else(|| text.clone())?;
        let mut have = answer.number("have").ok_or_else(|| text.clone())?;
        let key = form.iter().find(|(k, _)| *k == "key").map_or("", |(_, v)| v);
        println!("have {have}");
        while have < size {
            file.seek(SeekFrom::Start(have))?;
            let mut piece = Vec::new();
            (&mut file).take(4 << 20).read_to_end(&mut piece)?;
            let to = format!("{url}/part/{id}/{have}");
            let answer = self.ask(&to, Some(("application/octet-stream", &piece)), &format!("X-Key: {key}\r\n"))?;
            have = answer.number("have").ok_or_else(|| String::from_utf8_lossy(&answer.content).into_owned())?;
            println!("have {have}");
        }
        let answer = self.ask(&format!("{url}/end/{id}"), Some((FORM, &written(&[("key", key)]))), "")?;
        println!("{}", String::from_utf8_lossy(&answer.content));
        Ok(())
    }
}

fn browse() -> Outcome<()> {
    let (mut phone, mut out, mut url) = (Phone { jar: None, trust: None }, None, None);
    let (mut form, mut file, mut pieces, mut sealed) = (Vec::new(), None, None, None);
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--jar" => phone.jar = args.next(),
            "--trust" => phone.trust = args.next(),
            "--out" => out = args.next(),
            "--file" => file = args.next(),
            "--pieces" => pieces = args.next(),
            "--sealed" => sealed = args.next(),
            _ if url.is_none() => url = Some(arg),
            _ => form.push(arg),
        }
    }
    let url = url.ok_or("which page?")?;
    let form: Vec<(&str, &str)> = form.iter().filter_map(|p| p.split_once('=')).collect();
    if let Some(path) = pieces {
        return phone.send_in_pieces(&url, &path, &form);
    }

    let answer = if let Some(path) = sealed {
        let key = form.iter().find(|(k, _)| *k == "key").map_or("", |(_, v)| v);
        phone.ask(&url, Some(("application/octet-stream", &std::fs::read(path)?)), &format!("X-Key: {key}\r\n"))?
    } else if let Some((field, path)) = file.as_deref().and_then(|f| f.split_once('=')) {
        // The way that a web page sends a file.
        let (mark, mut body) = ("----------------phone-7d1c2a", Vec::new());
        for (k, v) in &form {
            write!(body, "--{mark}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n")?;
        }
        let name = path.rsplit('/').next().unwrap_or(path);
        write!(
            body,
            "--{mark}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )?;
        body.extend(std::fs::read(path)?);
        write!(body, "\r\n--{mark}--\r\n")?;
        phone.ask(&url, Some((&format!("multipart/form-data; boundary={mark}"), &body)), "")?
    } else if form.is_empty() {
        phone.ask(&url, None, "")?
    } else {
        phone.ask(&url, Some((FORM, &written(&form))), "")?
    };
    println!("{}", answer.head.lines().next().unwrap_or(""));
    for name in ["location", "content-type", "content-length", "content-disposition"] {
        if let Some(value) = answer.header(name) {
            println!("{name}: {value}");
        }
    }
    println!();
    match out {
        Some(path) => {
            println!("{} bytes", answer.content.len());
            std::fs::write(path, answer.content)?;
        }
        None => std::io::stdout().write_all(&answer.content)?,
    }
    Ok(())
}

/// Some servers hang up without saying goodbye, which is fine here.
fn read_all(from: &mut impl Read, into: &mut Vec<u8>) -> std::io::Result<()> {
    match from.read_to_end(into) {
        Err(e) if into.is_empty() => Err(e),
        _ => Ok(()),
    }
}

fn joined(mut data: &[u8]) -> Option<Vec<u8>> {
    let mut whole = Vec::new();
    loop {
        let end = data.windows(2).position(|w| w == b"\r\n")?;
        let size = usize::from_str_radix(std::str::from_utf8(&data[..end]).ok()?.split(';').next()?.trim(), 16).ok()?;
        if size == 0 {
            return Some(whole);
        }
        whole.extend(data.get(end + 2..end + 2 + size)?);
        data = data.get(end + 4 + size..)?;
    }
}
