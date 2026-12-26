// What the Changes view keeps between renders: the write in flight, the open file's diff, and the
// sections the user folded. One instance per window, as the view is a single tab.

/** @type {{ busy: string | undefined, expanded: string | undefined, collapsed: Record<string, boolean> }} */
const state = {
    busy: undefined,
    expanded: undefined,
    collapsed: { conflict: false, staged: false, unstaged: false, unpushed: false },
};

/** Forgets the open diff and the folded sections, as switching session does. */
function reset() {
    state.expanded = undefined;
    state.collapsed.conflict = false;
    state.collapsed.staged = false;
    state.collapsed.unstaged = false;
    state.collapsed.unpushed = false;
}

module.exports = { state, reset };