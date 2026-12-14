// History view: commit graph with lanes and ref badges, commit details, commit tabs.

const commitTab = require("./history/commitTab.js");
const graphView = require("./history/graphView.js");

/** @param {GhPanel.App} app */
function register(app) {
    app.nav.views.graph = graphView.createView(app);
    app.nav.itemTabs.commit = commitTab.createTab(app);
}

/**
 * Switches to History, selects the commit `sha` and scrolls its row into view.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sha
 */
function reveal(app, view, sha) {
    graphView.reveal(app, sha);
}

module.exports = { register, reveal };
