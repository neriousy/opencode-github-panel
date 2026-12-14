// A job's runner log: escapes the server's color stripping leaves are removed, GitHub's group,
// error and warning markers become rows, the last 3,000 lines show until asked for the rest, and
// a long log opens on its first error (or its end), then follows it while the job runs.

const ui = require("@opencode/ui");

const LOG_LINES = 3000;
const ROW = 16;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** @typedef {{ kind: "line" | "group" | "error" | "warning", text: string }} LogLine */
/**
 * @typedef {Object} LogState
 * @property {string} text
 * @property {number} version
 * @property {boolean} all
 * @property {boolean} placed
 * @property {boolean} follow
 * @property {number} scrollTo
 * @property {number} count
 * @property {LogLine[]} lines
 */
/** The logs kept for their scroll and expansion, oldest dropped. @type {Map<string, LogState>} */
const states = new Map();
const MAX_LOGS = 40;

/**
 * The log box for a job, with its "Show more lines" control.
 * @param {GhPanel.App} app
 * @param {string} key the job, so each job keeps its own scroll and expansion
 * @param {string} text
 * @param {number} height the box's height, as the Electron log's max-height makes it
 */
function logView(app, key, text, height) {
    const state = stateOf(key, text);
    const hidden = state.all ? 0 : Math.max(0, state.lines.length - LOG_LINES);
    const shown = hidden > 0 ? state.lines.slice(hidden) : state.lines;
    if (!state.placed) {
        state.placed = true;
        state.count = shown.length;
        const error = shown.findIndex((line) => line.kind === "error");
        state.scrollTo = error === -1 ? Math.max(0, shown.length - 1) : error;
    } else if (shown.length !== state.count) {
        if (state.follow) {
            state.scrollTo = Math.max(0, shown.length - 1);
        }
        state.count = shown.length;
    }
    const children = [];
    if (hidden > 0) {
        children.push(
            ui.box({ key: `ghp-log-more-${key}`, w: "full", px: 8, py: 4 }, [
                ui.button({
                    key: `ghp-log-show-${key}`,
                    text: app.t("runs.showLines", { count: hidden }),
                    size: "small",
                    variant: "ghost",
                    onPress: () => {
                        state.all = true;
                        state.count = state.lines.length;
                        state.scrollTo = hidden;
                        state.follow = false;
                        app.signals.changed.Fire();
                    },
                }),
            ])
        );
    }
    children.push(
        ui.virtualList({
            key: `ghp-log-list-${key}`,
            w: "full",
            grow: 1,
            minH: 0,
            count: shown.length,
            estimatedRowHeight: ROW,
            version: `${state.version}:${state.all}:${hidden}`,
            rowKey: (index) => String(hidden + index),
            renderRow: (index) => lineRow(shown[index], hidden + index + 1),
            scrollToIndex: state.scrollTo,
            onScroll: (event) => {
                state.follow = event.fy === undefined || event.fy >= 0.995;
            },
        })
    );
    return ui.col(
        { key: `ghp-log-${key}`, w: "full", h: height, border: "border-weak", radius: 8, fill: "bg-weak", clip: true },
        children
    );
}

/**
 * @param {LogLine} line
 * @param {number} number
 */
function lineRow(line, number) {
    return ui.row(
        {
            key: `ghp-log-row-${number}`,
            w: "full",
            minH: ROW,
            align: "start",
            shrink: false,
            fill: line.kind === "error" ? "status-danger-bg" : undefined,
        },
        [
            ui.text(String(number), {
                size: 11,
                lineHeight: ROW,
                mono: true,
                tabular: true,
                color: "text-faint",
                w: 44,
                pr: 10,
                textAlign: "end",
                noWrap: true,
                selectable: false,
            }),
            ui.box({ grow: 1, minW: 0, py: 0.5 }, [
                ui.text(line.text, {
                    size: 11,
                    lineHeight: ROW,
                    mono: true,
                    wrap: true,
                    grow: 1,
                    minW: 0,
                    selectable: true,
                    weight: line.kind === "group" ? "bold" : "regular",
                    color:
                        line.kind === "error"
                            ? "status-danger"
                            : line.kind === "warning"
                              ? "status-warning"
                              : line.kind === "group"
                                ? "text-strong"
                                : "text-base",
                }),
            ]),
        ]
    );
}

/**
 * @param {string} key
 * @param {string} text
 * @returns {LogState}
 */
function stateOf(key, text) {
    let state = states.get(key);
    if (state === undefined) {
        state = { text: "", version: 0, all: false, placed: false, follow: true, scrollTo: 0, count: -1, lines: [] };
        states.set(key, state);
    }
    if (state.text !== text) {
        state.text = text;
        state.lines = parse(text);
        state.version += 1;
    }
    states.delete(key);
    states.set(key, state);
    if (states.size > MAX_LOGS) {
        const oldest = states.keys().next();
        if (!oldest.done) {
            states.delete(oldest.value);
        }
    }
    return state;
}

/** @param {string} text @returns {LogLine[]} */
function parse(text) {
    return text
        .replace(ANSI, "")
        .split(/\r?\n/)
        .filter((line) => !line.startsWith("##[endgroup]"))
        .map((line) => {
            if (line.startsWith("##[group]")) {
                return { kind: "group", text: line.slice(9) };
            }
            if (line.startsWith("##[error]")) {
                return { kind: "error", text: line.slice(9) };
            }
            if (line.startsWith("##[warning]")) {
                return { kind: "warning", text: line.slice(11) };
            }
            return { kind: "line", text: line };
        });
}

module.exports = { logView };
