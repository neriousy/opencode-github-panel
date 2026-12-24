// The dialog that changes a proposed action before approving it (src/activity.tsx editAction,
// EditAction): the comment it posts, a close's reason and duplicate, or the labels and people to
// add and remove.

const ui = require("@opencode/ui");
const data = require("./data.js");


const REASONS = ["completed", "not_planned", "duplicate"];
const LABEL = Object.freeze({ size: 12, weight: "medium", lineHeight: 18, color: "text-weak", noWrap: true });

/** @type {GhPanel.App} */
let app;
/** @type {Editor} */
let bodyEditor;
/** @type {Editor} */
let duplicateEditor;
/** @type {Editor} */
let addEditor;
/** @type {Editor} */
let removeEditor;
let reason = "completed";
let busy = false;

/** @param {GhPanel.App} host */
function register(host) {
    app = host;
    const ctx = app.ctx;
    bodyEditor = ctx.CreateEditor("");
    duplicateEditor = ctx.CreateEditor("");
    addEditor = ctx.CreateEditor("");
    removeEditor = ctx.CreateEditor("");
    ctx.AddDialog({
        id: "agent-edit",
        title: app.t("activity.dialog.title"),
        size: "tall",
        render: (view, props) => render(view, props),
    });
}

/**
 * Opens the dialog for one proposed action, its fields filled with what it would do now.
 * @param {GhPanel.App} host
 * @param {GhPanel.AgentAction} action
 */
function open(host, action) {
    app = host;
    const payload = action.payload;
    reason = payload.reason === undefined ? "completed" : payload.reason;
    bodyEditor.SetText(payload.body === undefined ? "" : payload.body);
    duplicateEditor.SetText(payload.duplicateOf === undefined ? "" : String(payload.duplicateOf));
    addEditor.SetText(payload.add === undefined ? "" : payload.add.join(", "));
    removeEditor.SetText(payload.remove === undefined ? "" : payload.remove.join(", "));
    busy = false;
    app.ctx.GetService("Dialog").Open("agent-edit", { action });
    // Reopening the same action must show the values it has now, not the previous dialog's.
    app.signals.changed.Fire();
    if (action.kind === "label" || action.kind === "assign") {
        task.defer(() => addEditor.Focus());
    }
}

/**
 * @param {View} view
 * @param {DialogProps} props
 */
function render(view, props) {
    if (props.data === undefined || props.data.action === undefined) {
        return null;
    }
    /** @type {GhPanel.AgentAction} */
    const action = props.data.action;
    const kind = action.kind;
    return view.Memo("ghp-agent-edit", `${action.id}:${app.signals.changed.Version()}:${app.ctx.GetService("I18n").Locale().id}`, () => {
        const header = ui.dialogHeader({
            key: "ghp-agent-edit-header",
            title: app.t("activity.dialog.title"),
            description: `${action.repo}#${action.number} ${action.title}`,
            wrapTitle: false,
        });
        const children = [];
        if (kind === "close" && action.item !== "pr") {
            children.push(fieldLabel(app.t("activity.dialog.reason"), "ghp-agent-edit-reason-label"));
            children.push(reasonPicker(view));
        }
        if (kind === "close" && action.item !== "pr" && reason === "duplicate") {
            children.push(fieldLabel(app.t("activity.dialog.duplicateOf"), "ghp-agent-edit-duplicate-label"));
            children.push(ui.field({ key: "ghp-agent-edit-duplicate", editor: duplicateEditor, placeholder: "#123", w: "full" }));
        }
        if (kind === "comment" || kind === "close" || kind === "reopen") {
            children.push(fieldLabel(app.t("activity.dialog.body"), "ghp-agent-edit-body-label"));
            children.push(ui.field({ key: "ghp-agent-edit-body", editor: bodyEditor, multiline: true, h: 220, w: "full" }));
        }
        if (kind === "label" || kind === "assign") {
            children.push(fieldLabel(app.t("activity.dialog.add"), "ghp-agent-edit-add-label"));
            children.push(ui.field({ key: "ghp-agent-edit-add", editor: addEditor, w: "full" }));
            children.push(fieldLabel(app.t("activity.dialog.remove"), "ghp-agent-edit-remove-label"));
            children.push(ui.field({ key: "ghp-agent-edit-remove", editor: removeEditor, w: "full" }));
        }
        children.push(
            ui.row({ key: "ghp-agent-edit-actions", w: "full", gap: 8, justify: "end", pt: 4 }, [
                ui.button({
                    key: "ghp-agent-edit-save",
                    text: app.t("activity.dialog.save"),
                    icon: "check",
                    variant: "contrast",
                    loading: busy,
                    onPress: view.Handler(() => save(action)),
                }),
            ])
        );
        return ui.col({ key: "ghp-agent-edit", w: "full", gap: 0 }, [
            header,
            ui.col({ key: "ghp-agent-edit-fields", w: "full", gap: 8, px: 16, pt: 4, pb: 16 }, children),
        ]);
    });
}

/**
 * @param {View} view
 */
function reasonPicker(view) {
    const items = REASONS.map((value) => {
        const selected = reason === value;
        return ui.box(
            {
                key: `ghp-agent-edit-reason-${value}`,
                role: "tab",
                label: app.t(`activity.reason.${value}`),
                selected,
                px: 8,
                py: 3,
                radius: 6,
                fill: selected ? "bg-base" : undefined,
                shadow: selected ? "raised" : undefined,
                hover: selected ? undefined : "surface-hover",
                onPress: view.Handler(() => {
                    reason = value;
                    app.signals.changed.Fire();
                }),
            },
            [ui.text(app.t(`activity.reason.${value}`), { size: 12, lineHeight: 18, color: selected ? "text-base" : "text-muted", noWrap: true })]
        );
    });
    return ui.row({ key: "ghp-agent-edit-reasons", gap: 2, align: "center", pad: 2, radius: 7, fill: "surface-2" }, items);
}

/**
 * @param {string} text
 * @param {string} key
 */
function fieldLabel(text, key) {
    return ui.text(text, LABEL, { key, pt: 4 });
}

/** @param {GhPanel.AgentAction} action */
async function save(action) {
    if (busy) {
        return;
    }
    busy = true;
    app.signals.changed.Fire();
    /** @type {any} */
    const input = { sessionID: action.sessionID, id: action.id };
    if (action.kind === "label" || action.kind === "assign") {
        input.add = split(addEditor.Text());
        input.remove = split(removeEditor.Text());
    } else if (action.kind === "close") {
        input.body = bodyEditor.Text();
        input.reason = reason;
        input.duplicateOf = reason === "duplicate" ? parseNumber(duplicateEditor.Text()) : null;
    } else {
        input.body = bodyEditor.Text();
    }
    const saved = await data.edit(app, input);
    busy = false;
    if (saved !== undefined) {
        app.ctx.GetService("Dialog").Close();
        return;
    }
    app.signals.changed.Fire();
}

/** The names of a comma-separated field. @param {string} text */
function split(text) {
    return text.split(",").map((name) => name.trim()).filter((name) => name !== "");
}

/** The number of a duplicate field, like "#123" or "123". @param {string} text */
function parseNumber(text) {
    const value = Number(text.trim().replace("#", ""));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}

module.exports = { register, open };
