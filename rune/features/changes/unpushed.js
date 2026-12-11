// The commits on the current branch that no remote has yet, with amend and undo for the last one,
// and a row that reveals the commit in History.

const ui = require("@opencode/ui");
const format = require("../../format.js");
const widgets = require("../../widgets.js");
const Commit = require("./commit.js");
const { state } = require("./state.js");

const SECTION_TEXT = Object.freeze({
    size: 11,
    weight: "semibold",
    lineHeight: 16,
    tracking: 0.04,
    color: "text-muted",
    noWrap: true,
    truncate: true,
});
const COUNT_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", tabular: true });
const META_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true });

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 */
function unpushedSection(app, view, message, overview) {
    // A commit, push or switch shows in the overview first; the fingerprint reads what is unpushed again at once.
    const fingerprint = `${overview.branch}\n${overview.head}\n${overview.upstream}\n${overview.ahead}`;
    const entry = app.store.query(
        ["changes", overview.root, "outgoing", fingerprint],
        (rank) => app.rpc.call("outgoing", { cwd: overview.root }, { rank }),
        { staleMs: 10_000, enabled: overview.branch !== null }
    );
    const outgoing = /** @type {GhPanel.Outgoing | undefined} */ (entry.data);
    const commits = outgoing === undefined ? [] : outgoing.unpushed;
    if (commits.length === 0) {
        return null;
    }
    const open = state.collapsed.unpushed !== true;
    const rows = open ? commits.map((commit) => unpushedRow(app, view, message, overview, commit)) : [];
    return ui.col({ key: "ghp-unpushed", w: "full", pb: 8 }, [
        ui.row({ key: "ghp-unpushed-head", w: "full", h: 28, gap: 2, align: "center", pl: 4, pr: 8 }, [
            ui.row(
                {
                    key: "ghp-unpushed-toggle",
                    role: "button",
                    label: app.t("changes.unpushed"),
                    grow: 1,
                    minW: 0,
                    h: "full",
                    gap: 6,
                    align: "center",
                    px: 4,
                    radius: 5,
                    hover: "surface-hover",
                    onPress: view.Handler(() => {
                        state.collapsed.unpushed = open;
                        app.signals.changed.Fire();
                    }),
                },
                [
                    ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                    ui.text(app.t("changes.unpushed"), SECTION_TEXT, { grow: 1 }),
                    ui.text(commits.length >= 50 ? "50+" : String(commits.length), COUNT_TEXT),
                ]
            ),
            ui.iconButton({
                key: "ghp-unpushed-push",
                icon: "cloud-upload",
                label: app.t("changes.push"),
                help: overview.upstream === null ? app.t("changes.publish") : app.t("changes.push"),
                size: "small",
                variant: "ghost",
                disabled: state.busy !== undefined,
                onPress: view.Handler(() => Commit.push(app)),
            }),
        ]),
        ...rows,
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 * @param {GhPanel.Commit} entry
 */
function unpushedRow(app, view, message, overview, entry) {
    // Only the commit HEAD points at, and not a merge: undoing anything else would rewrite more than the last step.
    const undoable = entry.hash === overview.head && entry.parents.length === 1;
    const actions = undoable
        ? ui.row({ key: `ghp-unpushed-actions-${entry.hash}`, gap: 0, align: "center" }, [
              ui.iconButton({
                  key: `ghp-unpushed-amend-${entry.hash}`,
                  icon: "edit",
                  label: app.t("changes.amendStaged"),
                  help: app.t("changes.amendStaged"),
                  size: "small",
                  variant: "ghost",
                  disabled: state.busy !== undefined,
                  onPress: view.Handler(() => Commit.commit(app, message, { amend: true })),
              }),
              ui.iconButton({
                  key: `ghp-unpushed-undo-${entry.hash}`,
                  icon: "outline-undo",
                  label: app.t("changes.undo"),
                  help: app.t("changes.undo"),
                  size: "small",
                  variant: "ghost",
                  disabled: state.busy !== undefined,
                  onPress: view.Handler(() => undoCommit(app, message, entry)),
              }),
          ])
        : null;
    return ui.row(
        {
            key: `ghp-unpushed-${entry.hash}`,
            w: "full",
            h: 26,
            pl: 16,
            pr: 4,
            gap: 2,
            align: "center",
            hover: "surface-hover",
        },
        [
            ui.row(
                {
                    key: `ghp-unpushed-open-${entry.hash}`,
                    role: "button",
                    label: entry.subject,
                    help: `${entry.author} · ${new Date(entry.date * 1000).toLocaleString()}`,
                    grow: 1,
                    minW: 0,
                    h: "full",
                    gap: 10,
                    align: "center",
                    onPress: view.Handler(() => require("../history.js").reveal(app, view, entry.hash)),
                },
                [
                    ui.text(entry.subject, { size: 13, lineHeight: 18, noWrap: true, truncate: true, grow: 1, minW: 0 }),
                    ui.text(entry.hash.slice(0, 7), META_TEXT, { mono: true }),
                    ui.text(widgets.ago(app, entry.date * 1000), META_TEXT),
                ]
            ),
            actions,
        ]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {Editor} message
 * @param {GhPanel.Commit} commit
 */
async function undoCommit(app, message, commit) {
    const Dialog = app.ctx.GetService("Dialog");
    const okay = await Dialog.ConfirmAsync({
        title: app.t("changes.undoTitle"),
        body: app.t("changes.undoDescription", { subject: commit.subject }),
        confirmLabel: app.t("changes.undo"),
    });
    if (!okay) {
        return;
    }
    const Toast = app.ctx.GetService("Toast");
    // The row names a commit, but the server undoes whatever HEAD is now: a commit made since
    // this row was drawn must not be the one taken back.
    let current;
    try {
        current = await app.repo.overviewNow();
    } catch (error) {
        Toast.Error(app.t("toast.error"), format.message(error));
        return;
    }
    if (current === null || current.head !== commit.hash) {
        Toast.Error(app.t("changes.undoMoved"));
        return;
    }
    const cwd = app.repo.cwd();
    const done = await Commit.write(app, "undo", () => app.rpc.call("undoCommit", { cwd }, { rank: 0 }), app.t("changes.undone"));
    if (done && message.Text().trim() === "") {
        message.SetText(commit.subject);
    }
}

module.exports = { unpushedSection };