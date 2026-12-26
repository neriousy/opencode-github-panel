// What the agent touched, outside the activity page (src/activity.tsx AgentBanner, agentMarks):
// the proposals docked above an item's composer, and the brain on a list row it proposed or
// changed something for.

const ui = require("@opencode/ui");
const data = require("./data.js");
const edit = require("./edit.js");
const { cap } = require("../../limit.js");


// Items whose proposed comment shows in full in this window.
const expanded = new Set();

/**
 * The proposals for one issue or pull request in this session, at the top of its tab.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} repo
 * @param {number} number
 */
function itemBanner(app, view, repo, number) {
    const sessionID = app.repo.sessionId();
    if (sessionID === undefined) {
        return null;
    }
    const entry = data.queue(app, sessionID);
    const actions = entry.data === undefined ? [] : entry.data.actions;
    const proposals = actions.filter((action) => action.status === "proposed" && action.repo === repo && action.number === number);
    if (proposals.length === 0) {
        return null;
    }
    return ui.col(
        { key: `ghp-agent-banner-${repo}-${number}`, w: "full", gap: 6 },
        proposals.map((action) => dock(app, view, sessionID, action))
    );
}

/**
 * One proposal, as the Electron dock above the composer: what it does, its note, and the comment
 * it would post, one line until clicked.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sessionID
 * @param {GhPanel.AgentAction} action
 */
function dock(app, view, sessionID, action) {
    const open = expanded.has(action.id);
    const children = [
        ui.row({ key: `${action.id}-dock-line`, w: "full", gap: 6, align: "center", minH: 28 }, [
            ui.icon("brain", { size: 14, color: "status-warning" }),
            ui.rich(
                [
                    { text: `${app.t("activity.proposes")}:`, bold: true },
                    { text: ` ${data.describeAction(app, action)}` },
                ],
                { size: 12, lineHeight: 18, color: "text-base", noWrap: true, truncate: true, grow: 1, minW: 0 }
            ),
            ui.button({
                key: `${action.id}-dock-skip`,
                text: app.t("activity.skip"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                    task.spawn(() => data.decide(app, sessionID, [action.id], "skip"));
                }),
            }),
            ui.button({
                key: `${action.id}-dock-edit`,
                text: app.t("activity.edit"),
                icon: "edit",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => edit.open(app, action)),
            }),
            ui.button({
                key: `${action.id}-dock-approve`,
                text: app.t("activity.approve"),
                icon: "check",
                size: "small",
                variant: "contrast",
                onPress: view.Handler(() => {
                    task.spawn(() => data.decide(app, sessionID, [action.id], "approve"));
                }),
            }),
        ]),
    ];
    if (action.note !== "") {
        children.push(ui.text(action.note, { key: `${action.id}-dock-note`, size: 12, lineHeight: 18, color: "text-weak", wrap: true, pl: 20, pr: 6 }));
    }
    if (action.payload.body !== undefined && action.payload.body !== "") {
        const body = action.payload.body;
        const canExpand = body.length > 140 || body.includes("\n");
        const toggleLabel = app.t(open ? "item.showLess" : "item.showMore");
        const toggle = () => {
            if (open) {
                expanded.delete(action.id);
            } else {
                expanded.add(action.id);
                cap(expanded, 100);
            }
            app.signals.changed.Fire();
        };
        children.push(
            ui.col({ key: `${action.id}-dock-body`, w: "full", gap: 4, pl: 20, pr: 6, pb: 2, minW: 0 }, [
                open
                    ? ui.box({ key: `${action.id}-dock-body-scroll`, w: "full", minW: 0, maxH: 220, scrollY: true, px: 8, py: 6, radius: 6, fill: "bg-base", border: "border-weak" }, [
                          ui.markdown({ key: `${action.id}-dock-body-md`, source: body, size: 12, lineHeight: 18, w: "full" }),
                      ])
                    : ui.text(body, { size: 12, lineHeight: 18, color: "text-base", wrap: true, maxLines: 2 }),
                canExpand
                    ? ui.box({ key: `${action.id}-dock-toggle`, role: "button", label: toggleLabel, cursor: "pointer", onPress: toggle }, [
                          ui.text(toggleLabel, { size: 11, weight: "medium", lineHeight: 16, color: "text-interactive", noWrap: true }),
                      ])
                    : null,
            ])
        );
    }
    return ui.col(
        { key: `ghp-agent-dock-${action.id}`, w: "full", gap: 2, px: 10, pr: 4, py: 4, radius: 10, border: "border-base", fill: "surface-1" },
        children
    );
}

/**
 * Whether a list row's item waits for approval or was changed by the agent in this session.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} number
 */
function rowMark(app, repo, number) {
    const sessionID = app.repo.sessionId();
    if (sessionID === undefined) {
        return null;
    }
    const entry = data.queue(app, sessionID);
    const actions = entry.data === undefined ? [] : entry.data.actions;
    const mine = actions.filter((action) => action.repo === repo && action.number === number && action.source !== "user");
    // A pending proposal outweighs what is already done.
    const mark = mine.some((action) => action.status === "proposed") ? "pending" : mine.some((action) => action.status === "done") ? "done" : undefined;
    if (mark === undefined) {
        return null;
    }
    const label = app.t(`activity.mark.${mark}`);
    return ui.icon("brain", { size: 12, color: mark === "pending" ? "status-warning" : "icon-weaker", label, help: label });
}

module.exports = { itemBanner, rowMark };
