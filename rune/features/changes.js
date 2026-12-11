// Changes view: the commit box, staged, unstaged and conflicted files with their inline diffs,
// and the commits on this branch that no remote has yet. Ported from ChangesView in
// src/panel.tsx; its parts live in ./changes.

const ui = require("@opencode/ui");
const branches = require("./branches.js");
const widgets = require("../widgets.js");
const Commit = require("./changes/commit.js");
const Files = require("./changes/files.js");
const State = require("./changes/state.js");
const Unpushed = require("./changes/unpushed.js");

/** @param {GhPanel.App} app */
function register(app) {
    const message = app.ctx.CreateEditor("");
    app.ctx.GetService("Sessions").RoutedChanged.Connect(() => {
        message.SetText("");
        State.reset();
    });
    app.nav.views.changes = (view) => changesView(app, view, message);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 */
function changesView(app, view, message) {
    const overview = app.repo.overview();
    const children = [];
    const bar = branches.branchBar(app, view);
    if (bar !== null && bar !== undefined) {
        children.push(bar);
    }
    if (overview === undefined) {
        const error = app.repo.error();
        children.push(
            error === undefined
                ? widgets.loading(app.t("repo.loading"), "ghp-changes-loading")
                : widgets.errorBox(app, error, () => app.repo.refresh())
        );
    } else if (overview === null) {
        children.push(widgets.empty(app.t("repo.none"), undefined, "branch"));
    } else {
        children.push(scrollBody(app, view, message, overview));
    }
    return ui.col({ key: "ghp-changes", w: "full", grow: 1, minH: 0 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 */
function scrollBody(app, view, message, overview) {
    const empty = overview.files.length === 0;
    const rows = empty ? [] : Files.rowsOf(Files.sectionsOf(app, overview.files));
    const children = [empty ? Commit.cleanState(app, view, overview) : Commit.commitBox(app, view, message)];
    if (rows.length > 0) {
        children.push(Files.fileList(app, view, rows));
    }
    const commits = Unpushed.unpushedSection(app, view, message, overview);
    if (commits !== null) {
        children.push(commits);
    }
    return ui.col({ key: "ghp-changes-scroll", w: "full", grow: 1, minH: 0, scrollY: true, pb: 8 }, children);
}

module.exports = { register };