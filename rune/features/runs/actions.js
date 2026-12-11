// Run writes and menus shared by the runs page and a run tab: re-run, cancel, open on GitHub,
// copy the log, and start a session on a failed job.

const widgets = require("../../widgets.js");
const context = require("./context.js");
const { cap } = require("../../limit.js");

/** The action running for a run, so its buttons show a loader. @type {Map<string, string>} */
const busy = new Map();
/** Runs re-run just now: GitHub keeps reporting them completed for a few seconds. @type {Map<string, number>} */
const reruns = new Map();

/** @param {string} repo @param {number} id */
function keyOf(repo, id) {
    return `${repo}#${id}`;
}

/** @param {string} repo @param {number} id */
function busyOf(repo, id) {
    return busy.get(keyOf(repo, id));
}

/** @param {string} repo @param {number} id */
function rerunAt(repo, id) {
    return reruns.get(keyOf(repo, id)) ?? 0;
}

/**
 * Runs a write with a busy guard, showing its error as a toast.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} id
 * @param {string} kind
 * @param {() => Promise<unknown>} work
 * @param {string} [success]
 */
async function act(app, repo, id, kind, work, success) {
    const key = keyOf(repo, id);
    if (busy.has(key)) {
        return false;
    }
    busy.set(key, kind);
    app.signals.changed.Fire();
    const ok = await widgets.attempt(app, work, success);
    busy.delete(key);
    app.signals.changed.Fire();
    if (!ok || kind === "cancel") {
        return ok;
    }
    // GitHub lists a re-run as queued only after a few seconds; until then the run still reads as completed.
    reruns.set(key, Date.now() + 30_000);
    cap(reruns, 200);
    refresh(app, repo, id);
    app.store.invalidate(["gh", repo, "runs"]);
    return true;
}

/**
 * Re-runs all or the failed jobs, or cancels the run.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} id
 * @param {"failed" | "all" | "cancel"} kind
 */
function perform(app, repo, id, kind) {
    const input = kind === "cancel" ? { repo, id } : { repo, id, failed: kind === "failed" };
    const success = kind === "cancel" ? undefined : app.t("runs.rerunStarted");
    return act(app, repo, id, kind, () => app.rpc.call(kind === "cancel" ? "cancelRun" : "rerun", input, { rank: 0 }), success);
}

/**
 * The row menu of a run: re-run all or its failed jobs, cancel it, open it on GitHub.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.Run} run
 * @param {string} anchor
 */
async function menu(app, repo, run, anchor) {
    const Menu = app.ctx.GetService("Menu");
    const active = run.status !== "completed";
    /** @type {MenuEntry[]} */
    const items = [
        { id: "failed", title: app.t("runs.rerunFailed"), icon: "refresh", enabled: !active && run.conclusion === "failure" },
        { id: "all", title: app.t("runs.rerunAll"), icon: "outline-rotate-clockwise", enabled: !active },
        { id: "cancel", title: app.t("runs.cancel"), icon: "stop", enabled: active },
        { kind: "separator" },
        { id: "github", title: app.t("runs.openOnGitHub"), icon: "square-arrow-top-right" },
    ];
    const picked = await Menu.OpenAsync({ anchorKey: anchor, label: app.t("action.more"), align: "end", items });
    if (picked === "github") {
        app.ctx.GetService("System").OpenExternal(run.url);
        return;
    }
    if (picked === "failed" || picked === "all" || picked === "cancel") {
        await perform(app, repo, run.id, picked);
    }
}

/**
 * Reads the run again, and the chosen job's log.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} id
 * @param {number} [job]
 */
function refresh(app, repo, id, job) {
    app.store.invalidate(["gh", repo, "run", id]);
    if (job !== undefined) {
        app.store.invalidate(["gh", repo, "job", job]);
    }
}

/** @param {GhPanel.App} app @param {string} text */
function copyLog(app, text) {
    app.ctx.GetService("System").CopyText(text);
    app.ctx.GetService("Toast").Success(app.t("runs.copied"));
}

/**
 * Starts a new session on a failed job, with its steps and log quoted after the instruction, as the
 * Electron panel's startSession does.
 * @param {GhPanel.App} app
 * @param {{ label: string, subject: string, text: string }} job
 */
async function fixSession(app, job) {
    const work = require("../work.js");
    const title = context.sessionTitle(app.t("runs.sessionTitle", { name: job.label }));
    await widgets.attempt(app, () => work.startSession(app, { title, prompt: context.withContext(app.t("runs.promptJob"), job) }));
}

module.exports = { perform, menu, refresh, copyLog, fixSession, busyOf, rerunAt };
