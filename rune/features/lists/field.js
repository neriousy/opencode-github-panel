// The search field's editing: debouncing, qualifier suggestions and their acceptance, filters
// as chips, the sort, the filter picker and saved searches (src/search.tsx).

const query = require("./query.js");
const bulk = require("./bulk.js");
const dialogs = require("./dialogs.js");
const replies = require("./replies.js");
const suggest = require("./suggest.js");
const { stateOf, redraw } = require("./state.js");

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

/** @typedef {{ labels: GhPanel.Label[], people: string[], milestones: string[] }} RepoMeta */

/* Header state. */

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {"pr" | "issue"} kind
 * @param {ListState} state
 * @param {{ id: string, query: string, saved?: any }} base
 * @param {string} sort
 * @param {RepoMeta | undefined} meta
 */
function header(app, context, kind, state, base, sort, meta) {
    return {
        editor: context.editors[kind],
        base,
        sort,
        meta,
        suggestions: suggest.suggestionsOf(app, state, meta),
        touch: () => redraw(app, context),
        submit: (value) => submitSearch(app, context, state, kind, value),
        accept: (suggestion) => acceptSuggestion(app, context, state, kind, suggestion),
        chooseBase: (id) => {
            app.prefs.update((draft) => {
                if (kind === "pr") draft.prPreset = id;
                else draft.issuePreset = id;
            });
            redraw(app, context);
        },
        setSort: (id) => setSort(app, context, state, kind, id),
        addFilter: (key, value, multiple) => addFilter(app, context, state, kind, key, value, multiple),
        removeFilter: (chip) => removeFilter(app, context, state, kind, chip),
        openPicker: (field) => void openPicker(app, context, state, kind, field),
        refresh: () => {
            state.fetchedAt = 0;
            redraw(app, context);
        },
        save: () => void saveSearch(app, context, state, kind),
        rename: (entry) => void renameSearch(app, state, entry),
        remove: (entry) => removeSearch(app, context, state, kind, entry),
        clear: () => clearFilters(app, context, state, kind),
        triage: () => {
            if (state.repo === undefined) {
                return;
            }
            const scoped = query.qualifiers(state.query ?? "").some((item) => item.key === "is" && !item.negated && (item.value === "issue" || item.value === "pr"));
            require("../work.js").openTriage(app, {
                kind,
                repo: state.repo,
                query: scoped ? state.query ?? "" : `is:${kind} ${state.query ?? ""}`,
                numbers: [],
                total: state.total === undefined ? 0 : state.total,
            });
        },
        manageReplies: () => {
            if (state.repo !== undefined) {
                replies.manageReplies(app, state.repo);
            }
        },
        compact: app.prefs.get().compactRows === true,
        setCompact: (value) => {
            app.prefs.update((draft) => {
                draft.compactRows = value;
            });
        },
    };
}

/** @param {GhPanel.App} app @param {SearchContext} context @param {"pr" | "issue"} kind */
function changed(app, context, kind) {
    const state = stateOf(app, kind);
    const editor = context.editors[kind];
    const text = editor.Text();
    state.text = text;
    state.caret = query.charIndex(text, editor.Selection().stop);
    if (state.applying) {
        return;
    }
    const token = query.tokenAt(text, state.caret);
    state.suggesting = state.focused && token !== undefined && (token.key !== undefined || token.value !== "");
    state.highlight = token !== undefined && token.key !== undefined ? 0 : -1;
    if (state.timer !== undefined) {
        clearTimeout(state.timer);
    }
    state.timer = setTimeout(() => {
        state.timer = undefined;
        if (!query.incomplete(state.text)) {
            setSearch(app, context, state, state.text.trim());
        } else {
            redraw(app, context);
        }
    }, 400);
    redraw(app, context);
}

/** @param {GhPanel.App} app @param {SearchContext} context @param {"pr" | "issue"} kind @param {boolean} focused */
function focusChanged(app, context, kind, focused) {
    const state = stateOf(app, kind);
    state.focused = focused;
    if (focused) {
        state.wantMeta = true;
        const token = query.tokenAt(state.text, state.caret);
        state.suggesting = token !== undefined && (token.key !== undefined || token.value !== "");
        state.highlight = token !== undefined && token.key !== undefined ? 0 : -1;
        redraw(app, context);
        return;
    }
    task.delay(0.2, () => {
        if (!state.focused) {
            state.suggesting = false;
            redraw(app, context);
        }
    });
}

/** @param {GhPanel.App} app @param {SearchContext} context @param {"pr" | "issue"} kind @param {string} key */
function fieldKey(app, context, kind, key) {
    const state = stateOf(app, kind);
    if (key === "Escape") {
        if (state.suggesting) {
            state.suggesting = false;
            redraw(app, context);
            return;
        }
        app.ctx.GetService("Layout").Focus(`lists-${kind}-rows`);
        return;
    }
    const list = suggest.suggestionsOf(app, state, metaNow(app, state));
    if (key === "ArrowDown") {
        if (!state.suggesting || list.length === 0) {
            app.ctx.GetService("Layout").Focus(`lists-${kind}-rows`);
            return;
        }
        state.highlight = (state.highlight + 1) % list.length;
        redraw(app, context);
        return;
    }
    if (key === "ArrowUp" && state.suggesting && list.length > 0) {
        state.highlight = state.highlight <= 0 ? list.length - 1 : state.highlight - 1;
        redraw(app, context);
    }
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} value
 */
function submitSearch(app, context, state, kind, value) {
    const list = suggest.suggestionsOf(app, state, metaNow(app, state));
    if (state.suggesting && state.highlight >= 0 && list[state.highlight] !== undefined) {
        acceptSuggestion(app, context, state, kind, list[state.highlight]);
        return;
    }
    applyAll(app, context, state, kind, value.trim());
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {{ insert: string, complete: boolean }} suggestion
 */
function acceptSuggestion(app, context, state, kind, suggestion) {
    const editor = context.editors[kind];
    const text = editor.Text();
    const caret = query.charIndex(text, editor.Selection().stop);
    const token = query.tokenAt(text, caret);
    if (token === undefined) {
        return;
    }
    const rest = text.slice(token.end);
    const next = text.slice(0, token.start) + suggestion.insert + (suggestion.complete ? rest.replace(/^\s+/, "") : rest);
    const position = token.start + suggestion.insert.length;
    state.applying = true;
    editor.SetText(next);
    editor.SetSelection(query.byteIndex(next, position), query.byteIndex(next, position));
    state.applying = false;
    state.text = next;
    state.caret = position;
    if (suggestion.complete) {
        state.suggesting = false;
        setSearch(app, context, state, next.trim());
        editor.Focus();
        return;
    }
    state.suggesting = true;
    state.highlight = 0;
    redraw(app, context);
    editor.Focus();
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} value
 */
function applyAll(app, context, state, kind, value) {
    if (state.timer !== undefined) {
        clearTimeout(state.timer);
        state.timer = undefined;
    }
    const editor = context.editors[kind];
    state.applying = true;
    editor.SetText(value);
    state.applying = false;
    state.text = value;
    state.caret = value.length;
    state.suggesting = false;
    state.highlight = -1;
    setSearch(app, context, state, value.trim());
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {string} value
 */
function setSearch(app, context, state, value) {
    if (state.search === value && state.query !== null) {
        return;
    }
    state.search = value;
    state.query = null;
    state.active = 0;
    state.selected.clear();
    state.anchor = undefined;
    state.scrollTo = 0;
    redraw(app, context);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} key
 * @param {string} value
 * @param {boolean} multiple
 */
function addFilter(app, context, state, kind, key, value, multiple) {
    const current = context.editors[kind].Text();
    const existing = query.qualifiers(current).filter((item) => item.key === key && !item.negated);
    if (multiple && existing.some((item) => item.value === value)) {
        return;
    }
    const next = `${multiple ? current : query.strip(current, existing)} ${key}:${query.formatValue(value)}`.trim();
    applyAll(app, context, state, kind, next);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {{ key: string, value: string, negated: boolean }} chip
 */
function removeFilter(app, context, state, kind, chip) {
    const text = context.editors[kind].Text();
    const typed = query.qualifiers(text).filter((item) => item.key === chip.key && item.value === chip.value && item.negated === chip.negated);
    applyAll(app, context, state, kind, query.strip(text, typed));
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 */
function clearFilters(app, context, state, kind) {
    applyAll(app, context, state, kind, "");
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {string} id
 */
function setSort(app, context, state, kind, id) {
    app.prefs.update((draft) => {
        draft.listSort = { ...(draft.listSort === undefined ? {} : draft.listSort), [kind]: id };
    });
    const typed = query.qualifiers(context.editors[kind].Text()).filter((item) => item.key === "sort");
    if (typed.length > 0) {
        applyAll(app, context, state, kind, query.strip(context.editors[kind].Text(), typed));
    }
    state.query = null;
    redraw(app, context);
}

/**
/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {"label" | "author" | "assignee" | "milestone"} field
 */
async function openPicker(app, context, state, kind, field) {
    const repo = state.repo;
    if (repo === undefined) {
        return;
    }
    const meta = await bulk.metaOf(app, repo);
    if (meta === undefined) {
        return;
    }
    state.wantMeta = true;
    const options =
        field === "label"
            ? meta.labels.map((label) => ({ value: label.name, label }))
            : field === "milestone"
              ? meta.milestones.map((value) => ({ value }))
              : ["@me", ...meta.people].map((value) => ({ value }));
    dialogs.openPicker(app, {
        title: app.t(`lists.filter.${field}`),
        options,
        custom: field === "author" || field === "assignee",
        onPick: (value) => addFilter(app, context, state, kind, field, value, field === "label"),
    });
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 */
async function saveSearch(app, context, state, kind) {
    const repo = state.repo;
    if (repo === undefined) {
        return;
    }
    const title = await app.ctx.GetService("Dialog").PromptAsync({
        title: app.t("lists.save.title"),
        placeholder: app.t("lists.save.placeholder"),
        initial: state.search,
        confirmLabel: app.t("lists.save.submit"),
    });
    if (title === null || title === undefined || title.trim() === "") {
        return;
    }
    const id = app.ctx.GetService("System").RandomId();
    const saved = query.savedQuery(query.baseOf(app, kind, repo).query, state.search);
    app.prefs.update((draft) => {
        const list = Array.isArray(draft.savedSearches) ? draft.savedSearches : [];
        draft.savedSearches = [...list, { id, repo, kind, name: title.trim(), query: saved }];
        if (kind === "pr") draft.prPreset = `saved:${id}`;
        else draft.issuePreset = `saved:${id}`;
    });
    applyAll(app, context, state, kind, "");
}

/**
 * @param {GhPanel.App} app
 * @param {ListState} state
 * @param {{ id: string, name: string }} entry
 */
async function renameSearch(app, state, entry) {
    const title = await app.ctx.GetService("Dialog").PromptAsync({
        title: app.t("lists.rename.title"),
        initial: entry.name,
        confirmLabel: app.t("lists.rename.submit"),
    });
    if (title === null || title === undefined || title.trim() === "") {
        return;
    }
    app.prefs.update((draft) => {
        const list = Array.isArray(draft.savedSearches) ? draft.savedSearches : [];
        draft.savedSearches = list.map((item) => (item.id === entry.id ? { ...item, name: title.trim() } : item));
    });
    state.query = null;
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {{ id: string }} entry
 */
function removeSearch(app, context, state, kind, entry) {
    app.prefs.update((draft) => {
        const list = Array.isArray(draft.savedSearches) ? draft.savedSearches : [];
        draft.savedSearches = list.filter((item) => item.id !== entry.id);
        const stored = kind === "pr" ? draft.prPreset : draft.issuePreset;
        if (stored === `saved:${entry.id}`) {
            if (kind === "pr") draft.prPreset = "open";
            else draft.issuePreset = "open";
        }
    });
    state.query = null;
    redraw(app, context);
}


/** Wires the search fields to the list state; called once per window. */
function attach(app, context) {
    for (const kind of /** @type {("pr" | "issue")[]} */ (["pr", "issue"])) {
        context.editors[kind].Changed.Connect(() => changed(app, context, kind));
        context.editors[kind].FocusChanged.Connect((focused) => focusChanged(app, context, kind, focused));
        context.editors[kind].KeyPressed.Connect((key) => fieldKey(app, context, kind, key));
    }
}

/** The repository's labels, people and milestones for suggestions, read once. @param {GhPanel.App} app @param {ListState} state */
function metaNow(app, state) {
    if (state.repo === undefined) {
        return undefined;
    }
    const repo = state.repo;
    const entry = app.store.query(["meta", repo], (rank) => app.rpc.call("repoMeta", { repo }, { rank }), { staleMs: 300_000 });
    return entry.data === undefined || entry.data === null ? undefined : entry.data;
}

module.exports = { attach, header, clearFilters };
