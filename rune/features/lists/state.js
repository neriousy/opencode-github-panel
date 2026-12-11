// The lists' shared state: each list's pages, selection and search, its editor, and the signal
// that asks the window to redraw. The other modules read it through contextOf and stateOf.

const query = require("./query.js");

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

/** @type {WeakMap<GhPanel.App, SearchContext>} */
const contexts = new WeakMap();

/** Asks the window to redraw; the panel's outer memo reads `signals.changed`. */
function redraw(app, state) {
    state.signal.Fire();
    app.signals.changed.Fire();
}


/** @param {GhPanel.App} app @returns {SearchContext} */
function contextOf(app) {
    let context = contexts.get(app);
    if (context === undefined) {
        context = {
            signal: app.ctx.CreateSignal(),
            editors: { pr: app.ctx.CreateEditor(""), issue: app.ctx.CreateEditor("") },
            states: new Map(),
            focusOwner: undefined,
            activeKey: undefined,
            activeKind: undefined,
            menuOpen: false,
            prefetchTimer: undefined,
            prefetching: new Set(),
            disposed: false,
        };
        contexts.set(app, context);
    }
    return context;
}

/** @param {GhPanel.App} app @param {"pr" | "issue"} kind @returns {ListState} */
function stateOf(app, kind) {
    const context = contextOf(app);
    let state = context.states.get(kind);
    if (state === undefined) {
        state = {
            kind,
            repo: undefined,
            query: null,
            pages: [],
            cursor: null,
            total: undefined,
            loaded: false,
            loading: false,
            refreshing: false,
            error: undefined,
            moreError: undefined,
            loadingMore: false,
            active: 0,
            selected: new Set(),
            anchor: undefined,
            since: undefined,
            seenKey: undefined,
            wantMeta: false,
            fetchedAt: 0,
            visible: { first: 0, last: 0 },
            highlight: -1,
            suggesting: false,
            focused: false,
            text: "",
            search: "",
            caret: 0,
            timer: undefined,
            scrollTo: 0,
            generation: 0,
            applying: false,
        };
        context.states.set(kind, state);
    }
    return state;
}

/** Picks one row, or a range from the anchor to it. */
function togglePick(state, index, range) {
    const numbers = itemsOf(state).map((item) => item.number);
    state.selected = query.toggleRange(state.selected, numbers, index, state.anchor, range);
    state.anchor = index;
}

/** @param {ListState} state @returns {GhPanel.SearchItem[]} */
function itemsOf(state) {
    const known = new Set();
    const items = [];
    for (const page of state.pages) {
        for (const item of page.items) {
            if (known.has(item.number)) {
                continue;
            }
            known.add(item.number);
            items.push(item);
        }
    }
    return items;
}


module.exports = { contextOf, stateOf, redraw, itemsOf, togglePick };
