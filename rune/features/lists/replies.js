// Saved replies per repository (src/triage.tsx): a menu that inserts one into a comment box,
// the dialog that manages them, and their editor. The item and work features reuse the menu and
// the comment box through the exports of ../lists.js.

const ui = require("@opencode/ui");

const FIELD_LABEL = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", noWrap: true });
const FAINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint" });
const SEPARATOR = /** @type {MenuEntry} */ ({ kind: "separator" });

/**
 * @typedef {Object} SavedReply
 * @property {string} id
 * @property {string} repo
 * @property {string} name
 * @property {string} body
 */

/**
 * @typedef {Object} RepliesState
 * @property {ScriptSignal} signal
 * @property {Editor} nameEditor
 * @property {Editor} bodyEditor
 * @property {string} repo
 * @property {SavedReply | undefined} reply
 * @property {boolean} fromManage
 * @property {boolean} busy
 */

/** @type {WeakMap<GhPanel.App, RepliesState>} */
const states = new WeakMap();

/** Asks the window to redraw; dialog renders follow `signals.changed`. */
function redraw(app, state) {
    state.signal.Fire();
    app.signals.changed.Fire();
}

/** @param {GhPanel.App} app @returns {RepliesState} */
function stateOf(app) {
    let state = states.get(app);
    if (state === undefined) {
        state = {
            signal: app.ctx.CreateSignal(),
            nameEditor: app.ctx.CreateEditor(""),
            bodyEditor: app.ctx.CreateEditor(""),
            repo: "",
            reply: undefined,
            fromManage: false,
            busy: false,
        };
        const current = state;
        current.nameEditor.Changed.Connect(() => redraw(app, current));
        current.bodyEditor.Changed.Connect(() => redraw(app, current));
        states.set(app, current);
    }
    return state;
}

/** The repository's saved replies, oldest first. @param {GhPanel.App} app @param {string} repo @returns {SavedReply[]} */
function repliesOf(app, repo) {
    const list = app.prefs.get().savedReplies;
    return Array.isArray(list) ? list.filter((reply) => reply.repo === repo) : [];
}

/** Appends a saved reply to what a comment box holds. @param {string} text @param {string} reply */
function withReply(text, reply) {
    return text.trim() ? `${text.trimEnd()}\n\n${reply}` : reply;
}

/** The first line of a reply's body, for its list row. @param {string} body */
function firstLine(body) {
    const line = body.split("\n")[0];
    return line === undefined ? "" : line.trim();
}

/** @param {GhPanel.App} app */
function register(app) {
    const state = stateOf(app);
    app.ctx.AddDialog({
        id: "lists-replies",
        title: app.t("lists.replies.title"),
        size: "normal",
        render: (view) => dialog(app, view, state),
    });
    app.ctx.AddDialog({
        id: "lists-reply-new",
        title: app.t("lists.replies.newTitle"),
        size: "normal",
        render: (view) => editor(app, view, state),
    });
    app.ctx.AddDialog({
        id: "lists-reply-edit",
        title: app.t("lists.replies.editTitle"),
        size: "normal",
        render: (view) => editor(app, view, state),
    });
}

/** @param {GhPanel.App} app @param {string} repo */
function manageReplies(app, repo) {
    const state = stateOf(app);
    state.repo = repo;
    app.ctx.GetService("Dialog").Open("lists-replies");
}

/** @param {GhPanel.App} app @param {string} repo @param {SavedReply} [reply] */
function editReply(app, repo, reply) {
    const Dialog = app.ctx.GetService("Dialog");
    const state = stateOf(app);
    state.repo = repo;
    state.reply = reply;
    state.fromManage = Dialog.IsOpen("lists-replies");
    state.nameEditor.SetText(reply === undefined ? "" : reply.name);
    state.bodyEditor.SetText(reply === undefined ? "" : reply.body);
    Dialog.Open(reply === undefined ? "lists-reply-new" : "lists-reply-edit");
}

/**
 * The menu that inserts a saved reply into a comment box, as a button next to its label.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string} key
 * @param {(body: string) => void} onInsert
 */
function replyMenu(app, repo, key, onInsert) {
    return ui.button({
        key,
        text: app.t("lists.replies.insert"),
        icon: "speech-bubble",
        size: "small",
        variant: "ghost",
        menuTrigger: true,
        onPress: async () => {
            const Menu = app.ctx.GetService("Menu");
            const replies = repliesOf(app, repo);
            /** @type {MenuEntry[]} */
            const items = [
                ...replies.map((reply) => ({ id: `use:${reply.id}`, title: reply.name })),
                ...(replies.length > 0 ? [SEPARATOR] : []),
                { id: "new", title: app.t("lists.replies.add"), icon: "plus" },
                { id: "manage", title: app.t("lists.replies.manage"), icon: "edit" },
            ];
            const picked = await Menu.OpenAsync({ anchorKey: key, items, align: "end" });
            if (picked === null || picked === undefined) {
                return;
            }
            if (picked === "new") {
                editReply(app, repo);
                return;
            }
            if (picked === "manage") {
                manageReplies(app, repo);
                return;
            }
            const reply = replies.find((entry) => `use:${entry.id}` === picked);
            if (reply !== undefined) {
                onInsert(reply.body);
            }
        },
    });
}

/**
 * A comment box with the saved replies menu beside its label.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {{ key: string, label: string, editor: Editor, rows?: number, placeholder?: string, onChanged?: () => void }} spec
 */
function commentField(app, repo, spec) {
    return ui.col({ key: `${spec.key}-field`, w: "full", gap: 6 }, [
        ui.row({ w: "full", gap: 8, align: "center", minW: 0 }, [
            ui.text(spec.label, FIELD_LABEL, { grow: 1, truncate: true }),
            replyMenu(app, repo, `${spec.key}-reply`, (body) => {
                spec.editor.SetText(withReply(spec.editor.Text(), body));
                if (spec.onChanged !== undefined) {
                    spec.onChanged();
                }
            }),
        ]),
        ui.field({
            key: spec.key,
            editor: spec.editor,
            placeholder: spec.placeholder,
            label: spec.label,
            multiline: true,
            minH: (spec.rows === undefined ? 6 : spec.rows) * 18 + 16,
        }),
    ]);
}

/* The dialogs. */

/** @param {GhPanel.App} app @param {View} view @param {RepliesState} state */
function dialog(app, view, state) {
    const replies = repliesOf(app, state.repo);
    const rows = replies.map((reply) => row(app, view, state, reply));
    return ui.col({ key: "lists-replies", w: "full", gap: 10 }, [
        ui.dialogHeader({ title: app.t("lists.replies.title"), description: app.t("lists.replies.description", { repo: state.repo }) }),
        replies.length === 0 ? ui.text(app.t("lists.replies.empty"), FAINT, { py: 6 }) : ui.col({ w: "full" }, rows),
        ui.row({ w: "full", justify: "end", pt: 4 }, [
            ui.button({
                key: "lists-replies-add",
                text: app.t("lists.replies.add"),
                icon: "plus",
                size: "small",
                variant: "contrast",
                onPress: () => editReply(app, state.repo),
            }),
        ]),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {RepliesState} state
 * @param {SavedReply} reply
 */
function row(app, view, state, reply) {
    return ui.frame(
        {
            key: `lists-reply-${reply.id}`,
            direction: "row",
            w: "full",
            gap: 4,
            align: "center",
            py: 6,
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
        },
        [
            ui.col({ grow: 1, minW: 0, gap: 1 }, [
                ui.text(reply.name, { size: 12, lineHeight: 18, weight: "semibold", noWrap: true, truncate: true }),
                ui.text(firstLine(reply.body), FAINT, { noWrap: true, truncate: true }),
            ]),
            ui.iconButton({
                key: `lists-reply-edit-${reply.id}`,
                icon: "edit",
                label: app.t("lists.replies.edit", { name: reply.name }),
                size: "small",
                variant: "ghost",
                onPress: () => editReply(app, state.repo, reply),
            }),
            ui.iconButton({
                key: `lists-reply-delete-${reply.id}`,
                icon: "trash",
                label: app.t("lists.replies.delete", { name: reply.name }),
                size: "small",
                variant: "ghost",
                onPress: () => void remove(app, state, reply),
            }),
        ]
    );
}

/** @param {GhPanel.App} app @param {RepliesState} state @param {SavedReply} reply */
async function remove(app, state, reply) {
    const Dialog = app.ctx.GetService("Dialog");
    const confirmed = await Dialog.ConfirmAsync({
        title: app.t("lists.replies.deleteConfirm", { name: reply.name }),
        confirmLabel: app.t("lists.replies.delete", { name: reply.name }),
        destructive: true,
    });
    if (!confirmed) {
        manageReplies(app, state.repo);
        return;
    }
    app.prefs.update((draft) => {
        const list = Array.isArray(draft.savedReplies) ? draft.savedReplies : [];
        draft.savedReplies = list.filter((item) => item.id !== reply.id);
    });
    manageReplies(app, state.repo);
}

/** @param {GhPanel.App} app @param {View} view @param {RepliesState} state */
function editor(app, view, state) {
    const ready = state.nameEditor.Text().trim() !== "" && state.bodyEditor.Text().trim() !== "";
    return ui.col({ key: "lists-reply-editor", w: "full", gap: 10 }, [
        ui.dialogHeader({ title: app.t(state.reply === undefined ? "lists.replies.newTitle" : "lists.replies.editTitle") }),
        ui.field({
            key: "lists-reply-name",
            editor: state.nameEditor,
            placeholder: app.t("lists.replies.name"),
            label: app.t("lists.replies.name"),
        }),
        commentField(app, state.repo, {
            key: "lists-reply-body",
            label: app.t("lists.replies.body"),
            editor: state.bodyEditor,
            rows: 8,
        }),
        ui.row({ w: "full", justify: "end", pt: 4 }, [
            ui.button({
                key: "lists-reply-save",
                text: app.t("lists.replies.save"),
                icon: "check",
                variant: "contrast",
                disabled: !ready,
                onPress: () => save(app, state),
            }),
        ]),
    ]);
}

/** @param {GhPanel.App} app @param {RepliesState} state */
function save(app, state) {
    const name = state.nameEditor.Text().trim();
    const body = state.bodyEditor.Text().trim();
    if (name === "" || body === "") {
        return;
    }
    const System = app.ctx.GetService("System");
    app.prefs.update((draft) => {
        const list = Array.isArray(draft.savedReplies) ? draft.savedReplies : [];
        draft.savedReplies =
            state.reply === undefined
                ? [...list, { id: System.RandomId(), repo: state.repo, name, body }]
                : list.map((item) => (item.id === state.reply?.id ? { ...item, name, body } : item));
    });
    const reopen = state.fromManage;
    state.reply = undefined;
    state.fromManage = false;
    app.ctx.GetService("Dialog").Close();
    if (reopen) {
        manageReplies(app, state.repo);
    }
}

module.exports = { register, repliesOf, withReply, replyMenu, commentField, manageReplies, editReply };
