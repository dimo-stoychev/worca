//! Opening the byte stream under a WebSocket: plain TCP for `ws://` (tests, loopback)
//! and TLS for `wss://`. Both honour `HTTPS_PROXY`/`NO_PROXY` through `proxy.rs`: the
//! TCP connection goes to the proxy, which tunnels to the real host, and the TLS
//! handshake then runs inside the tunnel.
//!
//! TLS is rustls with the ring provider and the webpki root store. Certificates and
//! host names are always verified; there is no switch to turn that off.

use crate::proxy::ProxyConfig;
use cu_core::seams::CuError;
use cu_protocol::ErrorKind;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

/// A duplex byte stream a WebSocket can run over. Reads return `WouldBlock`/`TimedOut`
/// after `POLL` when nothing has arrived, which is how `recv` stays non-blocking.
pub trait RwStream: Read + Write + Send {}
impl<T: Read + Write + Send> RwStream for T {}

pub trait Dialer {
    fn dial(&self, host: &str, port: u16, tls: bool) -> Result<Box<dyn RwStream>, CuError>;
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
/// How long one read waits for data once the connection is up.
const POLL: Duration = Duration::from_millis(20);

fn err(msg: impl Into<String>) -> CuError {
    CuError::new(ErrorKind::Provider, msg)
}

fn tcp(proxy: &Option<ProxyConfig>, host: &str, port: u16) -> Result<TcpStream, CuError> {
    let s = match proxy {
        Some(p) => p.connect(host, port, CONNECT_TIMEOUT).map_err(err)?,
        None => {
            use std::net::ToSocketAddrs;
            let addr = (host, port)
                .to_socket_addrs()
                .map_err(|e| err(format!("cannot resolve {host}: {e}")))?
                .next()
                .ok_or_else(|| err(format!("no address for {host}")))?;
            TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT).map_err(|e| err(format!("cannot connect to {host}:{port}: {e}")))?
        }
    };
    s.set_nodelay(true).ok();
    s.set_write_timeout(Some(WRITE_TIMEOUT)).ok();
    Ok(s)
}

/// Plain TCP: `ws://`. Refuses `tls = true` rather than downgrade.
pub struct PlainDialer {
    proxy: Option<ProxyConfig>,
}

impl PlainDialer {
    /// The proxy comes from the environment.
    pub fn new() -> Self {
        PlainDialer { proxy: ProxyConfig::from_env() }
    }
    pub fn with_proxy(proxy: Option<ProxyConfig>) -> Self {
        PlainDialer { proxy }
    }
}

impl Default for PlainDialer {
    fn default() -> Self {
        Self::new()
    }
}

impl Dialer for PlainDialer {
    fn dial(&self, host: &str, port: u16, tls: bool) -> Result<Box<dyn RwStream>, CuError> {
        if tls {
            return Err(err("the plain dialer cannot open a wss connection"));
        }
        let s = tcp(&self.proxy, host, port)?;
        s.set_read_timeout(Some(POLL)).ok();
        Ok(Box::new(s))
    }
}

/// TLS: `wss://`. A `tls = false` request is passed to plain TCP so one dialer serves both.
pub struct TlsDialer {
    proxy: Option<ProxyConfig>,
    config: Arc<rustls::ClientConfig>,
}

impl TlsDialer {
    pub fn new() -> Self {
        Self::with_proxy(ProxyConfig::from_env())
    }

    pub fn with_proxy(proxy: Option<ProxyConfig>) -> Self {
        let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        #[allow(deprecated)] // the post-quantum-less ring provider is what we ship
        let provider = rustls::crypto::ring::default_provider();
        let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .expect("ring supports the default protocol versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        TlsDialer { proxy, config: Arc::new(config) }
    }
}

impl Default for TlsDialer {
    fn default() -> Self {
        Self::new()
    }
}

impl Dialer for TlsDialer {
    fn dial(&self, host: &str, port: u16, tls: bool) -> Result<Box<dyn RwStream>, CuError> {
        if !tls {
            return PlainDialer::with_proxy(self.proxy.clone()).dial(host, port, false);
        }
        let mut s = tcp(&self.proxy, host, port)?;
        s.set_read_timeout(Some(CONNECT_TIMEOUT)).ok();
        let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|_| err("invalid server name"))?;
        let mut conn = rustls::ClientConnection::new(self.config.clone(), name).map_err(|e| err(format!("tls setup failed: {e}")))?;
        // Finish the handshake while reads still block; a timeout would surface mid-handshake.
        while conn.is_handshaking() {
            conn.complete_io(&mut s).map_err(|e| err(format!("tls handshake with {host} failed: {e}")))?;
        }
        s.set_read_timeout(Some(POLL)).ok();
        Ok(Box::new(rustls::StreamOwned::new(conn, s)))
    }
}
