//! A small HTTP/1.1 transport over the loopback listener: one request per
//! connection, JSON bodies, handed to the `Router`.

use crate::rest::{Request, Response, Router};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Longest request line or header line, in bytes.
const MAX_LINE: u64 = 8 * 1024;
const MAX_HEADERS: usize = 64;
/// Largest body, in bytes. A StartSpec is far smaller.
const MAX_BODY: usize = 1024 * 1024;
const MAX_CONNECTIONS: usize = 64;
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const TICK: Duration = Duration::from_secs(1);

#[derive(Debug, PartialEq, Eq)]
pub enum HttpError {
    /// The peer sent nothing, or hung up.
    Closed,
    /// Answer with this status and message.
    Bad(u16, &'static str),
}

fn read_line<R: BufRead>(r: &mut R) -> Result<String, HttpError> {
    let mut buf = Vec::new();
    let n = r.by_ref().take(MAX_LINE + 1).read_until(b'\n', &mut buf).map_err(|_| HttpError::Closed)?;
    if n == 0 {
        return Err(HttpError::Closed);
    }
    if buf.len() as u64 > MAX_LINE || !buf.ends_with(b"\n") {
        return Err(HttpError::Bad(431, "line too long"));
    }
    String::from_utf8(buf).map_err(|_| HttpError::Bad(400, "not utf-8")).map(|s| s.trim_end().to_string())
}

pub fn parse_request<R: BufRead>(r: &mut R) -> Result<Request, HttpError> {
    let line = read_line(r)?;
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target), Some(version)) = (parts.next(), parts.next(), parts.next()) else {
        return Err(HttpError::Bad(400, "bad request line"));
    };
    if !version.starts_with("HTTP/1.") {
        return Err(HttpError::Bad(400, "bad http version"));
    }
    let path = target.split('?').next().unwrap_or("").to_string();
    let mut authorization = None;
    let mut length = 0usize;
    let mut count = 0;
    loop {
        let h = read_line(r)?;
        if h.is_empty() {
            break;
        }
        count += 1;
        if count > MAX_HEADERS {
            return Err(HttpError::Bad(431, "too many headers"));
        }
        let Some((name, value)) = h.split_once(':') else {
            return Err(HttpError::Bad(400, "bad header"));
        };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "authorization" => authorization = Some(value.to_string()),
            "content-length" => {
                length = value.parse().map_err(|_| HttpError::Bad(400, "bad content-length"))?;
            }
            "transfer-encoding" => return Err(HttpError::Bad(501, "transfer-encoding is not supported")),
            _ => {}
        }
    }
    if length > MAX_BODY {
        return Err(HttpError::Bad(413, "body too large"));
    }
    let mut raw = vec![0u8; length];
    r.read_exact(&mut raw).map_err(|_| HttpError::Bad(400, "short body"))?;
    let body = if raw.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&raw).map_err(|_| HttpError::Bad(400, "body is not json"))?
    };
    Ok(Request { method: method.to_string(), path, authorization, body })
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        412 => "Precondition Failed",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

pub fn write_response<W: Write>(w: &mut W, resp: &Response) -> std::io::Result<()> {
    let body = resp.body.to_string();
    write!(
        w,
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{}",
        resp.status,
        reason(resp.status),
        body.len(),
        body
    )?;
    w.flush()
}

/// Reads one request from `stream`, routes it, writes the answer.
pub fn serve_connection(router: &Router, stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let Ok(mut out) = stream.try_clone() else { return };
    let mut reader = BufReader::new(stream);
    let resp = match parse_request(&mut reader) {
        Ok(req) => router.handle(&req),
        Err(HttpError::Closed) => return,
        Err(HttpError::Bad(status, why)) => Response { status, body: json!({"error": "bad-request", "message": why}) },
    };
    let _ = write_response(&mut out, &resp);
}

/// Hands every accepted connection to the router, one thread each, and runs the
/// dead-man check once a second. Returns only when the listener fails.
pub fn serve(listener: TcpListener, router: Arc<Router>) {
    let ticker = router.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        ticker.tick();
    });
    let open = Arc::new(AtomicUsize::new(0));
    for conn in listener.incoming() {
        let Ok(mut stream) = conn else { continue };
        if open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            open.fetch_sub(1, Ordering::SeqCst);
            let _ = write_response(&mut stream, &Response { status: 503, body: json!({"error": "busy"}) });
            continue;
        }
        let router = router.clone();
        let open = open.clone();
        std::thread::spawn(move || {
            serve_connection(&router, stream);
            open.fetch_sub(1, Ordering::SeqCst);
        });
    }
}
