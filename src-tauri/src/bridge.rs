//! Local bridge so the Chrome extension can talk to the app. std only.
//! Listens on 127.0.0.1:47823 (falls back to 47824..47830). Token per launch.
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const MAX_BODY: usize = 5 * 1024 * 1024;
const MAX_HEADERS: usize = 32 * 1024;
const MAX_QUEUE: usize = 200;
const FIRST_PORT: u16 = 47823;
const LAST_PORT: u16 = 47830;

static PORT: AtomicU16 = AtomicU16::new(0);
static TOKEN: OnceLock<String> = OnceLock::new();
static INBOX: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static PLAN: Mutex<Option<String>> = Mutex::new(None);

#[derive(Debug, PartialEq)]
pub struct Req {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub content_length: usize,
}

impl Req {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// Parses the request line + headers (text before the blank line).
pub fn parse_head(head: &str) -> Result<Req, &'static str> {
    let mut lines = head.split("\r\n");
    let first = lines.next().ok_or("empty")?;
    let mut parts = first.split(' ');
    let method = parts.next().filter(|s| !s.is_empty()).ok_or("bad request line")?.to_string();
    let target = parts.next().ok_or("bad request line")?;
    let path = target.split('?').next().unwrap_or("").to_string();
    let mut headers = Vec::new();
    let mut content_length = 0usize;
    for l in lines {
        if l.is_empty() { continue; }
        let (k, v) = l.split_once(':').ok_or("bad header")?;
        let (k, v) = (k.trim().to_string(), v.trim().to_string());
        if k.eq_ignore_ascii_case("content-length") {
            content_length = v.parse().map_err(|_| "bad content-length")?;
        }
        headers.push((k, v));
    }
    Ok(Req { method, path, headers, content_length })
}

pub fn token_ok(req: &Req, token: &str) -> bool {
    req.header("x-cp-token").map_or(false, |t| t == token)
}

/// Ok(Some(origin)) = allowed extension origin; Ok(None) = no Origin header; Err = forbidden.
pub fn origin_check(req: &Req) -> Result<Option<String>, ()> {
    match req.header("origin") {
        None => Ok(None),
        Some(o) if o.starts_with("chrome-extension://") => Ok(Some(o.to_string())),
        Some(_) => Err(()),
    }
}

pub fn size_ok(len: usize) -> bool { len <= MAX_BODY }

fn push_inbox(s: String) {
    let mut q = INBOX.lock().unwrap_or_else(|e| e.into_inner());
    q.push_back(s);
    while q.len() > MAX_QUEUE { q.pop_front(); }
}

fn is_json_object(s: &str) -> bool {
    matches!(serde_json::from_str::<serde_json::Value>(s), Ok(serde_json::Value::Object(_)))
}

/// Pure routing: returns (status, json body). Does not do token/origin/size checks.
pub fn route(method: &str, path: &str, body: &str) -> (u16, String) {
    match (method, path) {
        ("GET", "/ping") => (200, format!(r#"{{"ok":true,"app":"ChartPilot","version":"{}"}}"#, env!("CARGO_PKG_VERSION"))),
        ("POST", "/inbox") => {
            if !is_json_object(body) { return (400, r#"{"ok":false,"error":"body must be a JSON object"}"#.into()); }
            push_inbox(body.to_string());
            (200, r#"{"ok":true}"#.into())
        }
        ("POST", "/result") => match serde_json::from_str::<serde_json::Value>(body) {
            Ok(v) => {
                push_inbox(serde_json::json!({"kind":"result","data":v}).to_string());
                (200, r#"{"ok":true}"#.into())
            }
            Err(_) => (400, r#"{"ok":false,"error":"invalid JSON"}"#.into()),
        },
        ("GET", "/plan") => {
            let p = PLAN.lock().unwrap_or_else(|e| e.into_inner());
            (200, p.clone().unwrap_or_else(|| r#"{"plan":null}"#.into()))
        }
        _ => (404, r#"{"ok":false,"error":"not found"}"#.into()),
    }
}

fn status_text(c: u16) -> &'static str {
    match c { 200 => "OK", 204 => "No Content", 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden",
        404 => "Not Found", 413 => "Payload Too Large", _ => "Error" }
}

fn build_response(code: u16, body: &str, origin: Option<&str>, preflight: bool) -> Vec<u8> {
    let mut h = format!("HTTP/1.1 {} {}\r\nConnection: close\r\n", code, status_text(code));
    if let Some(o) = origin {
        h.push_str(&format!("Access-Control-Allow-Origin: {o}\r\nVary: Origin\r\n"));
    }
    if preflight {
        h.push_str("Access-Control-Allow-Headers: X-CP-Token, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST\r\n");
    }
    if code == 204 {
        h.push_str("Content-Length: 0\r\n\r\n");
    } else {
        h.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{}", body.len(), body));
    }
    h.into_bytes()
}

/// Full decision for one request given parsed head and (already read) body.
pub fn respond(req: &Req, body: &str, token: &str) -> Vec<u8> {
    let origin = match origin_check(req) {
        Ok(o) => o,
        Err(()) => return build_response(403, r#"{"ok":false,"error":"bad origin"}"#, None, false),
    };
    if req.method == "OPTIONS" { return build_response(204, "", origin.as_deref(), true); }
    // Unauthenticated identity probe so the extension can confirm this is ChartPilot BEFORE it sends the token.
    if req.method == "GET" && req.path == "/ping" && !token_ok(req, token) {
        let (c, out) = route("GET", "/ping", "");
        return build_response(c, &out, origin.as_deref(), false);
    }
    if !token_ok(req, token) { return build_response(401, r#"{"ok":false,"error":"bad token"}"#, origin.as_deref(), false); }
    if !size_ok(req.content_length) { return build_response(413, r#"{"ok":false,"error":"too large"}"#, origin.as_deref(), false); }
    let (code, out) = route(&req.method, &req.path, body);
    build_response(code, &out, origin.as_deref(), false)
}

fn find_end(buf: &[u8]) -> Option<usize> { buf.windows(4).position(|w| w == b"\r\n\r\n") }

fn handle(mut s: TcpStream, token: &str) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 8192];
    let end = loop {
        if let Some(i) = find_end(&buf) { break i; }
        if buf.len() > MAX_HEADERS { let _ = s.write_all(&build_response(400, r#"{"ok":false}"#, None, false)); return; }
        match s.read(&mut tmp) { Ok(0) | Err(_) => return, Ok(n) => buf.extend_from_slice(&tmp[..n]) }
    };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let req = match parse_head(&head) {
        Ok(r) => r,
        Err(_) => { let _ = s.write_all(&build_response(400, r#"{"ok":false}"#, None, false)); return; }
    };
    // Reject before reading an oversized body.
    if !size_ok(req.content_length) || req.method == "OPTIONS" || !token_ok(&req, token) {
        let _ = s.write_all(&respond(&req, "", token));
        return;
    }
    let mut body: Vec<u8> = buf[end + 4..].to_vec();
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    while body.len() < req.content_length {
        match s.read(&mut tmp) { Ok(0) | Err(_) => break, Ok(n) => body.extend_from_slice(&tmp[..n]) }
    }
    body.truncate(req.content_length);
    let body = String::from_utf8_lossy(&body).to_string();
    let _ = s.write_all(&respond(&req, &body, token));
}

fn gen_token() -> String {
    let mut b = [0u8; 16];
    let ok = std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok();
    if !ok {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        for i in 0..2 {
            let mut h = RandomState::new().build_hasher();
            h.write_u128(t ^ (i as u128));
            h.write_u32(std::process::id());
            b[i * 8..i * 8 + 8].copy_from_slice(&h.finish().to_le_bytes());
        }
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn token() -> &'static str { TOKEN.get_or_init(gen_token) }

/// Starts the listener on a background thread. Safe to call once from setup().
pub fn start() {
    let tok = token().to_string();
    for p in FIRST_PORT..=LAST_PORT {
        if let Ok(l) = TcpListener::bind(("127.0.0.1", p)) {
            PORT.store(p, Ordering::SeqCst);
            std::thread::spawn(move || {
                for conn in l.incoming() {
                    if let Ok(s) = conn {
                        let t = tok.clone();
                        std::thread::spawn(move || handle(s, &t));
                    }
                }
            });
            return;
        }
    }
}

#[tauri::command]
pub fn bridge_info() -> serde_json::Value {
    let port = PORT.load(Ordering::SeqCst);
    serde_json::json!({"port": port, "token": token(), "running": port != 0})
}

#[tauri::command]
pub fn bridge_take() -> Vec<String> {
    INBOX.lock().unwrap_or_else(|e| e.into_inner()).drain(..).collect()
}

#[tauri::command]
pub fn bridge_set_plan(plan: String) {
    *PLAN.lock().unwrap_or_else(|e| e.into_inner()) = Some(plan);
}

#[tauri::command]
pub fn bridge_clear_plan() {
    *PLAN.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(head: &str) -> Req { parse_head(&head.replace('\n', "\r\n")).unwrap() }
    fn text(v: Vec<u8>) -> String { String::from_utf8(v).unwrap() }

    #[test]
    fn parses_request() {
        let r = req("POST /inbox?x=1 HTTP/1.1\nHost: a\nContent-Length: 12\nX-CP-Token: abc");
        assert_eq!(r.method, "POST");
        assert_eq!(r.path, "/inbox");
        assert_eq!(r.content_length, 12);
        assert_eq!(r.header("x-cp-token"), Some("abc"));
        assert!(parse_head("garbage").is_err());
        assert!(parse_head("GET /a HTTP/1.1\r\nContent-Length: zz").is_err());
    }

    #[test]
    fn token_check() {
        let r = req("GET /ping HTTP/1.1\nX-CP-Token: good");
        assert!(token_ok(&r, "good"));
        assert!(!token_ok(&r, "bad"));
        assert!(!token_ok(&req("GET /ping HTTP/1.1\nHost: a"), "good"));
        // /ping is an unauthenticated identity probe; everything else still needs the token.
        assert!(text(respond(&req("GET /ping HTTP/1.1\nHost: a"), "", "good")).contains("ChartPilot"));
        assert!(text(respond(&req("GET /ping HTTP/1.1\nHost: a"), "", "good")).contains(env!("CARGO_PKG_VERSION")));
        assert!(text(respond(&req("GET /plan HTTP/1.1\nHost: a"), "", "good")).starts_with("HTTP/1.1 401"));
        assert!(text(respond(&r, "", "good")).starts_with("HTTP/1.1 200"));
    }

    #[test]
    fn origin_check_rules() {
        assert_eq!(origin_check(&req("GET / HTTP/1.1\nHost: a")), Ok(None));
        assert_eq!(origin_check(&req("GET / HTTP/1.1\nOrigin: chrome-extension://abc")), Ok(Some("chrome-extension://abc".into())));
        assert!(origin_check(&req("GET / HTTP/1.1\nOrigin: https://evil.com")).is_err());
        let r = text(respond(&req("GET /ping HTTP/1.1\nOrigin: https://evil.com\nX-CP-Token: t"), "", "t"));
        assert!(r.starts_with("HTTP/1.1 403"));
        assert!(!r.contains("Access-Control-Allow-Origin"));
    }

    #[test]
    fn preflight() {
        let r = text(respond(&req("OPTIONS /inbox HTTP/1.1\nOrigin: chrome-extension://abc"), "", "t"));
        assert!(r.starts_with("HTTP/1.1 204"));
        assert!(r.contains("Access-Control-Allow-Origin: chrome-extension://abc"));
        assert!(r.contains("Access-Control-Allow-Headers: X-CP-Token, Content-Type"));
        assert!(r.contains("Access-Control-Allow-Methods: GET, POST"));
        let r = text(respond(&req("OPTIONS /inbox HTTP/1.1\nOrigin: http://x.com"), "", "t"));
        assert!(r.starts_with("HTTP/1.1 403"));
    }

    #[test]
    fn size_limit() {
        assert!(size_ok(MAX_BODY));
        assert!(!size_ok(MAX_BODY + 1));
        let r = req(&format!("POST /inbox HTTP/1.1\nX-CP-Token: t\nContent-Length: {}", MAX_BODY + 1));
        assert!(text(respond(&r, "", "t")).starts_with("HTTP/1.1 413"));
    }

    // Single test touching the shared statics to avoid cross-test races.
    #[test]
    fn queue_plan_and_routes() {
        bridge_take();
        assert_eq!(route("GET", "/ping", "").0, 200);
        assert_eq!(route("GET", "/nope", "").0, 404);
        assert_eq!(route("POST", "/inbox", "[1]").0, 400);
        assert_eq!(route("POST", "/inbox", r#"{"a":1}"#).0, 200);
        assert_eq!(route("POST", "/result", r#"{"b":2}"#).0, 200);
        let got = bridge_take();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0], r#"{"a":1}"#);
        let v: serde_json::Value = serde_json::from_str(&got[1]).unwrap();
        assert_eq!(v["kind"], "result");
        assert_eq!(v["data"]["b"], 2);
        assert!(bridge_take().is_empty());
        for i in 0..250 { route("POST", "/inbox", &format!(r#"{{"i":{i}}}"#)); }
        let got = bridge_take();
        assert_eq!(got.len(), 200);
        assert_eq!(got[0], r#"{"i":50}"#);
        bridge_clear_plan();
        assert_eq!(route("GET", "/plan", "").1, r#"{"plan":null}"#);
        bridge_set_plan(r#"{"plan":{"x":1}}"#.into());
        assert_eq!(route("GET", "/plan", "").1, r#"{"plan":{"x":1}}"#);
        bridge_clear_plan();
    }

    #[test]
    fn token_format() {
        let t = gen_token();
        assert_eq!(t.len(), 32);
        assert!(t.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
