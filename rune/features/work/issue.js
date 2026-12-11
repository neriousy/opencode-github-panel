// New issue: a title and a description, then the created issue opens in its own tab
// (src/actions.tsx ComposeIssue).

const ui = require("@opencode/ui");
const format = require("../../format.js");
const form = require("./form.js");

/** @type {GhPanel.App | null} */
let app = null;
/** @type {GhPanel.FireSignal | null} */
let changed = null;
/** @type {Editor | null} */
let titleEditor = null;
/** @type {Editor | null} */
let bodyEditor = null;
/** @type {{ open: boolean, cwd: string, busy: boolean }} */
let state = { open: false, cwd: "", busy: false };

/** @param {GhPanel.App} host */
function register(host) {
    app = host;
    changed = host.ctx.CreateSignal();
    titleEditor = host.ctx.CreateEditor();
    bodyEditor = host.ctx.CreateEditor();
    host.ctx.AddDialog({
        id: "new-issue",
        title: host.t("work.issue.title"),
        size: "normal",
        render: (view) => view.Memo("work-new-issue", version(), () => draw()),
        onDismiss: () => {
            state.open = false;
        },
    });
}

function version() {
    const editors = `${titleEditor === null ? 0 : titleEditor.Version()}:${bodyEditor === null ? 0 : bodyEditor.Version()}`;
    return `${changed === null ? 0 : changed.Version()}:${editors}:${app === null ? 0 : app.ctx.GetService("I18n").Locale().id}`;
}

/** Opens the dialog in the routed session's folder. */
function open() {
    if (app === null || titleEditor === null || bodyEditor === null) return;
    const { ctx, t } = app;
    const session = ctx.GetService("Sessions").Routed();
    if (!session) {
        ctx.GetService("Toast").Error(t("work.toast.noRepo"));
        return;
    }
    state = { open: true, cwd: session.directory, busy: false };
    titleEditor.SetText("");
    bodyEditor.SetText("");
    ctx.GetService("Dialog").Open("new-issue");
    changed?.Fire();
    titleEditor.Focus();
}

function draw() {
    if (app === null || titleEditor === null || bodyEditor === null) return null;
    const { t } = app;
    if (!state.open) return null;
    const ready = titleEditor.Text().trim() !== "" && !state.busy;
    return ui.col({ key: "work-new-issue", w: "full" }, [
        ui.dialogHeader({ key: "header", title: t("work.issue.title"), wrapTitle: false }),
        form.body([
            form.field(t("work.pr.titleField"), ui.field({ key: "issue-title", editor: titleEditor, w: "full", size: "large", onSubmit: () => task.spawn(submit) })),
            form.field(t("work.pr.body"), ui.field({ key: "issue-body", editor: bodyEditor, w: "full", multiline: true, h: 220 })),
        ]),
        form.footer([
            ui.button({
                key: "create",
                text: t("work.issue.create"),
                icon: "github",
                variant: "contrast",
                loading: state.busy,
                disabled: !ready,
                onPress: () => task.spawn(submit),
            }),
        ]),
    ]);
}

async function submit() {
    if (app === null || titleEditor === null || bodyEditor === null) return;
    const title = titleEditor.Text().trim();
    if (title === "" || state.busy) return;
    const { t, nav } = app;
    const Toast = app.ctx.GetService("Toast");
    state.busy = true;
    changed?.Fire();
    const loading = Toast.Show({ variant: "loading", title: t("work.issue.create"), persistent: true });
    try {
        const url = await app.rpc.call("createIssue", { cwd: state.cwd, title, body: bodyEditor.Text() }, { rank: 0 });
        loading.Dismiss();
        Toast.Success(t("work.issue.created"));
        state.open = false;
        app.ctx.GetService("Dialog").Close();
        const created = /\/issues\/(\d+)/.exec(typeof url === "string" ? url : "");
        const repo = /github\.com\/([^/]+\/[^/]+)\//.exec(typeof url === "string" ? url : "");
        if (created?.[1] !== undefined && repo?.[1] !== undefined) nav.openItem({ repo: repo[1], number: Number(created[1]), kind: "issue" });
    } catch (error) {
        loading.Dismiss();
        Toast.Error(t("toast.error"), format.message(error));
        state.busy = false;
        changed?.Fire();
    }
}

module.exports = { register, open };
