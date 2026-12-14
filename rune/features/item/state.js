// What the item tabs keep between renders: the write in flight per item and the comment box each
// tab types into.

/** @param {GhPanel.App} app */
function create(app) {
    /** @type {Map<string, string>} */
    const busy = new Map();
    /** @type {Map<string, Editor>} */
    const editors = new Map();
    /** @type {Map<string, boolean>} */
    const empty = new Map();

    /** The comment box of one item tab, made once and kept. @param {string} key */
    function editorFor(key) {
        let editor = editors.get(key);
        if (editor === undefined) {
            editor = app.ctx.CreateEditor("");
            empty.set(key, true);
            // The composer's buttons follow whether there is text; only the empty/non-empty change
            // redraws the panel, not every keystroke.
            editor.Changed.Connect((text) => {
                const blank = text.trim() === "";
                if (blank === empty.get(key)) {
                    return;
                }
                empty.set(key, blank);
                app.signals.changed.Fire();
            });
            editors.set(key, editor);
            // Each tab keeps its draft; only the oldest idle tabs go once a window has opened many.
            if (editors.size > 32) {
                const oldest = editors.keys().next().value;
                if (oldest !== undefined) {
                    editors.delete(oldest);
                    empty.delete(oldest);
                }
            }
        }
        return editor;
    }

    /** The write in flight for an item, if any. @param {string} key */
    function busyWith(key) {
        return busy.get(key);
    }

    /**
     * Runs one write at a time per item, redrawing for the busy buttons.
     * @param {string} key
     * @param {string} id
     * @param {() => Promise<unknown>} work
     */
    async function run(key, id, work) {
        if (busy.has(key)) {
            return undefined;
        }
        busy.set(key, id);
        app.signals.changed.Fire();
        try {
            return await work();
        } finally {
            busy.delete(key);
            app.signals.changed.Fire();
        }
    }

    return { editorFor, busyWith, run };
}

module.exports = { create };