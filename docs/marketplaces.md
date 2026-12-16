# Plugin marketplaces

A marketplace is a git repo, on a host or a local git checkout, with plugin folders laid out the right way. There is
no server, registry or special software behind it. Worca clones the repo, reads the files and lists what it finds.
Nothing in it runs until someone installs a plugin from it.

This page covers publishing one. For using marketplaces see [Plugins](plugins.md). For writing a plugin see the
[authoring guide](../.claude/skills/creating-worca-cc-plugins/SKILL.md).

## Layout

Each plugin is a folder with a `worca-cc-plugin.json`:

```
my-marketplace/
  worca-cc-marketplace.json
  plugins/
    my-plugin/
      worca-cc-plugin.json
    another-plugin/
      worca-cc-plugin.json
```

Only committed files count. A plugin the repo does not commit is not there, and a plain folder without `.git` is not a
marketplace. In a local checkout, commit and then run `worca marketplace refresh`.

## worca-cc-marketplace.json

The index is optional, and it is the complete plugin list when present:

```json
{
  "name": "My Team Plugins",
  "description": "Plugins we share",
  "plugins": ["plugins/my-plugin", "plugins/another-plugin"]
}
```

- `name` is required. `description` is optional. `plugins` is an array of folders relative to the repo root.
- A folder may sit at any depth. Segments use only letters, digits, `.`, `_` and `-`. An absolute path, a `.` or `..`
  segment, an empty segment (`a//b`), a backslash, a segment that starts with `-` or a trailing `/` is skipped with a
  warning, and so is a folder with no `worca-cc-plugin.json`.
- A file that is not valid, or has no `name` or `plugins` array, is ignored and Worca falls back to the scan below.

Without the file, Worca scans the repo root and its direct subfolders for a `worca-cc-plugin.json`, so 0 to 1 levels
deep. The marketplace is then named `owner/repo` for a GitHub repo, the last two path segments of another git URL, or
the folder's name for a local checkout.

Worca's own [`worca-cc-marketplace.json`](../worca-cc-marketplace.json) is a real example.

## Getting plugins into it

Package a workflow, with its agents, scripts and skills, as a plugin folder with **Export…** on a saved workflow
(Expert level) or `worca workflow export <id> --format plugin --target <dir>`. More › **Share as plugin** on the
Models page packages your global models instead. It writes a folder only and cannot open a pull request.

Then either commit the folder yourself, or let Worca open the pull request: `worca workflow export <id> --format
plugin --marketplace <id>` (add `--draft` for a draft PR), or the Export dialog. Worca adds `plugins/<name>/` and the
entry in `worca-cc-marketplace.json` (with no index, `<name>/` at the repo root), on a branch named
`worca/plugin/<name>`. When the marketplace already lists a plugin of that name in another folder, such as
`tools/<name>/`, Worca updates that folder instead, and it refuses a plugin that sits at the repo root. It never
pushes to the base branch. `--dry-run` shows the plan and the PR body and pushes nothing. Find the
`<id>` with `worca marketplace list`.

That needs:

- git, and the GitHub CLI (`gh`) for a GitHub marketplace.
- the marketplace registered in Worca, and a repo on github.com or Azure DevOps. A local checkout, GitHub
  Enterprise, Bitbucket and other hosts cannot take a pull request this way.
- a credential for that host. Without push access Worca pushes to a fork instead, which only GitHub allows. On
  Azure DevOps you need push access.
- when your deployment sets `WORCA_CLONE_ALLOW`, the repo has to be on that list.

Worca refuses a plugin that fails validation, that has a credential in its files, or whose files the marketplace's
`.gitignore` would drop.

## Versions and updates

An install is pinned to a commit SHA. A marketplace added by hand follows its default branch. Refresh to pick up new
commits (`worca marketplace refresh`), and only what is committed and pushed counts.

Set `version` to `x.y.z` in `worca-cc-plugin.json` and bump it for each change. Users are then offered the update.
Without a `version`, the commit SHA is the version, and no update is named in advance. A re-export through Worca
bumps the patch number of a plain `x.y.z` version for you (`--keep-version` skips that). Any other version, such as
`1.2.0-beta`, is not bumped, and the export stops until you set a plain `x.y.z`.

## Before you push

```
worca plugin validate ./plugins/my-plugin --strict
worca plugin doctor my-plugin
```

`--strict` makes unknown manifest fields errors. Add `--run-cases` to run the scripts' sample cases. `doctor` checks
an installed plugin, so `worca plugin link ./plugins/my-plugin` first to try it from the folder. A part Worca
ignored shows as a problem under Marketplace › Installed › **Needs attention**.

## Sharing it

Push the repo. Users add it with:

```
worca marketplace add <github-url | owner/repo | local-path>
```

or Marketplace › **Add marketplace**, then install from the Browse tab or with `worca plugin install <name>`. Pass
`--marketplace <id>` when two marketplaces list the same name. The consent screen is described in
[Plugins](plugins.md#what-you-agree-to).

`worca marketplace remove <id>` removes the listing. Installed plugins keep working, and `worca plugin update` still
updates them.

To replace the built-in marketplace for a team, set `WORCA_BUILTIN_MARKETPLACE` to your repo's URL. See
[The built-in marketplace](plugins.md#the-built-in-marketplace).

## From an empty repo to an install

1. `git init` a repo and make `plugins/my-plugin/worca-cc-plugin.json`. `worca plugin init my-plugin --dir
   plugins/my-plugin` scaffolds it.
2. Add `worca-cc-marketplace.json` listing `plugins/my-plugin`.
3. Run `worca plugin validate plugins/my-plugin --strict`, then commit and push.
4. `worca marketplace add <owner/repo>` and `worca plugin install my-plugin`.
