// Agent activity page, composer pill, item banner, list row marks, edit/approve/skip/undo, auto-run.

const ui = require("@opencode/ui");

/** @param {GhPanel.App} app */
function register(app) {}

/** The banner on an issue or pull request tab when the agent proposed actions on it. @param {GhPanel.App} app @param {View} view @param {string} repo @param {number} number */
function itemBanner(app, view, repo, number) {
    return null;
}

/** A mark on a list row the agent proposed something for, or null. @param {GhPanel.App} app @param {string} repo @param {number} number */
function rowMark(app, repo, number) {
    return null;
}

module.exports = { register, itemBanner, rowMark };
