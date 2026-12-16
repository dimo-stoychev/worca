//! The provider mock is reached only through the CONNECT proxy when HTTPS_PROXY is
//! set, and directly for a NO_PROXY host. Runs on every platform.

use cu_providers::proxy::ProxyConfig;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

/// A provider mock that answers any connection with its name.
fn provider_mock(name: &'static str) -> (u16, mpsc::Receiver<()>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for mut s in l.incoming().flatten() {
            let _ = tx.send(());
            let _ = s.write_all(name.as_bytes());
        }
    });
    (port, rx)
}

/// A CONNECT proxy: reads the request head, dials the target, replies 200, relays the target's bytes.
fn connect_proxy() -> (u16, mpsc::Receiver<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for mut c in l.incoming().flatten() {
            let mut line = String::new();
            let mut r = BufReader::new(c.try_clone().unwrap());
            r.read_line(&mut line).unwrap();
            loop {
                let mut h = String::new();
                r.read_line(&mut h).unwrap();
                if h == "\r\n" || h.is_empty() {
                    break;
                }
            }
            let target = line.split_whitespace().nth(1).unwrap().to_string();
            let _ = tx.send(target.clone());
            let mut up = TcpStream::connect(target.replace("fake-provider.test", "127.0.0.1")).unwrap();
            c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").unwrap();
            let mut buf = Vec::new();
            up.read_to_end(&mut buf).unwrap();
            c.write_all(&buf).unwrap();
        }
    });
    (port, rx)
}

fn read_all(mut s: TcpStream) -> String {
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    out
}

#[test]
fn provider_is_reached_through_the_connect_tunnel() {
    let (provider, hit) = provider_mock("provider");
    let (proxy_port, targets) = connect_proxy();
    let url = format!("http://127.0.0.1:{proxy_port}");
    let cfg = ProxyConfig::from_lookup(&|k| (k == "HTTPS_PROXY").then(|| url.clone())).unwrap();
    // The host name does not resolve to the mock: only the proxy can get there.
    let s = cfg.connect("fake-provider.test", provider, Duration::from_secs(5)).unwrap();
    assert_eq!(read_all(s), "provider");
    assert_eq!(targets.recv_timeout(Duration::from_secs(2)).unwrap(), format!("fake-provider.test:{provider}"));
    assert!(hit.recv_timeout(Duration::from_secs(2)).is_ok());
}

#[test]
fn no_proxy_host_goes_direct() {
    let (provider, hit) = provider_mock("direct");
    let (proxy_port, targets) = connect_proxy();
    let url = format!("http://127.0.0.1:{proxy_port}");
    let cfg = ProxyConfig::from_lookup(&|k| match k {
        "HTTPS_PROXY" => Some(url.clone()),
        "NO_PROXY" => Some("127.0.0.1".into()),
        _ => None,
    })
    .unwrap();
    let s = cfg.connect("127.0.0.1", provider, Duration::from_secs(5)).unwrap();
    assert_eq!(read_all(s), "direct");
    assert!(hit.recv_timeout(Duration::from_secs(2)).is_ok());
    assert!(targets.try_recv().is_err(), "the proxy must not see a NO_PROXY host");
}

#[test]
fn unset_proxy_means_no_tunnel() {
    assert!(ProxyConfig::from_lookup(&|_| None).is_none());
}
