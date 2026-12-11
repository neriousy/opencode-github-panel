// The writes the History tab and commit tabs offer: checkout a branch or a commit, branch from a
// commit, cherry-pick, revert, copy a hash and put a commit or a file's diff in the chat.

const widgets = require("../../widgets.js");

/**
 * Reloads the graph and the repository after a write.
 * @param {GhPanel.App} app
 */
function refresh(app) {
    app.store.invalidate(["history", "log"]);
    app.repo.refresh();
}

/**
 * Runs a git write, reports a failure, and reloads the history when it worked.
 * @param {GhPanel.App} app
 * @param {string} method
 * @param {any} input
 * @param {string} [success]
 * @returns {Promise<boolean>}
 */
async function write(app, method, input, success) {
    const done = await widgets.attempt(app, () => app.rpc.call(method, input, { rank: 0 }), success);
    if (done) {
        refresh(app);
    }
    return done;
}

/**
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {string} ref
 * @param {string} label
 * @returns {Promise<boolean>}
 */
function checkout(app, cwd, ref, label) {
    return write(app, "checkout", { cwd, ref, track: null }, app.t("history.switched", { name: label }));
}

/**
 * Asks for a branch name and creates it at `start`, checked out.
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {string} start the ref the branch begins at
 * @param {string} label what the dialog calls it
 * @returns {Promise<boolean>}
 */
async function newBranch(app, cwd, start, label) {
    const Dialog = app.ctx.GetService("Dialog");
    const name = await Dialog.PromptAsync({
        title: app.t("history.newBranchTitle", { start: label }),
        placeholder: app.t("history.branchName"),
        confirmLabel: app.t("history.createBranch"),
    });
    const trimmed = name === null || name === undefined ? "" : name.trim().replace(/\s+/g, "-");
    if (!trimmed) {
        return false;
    }
    return write(app, "createBranch", { cwd, name: trimmed, start, checkout: true }, app.t("history.branchCreated", { name: trimmed }));
}

/**
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
function cherryPick(app, cwd, hash) {
    return write(app, "cherryPick", { cwd, hash });
}

/**
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
function revert(app, cwd, hash) {
    return write(app, "revert", { cwd, hash });
}

/**
 * @param {GhPanel.App} app
 * @param {string} text
 */
function copy(app, text) {
    app.ctx.GetService("System").CopyText(text);
    app.ctx.GetService("Toast").Success(app.t("history.copied"));
}

/**
 * Puts a commit's message and files in the composer as a quote card, with a prompt to look at it.
 * @param {GhPanel.App} app
 * @param {{ hash: string, author: string, email: string, date: number, subject: string }} commit
 * @param {{ body: string, files: { status: string, path: string }[] } | undefined} details
 */
function attachCommit(app, commit, details) {
    const short = commit.hash.slice(0, 7);
    const text = [
        `commit ${commit.hash}`,
        `Author: ${commit.author} <${commit.email}>`,
        `Date: ${new Date(commit.date * 1000).toISOString()}`,
        "",
        details === undefined ? commit.subject : details.body,
        "",
        ...(details === undefined ? [] : details.files.map((file) => `${file.status} ${file.path}`)),
    ].join("\n");
    attach(app, { text, label: short, source: `commit ${commit.hash}` }, app.t("history.promptCommit", { sha: short }));
}

/**
 * Puts one changed file's patch in the composer as a quote card.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string} sha
 * @param {{ path: string, patch: string | null }} file
 */
function attachDiff(app, repo, sha, file) {
    if (file.patch === null || file.patch === "") {
        return;
    }
    attach(
        app,
        { text: file.patch, label: file.path, source: `in commit ${repo}@${sha.slice(0, 7)}` },
        app.t("history.promptDiff")
    );
}

/**
 * @param {GhPanel.App} app
 * @param {{ text: string, label: string, source: string }} quote
 * @param {string} prompt
 */
function attach(app, quote, prompt) {
    const Composer = app.ctx.GetService("Composer");
    if (!Composer.Active()) {
        return;
    }
    Composer.AttachQuote(quote);
    if (prompt !== "" && Composer.Text().trim() === "") {
        Composer.SetText(prompt);
    }
    Composer.Focus();
    app.ctx.GetService("Toast").Success(app.t("history.attached", { label: quote.label }));
}

/**
 * @param {GhPanel.App} app
 * @param {{ web: string } | null | undefined} remote
 * @param {string} hash
 */
function openOnGitHub(app, remote, hash) {
    if (remote === null || remote === undefined) {
        return;
    }
    app.ctx.GetService("System").OpenExternal(`${remote.web}/commit/${hash}`);
}

module.exports = { refresh, checkout, newBranch, cherryPick, revert, copy, attachCommit, attachDiff, openOnGitHub };
