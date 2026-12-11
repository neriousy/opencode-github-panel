// Small building blocks every feature draws with: state icons and chips, labels, relative times,
// run status, loading/empty/error states and foldable groups. Owned by the item feature; keep the
// signatures stable, other features call them.

const ui = require("@opencode/ui");
const format = require("./format.js");

const SMALL = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", noWrap: true, truncate: true });

/**
 * The icon and tone of an issue or pull request state.
 * @param {{ kind: "issue" | "pr", state: string, draft?: boolean, reason?: string }} item
 * @returns {{ icon: string, color: Color }}
 */
function stateLook(item) {
    if (item.kind === "pr") {
        if (item.state === "MERGED") return { icon: "github-panel:pr-merged", color: "status-info" };
        if (item.state === "CLOSED") return { icon: "github-panel:pr-closed", color: "status-danger" };
        if (item.draft) return { icon: "github-panel:pr-draft", color: "icon-weak" };
        return { icon: "github-panel:pr-open", color: "status-success" };
    }
    if (item.state === "CLOSED") {
        return item.reason === "not_planned" || item.reason === "duplicate"
            ? { icon: "github-panel:issue-skipped", color: "icon-weak" }
            : { icon: "github-panel:issue-closed", color: "status-info" };
    }
    return { icon: "github-panel:issue-open", color: "status-success" };
}

/** @param {{ kind: "issue" | "pr", state: string, draft?: boolean, reason?: string }} item @param {number} [size] */
function stateIcon(item, size) {
    const look = stateLook(item);
    return ui.icon(look.icon, { size: size === undefined ? 16 : size, color: look.color });
}

/**
 * A capsule with the state's icon and name ("Open", "Draft", "Merged", "Closed", "Not planned").
 * @param {GhPanel.App} app
 * @param {{ kind: "issue" | "pr", state: string, draft?: boolean, reason?: string }} item
 */
function stateChip(app, item) {
    const key = item.kind === "pr" && item.state === "OPEN" && item.draft
        ? "state.draft"
        : item.state === "CLOSED" && item.reason === "not_planned"
          ? "state.notPlanned"
          : item.state === "CLOSED" && item.reason === "duplicate"
            ? "state.duplicate"
            : `state.${item.state.toLowerCase()}`;
    const look = stateLook(item);
    return ui.row({ gap: 4, align: "center", px: 6, py: 2, radius: 999, fill: "surface-2" }, [
        ui.icon(look.icon, { size: 14, color: look.color }),
        ui.text(app.t(key), { size: 12, weight: "medium", lineHeight: 16, noWrap: true }),
    ]);
}

/** A GitHub label in its own color. @param {GhPanel.Label} label */
function labelPill(label) {
    /** @type {Color} */
    const color = /^[0-9a-fA-F]{6}$/.test(label.color) ? ui.hex(`#${label.color}`) : "icon-weak";
    return ui.row({ key: `label-${label.name}`, gap: 4, align: "center", px: 6, py: 1, radius: 999, border: "border-weak" }, [
        ui.box({ w: 8, h: 8, radius: 4, fill: color }),
        ui.text(label.name, { size: 11, lineHeight: 16, noWrap: true, truncate: true, maxW: 140 }),
    ]);
}

/**
 * "3m", "2h", "5d" style relative time, in the interface language.
 * @param {GhPanel.App} app
 * @param {string | number} when an ISO date or epoch milliseconds
 */
function ago(app, when) {
    const at = typeof when === "number" ? when : Date.parse(when);
    if (!Number.isFinite(at)) return "";
    const seconds = Math.round((at - Date.now()) / 1000);
    const abs = Math.abs(seconds);
    const I18n = app.ctx.GetService("I18n");
    if (abs < 60) return I18n.RelativeTime(seconds, "second");
    if (abs < 3600) return I18n.RelativeTime(Math.round(seconds / 60), "minute");
    if (abs < 86400) return I18n.RelativeTime(Math.round(seconds / 3600), "hour");
    if (abs < 86400 * 30) return I18n.RelativeTime(Math.round(seconds / 86400), "day");
    if (abs < 86400 * 365) return I18n.RelativeTime(Math.round(seconds / (86400 * 30)), "month");
    return I18n.RelativeTime(Math.round(seconds / (86400 * 365)), "year");
}

/**
 * The icon and color of a workflow run, job or check.
 * @param {string} status queued, in_progress, completed, pending, ...
 * @param {string} conclusion success, failure, cancelled, skipped, neutral, ...
 */
function runLook(status, conclusion) {
    /** @type {(icon: string, color: Color) => { icon: string, color: Color }} */
    const look = (icon, color) => ({ icon, color });
    if (status !== "completed" && status !== "COMPLETED") return look("github-panel:item-run", "status-warning");
    const c = String(conclusion).toLowerCase();
    if (c === "success") return look("circle-check", "status-success");
    if (c === "failure" || c === "timed_out" || c === "startup_failure" || c === "action_required") return look("circle-x", "status-danger");
    if (c === "cancelled") return look("circle-ban-sign", "icon-weak");
    return look("github-panel:item-run", "icon-weak");
}

/** @param {string} status @param {string} conclusion @param {number} [size] */
function runIcon(status, conclusion, size) {
    const look = runLook(status, conclusion);
    return ui.icon(look.icon, { size: size === undefined ? 14 : size, color: look.color });
}

/**
 * A pull request chip: state icon and #number, opening its tab.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.PullRequest} pr
 */
function prChip(app, repo, pr) {
    return ui.row(
        {
            key: `pr-chip-${pr.number}`,
            role: "button",
            label: `#${pr.number} ${pr.title}`,
            help: pr.title,
            gap: 4,
            align: "center",
            px: 6,
            py: 2,
            radius: 6,
            hover: "surface-hover",
            onPress: () => app.nav.openItem({ repo, number: pr.number, kind: "pr" }),
        },
        [stateIcon({ kind: "pr", state: pr.state, draft: pr.draft }, 14), ui.text(`#${pr.number}`, { size: 12, lineHeight: 16, noWrap: true })]
    );
}

/** A centered loading state. @param {string} text @param {string} [key] */
function loading(text, key) {
    return ui.col({ key: key === undefined ? "ghp-loading" : key, w: "full", center: true, gap: 8, pad: 24 }, [
        ui.loader({ size: 16 }),
        ui.text(text, SMALL),
    ]);
}

/** A centered empty state. @param {string} title @param {string} [body] @param {string} [icon] */
function empty(title, body, icon) {
    const children = [];
    if (icon !== undefined) children.push(ui.icon(icon, { size: 20, color: "icon-weaker" }));
    children.push(ui.text(title, { size: 13, weight: "medium", color: "text-weak", textAlign: "center", wrap: true }));
    if (body !== undefined) children.push(ui.text(body, { size: 12, lineHeight: 18, color: "text-weaker", textAlign: "center", wrap: true }));
    return ui.col({ key: "ghp-empty", w: "full", center: true, gap: 6, pad: 24 }, children);
}

/**
 * An error with a Retry button.
 * @param {GhPanel.App} app
 * @param {unknown} error
 * @param {() => void} [retry]
 */
function errorBox(app, error, retry) {
    const children = [
        ui.row({ gap: 6, align: "center" }, [
            ui.icon("circle-x", { size: 14, color: "status-danger" }),
            ui.text(format.message(error), { size: 12, lineHeight: 18, wrap: true, grow: 1, minW: 0 }),
        ]),
    ];
    if (retry !== undefined) children.push(ui.button({ text: app.t("action.retry"), size: "small", variant: "outline", onPress: retry }));
    return ui.col({ key: "ghp-error", w: "full", gap: 8, pad: 12, radius: 8, fill: "status-danger-bg" }, children);
}

/**
 * A foldable group: a header row with a chevron, title and count, and its children when open.
 * `depth` indents headers nested in another group and quiets their weight.
 * @param {{ key: string, title: string, count?: number, open: boolean, onToggle: () => void, trailing?: any[], depth?: number }} spec
 * @param {any[]} children
 */
function group(spec, children) {
    const depth = spec.depth === undefined ? 0 : spec.depth;
    const header = [
        ui.icon(spec.open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        ui.text(spec.title, { size: 12, weight: depth > 0 ? "medium" : "semibold", lineHeight: 18, color: "text-weak", noWrap: true, truncate: true, grow: 1, minW: 0 }),
    ];
    if (spec.count !== undefined) header.push(ui.text(String(spec.count), { size: 12, color: "text-faint", tabular: true }));
    if (spec.trailing !== undefined) header.push(...spec.trailing);
    const rows = [
        ui.row(
            {
                key: `${spec.key}-head`,
                role: "button",
                label: spec.title,
                w: "full",
                gap: 6,
                align: "center",
                pl: 10 + depth * 12,
                pr: 10,
                py: 4,
                hover: "surface-hover",
                onPress: spec.onToggle,
            },
            header
        ),
    ];
    if (spec.open) rows.push(...children);
    return ui.col({ key: spec.key, w: "full" }, rows);
}

/**
 * Runs a write, shows a toast with the error when it fails, and returns whether it succeeded.
 * @param {GhPanel.App} app
 * @param {() => Promise<unknown>} work
 * @param {string} [success] a toast to show when it succeeds
 */
async function attempt(app, work, success) {
    const Toast = app.ctx.GetService("Toast");
    try {
        await work();
        if (success !== undefined) Toast.Success(success);
        return true;
    } catch (error) {
        Toast.Error(app.t("toast.error"), format.message(error));
        return false;
    }
}

module.exports = { stateLook, stateIcon, stateChip, labelPill, ago, runLook, runIcon, prChip, loading, empty, errorBox, group, attempt };