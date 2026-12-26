# Git & GitHub for OpenCode Dev

The Rune half of this plugin: a Psychoscript (CommonJS) plugin that opens a session's Git and
GitHub in the side panel. It draws with Rune's native `ui.*` nodes and talks to the server part
in [`../src`](../src) over its `github-panel` RPC, so a repository on another machine works the
same as a local one.

It has every feature of the Electron panel (see the [main README](../README.md)): Changes, History,
pull requests and issues, issue and pull request tabs with reviews, CI runs, the inbox, the agent's
approval queue and composer pill, Start working, triage and GitHub links in the timeline. Each
feature is a module in `features/` (see [Adding a feature](#adding-a-feature)).

View ids follow the Electron definition (`src/definition.ts`): `changes`, `graph` (the
History tab), `pulls` and `issues`.

```
rune/
  plugin.toml          manifest (id github-panel, contract 1.20)
  init.js              window half: builds `app`, registers feature modules
  rpc.js               github-panel RPC client: queue by rank, rpc.unavailable retries
  store.js             the per-window query cache (the TanStack replacement)
  repo.js              routed session's repository: overview poll, branch PR
  nav.js               views, pages, item tabs (Rune instance tabs)
  prefs.js             the stored preferences from src/definition.ts
  format.js            error messages
  features/            one module per feature, registered in features/index.js
  locales/src/*.json   flat catalogs merged into locales/en.json
  types/               opencode.d.ts, types/*.d.ts and this plugin's typedefs
  tsconfig.json        checkJs against types/
scripts/rune-locales.ts   merges locales/src/*.json -> locales/en.json
scripts/rune-requires.ts  checks every relative require resolves
```

## Differences from the Electron panel

Everything the Electron panel does is here, drawn with Rune's own nodes. Where Rune's plugin API has no equivalent,
the closest one is used:

- **Timeline mentions**: github.com links to issues, pull requests, runs and commits open their tab, and a message's
  right-click menu has *Open in a new tab* and *Copy references*. Bare `#123` text isn't turned into a link and there
  are no hover cards: Rune draws the timeline's Markdown itself and gives plugins no way to style or hover its text.
  ⌘-click opens the tab too (link handlers don't see modifier keys); middle-click opens the browser.
- **Quoting a selection** into the chat works where Rune offers it (the timeline's own toolbar); the panel's diffs,
  logs and items have *Add to chat* instead.
- **Inline review comments**: Rune's diff view has no line widgets, so review threads and draft comments are listed
  under each file, and a new line comment is added with a small line / side / text form.
- **Commit graph**: lanes and dots are exact; bends between lanes are stepped rather than smooth curves, and dashed
  borders are solid.
- **Long text** is folded by line count, since plugins can't measure laid-out text; job logs wrap long lines.
- **Strings** are English. Relative times follow the app's language.
## Run it

OpenCode Dev keeps one process per data folder, so quit a running copy first; a second launch
hands its arguments to the running one and `--plugin-dir` is not read again. Run this from the
repository root (the command writes `$PWD/rune` out in full when run elsewhere).

```sh
"/Applications/OpenCode Dev.app/Contents/MacOS/opencode-desktop" \
  --plugin-dir "$PWD/rune" --plugin-hot
```

- `--plugin-dir` takes this plugin folder (it has `plugin.toml`) or a folder of plugin folders.
  Plugins from it run without the trust prompt.
- `--plugin-hot` reloads the plugin when a file in it is saved. Settings › Extensions › Plugins
  also has Reload, and a switch to turn it off.
- `opencode-desktop --plugin-index` prints each plugin, where it runs from and what it
  contributed.

The session's **server** must have the server part loaded for the folder it works in (the
`opencode-github-panel` entry in that server's `opencode.jsonc`, with `gh` signed in). Without
it, calls retry with backoff and then fail with the server's message, shown in the panel's
repository line.

## Install it

Symlink the folder into the app's plugin folder so every launch picks it up:

```sh
mkdir -p "$HOME/Library/Application Support/rune-opencode/plugins"
ln -s "$PWD/rune" "$HOME/Library/Application Support/rune-opencode/plugins/github-panel"
```

On first launch the app asks *Enable plugin "Git & GitHub"?*. The panel needs `server-write` because
even reading the repository uses a POST request to the server plugin. The answer is kept for the files'
SHA-256, so an edit asks again (or reloads directly with `--plugin-hot`). Settings › Extensions ›
Plugins can turn it off; removing the symlink uninstalls it.

## Check it

From the repository root:

```sh
bun run rune:check
```

That merges the locale catalogs (`rune:locales`), type-checks the plugin with `tsc` against
`rune/types` (`rune:typecheck`, `allowJs` + `checkJs`), and checks that every `require("./…")` in
every `.js` under `rune/` resolves (`rune:requires`).

## Adding a feature

`init.js` builds one `app` object and calls `register(app)` on each module in
`features/index.js`. Add a file there, export `register`, and add one line:

```js
module.exports = [require("./panel"), require("./commands"), require("./header"), require("./changes")];
```

`app` is:

```ts
{
  ctx,        // WindowContext: AddPanel, AddCommand, AddSlot, CreateSignal, GetService…
  services,   // lazy host services (Sessions, Layout, Menu, Dialog, Toast, I18n…)
  rpc,        // rpc.call(method, input, { rank }) · rpc.on(name, fn) · rpc.directory() · rpc.server()
  store,      // store.query(key, (rank) => fetch, { staleMs }) · invalidate(prefix) · setData(key, data)
  repo,       // sessionId() · directory() · cwd() · overview() · remote() · slug() · branch() · upstream()
              // ahead() · behind() · defaultBranch() · files() · fileCount() · operation() · pull() · refresh()
  prefs,      // get() · set(patch) · update(draft => …) · version()
  nav,        // views · pages · itemTabs · labels · show(view) · showPage(page) · openItem(…) · …
  t,          // I18n.T(key, params) against locales/en.json
  signals,    // changed.Fire() · nav.Fire() after changing what a render reads
}
```

A renderer reads cached data synchronously and never awaits. Start fetches in event handlers,
tasks or through `store.query`, which kicks one itself and asks for a redraw when it lands. Put
`signals.changed.Version()`, `signals.nav.Version()` and the locale id in `view.Memo` versions.

### A tab body

```js
function register(app) {
    app.nav.views.changes = (view, props) =>
        view.Memo("ghp-changes", `${app.signals.changed.Version()}:${app.nav.view()}`, () =>
            ui.col({ w: "full", h: "full", pad: 12 }, [ui.text(app.t("changes.empty"))])
        );
}
```

### An item tab

An issue, pull request, CI run or commit opens in its own tab of the session's strip. Rune calls
this an *instance panel*: `AddPanel` has a `list(sessionId, open)` and
`Layout.OpenPanel("main", { instance })` opens one tab per instance id, keyed
`github-panel:<instance>`. The ids match the Electron tabs (`src/tabs.ts`):
`ref~owner~repo~123`, `run~owner~repo~7`, `commit~owner~repo~<sha>`.

```js
app.nav.itemTabs.item = (view, props, target) => ItemView(app, view, props, target);
app.nav.labels.item = (view, props, target) => /* a tab label, or leave it out */ null;
app.nav.openItem({ repo: "owner/repo", number: 123, kind: "issue" });
```

`nav.show`/`openItem`/`openRun` open the side panel and select the tab. Pages opened over the
tabs (inbox, runs, activity, board) come from `nav.pages` through `nav.openInbox()`,
`nav.openRuns()`, `nav.openActivity()` and `nav.openBoard()`.

### Strings

Keep a flat catalog per feature in `rune/locales/src/<feature>.json`, keys prefixed with the
feature (`changes.commit`). Run `bun run rune:locales` after editing; it fails on duplicate keys
and writes `rune/locales/en.json`.

### RPC

All git and `gh` work goes through the server part, never a process started here:

```js
const overview = await app.rpc.call("overview", { cwd }, { rank: 2 });
const stop = app.rpc.on("changed", (data) => { /* data.cwd, data.remote, data.pulls */ });
```

Ranks are `0` writes, `1` reads the user waits for, `2` background refreshes. At most two calls
run at once per server and at most one of them is rank 2. Method names and shapes are in
`../src/schemas.ts`; event names in its `events` record.