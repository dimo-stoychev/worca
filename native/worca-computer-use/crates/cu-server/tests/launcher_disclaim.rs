//! Reference-Mac test: the agent started by the launcher is its own
//! responsible process. Written, not run off a Mac.
#![cfg(target_os = "macos")]

#[test]
#[ignore = "needs the signed app bundle on a reference Mac"]
fn agent_is_its_own_responsible_process() {
    use cu_server::launch::responsible_pid;
    let me = std::process::id() as i32;
    let r = responsible_pid(me).expect("responsibility_get_pid_responsible_for_pid is available");
    assert_eq!(r, me);
}
