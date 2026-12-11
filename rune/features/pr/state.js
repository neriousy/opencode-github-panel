// What the pull request tab keeps between renders: the write in flight per item, the editors of
// its composers, the refreshes it scheduled and the diff documents it has open.

const format = require("../../format.js");
const { cap } = require("../../limit.js");

/** @type {WeakMap<GhPanel.App, ReturnType<typeof createState>>} */
const states = new WeakMap();

/** @param {GhPanel.App} app */
function createState(app) {
    return {
        /** The write in flight, per item key. @type {Map<string, string>} */
        busy: new Map(),
        /** Editors kept across renders, by key. @type {Map<string, Editor>} */
        editors: new Map(),
        /** Background refreshes already scheduled, by key. @type {Map<string, number>} */
        timers: new Map(),
        /** Diff documents by pull request head and file. @type {Map<string, { doc: DiffDocument | null, error: string | null }>} */
        diffs: new Map(),
    };
}

/** @param {GhPanel.App} app */
function of(app) {
    let state = states.get(app);
    if (state === undefined) {
        state = createState(app);
        states.set(app, state);
    }
    return state;
}

/** Redraws the panel: what the pull request parts read lives inside the item tab's own memo. @param {GhPanel.App} app */
function bump(app) {
    of(app);
    app.signals.changed.Fire();
}

/** @param {GhPanel.App} app */
function version(app) {
    of(app);
    return app.signals.changed.Version();
}

/** @param {GhPanel.App} app @param {string} key */
function busyWith(app, key) {
    return of(app).busy.get(key);
}

/**
 * Runs one write at a time per item, redrawing for the busy buttons, and reports a failure as a
 * toast. Resolves to undefined when another write holds the item or this one failed.
 * @template T
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {string} id
 * @param {() => Promise<T>} work
 * @param {string} [success] a toast to show when it succeeds
 * @returns {Promise<T | undefined>}
 */
async function run(app, key, id, work, success) {
    const state = of(app);
    if (state.busy.has(key)) {
        return undefined;
    }
    state.busy.set(key, id);
    bump(app);
    try {
        const value = await work();
        if (success !== undefined) {
            app.ctx.GetService("Toast").Success(success);
        }
        return value;
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
        return undefined;
    } finally {
        state.busy.delete(key);
        bump(app);
    }
}

/**
 * The editor kept for a key, made with `initial` the first time it is asked for.
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {string} [initial]
 */
function editor(app, key, initial) {
    const state = of(app);
    let found = state.editors.get(key);
    if (found === undefined) {
        found = app.ctx.CreateEditor(initial === undefined ? "" : initial);
        state.editors.set(key, found);
        cap(state.editors, 80);
        // The buttons beside a field follow its text as it changes.
        found.Changed.Connect(() => bump(app));
    }
    return found;
}

/** @param {GhPanel.App} app @param {string} key */
function forgetEditor(app, key) {
    of(app).editors.delete(key);
}

/**
 * Runs `work` in the background at most once per key until `after` milliseconds pass.
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {number} after
 * @param {() => void} work
 */
function later(app, key, after, work) {
    const state = of(app);
    if (state.timers.has(key)) {
        return;
    }
    state.timers.set(key, Date.now());
    task.defer(() =>
        task.spawn(async () => {
            await task.wait(after / 1000);
            state.timers.delete(key);
            work();
        })
    );
}

module.exports = { of, bump, version, busyWith, run, editor, forgetEditor, later };
