use cu_server::launch::{parse_hello, ready_line, HelloError, CU_SECRET_MIN};

fn secret(n: usize) -> String {
    "s".repeat(n)
}

#[test]
fn stdin_hello_is_accepted() {
    let line = format!(
        r#"{{"apiVersions":[1],"secret":"{}","bind":"127.0.0.1","port":0}}"#,
        secret(CU_SECRET_MIN)
    );
    let h = parse_hello(&line).unwrap();
    assert_eq!(h.port, 0);
    assert_eq!(h.bind, "127.0.0.1");
    assert_eq!(h.api_version, 1);
}

#[test]
fn short_secret_is_refused() {
    let line = format!(
        r#"{{"apiVersions":[1],"secret":"{}","bind":"127.0.0.1","port":0}}"#,
        secret(CU_SECRET_MIN - 1)
    );
    assert_eq!(parse_hello(&line).unwrap_err(), HelloError::ShortSecret);
}

#[test]
fn non_loopback_bind_and_unknown_version_are_refused() {
    let s = secret(40);
    let bad_bind = format!(r#"{{"apiVersions":[1],"secret":"{s}","bind":"0.0.0.0","port":0}}"#);
    assert_eq!(parse_hello(&bad_bind).unwrap_err(), HelloError::BadBind);
    let bad_ver = format!(r#"{{"apiVersions":[7],"secret":"{s}","bind":"127.0.0.1","port":0}}"#);
    assert_eq!(parse_hello(&bad_ver).unwrap_err(), HelloError::NoCommonVersion);
}

#[test]
fn ready_line_has_no_secret() {
    let line = ready_line(4242, 1);
    assert_eq!(line, r#"{"t":"ready","port":4242,"apiVersion":1}"#);
}

#[test]
fn hello_error_text_never_echoes_the_secret() {
    let s = secret(10);
    let line = format!(r#"{{"apiVersions":[1],"secret":"{s}","bind":"127.0.0.1","port":0}}"#);
    let e = parse_hello(&line).unwrap_err();
    assert!(!format!("{e:?}{e}").contains(&s));
}

#[test]
fn argv_and_env_carry_no_secret() {
    let s = secret(40);
    let args = vec!["worca-cu".to_string(), "serve".into(), "--stdio-hello".into()];
    let env = vec![("PATH".to_string(), "/usr/bin".to_string())];
    assert!(cu_server::launch::carries_no_secret(&s, &args, &env));
    let leaky = vec![("X".to_string(), format!("a{s}b"))];
    assert!(!cu_server::launch::carries_no_secret(&s, &args, &leaky));
}
