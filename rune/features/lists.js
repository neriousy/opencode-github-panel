// Pull request and issue lists: search, presets, saved searches, filters, sort, bulk actions and
// saved replies. The Pull requests tab is `nav.views.pulls`, the Issues tab `nav.views.issues`;
// the saved replies helpers are exported for the item and work features' comment boxes.

const search = require("./lists/search.js");
const replies = require("./lists/replies.js");

/** @param {GhPanel.App} app */
function register(app) {
    search.register(app);
    app.nav.views.pulls = (view, props) => search.view(app, view, props, "pr");
    app.nav.views.issues = (view, props) => search.view(app, view, props, "issue");

    const offItem = app.rpc.on("item", (data) => {
        if (data !== null && typeof data === "object" && typeof data.repo === "string") {
            search.refreshRepo(app, data.repo);
        }
    });
    const offChanged = app.rpc.on("changed", (data) => {
        if (data === null || typeof data !== "object" || data.pulls === true || data.remote !== true) {
            return;
        }
        const repo = app.repo.slug();
        if (repo !== undefined) {
            search.refreshRepo(app, repo);
        }
    });
    app.ctx.Disposing.Connect(() => {
        offItem();
        offChanged();
    });
}

/** @param {GhPanel.App} app @param {string} repo @returns {Array<{ id: string, repo: string, name: string, body: string }>} */
function repliesOf(app, repo) {
    return replies.repliesOf(app, repo);
}

/** @param {string} text @param {string} reply */
function withReply(text, reply) {
    return replies.withReply(text, reply);
}

/** @param {GhPanel.App} app @param {string} repo @param {string} key @param {(body: string) => void} onInsert */
function replyMenu(app, repo, key, onInsert) {
    return replies.replyMenu(app, repo, key, onInsert);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {{ key: string, label: string, editor: Editor, rows?: number, placeholder?: string, onChanged?: () => void }} spec
 */
function commentField(app, repo, spec) {
    return replies.commentField(app, repo, spec);
}

/** @param {GhPanel.App} app @param {string} repo */
function manageReplies(app, repo) {
    replies.manageReplies(app, repo);
}

/** @param {GhPanel.App} app @param {string} repo @param {any} [reply] */
function editReply(app, repo, reply) {
    replies.editReply(app, repo, reply);
}

module.exports = { register, repliesOf, withReply, replyMenu, commentField, manageReplies, editReply };
