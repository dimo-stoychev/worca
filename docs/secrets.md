# Secrets and the vault

Worca keeps provider and model keys, MCP and plugin secrets and the corporate proxy login on your machine. On a native
install they go into one encrypted file, the vault, and the key that opens it is kept in your operating system's key
store. This page covers how the vault starts, what it protects, and how to go back.

## How the vault starts

The vault is on by default on a native install. At the first start of the Worca app (or the first `worca models`,
`worca proxy`, `worca container` or pipeline run in a terminal) with the vault on, Worca moves the secrets you saved
before into the vault, once:

- The migration first proves the OS store with a test record: it writes random bytes to a throwaway item, reads them
  back, compares and deletes them. Only when that passes, and the vault key reads back the same, does anything move.
- Each secret is written into the vault, read back and compared before its config file is changed. The file then
  holds a `worca:vault:v1:…` reference instead of the value.
- The migration never writes a secret back into a JSON file on its own. A failed or interrupted migration leaves every
  secret it did not move where it was, in its config file, and tries again at the next start.
- A `settings.json` that does not parse moves nothing at that start.

An install with remote access moves nothing: keys already in files stay there. Keys you enter there go into the vault.
To store a saved one in the vault, remove it and enter it again.

The start waits for the vault for at most the store time limit (10 s), for the whole of it. When the key store does not
answer in time, Worca starts without it and tries again at the next start. A secret saved while nothing is vaulted
still lands in its config file. Install without a usable key store, and nothing moves: keys stay in the config files.
A key store prompt left unanswered can also keep a short terminal command from exiting until you answer it.

A dropped secret (a cleared key, a removed model, set, server or plugin profile, a purged plugin, a logout) loses its
vault entry: an MCP entry at once; a provider, model, plugin or proxy entry is marked first and removed 10 minutes on
or later, by a later release in the same file or at the next server or CLI start, so a stale write from another process
still finds it. A plain plugin uninstall keeps `data/` and its entries.

While the vault is in use (it is on, or a vault file is left from a migration), `${VAR}` references and masking work
as before.

After an export, **Turn on** in Settings › General › Secret vault turns the vault on again and moves the keys saved
in files.

Settings › General › Secret vault shows the state, the key store, how many secrets of each kind it holds and the
last check. Its Turn on runs the same check and move now. `worca secrets status` says whether the vault can be read
and how many entries it holds. `worca secrets status --check` runs the same test-record round trip without moving anything.

### One Worca home holds the settings keys

`settings.json` lives in your user folder, but its vault references open only with the vault of one Worca home: the one
a start without `WORCA_HOME` uses (the Worca root folder, else your user folder).

- Another Worca home (a second install, or `WORCA_HOME` set) shares the file but cannot read those references: the
  provider and model keys they stand for read as unset there. A key saved from there goes into `settings.json` as
  plain text, never into its own vault. That home shows no "Stored in the secret vault." note on provider and model
  key fields, and Settings, `worca secrets status` and the chat say those keys stay in `settings.json`.
- If an earlier Worca saved provider or model keys into that home's vault, `worca secrets export` run there writes
  them back into `settings.json`. References its vault does not hold are left as they are.
- Changing the Worca root folder is refused while the current folder's vault holds a key that `settings.json` names,
  or while that vault cannot be opened to check. Stop Worca, run `worca secrets export`, start it, change the folder,
  then turn the vault on again. If you edit `root` by hand instead, the keys read as unset until you set it back;
  setting it back from a folder that does not hold them is allowed.
- A key whose save overlaps a root folder change is not saved: save it again.

## Backends

| Machine | Where the vault key is kept |
| --- | --- |
| macOS | macOS Keychain (login keychain) |
| Windows | Windows Credential Manager |
| Linux | Secret Service (GNOME Keyring, KWallet) |
| WSL2 without a Secret Service | Windows DPAPI, wrapped in `worca-vault.key` beside the vault |

There is one key item per Worca home. Without any usable key store, nothing is vaulted and keys stay in the config files, as
before; `worca secrets status` and Settings › General › Secret vault say so.

## The macOS Keychain access prompt

The first time Worca reads its key, macOS may ask whether `node` may use the "worca-cc" item. Choose **Always Allow**
so later starts do not ask again. If you deny it, the store reads as locked: the vault stays closed and saved keys do
not resolve until you allow access and start Worca again.

## Export and downgrade

`worca secrets export` writes every vaulted secret back into its own config file (each file mode 0600
on macOS and Linux), deletes the vault file and its OS key item, turns the vault off (the
[`secretVault.enabled` setting](#the-vault-setting)) and drops the message about moved secrets. It runs only in your
own terminal and asks you to type a word first (see [Terminal-only commands](#terminal-only-commands)). It refuses
while the Worca app runs for the same home. There is no web route for it.

Entries no setting uses any more (a replaced key not yet cleaned up) are deleted with the vault. A secret that cannot
be read from the vault stops the export with its name and nothing changed: clear it in Settings, then run export
again. The same applies after a reset: each key the old vault held has to be cleared or entered again first. If the OS key item cannot be removed, the values are already back in the config files and the vault stays on: run
export again. When the vault is on and no vault file exists, export checks the OS store for a leftover key item, bounded by
the store time limit (10 s), removes it when it can and turns the vault off, also when the key store is missing, locked
or does not answer: that key opens nothing.

The only two ways back to config-file storage are `worca secrets export` and turning the vault off in the settings file,
which covers new keys only: with the vault off, keys you save go to the config file again, but the ones already in the
vault stay there until you export.

Moved-aside vault copies (`worca-vault.enc.unreadable-…`) are not removed by export. Delete them by hand once you no
longer need them.

## The one-time message

After a migration that moved at least one secret, Worca lists the moved keys by name (never a
value), with the backend:

- in the terminal, on stderr, at each `worca models`, `worca proxy`, `worca container` or pipeline start;
- in Settings › General › Secret vault.

Run `worca secrets ack` or press **Got it** in Settings to dismiss it. Either one clears the message for both places.

## Terminal-only commands

`worca secrets export`, `worca secrets reset` and `worca secrets ack` run only in a person's own terminal. Each one
needs a terminal for both input and output. It shows a word, such as `EXPORT-K7QF`, and acts only when you type that
word back. The word changes each time.

This is on purpose. There is no `--yes`, and no variable turns it off. A script, a pipe, a scheduled job or an agent
has no terminal, so it is refused at once, before anything is read. An agent started by Worca is also refused by
`WORCA_HOST_PID`. That check stays, but it is not the only one: an agent could clear a variable, but it cannot get a
terminal from it.

In a script, do not run them. Export is a manual recovery step: you take a vault back to plain files by hand, with the
Worca app stopped. To reset an unreadable vault without a terminal, use Reset in Settings › General › Secret vault. It
has its own confirm. It refuses an agent where agents run as their own user (agent isolation); otherwise agents run
as you.

## A locked store

A locked key store (a locked keychain, a Secret Service that asks for a password, or one that does not answer within
10 s) keeps the vault closed: saved keys do not resolve, and once something is vaulted, saves are refused rather than
written to the config file.
While nothing is vaulted yet, keys stay in their config files, and a save lands there. The same holds when the store
refuses the write and read check or the first write.
Unlock the store, then run `worca secrets status` again or reopen Settings.

## A lost key item and `worca secrets reset`

If the OS key item is deleted, or the vault was written with another key, the vault cannot be read. `worca secrets
reset` moves the unreadable vault aside (`worca-vault.enc.unreadable-…`) so a new one can start; it asks first and
keeps the OS item. The secrets in the moved file are lost: enter them again.

## What file theft does and does not cover

The vault protects your secrets when someone copies Worca's files without the OS key store: a backup, a synced folder,
a stolen disk image. It does not protect them from a program running as you on the same machine: that program can ask
the key store just as Worca does. Agents that Worca runs are kept away from the vault files and the key store commands
by their deny rules, which guard against mistakes, not against a determined attacker.

## The accepted risk of an older vault file

A vault file restored from an older backup opens with the same key and brings back the secrets it held then,
including keys you have since rotated or removed. Worca accepts that risk. A file changed outside Worca, or one
encrypted with another key, is refused and never used.

## The WSL2 DPAPI path

On WSL2 without a Secret Service, the vault key is wrapped by Windows DPAPI for your Windows user through Windows
PowerShell at its fixed path. The key travels only on the child's standard input, never on its command line. This path
is unverified on real hardware: report anything that does not work.

## The vault setting

The choice is `secretVault.enabled` in `settings.json`, on when unset. Only `false` is stored:
`"secretVault": { "enabled": false }`. `worca secrets export` sets it, and **Turn on** in Settings › General › Secret
vault removes it.

With it off and no vault file, the vault is off: keys are saved in the config files and the OS key store is not asked.
With it off while a vault file exists, your keys are not stranded: Worca still reads every vaulted key, at start too,
and a key you remove or replace is still cleaned out of the vault. New keys you save go to the config file.
`worca secrets status` and `worca doctor` say the vault is still in use and name `worca secrets export`. Turning the
setting off while a migration runs stops it before its next step: what it already moved stays readable, the rest stays
in the config files.

## With the other setups

The vault adds encryption at rest. It works where Worca runs natively on your machine: the Native, Local sandbox
(Docker) and E2B sandbox setups. In the two sandbox setups the vault stays on your machine, with Worca.

- It is not a sandbox. An agent that runs as your OS user can ask the key store, just as Worca does. Only the guardrail
  rules hold it back.
- A sandboxed run never gets a model key, the vault file or a vault reference. Worca reads a vaulted model key on your
  machine and signs the model calls there. An MCP server secret that a run uses still reaches that run, vaulted or
  not, as described in [Security overview](security-overview.md#known-limits).
- In a container it does nothing. A container has no OS key store, so the Hardened box, a Shared instance and the
  plain container say **Not available in a container**, and nothing is moved there. The egress sidecar holds the
  corporate proxy login. The [credential broker](credential-broker.md) keeps the model key out of the box.
- A login the operator manages (`WORCA_EGRESS_LOGIN_FILE`) is never touched, and the vault never takes a login the
  egress sidecar saved.
