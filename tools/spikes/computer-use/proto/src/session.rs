//! Session loop: reads the hello line on stdin, answers `{t:"ready",port,apiVersion}`. The REST/WS server, countdown
//! review and provider wiring are built out during the spike on the reference Mac.
use std::io::{BufRead, Write};

pub fn serve_stdio_hello() {
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).ok();
    let ready = serde_json::json!({ "t": "ready", "port": 0, "apiVersion": 1 });
    let _ = writeln!(std::io::stdout(), "{ready}");
}
