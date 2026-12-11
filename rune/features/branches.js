// Branch bar (shared by Changes and History), branch picker, clean up dialog, PR strip.

const ui = require("@opencode/ui");

/** @param {GhPanel.App} app */
function register(app) {}

/** The branch bar drawn above Changes and History. Returns null until implemented. @param {GhPanel.App} app @param {View} view */
function branchBar(app, view) {
    return null;
}

module.exports = { register, branchBar };
