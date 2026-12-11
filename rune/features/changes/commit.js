// The Changes view's commit box and its writes: commit (amend, all, push), the clean-tree state
// with Pull and Push, and the busy marker every section's write shares.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const { state } = require("./state.js");

const CLEAN_TEXT = Object.freeze({ size: 13, lineHeight: 18, color: "text-weak", textAlign: "center", wrap: true });

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 */
function commitBox(app, view, message) {
    return view.Memo("ghp-changes-commit", `${message.Version()}:${app.signals.changed.Version()}:${app.ctx.GetService("I18n").Locale().id}`, () => {
        const overview = app.repo.overview();
        if (overview === null || overview === undefined || overview.files.length === 0) {
            return null;
        }
        const staged = stagedFiles(overview.files).length;
        const ready = canCommit(overview, message);
        return ui.col({ key: "ghp-commit-box", w: "full", gap: 6, pad: 8 }, [
            ui.field({
                key: "ghp-commit-message",
                editor: message,
                multiline: true,
                minH: 56,
                label: app.t("changes.message"),
                placeholder: app.t("changes.placeholder"),
                onSubmit: view.Handler(() => {
                    const current = app.repo.overview();
                    if (current !== null && current !== undefined && canCommit(current, message)) {
                        task.spawn(() => commit(app, message, {}));
                    }
                }),
            }),
            ui.row({ key: "ghp-commit-actions", w: "full", gap: 4, align: "center" }, [
                ui.button({
                    key: "ghp-commit-main",
                    grow: 1,
                    size: "small",
                    variant: "contrast",
                    icon: "check",
                    text: staged > 0 ? app.t("changes.commit") : app.t("changes.commitAll"),
                    loading: state.busy === "commit",
                    disabled: !ready,
                    onPress: view.Handler(() => commit(app, message, {})),
                }),
                ui.iconButton({
                    key: "ghp-commit-options",
                    icon: "chevron-down",
                    label: app.t("changes.commitOptions"),
                    size: "small",
                    variant: "ghost",
                    menuTrigger: true,
                    onPress: view.Handler(() => commitMenu(app, message)),
                }),
            ]),
        ]);
    });
}

/** @param {GhPanel.FileChange[]} files */
function stagedFiles(files) {
    return files.filter((file) => !file.conflicted && !file.untracked && file.index !== ".");
}

/**
 * @param {GhPanel.Overview} overview
 * @param {Editor} message
 */
function canCommit(overview, message) {
    return (
        overview.files.length > 0 &&
        message.Text().trim() !== "" &&
        !overview.files.some((file) => file.conflicted) &&
        state.busy === undefined
    );
}

/**
 * @param {GhPanel.App} app
 * @param {Editor} message
 */
async function commitMenu(app, message) {
    const overview = app.repo.overview();
    if (overview === null || overview === undefined) {
        return;
    }
    const blocked = state.busy !== undefined || overview.files.some((file) => file.conflicted);
    const ready = canCommit(overview, message);
    const Menu = app.ctx.GetService("Menu");
    const picked = await Menu.OpenAsync({
        anchorKey: "ghp-commit-options",
        label: app.t("changes.commitOptions"),
        side: "bottom",
        align: "end",
        items: [
            { id: "push", title: app.t("changes.commitPush"), icon: "cloud-upload", enabled: ready },
            { id: "all", title: app.t("changes.commitAll"), icon: "checklist", enabled: ready },
            { id: "amend", title: app.t("changes.amend"), icon: "edit", enabled: overview.head !== null && !blocked },
        ],
    });
    if (picked === "push") {
        await commit(app, message, { push: true });
    } else if (picked === "all") {
        await commit(app, message, { all: true });
    } else if (picked === "amend") {
        await commit(app, message, { amend: true });
    }
}

/**
 * Commits the box's message, optionally amending, staging everything or pushing right after.
 * @param {GhPanel.App} app
 * @param {Editor} message
 * @param {{ amend?: boolean, all?: boolean, push?: boolean }} options
 */
async function commit(app, message, options) {
    if (state.busy !== undefined) {
        return;
    }
    const overview = app.repo.overview();
    if (overview === null || overview === undefined || overview.files.some((file) => file.conflicted)) {
        return;
    }
    const text = message.Text().trim();
    const amend = options.amend === true;
    if (!amend && !canCommit(overview, message)) {
        return;
    }
    if (amend && overview.head === null) {
        return;
    }
    // The last commit is already on the remote: amending it means a force push later.
    if (amend && overview.upstream !== null && overview.ahead === 0) {
        const Dialog = app.ctx.GetService("Dialog");
        const okay = await Dialog.ConfirmAsync({
            title: app.t("changes.amendPushed"),
            body: app.t("changes.amendPushedDescription"),
            confirmLabel: app.t("changes.amend"),
            destructive: true,
        });
        if (!okay) {
            return;
        }
    }
    // Amending takes only what is staged; sweeping in every change would rewrite history.
    const all = options.all === undefined ? !amend && stagedFiles(overview.files).length === 0 : options.all === true;
    const pushed = options.push === true;
    const done = await write(
        app,
        "commit",
        async () => {
            await app.rpc.call("commit", { cwd: overview.root, message: text, amend, all }, { rank: 0 });
            if (pushed) {
                await app.rpc.call("push", { cwd: overview.root, force: false }, { rank: 0 });
            }
            return true;
        },
        app.t(pushed ? "changes.pushed" : "changes.committed")
    );
    if (done) {
        message.SetText("");
    }
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Overview} overview
 */
function cleanState(app, view, overview) {
    const children = [
        ui.icon("circle-check", { size: 20, color: "status-success" }),
        ui.text(app.t("changes.clean"), CLEAN_TEXT),
    ];
    if (overview.upstream !== null && (overview.behind > 0 || overview.ahead > 0)) {
        const buttons = [];
        if (overview.behind > 0) {
            buttons.push(
                ui.button({
                    key: "ghp-clean-pull",
                    size: "small",
                    variant: "neutral",
                    icon: "download",
                    text: app.t("changes.pullCount", { count: overview.behind }),
                    loading: state.busy === "pull",
                    disabled: state.busy !== undefined,
                    onPress: view.Handler(() => pull(app)),
                })
            );
        }
        if (overview.ahead > 0) {
            buttons.push(
                ui.button({
                    key: "ghp-clean-push",
                    size: "small",
                    variant: "neutral",
                    icon: "cloud-upload",
                    text: app.t("changes.pushCount", { count: overview.ahead }),
                    loading: state.busy === "push",
                    disabled: state.busy !== undefined,
                    onPress: view.Handler(() => push(app)),
                })
            );
        }
        children.push(ui.row({ key: "ghp-clean-next", gap: 6, wrap: true, justify: "center" }, buttons));
    }
    return ui.col({ key: "ghp-changes-clean", w: "full", center: true, gap: 6, pad: 24 }, children);
}

/**
 * Runs one git write with the busy marker and a refresh after it, as ChangesView's `run` does.
 * @param {GhPanel.App} app
 * @param {string} id
 * @param {() => Promise<boolean>} work
 * @param {string} [success]
 * @returns {Promise<boolean>} whether the write succeeded
 */
async function write(app, id, work, success) {
    if (state.busy !== undefined) {
        return false;
    }
    state.busy = id;
    app.signals.changed.Fire();
    let done = false;
    try {
        done = await widgets.attempt(app, work, success);
    } finally {
        state.busy = undefined;
        app.store.invalidate(["changes"]);
        app.repo.refresh();
        app.signals.changed.Fire();
    }
    return done;
}

/** @param {GhPanel.App} app */
function push(app) {
    const cwd = app.repo.cwd();
    return write(app, "push", () => app.rpc.call("push", { cwd, force: false }, { rank: 0 }), app.t("changes.pushed"));
}

/** @param {GhPanel.App} app */
function pull(app) {
    const cwd = app.repo.cwd();
    return write(app, "pull", () => app.rpc.call("pull", { cwd }, { rank: 0 }), app.t("changes.pulled"));
}

module.exports = { commitBox, commit, cleanState, write, push, pull, stagedFiles };