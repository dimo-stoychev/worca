//! Throwaway prototype: `cu-proto serve --stdio-hello` speaks wire protocol v1.
mod provider;
mod session;
mod platform;
mod seams;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("serve") && args.iter().any(|a| a == "--stdio-hello") {
        session::serve_stdio_hello();
    } else {
        eprintln!("usage: cu-proto serve --stdio-hello");
        std::process::exit(64);
    }
}
