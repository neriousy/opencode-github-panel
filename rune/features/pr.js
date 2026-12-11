// Pull request parts of an item tab: Files, Checks, Checkout, Merge, review threads, review drafts
// (pre-review mode). The item tab draws the shell and calls these.

const Checks = require("./pr/checks.js");
const Files = require("./pr/files.js");
const Actions = require("./pr/actions.js");
const State = require("./pr/state.js");
const Threads = require("./pr/threads.js");

/** @param {GhPanel.App} app */
function register(app) {
    State.of(app);
    // A draft review was created, edited, submitted or discarded, possibly by the agent: read it
    // again, and the threads a submission may have added.
    app.rpc.on("review", (event) => {
        if (event === null || typeof event !== "object" || typeof event.repo !== "string" || typeof event.number !== "number") {
            return;
        }
        app.store.invalidate(["reviewDrafts", event.repo, event.number]);
        app.store.invalidate(["item", event.repo, event.number, "reviews"]);
    });
}

/**
 * The Files section of a pull request tab.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {any} [folds] the item tab's conversation folds, shared with the threads
 */
function files(app, view, item, folds) {
    return Files.section(app, view, item, folds);
}

/** The Checks section of a pull request tab. @param {GhPanel.App} app @param {View} view @param {GhPanel.Item} item */
function checks(app, view, item) {
    return Checks.section(app, view, item);
}

/**
 * Review threads and the draft review shown in the conversation.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {any} [folds] the item tab's folds, so Fold all folds threads too
 */
function conversationExtras(app, view, item, folds) {
    return Threads.extras(app, view, item, folds);
}

/** Pull request actions for the item header: Checkout, Ready for review, Merge, Pre-review. @param {GhPanel.App} app @param {GhPanel.Item} item @returns {UiNode[]} */
function headerActions(app, item) {
    return Actions.headerActions(app, item);
}

/** Checks a pull request's head branch out locally. @param {GhPanel.App} app @param {any} item */
function checkout(app, item) {
    Actions.checkout(app, item);
}

/** Merges a pull request, asking for the method and whether to delete its branch. @param {GhPanel.App} app @param {any} item */
function merge(app, item) {
    return Actions.merge(app, item);
}

module.exports = { register, files, checks, conversationExtras, headerActions, checkout, merge };
