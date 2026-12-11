// History view: commit graph with lanes and ref badges, commit details, commit tabs.

const commitTab = require("./history/commitTab.js");
const graphView = require("./history/graphView.js");

/** @param {GhPanel.App} app */
function register(app) {
    app.nav.views.graph = graphView.createView(app);
    app.nav.itemTabs.commit = commitTab.createTab(app);
}

module.exports = { register };
