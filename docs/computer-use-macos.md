# Computer use on macOS

The attended macOS runtime lets a Worca run watch your screen and drive the mouse and keyboard through a small native app, `WorcaComputerUse.app`. You can see what it does, and you can take over at any moment.

> **Warning: not sandboxed.** The native install controls your **real desktop**: your windows, your logged-in accounts, your files. It is not sandboxed. Real-desktop control is **off by default**. Turn it on only for a run you will **watch**, and keep a hand on the mouse.

For the run card, the API and the sandboxed mode, see [Computer use](computer-use.md).

## Install

```
worca computer-use install
```

This puts the signed app bundle where Worca looks for it. To use a build you made yourself, set `WORCA_CU_RUNTIME_BIN` to `WorcaComputerUse.app/Contents/MacOS/worca-cu`. Setup shows a row for the runtime and says which of the two is missing.

## Permissions

macOS asks for four permissions. Worca never prompts silently: the Setup row opens the right pane in System Settings.

| Permission | Why it is needed |
| --- | --- |
| Screen Recording | See the screen, one changed frame at a time. |
| Accessibility | Check what is under a click, and find password fields. |
| Input Monitoring | Notice your own mouse and keys, so a takeover is instant. Without it the runtime cannot tell you from itself. |
| Microphone | Voice sessions only. |

On macOS 15 a grant can lapse and macOS asks again from time to time. Re-grant it in System Settings, Privacy & Security; the runtime reports a missing permission and does not start until it is back.

## What the runtime links

`worca-cu info` advertises only what is really linked: screen capture (ScreenCaptureKit), the overlay panel, and the provider transports (Gemini Live, OpenAI Realtime, plus the yes/no judge). Voice and anything else not built in stay out of the list. A start that names a judge the runtime cannot reach is refused with 412 `judge` rather than run without one.

- AppKit needs the real main thread: the overlay runs `NSApplication` on main, and the server and engine run on worker threads.
- An attended session refuses to start when the overlay cannot be shown.
- Provider keys come only from the `StartSpec` that Worca sends (`provider.auth.token`). They are never in argv, the environment, logs or error messages.

## Manual check list (needs a person, a real screen and a real key)

Everything below is `#[ignore]`d in CI. Run it on a reference Mac, from `native/worca-computer-use`, with Screen Recording and Accessibility granted (`worca-cu permissions request screen-recording`, then `accessibility`). Keys go in your shell only, never in a file:

```
cargo test -p cu-macos --test capture_mac -- --ignored
cargo test -p cu-macos --test overlay_mac -- --ignored
cargo test -p cu-macos --test takeover_mac -- --ignored
WORCA_CU_LIVE_GEMINI_KEY=... cargo test -p cu-providers --test gemini_ws -- --ignored
cargo test -p cu-providers --test ws_client -- --ignored
```

Live OpenAI Realtime and judge checks use the same pattern (`WORCA_CU_LIVE_OPENAI_KEY`) once their `--ignored` tests are present in `crates/cu-providers/tests`.

Then run `worca-cu serve --stdio-hello` from a Worca attended session and confirm:

- [ ] The overlay shows on every Space and over a full-screen app.
- [ ] Clicks go through the overlay.
- [ ] The overlay is absent from the captured frames.
- [ ] The overlay shows the control state, the review countdown and the Esc×2 hint.
- [ ] A password field is black in the frame.
- [ ] Private mode follows the chosen app, and ends with `private-app-gone` when that app quits.
- [ ] Moving the mouse, or pressing Esc twice, takes over.

## Private mode

In private mode the runtime does not capture or send anything. Use it when something sensitive is on screen. The overlay shows that it is on.

## What the model sees, and what is never stored

The model sees changed screen frames and short spoken or typed turns. Password fields are redacted before a frame leaves your machine. Frames and audio are never stored; the run keeps only text records of the actions taken.

## Pauses before sends and deletes

Before a send, a delete or a similar step that is hard to undo, the run pauses and asks you to proceed or cancel. Nothing continues until you decide.

## Taking over

You take over by any of these:

- moving the mouse;
- pressing **Esc** twice quickly;
- pressing **⌃⌥⌘T**.

The runtime stops acting and drops what it had queued. When you are done, hand control back from the run card. The **kill hotkey ⌃⌥⌘K** stops the runtime at once.

## Passwords

The runtime never types a password. Take over, type it yourself, then hand back.

## Troubleshooting

- **Secure Event Input.** A password field or some terminals turn it on, and macOS then hides keys from the runtime. Click out of that field, or take over.
- **A lapsed grant.** Re-grant the permission named in the error (see Permissions).
- **The tap is disabled.** macOS can switch off the input tap. The runtime reports it; restart the session.

## Windows and Linux

Order of work:

1. macOS GA.
2. The Linux X11 backend, which "Unattended sandbox mode" needs for Xvfb and which arrives with it.
3. Windows attended.
4. Linux Wayland attended.

Each platform ships only when the same G4–G6 gates pass on its own reference machine.

**Windows** (a `cu-windows` crate behind the same seams)

- Capture: Windows.Graphics.Capture, with DXGI Desktop Duplication dirty rects as the change gate.
- Input: `SendInput` with `dwExtraInfo = CU_EVENT_TAG`.
- AX: UI Automation (`ElementFromPoint`, and the `IsPassword` property for redaction).
- Takeover: `WH_MOUSE_LL` / `WH_KEYBOARD_LL` hooks, ignoring `LLMHF_INJECTED` events carrying our tag.
- Overlay: a layered topmost window with `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`.
- Permissions: none prompted, but UIPI limits input into elevated apps, which is reported as a capability gap.

**Linux X11** (`cu-linux-x11`)

- Capture: XShm with XDamage regions.
- Input: XTest.
- AX: AT-SPI2 (the `ROLE_PASSWORD_TEXT` role for redaction).
- Takeover: XInput2 raw events.
- Overlay: an override-redirect window that is left out of the capture by drawing order.

**Linux Wayland** (`cu-linux-wayland`)

- Capture: the xdg-desktop-portal ScreenCast with PipeWire, and its damage metadata.
- Input: the RemoteDesktop portal (libei).
- AX: AT-SPI2.
- Takeover: there is no global input tap, so takeover relies on the portal session's "stop" and on libei device events, which is a known gap to be measured.
