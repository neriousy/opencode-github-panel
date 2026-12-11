// Folds the pull request's files, threads and checks remember, by entry id, so they outlive
// refetches and section switches. `smart` is the Fold long content preference.

const ui = require("@opencode/ui");
const State = require("./state.js");
const { cap } = require("../../limit.js");

/** @type {WeakMap<GhPanel.App, Map<string, FoldState>>} */
const stores = new WeakMap();

/** @typedef {{ all?: boolean, version: number, folded: Record<string, boolean>, flags: Record<string, boolean>, text: Record<string, string> }} FoldState */

/**
 * The folds of one section (or one file's threads) of a pull request.
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {boolean} [alwaysSmart] fold large entries whatever the preference, as the file list does
 */
function of(app, key, alwaysSmart) {
    let store = stores.get(app);
    if (store === undefined) {
        store = new Map();
        stores.set(app, store);
    }
    let state = store.get(key);
    if (state === undefined) {
        state = { version: 0, folded: {}, flags: {}, text: {} };
        store.set(key, state);
        cap(store, 200);
    }
    const own = state;
    function touch() {
        own.version += 1;
        State.bump(app);
    }
    return {
        /** Grows on every fold, flag or draft change, so a memo can follow them. */
        version() {
            return own.version;
        },
        /** The foldItems preference: entries start folded and long text clamped. */
        smart() {
            return alwaysSmart === true || app.prefs.get().foldItems === true;
        },
        /**
         * Folded by the user, else by Collapse all / Expand all, else as the view suggests;
         * `keepOpen` resists Collapse all.
         * @param {string} id
         * @param {boolean} suggested
         * @param {boolean} [keepOpen]
         */
        folded(id, suggested, keepOpen) {
            const explicit = own.folded[id];
            if (explicit !== undefined) {
                return explicit;
            }
            if (keepOpen === true) {
                return false;
            }
            return own.all === undefined ? this.smart() && suggested : own.all;
        },
        /** @param {string} id @param {boolean} value */
        fold(id, value) {
            own.folded[id] = value;
            touch();
        },
        /** True after Collapse all, false after Expand all, until the next one. */
        all() {
            return own.all;
        },
        /** @param {boolean} value */
        foldAll(value) {
            own.folded = {};
            own.all = value;
            touch();
        },
        /** Other remembered toggles, which Collapse all leaves alone. @param {string} id @param {boolean} [initial] */
        flag(id, initial) {
            const value = own.flags[id];
            return value === undefined ? initial === true : value;
        },
        /** @param {string} id @param {boolean} value */
        setFlag(id, value) {
            own.flags[id] = value;
            touch();
        },
        /** Drafts kept outside the components that edit them. @param {string} id */
        text(id) {
            const value = own.text[id];
            return value === undefined ? "" : value;
        },
        /** @param {string} id @param {string} value */
        setText(id, value) {
            own.text[id] = value;
            touch();
        },
    };
}

/**
 * Content cut to `lines` lines with a Show more / Show less toggle. Rune cannot measure drawn
 * Markdown, so the source decides whether it is clearly longer than the limit.
 * @param {GhPanel.App} app
 * @param {string} id
 * @param {number} lines
 * @param {string} body
 * @param {ReturnType<typeof of>} folds
 */
function clamp(app, id, lines, body, folds) {
    if (!folds.smart() || lines <= 0 || visualLines(body) <= lines + 2) {
        return ui.markdown({ key: `${id}-body`, source: body });
    }
    const open = folds.flag(`${id}:more`);
    const box = ui.box({ key: `${id}-box`, w: "full", clip: true, ...(open ? {} : { maxH: lines * 20 + 6 }) }, [
        ui.markdown({ source: body }),
    ]);
    const toggle = ui.box(
        {
            key: `${id}-more`,
            role: "button",
            label: app.t(open ? "pr.showLess" : "pr.showMore"),
            w: "full",
            py: 2,
            hover: "surface-hover",
            onPress: () => folds.setFlag(`${id}:more`, !open),
        },
        [ui.text(app.t(open ? "pr.showLess" : "pr.showMore"), { size: 12, weight: "medium", lineHeight: 18, color: "text-interactive" })]
    );
    return ui.col({ key: `${id}-clamp`, w: "full", gap: 2 }, [box, toggle]);
}

/** How many lines the Markdown would take, near enough to decide about a clamp. */
function visualLines(body) {
    const text = body.replace(/<!--[\s\S]*?-->/g, "");
    let count = 0;
    for (const line of text.split("\n")) {
        count += Math.max(1, Math.ceil(line.length / 96));
    }
    return count;
}

/** The first line of Markdown as plain text, for a folded entry's summary. */
function firstLine(text) {
    const line =
        text
            .replace(/<!--[\s\S]*?-->/g, "")
            .replace(/<[^>]+>/g, " ")
            .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
            .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
            .split("\n")
            .map((part) => part.replace(/[#*_`>|~]/g, "").replace(/\s+/g, " ").trim())
            .find((part) => part !== "" && !/^[-:\s]+$/.test(part));
    const words = line === undefined ? "" : line;
    return words.length > 160 ? `${words.slice(0, 160)}…` : words;
}

/** The chevron a foldable row opens with. @param {boolean} open */
function chevron(open) {
    return ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" });
}

module.exports = { of, clamp, firstLine, chevron };
