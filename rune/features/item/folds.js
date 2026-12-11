// Folds the conversation remembers: what the user folded, unfolded and expanded, by entry id, so
// it outlives refetches and section switches. `smart` is the foldItems preference.

const ui = require("@opencode/ui");
const { cap } = require("../../limit.js");

/** @param {GhPanel.App} app */
function create(app) {
    /** @type {Map<string, { version: number, all?: boolean, folded: Record<string, boolean>, flags: Record<string, boolean>, text: Record<string, string> }>} */
    const states = new Map();

    /** @param {string} key */
    function of(key) {
        let state = states.get(key);
        if (state === undefined) {
            state = { version: 0, folded: {}, flags: {}, text: {} };
            states.set(key, state);
            cap(states, 100);
        }
        return state;
    }

    /** @param {string} key */
    function folds(key) {
        const state = of(key);
        function touch() {
            state.version += 1;
            app.signals.changed.Fire();
        }
        return {
            /** Grows on every fold, flag or draft change, so a memo can follow them. */
            version() {
                return state.version;
            },
            /** The foldItems preference: entries start folded and long text clamped. */
            smart() {
                return app.prefs.get().foldItems === true;
            },
            /** Folded by the user, else by Fold all / Unfold all, else as the view suggests; `keepOpen` resists Fold all. */
            folded(id, suggested, keepOpen) {
                const own = state.folded[id];
                if (own !== undefined) {
                    return own;
                }
                if (keepOpen === true) {
                    return false;
                }
                return state.all === undefined ? this.smart() && suggested : state.all;
            },
            fold(id, value) {
                state.folded[id] = value;
                touch();
            },
            /** True after Fold all, false after Unfold all, until the next one. */
            all() {
                return state.all;
            },
            foldAll(value) {
                state.folded = {};
                state.all = value;
                touch();
            },
            /** Other remembered toggles, which Fold all leaves alone: an expanded clamp, the earlier comments. */
            flag(id, initial) {
                const own = state.flags[id];
                return own === undefined ? initial === true : own;
            },
            setFlag(id, value) {
                state.flags[id] = value;
                touch();
            },
            /** Drafts kept outside the components that edit them, so folding or remounting them loses nothing. */
            text(id) {
                const own = state.text[id];
                return own === undefined ? "" : own;
            },
            setText(id, value) {
                state.text[id] = value;
                touch();
            },
        };
    }

    return { folds };
}

/**
 * Content cut to `lines` lines with a Show more / Show less toggle. Rune cannot measure the drawn
 * Markdown, so the source decides whether it is clearly longer than the limit.
 * @param {GhPanel.App} app
 * @param {string} id
 * @param {number} lines
 * @param {string} body
 * @param {ReturnType<typeof create>["folds"] extends (key: string) => infer F ? F : never} folds
 */
function clamp(app, id, lines, body, folds) {
    if (!folds.smart() || lines <= 0 || visualLines(body) <= lines + 2) {
        return ui.markdown({ key: `${id}-body`, source: body });
    }
    const open = folds.flag(`${id}:more`);
    const bodyNode = ui.box(
        { key: `${id}-box`, w: "full", clip: true, ...(open ? {} : { maxH: lines * 20 + 6 }) },
        [ui.markdown({ source: body })]
    );
    const toggle = ui.box(
        {
            key: `${id}-more`,
            role: "button",
            label: app.t(open ? "item.showLess" : "item.showMore"),
            w: "full",
            px: 0,
            py: 2,
            hover: "surface-hover",
            onPress: () => folds.setFlag(`${id}:more`, !open),
        },
        [ui.text(app.t(open ? "item.showLess" : "item.showMore"), { size: 12, weight: "medium", lineHeight: 18, color: "text-interactive" })]
    );
    return ui.col({ key: `${id}-clamp`, w: "full", gap: 2 }, [bodyNode, toggle]);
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

module.exports = { create, clamp, firstLine };