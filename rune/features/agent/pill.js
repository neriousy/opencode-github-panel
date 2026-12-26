// The composer pill above the routed session (src/activity.tsx createAgentPill): what the agent's
// GitHub actions wait for, what failed, what runs or what is done, with the way to the activity
// page and the latest actions to open.

const ui = require("@opencode/ui");
const data = require("./data.js");

const POPOVER_INNER = 311;
const LABEL = Object.freeze({ size: 13, lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true, grow: 1, minW: 0 });
const DETAIL = Object.freeze({ size: 12, lineHeight: 18, noWrap: true });
const ROW = Object.freeze({ w: "full", gap: 8, align: "center", px: 8, py: 6, radius: 6, hover: "surface-hover", role: "button" });

/** @param {GhPanel.App} app */
function register(app) {
    app.ctx.AddComposerPill({
        id: "agent",
        order: 20,
        show(props) {
            const entry = queueOf(app, props.sessionId);
            const list = entry === undefined || entry.data === undefined ? [] : entry.data.actions;
            if (list.length === 0) {
                return null;
            }
            const state = stateOf(app, list);
            return { label: state.label, icon: "github", tone: state.tone, title: app.t("activity.pill.title") };
        },
        renderMenu(view, props) {
            const sessionID = typeof props.sessionId === "string" && props.sessionId !== "" ? props.sessionId : app.repo.sessionId();
            if (sessionID === undefined) {
                return null;
            }
            return view.Memo(`ghp-agent-pill-${sessionID}`, `${app.signals.changed.Version()}:${app.ctx.GetService("I18n").Locale().id}`, () => menu(app, view, sessionID));
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sessionID
 */
function menu(app, view, sessionID) {
    const entry = queueOf(app, sessionID);
    const list = entry === undefined || entry.data === undefined ? [] : entry.data.actions;
    if (list.length === 0) {
        return null;
    }
    const proposed = list.filter((action) => action.status === "proposed");
    const rows = [];
    if (proposed.length > 0) {
        rows.push(
            row(app, view, {
                id: "approve",
                label: app.t("activity.pill.approveAll", { count: proposed.length }),
                icon: "check",
                run: () => {
                    task.spawn(() => data.decide(app, sessionID, proposed.map((action) => action.id), "approve"));
                },
            })
        );
    }
    rows.push(
        row(app, view, {
            id: "review",
            label: app.t("activity.pill.review"),
            icon: "brain",
            run: () => app.nav.openActivity(),
        })
    );
    for (const action of [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5)) {
        rows.push(
            row(app, view, {
                id: action.id,
                label: `#${action.number} ${data.describeAction(app, action)}`,
                detail: app.t(`activity.status.${action.status}`),
                tone: toneOf(action.status),
                run: () => app.nav.openItem({ repo: action.repo, number: action.number, kind: action.item === null ? undefined : action.item }),
            })
        );
    }
    return ui.col({ key: `ghp-agent-pill-menu-${sessionID}`, w: POPOVER_INNER, gap: 1, py: 2 }, rows);
}

/**
 * One menu row: its icon, its words and a status at the end.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {{ id: string, label: string, icon?: string, detail?: string, tone?: Tone, run: () => void }} item
 */
function row(app, view, item) {
    const children = [];
    if (item.icon !== undefined) {
        children.push(ui.icon(item.icon, { size: 14, color: item.tone === undefined ? "icon-weak" : undefined, tone: item.tone }));
    } else {
        children.push(ui.box({ key: `${item.id}-spacer`, w: 14, shrink: true }));
    }
    children.push(ui.text(item.label, LABEL));
    if (item.detail !== undefined) {
        children.push(ui.text(item.detail, DETAIL, { color: item.tone === undefined ? "text-faint" : toneColor(item.tone), noWrap: true }));
    }
    return ui.row(ROW, {
        key: `ghp-agent-pill-row-${item.id}`,
        label: item.label,
        onPress: view.Handler(() => {
            app.ctx.GetService("Popover").Close();
            item.run();
        }),
    }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} sessionID
 * @returns {GhPanel.QueryEntry<any> | undefined}
 */
function queueOf(app, sessionID) {
    if (typeof sessionID !== "string" || sessionID === "") {
        return undefined;
    }
    return data.queue(app, sessionID);
}

/**
 * @param {GhPanel.App} app
 * @param {any[]} list
 * @returns {{ label: string, tone: Tone | undefined }}
 */
function stateOf(app, list) {
    const count = data.counts(list);
    if (count.proposed > 0) {
        return { label: app.t("activity.pill.approve", { count: count.proposed }), tone: "warning" };
    }
    if (count.failed > 0) {
        return { label: app.t("activity.pill.failed", { count: count.failed }), tone: "danger" };
    }
    if (count.running > 0) {
        return { label: app.t("activity.pill.running", { count: count.running }), tone: undefined };
    }
    return { label: app.t("activity.pill.done", { count: count.done }), tone: "success" };
}

/**
 * @param {string} status
 * @returns {"success" | "warning" | "danger" | undefined}
 */
function toneOf(status) {
    if (status === "failed") {
        return "danger";
    }
    if (status === "proposed") {
        return "warning";
    }
    if (status === "done") {
        return "success";
    }
    return undefined;
}

/**
 * @param {Tone} tone
 * @returns {Color}
 */
function toneColor(tone) {
    if (tone === "success") {
        return "status-success";
    }
    if (tone === "danger") {
        return "status-danger";
    }
    return "status-warning";
}

module.exports = { register };
