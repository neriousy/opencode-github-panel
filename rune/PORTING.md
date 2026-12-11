# Porting the panel to OpenCode (Rune)

This folder (`rune/`) is the OpenCode (Rune) version of the panel's GUI: a Rune plugin (Psychoscript, CommonJS).
The server part (`src/index.ts`, `src/rpc.ts`, `src/backend.ts`, `src/agent.ts`, `src/review.ts` …) is unchanged and
shared: Rune talks to it over the server's plugin RPC. The Electron GUI (`src/*.tsx`, `src/window.tsx`,
`dist/gui-experimental.cjs`) stays as it is for OpenCode Desktop; **it is the spec** for what the Rune version must do.
Goal: full feature parity with the Electron GUI, in Rune's native `ui.*` nodes.

## Where things are

- Rune plugin API reference (contract 1.19, ~5400 lines; grep it, don't read it whole):
  `/private/var/folders/qb/lb3gt2zx0hv8f6zcndd_ts5m0000gn/T/opencode/rune-dev/crates/opencode-plugin-spec/docs/api.md`
- Walkthrough: `…/rune-dev/crates/opencode-plugin-spec/docs/writing-a-plugin.md`
- Type declarations: `…/rune-dev/plugins/opencode.d.ts`, `…/rune-dev/plugins/types/{plugin,ui}.d.ts` (copied into `rune/types/`)
- Built-in plugins to copy patterns from (real, shipping code): `…/rune-dev/plugins/<name>/` — especially
  `review` (side tab with diffs, change tree), `browser` (panels, menus, dialogs, popovers, commands, composer),
  `goal` (composer pill + server RPC + `rpc.*` events), `context`, `usage`, `btw`, `details`, `ssh`.
- Rune app source (only when the docs are unclear): `…/rune-dev/apps/desktop/src/plugin_host/`.
- Electron GUI being ported: `src/*.tsx` in this repo; data shapes: `src/schemas.ts`; i18n strings: `src/i18n/*.ts`.

`…/rune-dev` = `/private/var/folders/qb/lb3gt2zx0hv8f6zcndd_ts5m0000gn/T/opencode/rune-dev` (read-only checkout of rune-desktop `origin/dev`).

## Hard rules

- CommonJS only: `require("./x")`, `module.exports = …`. No ESM `import`/`export`. Plain `.js` with JSDoc types.
- No DOM, no CSS, no Solid, no npm packages. Only `require("@opencode/plugin")`, `require("@opencode/ui")`,
  `require("@rune/signal")`, the `task` global, host services (`ctx.GetService`) and local modules.
- Render callbacks are synchronous and must not await. Do async work in handlers/`task.spawn`, store results in plugin
  state, then fire a signal. Wrap renders in `view.Memo(key, version, build)`; use `ui.virtualList` for long lists.
- Colors only through semantic tokens (see api.md "Semantic tokens"), icons only from `IconName`.
- All user-visible strings through `I18n.T(key, params)`; keys live in `rune/locales/en.json` (see "Strings").
- Keep files under ~800 lines; split by feature.

## Talking to the backend

All git/gh work goes through the server part's RPC `github-panel` — never spawn git/gh from the Rune plugin
(the repo may live on a remote server). Wire format, verified against a live server:

```
POST /api/rpc/github-panel/<method>?location%5Bdirectory%5D=<url-encoded session directory>
body: { "input": <method input as JSON> }
200 → { "output": <method output> }
error → { "_tag": "RpcError", "type": "...", "message": "..." }   (type "rpc.unavailable" = plugin not loaded yet at
that location: plugins load lazily per directory, so retry with backoff and show "loading", don't treat as fatal)
```

Use `Server.RequestAsync("POST", path, { input }, { server })` (NOT `Server.RpcAsync`, it can't pass the location).
Method names and input/output shapes: `methods` / `serverMethods` in `src/schemas.ts` (the Electron transport
`src/transport.ts` shows queueing/priorities; `rune/rpc.js` reimplements that).
Server events: `Server.OnEvent("rpc.github-panel.", { server: "*" })` → `event.type` is `rpc.github-panel.<name>`,
`event.data` the payload (`events` in `src/schemas.ts`: changed, item, run, inbox, agent, review, board).

Things the Electron GUI did through the app (sessions, worktrees, composer, tabs, dialogs) map to Rune services:
`Sessions`, `Server.RequestAsync` against the OpenCode HTTP API (`/api/session…`), `Composer`, `Tabs`, `Dialog`,
`Popover`, `Menu`, `Toast`, `Links`, `Commands`, `Layout`, `Store`, `Timeline`. Grep api.md for each.

## Strings

`rune/locales/en.json` is generated: each feature keeps its own flat catalog in `rune/locales/src/<feature>.json`
(keys prefixed with the feature, e.g. `changes.commit`), and `bun scripts/rune-locales.ts` merges them into
`rune/locales/en.json` (fails on duplicate keys). Run it after editing strings. Reuse the English text of
`src/i18n/*.ts` so the two GUIs read the same.

## Checking your work

From the repo root:

```
bun run rune:check        # tsc against rune/types (checkJs), locales merge, require graph sanity
```

Live: `rune/README.md` explains running the installed Rune app with this folder (`--plugin-dir rune --plugin-hot`).
## Feature ownership (parallel work)

Several agents work at once, one per feature. Each owns ONLY:

- `rune/features/<feature>.js` (exists as a stub with the exports other features call — keep those signatures),
- optional submodules `rune/features/<feature>/*.js`,
- its catalog `rune/locales/src/<feature>.json`,
- new icons `rune/icons/<feature>-*.svg` (plugin icons go by file name; `rune/icons/pr-*.svg` exist).

Do not edit anything else: `init.js`, `nav.js`, `rpc.js`, `store.js`, `repo.js`, `prefs.js`, `format.js`,
`features/{panel,commands,header,index}.js`, `types/*`, `package.json`, `scripts/*`. The `item` feature also owns
`rune/widgets.js` (shared state icons/chips, labels, relative time, run status, loading/empty/error, foldable groups,
`attempt` for writes with an error toast) — others use it as is. Need something from a file you don't own? Work around
it inside your feature and list it under **Foundation requests** in your final report.

Cross-feature calls go through the stub exports, e.g. `require("./branches.js").branchBar(app, view)`,
`require("./pr.js").files(app, view, item)`, `require("./agent.js").rowMark(app, repo, number)`,
`require("./work.js").startWork(app, issue)`. They return null/[] until their owner implements them, so draw
nothing in that case.

The foundation is committed (`git show HEAD:<path>` gives every file's stub). Other agents' files change under you:
when `bun run rune:check` fails in a file you don't own, ignore it (filter tsc output to your paths). When the live
harness fails to load the plugin because of another feature's file, copy `rune/` to a temp dir, put back that file's
stub from `git show HEAD:rune/features/<other>.js`, and point `--plugin` there. Don't commit.

## Live check

```
bun scripts/rune-shot.ts --plugin rune --dir <a git repo with a GitHub remote, e.g. /Users/neriousy/programming/opencode> \
  --command "Toggle Git panel" --wait 4 --click "Pull requests" --wait 3 --out <your own temp dir>
```

It runs the installed Rune headless with its own data dirs (never the user's app), opens a session, then
writes `screenshot.png` (look at it with the read tool), `tree.txt` and `app.log`. `--help` lists `--click`, `--type`,
`--keys`, `--screenshot <name>` for intermediate shots. No hot reload: run it again after edits. Only warnings and
errors of the plugin reach `app.log`; use `console.warn` for temporary debugging and remove it after.
Never run git/gh writes against real repositories for testing (no pushes, commits, comments, closes on GitHub);
read-only RPC methods are fine. For write paths, verify the RPC call shape against `src/schemas.ts` and stop there.