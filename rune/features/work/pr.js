// Create pull request: the title, description and base the repository's template starts from,
// "Fixes #N" for the issue the branch works on, and the draft preference (src/actions.tsx
// CreatePullRequest).

const ui = require("@opencode/ui");
const format = require("../../format.js");
const git = require("./git.js");
const form = require("./form.js");

/** @type {GhPanel.App | null} */
let app = null;
/** @type {GhPanel.FireSignal | null} */
let changed = null;
/** @type {Editor | null} */
let titleEditor = null;
/** @type {Editor | null} */
let baseEditor = null;
/** @type {Editor | null} */
let bodyEditor = null;
let generation = 0;
/** @typedef {{ open: boolean, cwd: string, branch: string, base: string, draft: boolean, busy: boolean, remote: GhPanel.Remote | null, issue: { number: number, title: string } | undefined }} PrState */
/** @type {PrState} */
let state = {
    open: false,
    cwd: "",
    branch: "",
    base: "main",
    draft: false,
    busy: false,
    remote: null,
    issue: undefined,
};

/** @param {GhPanel.App} host */
function register(host) {
    app = host;
    changed = host.ctx.CreateSignal();
    titleEditor = host.ctx.CreateEditor();
    baseEditor = host.ctx.CreateEditor();
    bodyEditor = host.ctx.CreateEditor();
    host.ctx.AddDialog({
        id: "create-pr",
        title: host.t("work.pr.title"),
        size: "normal",
        render: (view) => view.Memo("work-create-pr", version(), () => draw()),
        onDismiss: () => {
            state.open = false;
        },
    });
}

function version() {
    const editors = `${titleEditor === null ? 0 : titleEditor.Version()}:${baseEditor === null ? 0 : baseEditor.Version()}:${bodyEditor === null ? 0 : bodyEditor.Version()}`;
    return `${changed === null ? 0 : changed.Version()}:${editors}:${app === null ? 0 : app.prefs.version()}:${app === null ? 0 : app.ctx.GetService("I18n").Locale().id}`;
}

/** Opens the dialog for the routed session's current branch. @param {GhPanel.App} [host] */
async function open(host) {
    if (host !== undefined) app = host;
    if (app === null) return;
    const { ctx, t } = app;
    const Sessions = ctx.GetService("Sessions");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const session = Sessions.Routed();
    if (!session) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    const cwd = session.directory;
    let overview;
    try {
        overview = await app.repo.overviewNow();
    } catch (error) {
        Toast.Error(t("toast.error"), format.message(error));
        return;
    }
    if (overview === null || overview.branch === null) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    // The overview read can outlast a switch to a session on another server; this dialog would
    // then create a pull request there from the old folder.
    const routed = ctx.GetService("Sessions").Routed();
    if (routed === null || routed === undefined || routed.serverId !== session.serverId) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    const repo = git.repoOf(overview);
    const linked = repo === undefined ? undefined : git.linkedIssue(app, repo, overview.branch);
    const token = ++generation;
    state = {
        open: true,
        cwd,
        branch: overview.branch,
        base: overview.defaultBranch ?? "main",
        draft: app.prefs.get().prDraft === true,
        busy: false,
        remote: overview.remote,
        issue: undefined,
    };
    if (titleEditor !== null) titleEditor.SetText("");
    if (baseEditor !== null) baseEditor.SetText(state.base);
    if (bodyEditor !== null) bodyEditor.SetText("");
    Dialog.Open("create-pr");
    changed.Fire();
    if (titleEditor !== null) titleEditor.Focus();
    // Read while the dialog opens; the item tab or the branch strip has usually cached it.
    const defaults = app.rpc.call("prDefaults", { cwd, base: state.base }, { rank: 1 }).catch(() => undefined);
    const issue =
        repo !== undefined && linked !== undefined
            ? app.rpc.call("item", { repo, number: linked, fresh: false }, { rank: 1 }).then(
                  (item) => (item.kind === "issue" ? { number: item.number, title: item.title } : undefined),
                  () => undefined
              )
            : Promise.resolve(undefined);
    const [loaded, found] = await Promise.all([defaults, issue]);
    if (token !== generation || !state.open) return;
    state.issue = found;
    const text = loaded === undefined ? "" : loaded.template ?? loaded.body ?? "";
    if (titleEditor !== null && titleEditor.Text() === "") titleEditor.SetText(found === undefined ? (loaded === undefined ? "" : loaded.title) : found.title);
    if (bodyEditor !== null && bodyEditor.Text() === "") bodyEditor.SetText(found === undefined ? text : git.withClosing(text, found.number));
    changed.Fire();
}

function draw() {
    if (app === null || titleEditor === null || baseEditor === null || bodyEditor === null) return null;
    const { t } = app;
    if (!state.open) return null;
    const base = baseEditor.Text().trim() || state.base;
    const description = `${state.branch} → ${base}${state.issue === undefined ? "" : ` · ${t("work.pr.fixes", { number: String(state.issue.number) })}`}`;
    const ready = titleEditor.Text().trim() !== "" && !state.busy;
    const footer = [];
    if (state.remote !== null) {
        footer.push(ui.button({ key: "compare", text: t("work.pr.compare"), icon: "square-arrow-top-right", variant: "ghost", onPress: () => compare() }));
    }
    footer.push(
        ui.button({
            key: "create",
            text: t("work.pr.create"),
            icon: "github",
            variant: "contrast",
            loading: state.busy,
            disabled: !ready,
            onPress: () => task.spawn(submit),
        })
    );
    return ui.col({ key: "work-create-pr", w: "full" }, [
        ui.dialogHeader({ key: "header", title: t("work.pr.title"), description, wrapTitle: false }),
        form.body([
            form.field(t("work.pr.titleField"), ui.field({ key: "pr-title", editor: titleEditor, w: "full", size: "large", onSubmit: () => task.spawn(submit) })),
            form.field(t("work.pr.base"), ui.field({ key: "pr-base", editor: baseEditor, w: "full", size: "large", dir: "ltr" })),
            form.field(t("work.pr.body"), ui.field({ key: "pr-body", editor: bodyEditor, w: "full", multiline: true, h: 160 })),
            ui.checkbox({
                key: "pr-draft",
                text: t("work.pr.draft"),
                checked: state.draft,
                onChange: (event) => {
                    state.draft = event.checked === true;
                    if (app !== null) app.prefs.set({ prDraft: state.draft });
                    if (changed !== null) changed.Fire();
                },
            }),
        ]),
        form.footer(footer),
    ]);
}

function compare() {
    if (app === null || baseEditor === null || state.remote === null) return;
    const base = baseEditor.Text().trim() || state.base;
    app.ctx.GetService("System").OpenExternal(`${state.remote.web}/compare/${encodeURIComponent(base)}...${encodeURIComponent(state.branch)}?expand=1`);
    state.open = false;
    app.ctx.GetService("Dialog").Close();
}

async function submit() {
    if (app === null || titleEditor === null || baseEditor === null || bodyEditor === null) return;
    const title = titleEditor.Text().trim();
    if (title === "" || state.busy) return;
    const { t } = app;
    const Toast = app.ctx.GetService("Toast");
    state.busy = true;
    changed?.Fire();
    const loading = Toast.Show({ variant: "loading", title: t("work.pr.create"), persistent: true });
    try {
        const url = await app.rpc.call(
            "createPr",
            { cwd: state.cwd, title, body: bodyEditor.Text(), base: baseEditor.Text().trim() || state.base, draft: state.draft },
            { rank: 0 }
        );
        loading.Dismiss();
        Toast.Success(t("work.pr.created"));
        state.open = false;
        app.ctx.GetService("Dialog").Close();
        if (typeof url === "string" && url.startsWith("https://")) app.ctx.GetService("System").OpenExternal(url);
    } catch (error) {
        loading.Dismiss();
        Toast.Error(t("toast.error"), format.message(error));
        state.busy = false;
        changed?.Fire();
    }
}

module.exports = { register, open };
