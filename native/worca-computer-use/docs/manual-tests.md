# Manual tests

Run by hand on a reference Mac, once per macOS major version.

## Permissions

Needs a fresh macOS user account (so TCC has no record of the runtime).

1. Install the app bundle (`app/Info.plist`, `app/entitlements.plist`) and run `worca-cu info --json`.
   All four of `screen-recording`, `accessibility`, `input-monitoring`, `microphone` read `not-determined`.
2. Run `worca-cu permissions request input-monitoring`.
   The system prompt appears; if you decline, System Settings opens on Privacy & Security > Input Monitoring and the output has `openedSettings: true`.
3. Repeat for `accessibility` (pane: Accessibility), `microphone` (pane: Microphone) and `screen-recording` (pane: Screen & System Audio Recording).
   The screen-recording output has `restartNeeded: true`: restart worca before starting a session.
4. Run `worca-cu info --json` again: granted permissions read `granted`; microphone reads `denied` if you declined.
5. With a permission missing, start an attended session: the runtime answers `412` with the missing ids. Unattended never lists `input-monitoring`; voice adds `microphone`.
6. macOS 15 and later: after a lapsed Screen Recording grant, the next session start gives `412 missing:['screen-recording']`. Grant it again.

Run the ignored tests with `cargo test -p cu-macos --test permissions_mac -- --ignored`.

This install is not sandboxed (no App Sandbox); it runs with the hardened runtime and the audio-input entitlement only.

For capture, overlay and provider checks, see the manual check list in `docs/computer-use-macos.md`.
