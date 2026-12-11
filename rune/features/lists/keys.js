// Keyboard and selection in a list: move with j/k or the arrows, Enter opens, x picks, a asks the
// agent, "." opens the row menu, / finds the search field (src/search.tsx onListKey).

const row = require("./row.js");
const { itemsOf, redraw, togglePick } = require("./state.js");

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


/** @param {GhPanel.App} app @param {SearchContext} context @param {ListState} state */
function selectAll(app, context, state) {
    state.selected = new Set(itemsOf(state).map((item) => item.number));
    redraw(app, context);
}

/** @param {GhPanel.App} app @param {SearchContext} context @param {ListState} state */
function clearSelection(app, context, state) {
    state.selected = new Set();
    state.anchor = undefined;
    redraw(app, context);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {number} index
 */
function moveActive(app, context, state, index) {
    const items = itemsOf(state);
    if (items.length === 0) {
        return;
    }
    const next = Math.max(0, Math.min(items.length - 1, index));
    state.active = next;
    state.scrollTo = next;
    row.prefetchLater(app, context, items[next].repo, items[next].number);
    redraw(app, context);
}

/**
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {"pr" | "issue"} kind
 * @param {UiEvent} event
 */
function onKey(app, context, state, kind, event) {
    const key = event.keyName;
    const items = itemsOf(state);
    if (key === "mod+a") {
        selectAll(app, context, state);
        return;
    }
    if (key === "Escape") {
        if (state.selected.size > 0) {
            clearSelection(app, context, state);
        }
        return;
    }
    if (key === "slash") {
        context.editors[kind].Focus();
        return;
    }
    if (items.length === 0) {
        return;
    }
    // A refresh can leave the stored index past the new end; follow the row actually shown.
    const current = Math.min(state.active, items.length - 1);
    state.active = current;
    const page = Math.max(1, state.visible.last - state.visible.first - 1);
    if (key === "j" || key === "ArrowDown") moveActive(app, context, state, current + 1);
    else if (key === "k" || key === "ArrowUp") moveActive(app, context, state, current - 1);
    else if (key === "Home") moveActive(app, context, state, 0);
    else if (key === "End") moveActive(app, context, state, items.length - 1);
    else if (key === "PageDown") moveActive(app, context, state, current + page);
    else if (key === "PageUp") moveActive(app, context, state, current - page);
    else if (key === "x" || key === "shift+x") {
        togglePick(state, current, event.shift === true);
        redraw(app, context);
    }
    else if (key === "Enter") row.openItem(app, items[current], false);
    else if (key === "mod+Enter") row.openItem(app, items[current], true);
    else if (key === "a") task.spawn(() => require("../agent.js").pick(app, { repo: items[current].repo, number: items[current].number }, "agent:chat"));
    else if (key === "." || key === "shift+f10") void row.openRowMenu(app, context, kind, state, items[current], `lists-${kind}-row-${items[current].number}-actions`, undefined);
}


module.exports = { onKey, selectAll, clearSelection };
