// The agent feature: the activity page, the composer pill, the banner on an item tab, the row
// mark in lists, and the edit dialog. The agent's GitHub tools propose writes that wait for the
// user here; nothing runs until it is approved (or auto-run is on for the session).

const activity = require("./agent/activity.js");
const data = require("./agent/data.js");
const edit = require("./agent/edit.js");
const marks = require("./agent/marks.js");
const pill = require("./agent/pill.js");

/** Items whose context is being read, so a second press does not quote them twice. @type {Set<string>} */
const asking = new Set();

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

/**
 * The presets an item offers the agent, as Electron's actions.agentMenu lists them.
 * @param {GhPanel.ItemKind | undefined} kind
 */
function presetsOf(kind) {
    if (kind === "pr") {
        return ["review", "address", "checks"];
    }
    if (kind === "issue") {
        return ["investigate", "fix"];
    }
    return ["look"];
}

/**
 * The agent entries for an issue or pull request, shared by its tab, the lists and the inbox.
 * @param {GhPanel.App} app
 * @param {GhPanel.ItemRef} ref
 * @param {GhPanel.ItemKind | undefined} kind
 * @returns {MenuEntry[]}
 */
function menuItems(app, ref, kind) {
    /** @type {MenuEntry[]} */
    const items = [{ id: "agent:chat", title: app.t("agent.addToChat"), icon: "bubble-5" }];
    for (const preset of presetsOf(kind)) {
        items.push({ id: `agent:${preset}`, title: app.t(`agent.preset.${preset}`, { ref: `${ref.repo}#${ref.number}` }), icon: "brain" });
    }
    items.push({ kind: "separator" });
    if (kind === "pr") {
        items.push({ id: "agent:prereview", title: app.t("pr.preReview"), icon: "review" });
    }
    items.push({ id: "agent:session", title: app.t("agent.newSession"), icon: "new-session" });
    return items;
}

/**
 * Runs the agent entry with id `id` for an item.
 * @param {GhPanel.App} app
 * @param {GhPanel.ItemRef} ref
 * @param {string} id
 */
async function pick(app, ref, id) {
    if (!id.startsWith("agent:")) {
        return;
    }
    const what = id.slice("agent:".length);
    if (what === "chat") {
        await ask(app, ref, undefined, "chat");
        return;
    }
    if (what === "prereview") {
        await ask(app, ref, "prereview", "session");
        return;
    }
    if (what === "session") {
        const item = itemOf(app, ref);
        const preset = item === undefined ? "look" : item.kind === "pr" ? "review" : item.kind === "issue" ? "fix" : "look";
        await ask(app, ref, preset, "session");
        return;
    }
    const presets = presetsOf(itemOf(app, ref)?.kind);
    if (presets.includes(what)) {
        await ask(app, ref, what, "chat");
    }
}

/** @param {GhPanel.App} app @param {GhPanel.ItemRef} ref */
function itemOf(app, ref) {
    const entry = app.store.get(["item", ref.repo, ref.number]);
    return entry === undefined ? undefined : entry.data === null ? undefined : entry.data;
}

/**
 * Quotes an item, or starts a session about it, after reading what the agent needs.
 * @param {GhPanel.App} app
 * @param {GhPanel.ItemRef} ref
 * @param {string | undefined} preset
 * @param {"chat" | "session"} mode
 */
async function ask(app, ref, preset, mode) {
    const label = `${ref.repo}#${ref.number}`;
    if (asking.has(label)) {
        return;
    }
    asking.add(label);
    const directory = app.repo.directory();
    const Toast = app.ctx.GetService("Toast");
    let pending;
    const timer = task.delay(0.5, () => {
        pending = Toast.Show({ variant: "loading", title: app.t("agent.reading", { ref: label }), persistent: true });
    });
    try {
        const context = await require("./work/session.js").contextOf(app, ref);
        if (pending !== undefined) {
            pending.Dismiss();
            pending = undefined;
        }
        const prompt = preset === undefined ? undefined : app.t(preset === "prereview" ? "pr.preReviewPrompt" : `agent.prompt.${preset}`, { ref: label });
        if (mode === "session") {
            const item = itemOf(app, ref);
            const title =
                item === undefined
                    ? label
                    : app.t(item.kind === "pr" ? "agent.session.pr" : "agent.session.issue", { number: item.number, title: item.title });
            const text = prompt === undefined ? app.t("agent.prompt.look", { ref: label }) : prompt;
            await require("./work.js").startSession(app, { title, prompt: require("./work/session.js").withContext(text, context), directory });
            return;
        }
        require("./work.js").attach(app, context, prompt);
    } catch (error) {
        Toast.Error(app.t("toast.error"), require("../format.js").message(error));
    } finally {
        // A failed read must not leave the reading toast up for good.
        if (pending !== undefined) {
            pending.Dismiss();
        }
        task.cancel(timer);
        asking.delete(label);
    }
}

/** The agent actions waiting for this session's user, for the panel's activity badge. @param {GhPanel.App} app */
function pendingCount(app) {
    const session = app.repo.sessionId();
    if (session === undefined) {
        return 0;
    }
    const entry = data.queue(app, session);
    if (entry.data === undefined || entry.data === null) {
        return 0;
    }
    return entry.data.actions.filter((action) => action.status === "proposed").length;
}

module.exports = { register, itemBanner, rowMark, menuItems, pick, pendingCount };
