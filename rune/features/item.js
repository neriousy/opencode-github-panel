// Issue and pull request tabs: header, conversation, comment box, close/reopen, edit menu, linked
// work and add to chat. The tab opens with `app.nav.openItem({ repo, number, kind })`; its instance
// id is `ref~owner~repo~123`.

const Data = require("./item/data.js");
const State = require("./item/state.js");
const Edit = require("./item/edit.js");
const Folds = require("./item/folds.js");
const View = require("./item/view.js");

/** @param {GhPanel.App} app */
function register(app) {
    Data.watch(app);
    const state = State.create(app);
    const edit = Edit.create(app);
    const folds = Folds.create(app);
    app.nav.itemTabs.item = (view, props, target) => (target.kind === "item" ? View.tab(app, view, props, target, state, edit, folds) : null);
    app.nav.labels.item = (view, props, target) => (target.kind === "item" ? View.label(app, view, props, target) : null);
    app.nav.focusers.item = (instance, target, want) => View.applyFocus(app, instance, want);
}

module.exports = { register };