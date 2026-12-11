// The Pull requests and Issues tabs (src/search.tsx SearchList, ItemRow): a GitHub search a page
// at a time, its presets and saved searches, filters and sort, qualifier suggestions, rows with
// state, labels, checks and age, keyboard navigation, bulk selection and row menus. Rows only
// build where they show; a page loads as the list nears its end.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const format = require("../../format.js");
const query = require("./query.js");
const toolbar = require("./toolbar.js");
const bulk = require("./bulk.js");
const dialogs = require("./dialogs.js");
const replies = require("./replies.js");

const REFRESH_MS = 60_000;
const LIST_KEYS = ["j", "k", "x", "a", ".", "slash", "Enter", "mod+Enter", "Escape", "mod+a", "ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp", "shift+x", "shift+f10"];

const HINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true });
/** @typedef {{ labels: GhPanel.Label[], people: string[], milestones: string[] }} RepoMeta */

const field = require("./field.js");
const keys = require("./keys.js");
const rowView = require("./row.js");
const { contextOf, stateOf, redraw, itemsOf } = require("./state.js");

/**
 * @typedef {Object} ListState
 * @property {"pr" | "issue"} kind
 * @property {string | undefined} repo
 * @property {string | null} query
 * @property {GhPanel.SearchPage[]} pages
 * @property {string | null} cursor
 * @property {number | undefined} total
 * @property {boolean} loaded
 * @property {boolean} loading
 * @property {boolean} refreshing
 * @property {string | undefined} error
 * @property {string | undefined} moreError
 * @property {boolean} loadingMore
 * @property {number} active
 * @property {Set<number>} selected
 * @property {number | undefined} anchor
 * @property {number | undefined} since
 * @property {string | undefined} seenKey
 * @property {boolean} wantMeta
 * @property {number} fetchedAt
 * @property {{ first: number, last: number }} visible
 * @property {number} highlight
 * @property {boolean} suggesting
 * @property {boolean} focused
 * @property {string} text
 * @property {string} search
 * @property {number} caret
 * @property {number | undefined} timer
 * @property {number} scrollTo
 * @property {number} generation
 * @property {boolean} applying
 */

/**
 * @typedef {Object} SearchContext
 * @property {ScriptSignal} signal
 * @property {{ pr: Editor, issue: Editor }} editors
 * @property {Map<string, ListState>} states
 * @property {string | undefined} focusOwner
 * @property {string | undefined} activeKey
 * @property {"pr" | "issue" | undefined} activeKind
 * @property {boolean} menuOpen
 * @property {number | undefined} prefetchTimer
 * @property {Set<string>} prefetching
 * @property {boolean} disposed
 */


/** @param {GhPanel.App} app */
function register(app) {
    const context = contextOf(app);
    dialogs.register(app);
    replies.register(app);
    field.attach(app, context);
    stateOf(app, "pr");
    stateOf(app, "issue");
    app.ctx.Disposing.Connect(() => {
        context.disposed = true;
        if (context.activeKey !== undefined) {
            saveSeen(app, context.activeKey);
            context.activeKey = undefined;
        }
    });
    task.spawn(async () => {
        while (!context.disposed) {
            await task.wait(1);
            if (context.disposed) {
                return;
            }
            if (context.activeKey !== undefined && (app.nav.page() !== undefined || app.nav.view() !== context.activeKind)) {
                saveSeen(app, context.activeKey);
                context.activeKey = undefined;
            }
            if (context.focusOwner !== undefined && (app.nav.page() !== undefined || app.nav.view() !== context.focusOwner)) {
                context.focusOwner = undefined;
            }
        }
    });
}

/**
 * A tab body.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {"pr" | "issue"} kind
 */
function view(app, view, props, kind) {
    const context = contextOf(app);
    const state = stateOf(app, kind);
    syncRepo(app, context, state, kind);
    const stored = query.storedSortOf(app, kind);
    const sort = query.sortIdOf(app, kind, state.search);
    const base = query.baseOf(app, kind, state.repo);
    syncQuery(app, context, state, kind, query.composeQuery(base.query, state.search, stored));
    const meta = metaOf(app, state);
    const version = `${context.signal.Version()}:${app.signals.changed.Version()}:${app.signals.nav.Version()}:${app.ctx.GetService("I18n").Locale().id}:${kind}:${state.repo ?? ""}:${props.active}`;
    return view.Memo(`ghp-lists-${kind}`, version, () => build(app, view, props, kind, context, state, base, sort, meta));
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {"pr" | "issue"} kind
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {{ id: string, query: string, saved?: any }} base
 * @param {string} sort
 * @param {RepoMeta | undefined} meta
 */
function build(app, view, props, kind, context, state, base, sort, meta) {
    const repo = state.repo;
    const items = itemsOf(state);
    const compact = app.prefs.get().compactRows === true;
    const checks = checksOf(app, state);
    const headerState = field.header(app, context, kind, state, base, sort, meta);
    const children = [toolbar.header(app, view, kind, state, headerState)];
    const chipRow = toolbar.chips(app, state, headerState);
    if (chipRow !== null) {
        children.push(chipRow);
    }
    const bar = bulk.bar(app, view, kind, repo, state, items, {
        clear: () => keys.clearSelection(app, context, state),
        selectAll: () => keys.selectAll(app, context, state),
        refresh: () => refreshRepo(app, repo),
    });
    if (bar !== null) {
        children.push(bar);
    }
    if (repo === undefined) {
        children.push(widgets.empty(app.t("lists.noRemote")));
    } else if (!state.loaded && state.loading) {
        children.push(widgets.loading(app.t("lists.loading")));
    } else if (state.error !== undefined && state.pages.length === 0) {
        children.push(errorState(app, state, () => startFirst(app, context, state, kind, state.query ?? ""), () => field.clearFilters(app, context, state, kind)));
    } else if (state.loaded && items.length === 0) {
        children.push(emptyState(app, state, () => field.clearFilters(app, context, state, kind)));
    } else {
        children.push(listNode(app, view, props, kind, context, state, items, checks, compact));
    }
    if (repo !== undefined && state.loaded && state.cursor !== null) {
        children.push(moreRow(app, context, state, kind));
    }
    return ui.col({ key: `lists-${kind}`, w: "full", grow: 1, minH: 0, fill: "bg-base" }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {"pr" | "issue"} kind
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {GhPanel.SearchItem[]} items
 * @param {Map<number, string>} checks
 * @param {boolean} compact
 */
function listNode(app, view, props, kind, context, state, items, checks, compact) {
    const focusKey = `lists-${kind}-rows`;
    const page = kind === "pr" ? "pulls" : "issues";
    if (!props.active && context.focusOwner === page) {
        context.focusOwner = undefined;
    }
    if (props.active && app.nav.view() === page && app.nav.page() === undefined && context.focusOwner !== page) {
        context.focusOwner = page;
        task.delay(0.1, () => app.ctx.GetService("Layout").Focus(focusKey));
    }
    return ui.frame(
        {
            key: focusKey,
            w: "full",
            grow: 1,
            minH: 0,
            focusable: true,
            keys: LIST_KEYS,
            onKey: (event) => keys.onKey(app, context, state, kind, event),
        },
        [
            ui.virtualList({
                key: `${focusKey}-list`,
                w: "full",
                h: "full",
                count: items.length,
                estimatedRowHeight: compact ? query.ROW.compact : query.ROW.comfortable,
                // Checks, agent marks and other cached reads come through the store; a row that
                // shows one has to be built again when it changes.
                version: `${context.signal.Version()}:${state.pages.length}:${compact}:${state.since ?? 0}:${app.store.version()}`,
                rowKey: (index) => String(items[index].number),
                scrollToIndex: state.scrollTo,
                onVisibleRows: (event) => {
                    state.visible = { first: event.first === undefined ? 0 : event.first, last: event.last === undefined ? 0 : event.last };
                    if (state.visible.last >= items.length - 10 && state.moreError === undefined) {
                        loadMore(app, context, state, kind);
                    }
                },
                renderRow: (index) => rowView.row(app, view, kind, context, state, items[index], index, checks, compact),
            }),
        ]
    );
}

/* Fetching. */

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 */
function syncRepo(app, context, state, kind) {
    const repo = app.repo.slug();
    if (state.repo === repo) {
        return;
    }
    if (state.seenKey !== undefined) {
        saveSeen(app, state.seenKey);
    }
    state.repo = repo;
    state.query = null;
    state.pages = [];
    state.cursor = null;
    state.total = undefined;
    state.loaded = false;
    state.loading = false;
    state.refreshing = false;
    state.error = undefined;
    state.moreError = undefined;
    state.loadingMore = false;
    state.fetchedAt = 0;
    state.active = 0;
    state.selected.clear();
    state.anchor = undefined;
    state.scrollTo = 0;
    state.text = "";
    state.search = "";
    state.caret = 0;
    state.suggesting = false;
    state.highlight = -1;
    if (state.timer !== undefined) {
        clearTimeout(state.timer);
        state.timer = undefined;
    }
    state.applying = true;
    context.editors[kind].SetText("");
    state.applying = false;
    state.seenKey = repo === undefined ? undefined : `${repo}:${kind}`;
    state.since = state.seenKey === undefined ? undefined : seenOf(app, state.seenKey);
    context.activeKey = state.seenKey;
    context.activeKind = kind;
}

/** @param {GhPanel.App} app @param {string} key */
function seenOf(app, key) {
    const seen = app.prefs.get().seen;
    return seen !== null && typeof seen === "object" && typeof seen[key] === "number" ? seen[key] : undefined;
}

/** @param {GhPanel.App} app @param {string} key */
function saveSeen(app, key) {
    app.prefs.update((draft) => {
        draft.seen = { ...(draft.seen === undefined ? {} : draft.seen), [key]: Date.now() };
    });
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} composed
 */
function syncQuery(app, context, state, kind, composed) {
    if (state.repo === undefined) {
        return;
    }
    if (state.query !== composed) {
        startFirst(app, context, state, kind, composed);
        return;
    }
    if (state.loaded && !state.loading && !state.refreshing && state.fetchedAt > 0 && Date.now() - state.fetchedAt > REFRESH_MS) {
        refreshFirst(app, context, state, kind);
    }
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} composed
 */
function startFirst(app, context, state, kind, composed) {
    state.query = composed;
    state.generation += 1;
    state.pages = [];
    state.cursor = null;
    state.total = undefined;
    state.loaded = false;
    state.loading = true;
    state.refreshing = false;
    state.error = undefined;
    state.moreError = undefined;
    state.loadingMore = false;
    state.active = 0;
    state.selected.clear();
    state.anchor = undefined;
    state.scrollTo = 0;
    fetchFirst(app, context, state, kind, state.generation, false);
}

/** @param {GhPanel.App} app @param {SearchContext} context @param {ListState} state @param {"pr" | "issue"} kind */
function refreshFirst(app, context, state, kind) {
    if (state.loading || Date.now() - state.fetchedAt < 1_500) {
        return;
    }
    state.generation += 1;
    state.refreshing = true;
    fetchFirst(app, context, state, kind, state.generation, true);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {number} generation
 * @param {boolean} keep
 */
function fetchFirst(app, context, state, kind, generation, keep) {
    const repo = state.repo;
    const queryText = state.query;
    if (repo === undefined || queryText === null) {
        return;
    }
    task.spawn(async () => {
        try {
            const page = await app.rpc.call("search", { repo, kind, query: queryText, cursor: null }, { rank: 1 });
            if (generation !== state.generation) {
                return;
            }
            if (keep && state.pages.length > 0) {
                state.pages = [page, ...state.pages.slice(1)];
            } else {
                state.pages = [page];
                state.cursor = page.cursor;
            }
            if (state.pages.length === 1) {
                state.cursor = page.cursor;
            }
            state.total = page.total;
            state.loaded = true;
            state.error = undefined;
            state.fetchedAt = Date.now();
        } catch (error) {
            if (generation !== state.generation) {
                return;
            }
            if (!keep || state.pages.length === 0) {
                state.error = format.message(error);
                state.loaded = true;
            } else {
                // Keep the rows already read, and wait a full refresh period before asking again:
                // a server that is down must not be retried on every redraw.
                state.fetchedAt = Date.now();
            }
        } finally {
            if (generation === state.generation) {
                state.loading = false;
                state.refreshing = false;
                redraw(app, context);
            }
        }
    });
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 */
function loadMore(app, context, state, kind) {
    const repo = state.repo;
    const queryText = state.query;
    if (repo === undefined || queryText === null || state.cursor === null || state.loading || state.loadingMore || state.moreError !== undefined) {
        return;
    }
    state.loadingMore = true;
    const generation = state.generation;
    const cursor = state.cursor;
    redraw(app, context);
    task.spawn(async () => {
        try {
            const page = await app.rpc.call("search", { repo, kind, query: queryText, cursor }, { rank: 1 });
            if (generation !== state.generation) {
                return;
            }
            state.pages = [...state.pages, page];
            state.cursor = page.cursor;
            state.total = page.total;
            state.moreError = undefined;
        } catch (error) {
            if (generation === state.generation) {
                state.moreError = format.message(error);
            }
        } finally {
            if (generation === state.generation) {
                state.loadingMore = false;
                redraw(app, context);
            }
        }
    });
}

/** @param {GhPanel.App} app @param {ListState} state @returns {RepoMeta | undefined} */
function metaOf(app, state) {
    if (!state.wantMeta || state.repo === undefined) {
        return undefined;
    }
    const repo = state.repo;
    const entry = app.store.query(["meta", repo], (rank) => app.rpc.call("repoMeta", { repo }, { rank }), { staleMs: 300_000 });
    return entry.data === undefined || entry.data === null ? undefined : entry.data;
}

/** @param {GhPanel.App} app @param {ListState} state @returns {Map<number, string>} */
function checksOf(app, state) {
    const map = new Map();
    if (state.kind !== "pr" || state.repo === undefined) {
        return map;
    }
    const repo = state.repo;
    for (const page of state.pages) {
        const numbers = page.items.filter((item) => item.kind === "pr" && item.state === "OPEN").map((item) => item.number);
        if (numbers.length === 0) {
            continue;
        }
        const entry = app.store.query(["gh", repo, "checks", numbers.join(",")], (rank) => app.rpc.call("prChecks", { repo, numbers }, { rank }), {
            staleMs: 60_000,
        });
        if (entry.data !== undefined && entry.data !== null) {
            for (const answer of entry.data) {
                map.set(answer.number, answer.checks);
            }
        }
    }
    return map;
}

/** @param {GhPanel.App} app @param {string | undefined} repo */
function refreshRepo(app, repo) {
    if (repo === undefined) {
        return;
    }
    const context = contextOf(app);
    for (const state of context.states.values()) {
        if (state.repo === repo && state.loaded) {
            refreshFirst(app, context, state, state.kind);
        }
    }
}

/* States. */

/** @param {GhPanel.App} app @param {ListState} state @param {() => void} retry @param {() => void} clear */
function errorState(app, state, retry, clear) {
    const children = [widgets.errorBox(app, state.error, retry)];
    if (state.search !== "") {
        children.push(ui.row({ w: "full", justify: "center" }, [ui.button({ text: app.t("lists.clear"), size: "small", variant: "outline", onPress: clear })]));
    }
    return ui.col({ key: "lists-error", w: "full", gap: 8, pad: 12 }, children);
}

/** @param {GhPanel.App} app @param {ListState} state @param {() => void} clear */
function emptyState(app, state, clear) {
    const children = [ui.text(app.t("lists.empty"), { size: 13, lineHeight: 18, color: "text-weak", textAlign: "center" })];
    if (state.search !== "") {
        children.push(ui.button({ text: app.t("lists.clear"), size: "small", variant: "outline", onPress: clear }));
    }
    return ui.col({ key: "lists-empty", w: "full", align: "center", gap: 8, pad: 24 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 */
function moreRow(app, context, state, kind) {
    const children = [];
    if (state.moreError !== undefined) {
        children.push(ui.text(state.moreError, HINT, { grow: 1, minW: 0 }));
    }
    children.push(
        ui.button({
            key: `lists-${kind}-more`,
            text: app.t("lists.more"),
            size: "small",
            variant: "ghost",
            loading: state.loadingMore,
            onPress: () => {
                state.moreError = undefined;
                loadMore(app, context, state, kind);
            },
        })
    );
    return ui.row({ key: `lists-${kind}-footer`, w: "full", gap: 8, align: "center", justify: "center", px: 12, py: 6 }, children);
}


module.exports = { register, view, refreshRepo };
