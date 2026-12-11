// Pull request parts of an item tab: Files, Checks, Checkout, Merge, review threads, review drafts (pre-review mode).

const ui = require("@opencode/ui");

/** @param {GhPanel.App} app */
function register(app) {}

/** The Files section of a pull request tab. @param {GhPanel.App} app @param {View} view @param {GhPanel.Item} item */
function files(app, view, item) {
    return null;
}

/** The Checks section of a pull request tab. @param {GhPanel.App} app @param {View} view @param {GhPanel.Item} item */
function checks(app, view, item) {
    return null;
}

/** Review threads and the draft review shown in the conversation. @param {GhPanel.App} app @param {View} view @param {GhPanel.Item} item */
function conversationExtras(app, view, item) {
    return [];
}

/** Pull request actions for the item header (Checkout, Merge, Pre-review). @param {GhPanel.App} app @param {GhPanel.Item} item @returns {MenuItemSpec[] | any[]} */
function headerActions(app, item) {
    return [];
}

module.exports = { register, files, checks, conversationExtras, headerActions };
