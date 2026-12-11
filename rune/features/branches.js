// Branch bar (shared by Changes and History), branch picker, clean up dialog and the branch's
// pull request strip. See PORTING.md: the Electron source is src/panel.tsx, src/branches.tsx and
// src/cleanup.ts.

const format = require("../format.js");
const Actions = require("./branches/actions.js");
const Bar = require("./branches/bar.js");
const Cleanup = require("./branches/cleanup.js");
const Picker = require("./branches/picker.js");

/** One per window. @type {WeakMap<GhPanel.App, { version: any, busy: string | undefined, picker: any, cleanup: any, actions: any, run: (id: string, work: () => any) => Promise<any> }>} */
const states = new WeakMap();

/** @param {GhPanel.App} app */
function register(app) {
    const state = createState(app);
    const actions = Actions.createActions(app);
    state.actions = actions;
    states.set(app, state);
    Picker.register(app, state, actions);
    Cleanup.register(app, state, actions);

    // Both dialogs work on one checkout; another session is another checkout, and its own
    // create-pull-request command must not run from what is on screen here.
    app.ctx.GetService("Sessions").RoutedChanged.Connect(() => {
        const Dialog = app.ctx.GetService("Dialog");
        if (Dialog.IsOpen("branches-picker") || Dialog.IsOpen("branches-cleanup")) {
            Dialog.Close();
        }
    });

    app.rpc.on("changed", (data) => {
        if (data === null || typeof data !== "object" || typeof data.cwd !== "string") return;
        const overview = app.repo.overview();
        const root = overview === null || overview === undefined || overview.root === "" ? app.repo.directory() : overview.root;
        if (data.cwd !== root && data.cwd !== app.repo.directory()) return;
        app.store.invalidate(["branches"]);
    });
    // A pull request changed through the panel (merged, closed, made ready): the bar and the
    // picker show its state and checks from the branch data.
    const offItem = app.rpc.on("item", (data) => {
        if (data !== null && typeof data === "object" && typeof data.repo === "string" && typeof data.number === "number") {
            app.store.invalidate(["branches"]);
        }
    });
    app.ctx.Disposing.Connect(() => offItem());

    app.ctx.AddCommand({
        id: "branches.create",
        title: app.t("branches.command.newBranch"),
        group: app.t("command.group"),
        keywords: "git branch create new",
        requiresSession: true,
        run: () => state.run("branch", () => actions.newBranch(cwdOf(app))),
    });

    app.ctx.AddCommand({
        id: "branches.switch",
        title: app.t("branches.command.switchBranch"),
        group: app.t("command.group"),
        keywords: "git checkout switch branch",
        requiresSession: true,
        run: () => Picker.open(app, state),
    });
}

/** @param {GhPanel.App} app */
function createState(app) {
    const version = app.ctx.CreateSignal();
    /** @type {any} */
    const state = {
        version,
        busy: undefined,
        picker: undefined,
        cleanup: undefined,
        actions: undefined,
        /**
         * Runs one write at a time, so the bar cannot start two while the picker is busy with one.
         * @param {string} id
         * @param {() => any} work
         */
        async run(id, work) {
            if (state.busy !== undefined) return undefined;
            state.busy = id;
            // The bar sits inside the panel's memo, which follows the shared signal, not this one.
            version.Fire();
            app.signals.changed.Fire();
            try {
                return await work();
            } catch (error) {
                app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
                return undefined;
            } finally {
                state.busy = undefined;
                version.Fire();
                app.signals.changed.Fire();
            }
        },
    };
    return state;
}

/** @param {GhPanel.App} app */
function cwdOf(app) {
    const overview = app.repo.overview();
    return overview === null || overview === undefined || overview.root === "" ? app.repo.cwd() : overview.root;
}

/** The branch bar drawn above Changes and History, or null until the repository is read. @param {GhPanel.App} app @param {View} view */
function branchBar(app, view) {
    const state = states.get(app);
    if (state === undefined) return null;
    return Bar.render(app, view, state, state.actions);
}

module.exports = { register, branchBar };
