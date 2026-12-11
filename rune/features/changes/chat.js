// Quoting one changed file's diff into the composer, as the Changes view's "Add to chat" does.

const widgets = require("../../widgets.js");

const LIMIT = 24_000;

/**
 * Quotes one file's diff into the routed session's composer.
 * @param {GhPanel.App} app
 * @param {GhPanel.FileChange} file
 * @param {boolean} staged
 */
async function attachDiff(app, file, staged) {
    const cwd = app.repo.cwd();
    /** @type {string | undefined} */
    let patch;
    const done = await widgets.attempt(app, async () => {
        patch = await app.rpc.call("diff", { cwd, path: file.path, staged, untracked: file.untracked }, { rank: 1 });
        return true;
    });
    if (!done || patch === undefined || patch.trim() === "") {
        return;
    }
    const where = staged ? "staged in the working tree" : "uncommitted in the working tree";
    const text = `diff of ${file.path}\n\n${patch}`;
    const clipped =
        text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… (${text.length - LIMIT} more characters omitted)` : text;
    const label = file.path.split("/").pop() || file.path;
    require("../work.js").attach(app, { label, subject: `the diff of ${file.path} ${where}`, text: clipped }, app.t("changes.promptDiff"));
}

module.exports = { attachDiff };