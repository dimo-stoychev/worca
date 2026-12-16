//! HTTP CONNECT tunnelling for provider traffic. When `HTTPS_PROXY` is set, the
//! provider WebSocket and the judge's HTTPS call open their TCP connection to the
//! proxy and ask it for a tunnel to the real host; `NO_PROXY` names hosts that are
//! reached directly. The TLS handshake then runs inside the tunnel, so the proxy
//! sees only the host and port.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyConfig {
    pub host: String,
    pub port: u16,
    /// `user:pass` from the proxy URL, sent as basic proxy authorization.
    pub auth: Option<String>,
    pub no_proxy: Vec<String>,
}

fn env_either(get: &dyn Fn(&str) -> Option<String>, upper: &str) -> Option<String> {
    get(upper).or_else(|| get(&upper.to_lowercase())).filter(|v| !v.trim().is_empty())
}

impl ProxyConfig {
    /// The proxy named by `HTTPS_PROXY` (or `https_proxy`), `None` when unset or unusable.
    pub fn from_env() -> Option<ProxyConfig> {
        Self::from_lookup(&|k| std::env::var(k).ok())
    }

    pub fn from_lookup(get: &dyn Fn(&str) -> Option<String>) -> Option<ProxyConfig> {
        let url = env_either(get, "HTTPS_PROXY")?;
        let mut cfg = Self::parse(&url)?;
        cfg.no_proxy = env_either(get, "NO_PROXY")
            .map(|v| v.split(',').map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect())
            .unwrap_or_default();
        Some(cfg)
    }

    /// `http://[user:pass@]host[:port][/]`; only the http scheme is a valid proxy scheme.
    pub fn parse(url: &str) -> Option<ProxyConfig> {
        let rest = url.trim().strip_prefix("http://")?.trim_end_matches('/');
        let (auth, hostport) = match rest.rsplit_once('@') {
            Some((a, h)) => (Some(a.to_string()), h),
            None => (None, rest),
        };
        let (host, port) = match hostport.rsplit_once(':') {
            Some((h, p)) => (h, p.parse::<u16>().ok()?),
            None => (hostport, 3128),
        };
        if host.is_empty() || host.contains('/') {
            return None;
        }
        Some(ProxyConfig { host: host.to_string(), port, auth, no_proxy: Vec::new() })
    }

    /// True when `host` must be reached directly: a `NO_PROXY` entry equals it, is a
    /// parent domain of it (`.example.com` or `example.com`), or is `*`.
    pub fn bypasses(&self, host: &str) -> bool {
        let host = host.to_lowercase();
        self.no_proxy.iter().any(|e| {
            let e = e.trim_start_matches('.');
            e == "*" || host == e || host.ends_with(&format!(".{e}"))
        })
    }

    /// The request that asks the proxy for a tunnel to `host:port`.
    pub fn connect_request(&self, host: &str, port: u16) -> String {
        let mut r = format!("CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\n");
        if let Some(a) = &self.auth {
            r.push_str(&format!("Proxy-Authorization: Basic {}\r\n", base64(a.as_bytes())));
        }
        r.push_str("\r\n");
        r
    }

    /// A TCP stream to `host:port`: direct when bypassed, else a CONNECT tunnel through the proxy.
    pub fn connect(&self, host: &str, port: u16, timeout: Duration) -> Result<TcpStream, String> {
        use std::net::ToSocketAddrs;
        let (h, p) = if self.bypasses(host) { (host, port) } else { (self.host.as_str(), self.port) };
        let addr = (h, p).to_socket_addrs().map_err(|e| format!("cannot resolve {h}: {e}"))?.next().ok_or_else(|| format!("no address for {h}"))?;
        let mut s = TcpStream::connect_timeout(&addr, timeout).map_err(|e| format!("cannot connect to {h}:{p}: {e}"))?;
        s.set_read_timeout(Some(timeout)).ok();
        s.set_write_timeout(Some(timeout)).ok();
        if !self.bypasses(host) {
            tunnel(&mut s, &self.connect_request(host, port))?;
        }
        Ok(s)
    }
}

/// Sends the CONNECT request and reads the answer's head; any status but 2xx is an error.
fn tunnel<S: Read + Write>(s: &mut S, request: &str) -> Result<(), String> {
    s.write_all(request.as_bytes()).map_err(|e| format!("proxy write failed: {e}"))?;
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    // Read byte by byte so nothing past the blank line (the tunnelled stream) is consumed.
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() > 8192 {
            return Err("proxy answer head too long".into());
        }
        match s.read(&mut b) {
            Ok(1) => head.push(b[0]),
            Ok(_) => return Err("proxy closed the connection".into()),
            Err(e) => return Err(format!("proxy read failed: {e}")),
        }
    }
    let line = String::from_utf8_lossy(&head);
    let status = line.split_whitespace().nth(1).and_then(|c| c.parse::<u16>().ok()).unwrap_or(0);
    if (200..300).contains(&status) {
        Ok(())
    } else {
        Err(format!("proxy refused the tunnel: status {status}"))
    }
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(no_proxy: &str) -> ProxyConfig {
        let mut c = ProxyConfig::parse("http://u:p@px.local:8080/").unwrap();
        c.no_proxy = no_proxy.split(',').map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect();
        c
    }

    #[test]
    fn parses_the_proxy_url() {
        let c = ProxyConfig::parse("http://u:p@px.local:8080/").unwrap();
        assert_eq!((c.host.as_str(), c.port, c.auth.as_deref()), ("px.local", 8080, Some("u:p")));
        assert_eq!(ProxyConfig::parse("http://px").unwrap().port, 3128);
        assert!(ProxyConfig::parse("socks5://px:1").is_none());
        assert!(ProxyConfig::parse("http://px:notaport").is_none());
        assert!(ProxyConfig::parse("http://").is_none());
    }

    #[test]
    fn env_lookup_reads_both_cases_and_no_proxy() {
        let get = |k: &str| match k {
            "https_proxy" => Some("http://px:1".to_string()),
            "NO_PROXY" => Some("localhost, .internal.test".to_string()),
            _ => None,
        };
        let c = ProxyConfig::from_lookup(&get).unwrap();
        assert_eq!(c.no_proxy, ["localhost", ".internal.test"]);
        assert!(ProxyConfig::from_lookup(&|_| None).is_none());
        assert!(ProxyConfig::from_lookup(&|k| (k == "HTTPS_PROXY").then(|| "  ".to_string())).is_none());
    }

    #[test]
    fn no_proxy_matches_host_and_parent_domains() {
        let c = cfg("localhost,.internal.test,example.org");
        assert!(c.bypasses("localhost"));
        assert!(c.bypasses("a.internal.test"));
        assert!(c.bypasses("www.example.org"));
        assert!(!c.bypasses("notexample.org"));
        assert!(!c.bypasses("generativelanguage.googleapis.com"));
        assert!(cfg("*").bypasses("anything.test"));
    }

    #[test]
    fn connect_request_carries_target_and_auth() {
        let r = cfg("").connect_request("api.example.com", 443);
        assert!(r.starts_with("CONNECT api.example.com:443 HTTP/1.1\r\nHost: api.example.com:443\r\n"));
        assert!(r.contains("Proxy-Authorization: Basic dTpw\r\n"));
        assert!(r.ends_with("\r\n\r\n"));
    }

    struct Duplex {
        sent: Vec<u8>,
        reply: std::io::Cursor<Vec<u8>>,
    }
    impl Read for Duplex {
        fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
            self.reply.read(b)
        }
    }
    impl Write for Duplex {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.sent.extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn tunnel_accepts_2xx_and_leaves_the_tunnelled_bytes() {
        let mut d = Duplex { sent: vec![], reply: std::io::Cursor::new(b"HTTP/1.1 200 Connection established\r\n\r\nTLS".to_vec()) };
        tunnel(&mut d, "CONNECT x:1 HTTP/1.1\r\n\r\n").unwrap();
        let mut rest = Vec::new();
        d.reply.read_to_end(&mut rest).unwrap();
        assert_eq!(rest, b"TLS");
    }

    #[test]
    fn tunnel_refusal_is_an_error() {
        let mut d = Duplex { sent: vec![], reply: std::io::Cursor::new(b"HTTP/1.1 403 Forbidden\r\n\r\n".to_vec()) };
        assert!(tunnel(&mut d, "x").unwrap_err().contains("403"));
        let mut closed = Duplex { sent: vec![], reply: std::io::Cursor::new(b"HTTP/1.1 200".to_vec()) };
        assert!(tunnel(&mut closed, "x").is_err());
    }
}
