// Row and header renderers for the agent activity page: batch and section headers, compact rows
// for the split preview queue, and full-width rows with Markdown comments for list-only mode.

const ui = require("@opencode/ui");
const data = require("./data.js");
const edit = require("./edit.js");
const preview = require("./preview.js");
const { cap } = require("../../limit.js");

const TITLE = Object.freeze({ size: 12, weight: "medium", lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true });
const FAINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true });
const SECTION = Object.freeze({ size: 12, weight: "semibold", lineHeight: 18, color: "text-weak", noWrap: true, truncate: true });
const WHAT = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", wrap: true });
const TAG = Object.freeze({ size: 11, lineHeight: 16, color: "text-muted", noWrap: true });

/**
 * @typedef {Object} RowContext
 * @property {string} sessionID
 * @property {string | undefined} active
 * @property {boolean} compact
 * @property {boolean} multiRepo
 * @property {number} width
 * @property {Set<string>} openBodies
 * @property {(id: string, fallback: boolean) => boolean} isOpen
 * @property {(id: string, open: boolean) => void} setOpen
 * @property {(id: string) => void} onSelect
 * @property {(action: GhPanel.AgentAction) => void} onOpenItem
 * @property {(ids: string[], decision: "approve" | "skip") => void} onDecide
 * @property {(id: string) => void} onPreview
 */

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {any} item
 * @param {RowContext} ctx
 */
function renderRow(app, view, item, ctx) {
    if (item.kind === "group") {
        return groupHeader(app, view, item.group, ctx.compact, ctx.onDecide);
    }
    if (item.kind === "section") {
        return sectionHeader(app, item.section, ctx);
    }
    const active = ctx.active === item.action.id;
    if (ctx.compact) {
        return compactRow(app, item.action, active, ctx);
    }
    return actionRow(app, view, item.action, active, ctx);
}

/**
 * The header of a batch of proposals: its name and count, Skip all and Approve all.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {{ round: number | undefined, list: GhPanel.AgentAction[] }} group
 * @param {boolean} compact
 * @param {(ids: string[], decision: "approve" | "skip") => void} onDecide
 */
function groupHeader(app, view, group, compact, onDecide) {
    const title = group.round === undefined ? app.t("activity.section.proposed") : app.t("activity.section.round", { round: group.round });
    const ids = group.list.map((action) => action.id);
    return ui.frame(
        {
            key: `ghp-activity-group-${group.round}`,
            direction: "row",
            w: "full",
            gap: 4,
            align: "center",
            wrap: compact,
            px: 10,
            py: 6,
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
        },
        [
            ui.row({ gap: 6, align: "center", grow: 1, minW: 0 }, [
                ui.text(title, SECTION, { minW: 0 }),
                ui.text(String(group.list.length), FAINT, { tabular: true }),
            ]),
            ui.button({
                text: group.round === undefined ? app.t("activity.skipAll") : app.t("activity.skipBatch"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => onDecide(ids, "skip")),
            }),
            ui.button({
                text: group.round === undefined ? app.t("activity.approveAll") : app.t("activity.approveBatch"),
                icon: "check",
                size: "small",
                variant: compact ? "neutral" : "contrast",
                onPress: view.Handler(() => onDecide(ids, "approve")),
            }),
        ]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {{ id: string, title: string, open: boolean, list: GhPanel.AgentAction[] }} section
 * @param {RowContext} ctx
 */
function sectionHeader(app, section, ctx) {
    const open = ctx.isOpen(section.id, section.open);
    return ui.frame(
        {
            key: `ghp-activity-section-${section.id}`,
            direction: "row",
            role: "button",
            label: app.t(section.title),
            w: "full",
            gap: 6,
            align: "center",
            px: 10,
            py: 6,
            fill: "bg-weak",
            hover: "surface-hover",
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
            onPress: () => ctx.setOpen(section.id, !open),
        },
        [
            ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
            ui.text(app.t(section.title), SECTION, { grow: 1, minW: 0 }),
            ui.text(String(section.list.length), FAINT, { tabular: true }),
        ]
    );
}

/**
 * Compact queue row shown beside (or above) the preview pane.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 * @param {boolean} active
 * @param {RowContext} ctx
 */
function compactRow(app, action, active, ctx) {
    const ref = ctx.multiRepo ? `${action.repo}#${action.number}` : `#${action.number}`;
    const title = action.title === "" ? action.repo : action.title;
    const sub = [
        ui.text(data.describeAction(app, action), { size: 11, lineHeight: 16, color: "text-weak", noWrap: true, truncate: true, grow: 1, minW: 0 }),
    ];
    if (action.edited) {
        sub.push(tag(app.t("activity.edited")));
    }
    if (action.status !== "proposed") {
        sub.push(ui.text(statusLabel(app, action), { size: 11, lineHeight: 16, color: statusColor(action), noWrap: true }));
    }
    const content = [
        ui.rich(
            [
                { text: `${ref} `, color: "text-faint" },
                { text: title, color: "text-chrome", weight: active ? "semibold" : "medium" },
            ],
            { key: `${action.id}-title`, size: 12, lineHeight: 17, wrap: true, maxLines: 2, tabular: true, w: "full" }
        ),
        ui.row({ key: `${action.id}-sub`, w: "full", gap: 6, align: "center", minW: 0 }, sub),
    ];
    if (action.note !== "") {
        content.push(
            ui.text(action.note.replace(/\s+/g, " ").trim(), {
                key: `${action.id}-note`,
                size: 11,
                lineHeight: 15,
                color: "text-faint",
                noWrap: true,
                truncate: true,
                w: "full",
            })
        );
    }
    return ui.frame(
        {
            key: `ghp-activity-row-${action.id}`,
            direction: "row",
            role: "button",
            label: `${action.repo}#${action.number} ${title}`,
            selected: active,
            w: "full",
            align: "stretch",
            fill: active ? "surface-selected" : undefined,
            hover: active ? undefined : "surface-hover",
            hoverTransition: "instant",
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
            onPress: (event) => {
                if (event.mod === true) {
                    app.ctx.GetService("System").OpenExternal(preview.githubUrl(action));
                    return;
                }
                ctx.onSelect(action.id);
            },
        },
        [
            ui.box({ key: `${action.id}-stripe`, w: 3, fill: active ? "accent" : undefined }),
            ui.col({ key: `${action.id}-content`, grow: 1, minW: 0, gap: 2, px: 9, py: 8 }, content),
        ]
    );
}

/**
 * Full-width row used when the split preview pane is turned off.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.AgentAction} action
 * @param {boolean} active
 * @param {RowContext} ctx
 */
function actionRow(app, view, action, active, ctx) {
    const children = [rowLine(app, action, ctx)];
    const what = [ui.text(data.describeAction(app, action), WHAT, { grow: 1, minW: 0 })];
    if (action.edited) {
        what.push(tag(app.t("activity.edited")));
    }
    if (action.source !== "tool") {
        what.push(tag(app.t(action.undoOf ? "activity.source.undo" : `activity.source.${action.source}`)));
    }
    children.push(ui.row({ w: "full", gap: 6, align: "center", wrap: true }, what));
    if (action.note !== "") {
        children.push(ui.markdown({ key: `${action.id}-note`, source: action.note, size: 12, lineHeight: 18, w: "full", opacity: 0.78 }));
    }
    if (action.payload.body !== undefined && action.payload.body !== "") {
        children.push(bodyView(app, action, ctx));
    }
    if (action.error !== null && action.error !== "") {
        children.push(ui.text(action.error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true }));
    }
    children.push(buttons(app, view, action, ctx));
    return ui.frame(
        {
            key: `ghp-activity-row-${action.id}`,
            direction: "row",
            w: "full",
            align: "stretch",
            fill: active ? "surface-selected" : undefined,
            hover: active ? undefined : "surface-hover",
            hoverTransition: "instant",
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
            onPress: () => ctx.onSelect(action.id),
        },
        [
            ui.box({ key: `${action.id}-stripe`, w: 3, fill: active ? "accent" : undefined }),
            ui.col({ key: `${action.id}-content`, grow: 1, minW: 0, gap: 5, px: 10, py: 10 }, children),
        ]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 * @param {RowContext} ctx
 */
function rowLine(app, action, ctx) {
    const label = `${action.repo}#${action.number}`;
    const ref = ctx.multiRepo ? label : `#${action.number}`;
    const line = [
        ui.row(
            {
                key: `${action.id}-ref`,
                role: "button",
                label: `${label} ${action.title}`,
                help: label,
                w: 0,
                grow: 1,
                minW: 0,
                gap: 6,
                align: "center",
                cursor: "pointer",
                onPress: () => ctx.onOpenItem(action),
            },
            [
                ui.text(ref, FAINT, { tabular: true }),
                ui.text(action.title === "" ? action.repo : action.title, TITLE, { w: 0, grow: 1, minW: 0 }),
            ]
        ),
    ];
    if (action.status !== "proposed") {
        line.push(ui.text(statusLabel(app, action), { size: 11, lineHeight: 16, color: statusColor(action), noWrap: true }));
    }
    return ui.row({ key: `${action.id}-line`, w: "full", gap: 8, align: "center" }, line);
}

/**
 * The proposed comment in list-only mode: rendered Markdown, folded only when genuinely long.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 * @param {RowContext} ctx
 */
function bodyView(app, action, ctx) {
    const body = action.payload.body === undefined ? "" : action.payload.body;
    const long = preview.isLongBody(body, ctx.width);
    const open = !long || ctx.openBodies.has(action.id);
    const parts = [
        ui.box(
            { key: `${action.id}-body-box`, w: "full", minW: 0, clip: true, ...(open ? {} : { maxH: 112 }) },
            [ui.markdown({ key: `${action.id}-body-md`, source: body, size: 12, lineHeight: 18, w: "full" })]
        ),
    ];
    if (long) {
        const label = app.t(open ? "item.showLess" : "item.showMore");
        parts.push(
            ui.box(
                {
                    key: `${action.id}-body-toggle`,
                    role: "button",
                    label,
                    py: 1,
                    cursor: "pointer",
                    onPress: () => {
                        if (open) {
                            ctx.openBodies.delete(action.id);
                        } else {
                            ctx.openBodies.add(action.id);
                            cap(ctx.openBodies, 200);
                        }
                        app.signals.changed.Fire();
                    },
                },
                [ui.text(label, { size: 12, weight: "medium", lineHeight: 16, color: "text-interactive", noWrap: true })]
            )
        );
    }
    return ui.col({ key: `${action.id}-body`, w: "full", gap: 4, px: 10, py: 7, radius: 6, fill: "surface-1", border: "border-weak", minW: 0 }, parts);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.AgentAction} action
 * @param {RowContext} ctx
 */
function buttons(app, view, action, ctx) {
    const children = [];
    if (action.status === "proposed") {
        children.push(
            ui.button({
                key: `${action.id}-approve`,
                text: app.t("activity.approve"),
                icon: "check",
                size: "small",
                variant: "contrast",
                onPress: view.Handler(() => ctx.onDecide([action.id], "approve")),
            }),
            ui.button({
                key: `${action.id}-edit`,
                text: app.t("activity.edit"),
                icon: "edit",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => edit.open(app, action)),
            }),
            ui.button({
                key: `${action.id}-skip`,
                text: app.t("activity.skip"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => ctx.onDecide([action.id], "skip")),
            })
        );
    } else if (action.status === "running" || action.status === "approved") {
        children.push(ui.loader({ key: `${action.id}-loader`, size: 14 }));
    } else if (action.status === "failed") {
        children.push(
            ui.button({
                key: `${action.id}-retry`,
                text: app.t("activity.retry"),
                icon: "refresh",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => {
                    task.spawn(() => data.retry(app, ctx.sessionID, [action.id]));
                }),
            })
        );
    } else if (action.status === "done" && data.undoFor(action) !== undefined) {
        children.push(
            ui.button({
                key: `${action.id}-undo`,
                text: app.t("activity.undo"),
                icon: "github-panel:agent-undo",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                    task.spawn(() => data.undo(app, ctx.sessionID, action.id));
                }),
            })
        );
    }
    children.push(
        ui.spacer(),
        ui.button({
            key: `${action.id}-preview`,
            text: app.t("activity.preview"),
            icon: "eye",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => ctx.onPreview(action.id)),
        }),
        ui.iconButton({
            key: `${action.id}-tab`,
            icon: "arrow-up-right",
            label: app.t("activity.openInTab"),
            help: app.t("activity.openInTab"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => ctx.onOpenItem(action)),
        }),
        ui.iconButton({
            key: `${action.id}-github`,
            icon: "square-arrow-top-right",
            label: app.t("activity.openOnGitHub"),
            help: app.t("activity.openOnGitHub"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => app.ctx.GetService("System").OpenExternal(preview.githubUrl(action))),
        })
    );
    return ui.row({ key: `${action.id}-buttons`, w: "full", gap: 4, align: "center", wrap: true, pt: 2 }, children);
}

/** @param {GhPanel.App} app @param {GhPanel.AgentAction} action */
function statusLabel(app, action) {
    if (action.status === "done" && action.result !== null && action.result.noop) {
        return app.t("activity.noop");
    }
    return app.t(`activity.status.${action.status}`);
}

/** @param {GhPanel.AgentAction} action */
function statusColor(action) {
    if (action.status === "done") {
        return "status-success";
    }
    if (action.status === "failed") {
        return "status-danger";
    }
    if (action.status === "running" || action.status === "approved") {
        return "status-info";
    }
    return "text-faint";
}

/** @param {string} text */
function tag(text) {
    return ui.box({ key: `tag-${text}`, shrink: true, px: 6, radius: 8, fill: "surface-2" }, [ui.text(text, TAG)]);
}

module.exports = { renderRow, statusLabel, statusColor };
