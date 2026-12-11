// What one item tab's parts agree on: the item and its reviews as last read, where the tab sits,
// its folds, its write state and its edit menu.

const Data = require("./data.js");
const State = require("./state.js");
const Edit = require("./edit.js");
const Folds = require("./folds.js");

/**
 * @param {GhPanel.App} app
 * @param {{ repo: string, number: number }} target
 * @param {string} instance
 * @param {ReturnType<typeof State.create>} state
 * @param {ReturnType<typeof Edit.create>} edit
 * @param {ReturnType<typeof Folds.create>} foldStore
 */
function create(app, target, instance, state, edit, foldStore) {
    const entry = Data.item(app, target.repo, target.number);
    const item = entry.data;
    const reviewsEntry = Data.reviews(app, target.repo, target.number, item !== undefined && item !== null && item.kind === "pr");
    const overview = app.repo.overview();
    return {
        app,
        instance,
        repo: target.repo,
        number: target.number,
        /** Busy writes and folds are shared by tabs showing the same item; the comment box is per tab. */
        key: `${target.repo}#${target.number}`,
        editorKey: instance,
        entry,
        item,
        reviewsEntry,
        reviews: reviewsEntry.data,
        overview,
        isLocal: Data.local(app, target.repo),
        loading: entry.loading,
        error: entry.error,
        folds: foldStore.folds(`${target.repo}#${target.number}`),
        state,
        edit,
    };
}

module.exports = { create };