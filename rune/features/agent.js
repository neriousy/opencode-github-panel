// The agent feature: the activity page, the composer pill, the banner on an item tab, the row
// mark in lists, and the edit dialog. The agent's GitHub tools propose writes that wait for the
// user here; nothing runs until it is approved (or auto-run is on for the session).

const activity = require("./agent/activity.js");
const edit = require("./agent/edit.js");
const marks = require("./agent/marks.js");
const pill = require("./agent/pill.js");

/** @param {GhPanel.App} app */
function register(app) {
    edit.register(app);
    activity.register(app);
    pill.register(app);
}

/** The banner on an issue or pull request tab when the agent proposed actions on it. @param {GhPanel.App} app @param {View} view @param {string} repo @param {number} number */
function itemBanner(app, view, repo, number) {
    return marks.itemBanner(app, view, repo, number);
}

/** A mark on a list row the agent proposed something for, or null. @param {GhPanel.App} app @param {string} repo @param {number} number */
function rowMark(app, repo, number) {
    return marks.rowMark(app, repo, number);
}

module.exports = { register, itemBanner, rowMark };
