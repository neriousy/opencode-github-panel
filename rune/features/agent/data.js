// The agent's GitHub actions as the Rune panel reads them (src/activity.tsx and src/plan.ts):
// the per-session queue the server part stores, what an action does, its triage progress, what
// can be undone, and the writes the user decides from the activity page, the banner and the pill.

const format = require("../../format.js");

const STALE_MS = 30_000;

/**
 * @typedef {Object} AgentPayload
 * @property {string} [body]
 * @property {"completed"|"not_planned"|"duplicate"} [reason]
 * @property {number} [duplicateOf]
 * @property {string[]} [add]
 * @property {string[]} [remove]
 * @property {number} [commentId]
 * @property {string} [command]
 */

/**
 * @typedef {Object} AgentResult
 * @property {number} [commentId]
 * @property {string} [url]
 * @property {"completed"|"not_planned"|"duplicate"} [reason]
 * @property {string[]} [added]
 * @property {string[]} [removed]
 * @property {boolean} [noop]
 */

/**
 * @typedef {Object} AgentAction
 * @property {string} id
 * @property {string} sessionID
 * @property {string} batch
 * @property {string} repo
 * @property {number} number
 * @property {"issue"|"pr"|null} item
 * @property {string} title
 * @property {"comment"|"close"|"reopen"|"label"|"assign"|"uncomment"|"other"} kind
 * @property {AgentPayload} payload
 * @property {string} note
 * @property {"proposed"|"approved"|"running"|"done"|"failed"|"skipped"|"undone"} status
 * @property {string|null} error
 * @property {AgentResult|null} result
 * @property {"tool"|"shell"|"user"} source
 * @property {string|null} undoOf
 * @property {string|null} undoneBy
 * @property {boolean} [edited]
 * @property {AgentPayload} [original]
 * @property {number} [round]
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * @typedef {Object} AgentTriage
 * @property {string} repo
 * @property {"issue"|"pr"} kind
 * @property {string|null} query
 * @property {number[]} numbers
 * @property {string} rules
 * @property {{name: string, body: string}[]} replies
 * @property {number} batch
 * @property {number} total
 * @property {number} round
 * @property {number[]} reviewed
 * @property {number} checkedAt
 * @property {number} createdAt
 */

/**
 * @typedef {Object} AgentQueue
 * @property {boolean} auto
 * @property {AgentAction[]} actions
 * @property {AgentTriage} [triage]
 */

/**
 * @typedef {Object} TriageProgress
 * @property {number} reviewed
 * @property {number} total
 * @property {number} approved
 * @property {number} skipped
 * @property {number} waiting
 */

/**
 * @param {string} sessionID
 * @returns {any[]}
 */
function queueKey(sessionID) {
    return ["agentActions", sessionID];
}

/**
 * A session's agent actions and triage run, cached like the Electron queries did.
 * @param {GhPanel.App} app
 * @param {string} sessionID
 * @returns {GhPanel.QueryEntry<AgentQueue>}
 */
function queue(app, sessionID) {
    return app.store.query(
        queueKey(sessionID),
        (rank) => app.rpc.call("agentActions", { sessionID, repo: null }, { rank }),
        { staleMs: STALE_MS }
    );
}

/**
 * @param {GhPanel.App} app
 * @param {string} sessionID
 */
function invalidate(app, sessionID) {
    app.store.invalidate(queueKey(sessionID));
}

/** What an action does, as the activity page, the banner and the pill say it. @param {GhPanel.App} app @param {AgentAction} action */
function describeAction(app, action) {
    const payload = action.payload;
    /** @param {string[] | undefined} list @param {string} mark */
    const names = (list, mark) => (list === undefined ? [] : list).map((name) => (name === "@me" || mark === "" ? name : mark + name)).join(", ");
    const withComment = payload.body ? ` · ${app.t("activity.withComment")}` : "";
    if (action.kind === "close") {
        if (action.item === "pr" || !payload.reason) {
            return `${app.t("activity.kind.close")}${withComment}`;
        }
        return `${app.t(`activity.kind.close.${payload.reason}`, { number: payload.duplicateOf === undefined ? "" : payload.duplicateOf })}${withComment}`;
    }
    if (action.kind === "reopen") {
        return `${app.t("activity.kind.reopen")}${withComment}`;
    }
    if (action.kind === "other") {
        return app.t("activity.kind.other", { command: payload.command === undefined ? "" : payload.command });
    }
    if (action.kind !== "label" && action.kind !== "assign") {
        return app.t(`activity.kind.${action.kind}`);
    }
    const mark = action.kind === "assign" ? "@" : "";
    return [
        payload.add !== undefined && payload.add.length > 0 ? app.t(`activity.kind.${action.kind}Add`, { names: names(payload.add, mark) }) : "",
        payload.remove !== undefined && payload.remove.length > 0 ? app.t(`activity.kind.${action.kind}Remove`, { names: names(payload.remove, mark) }) : "",
    ]
        .filter((part) => part !== "")
        .join(" · ");
}

/** @param {AgentAction[]} actions */
function counts(actions) {
    /** @param {AgentAction["status"]} status */
    const of = (status) => actions.filter((action) => action.status === status).length;
    return { proposed: of("proposed"), running: of("running") + of("approved"), done: of("done"), failed: of("failed") };
}

/**
 * A triage run's progress: items the agent reviewed of the total, and the user's decisions on its proposals.
 * @param {AgentTriage} triage
 * @param {AgentAction[]} actions
 * @returns {TriageProgress}
 */
function triageProgress(triage, actions) {
    const mine = actions.filter((action) => action.round !== undefined && action.source === "tool");
    const reviewed = new Set([...triage.reviewed, ...mine.map((action) => action.number)]).size;
    /** @param {...AgentAction["status"]} statuses */
    const of = (...statuses) => mine.filter((action) => statuses.includes(action.status)).length;
    return {
        reviewed,
        total: Math.max(triage.total, reviewed),
        approved: of("approved", "running", "done", "failed", "undone"),
        skipped: of("skipped"),
        waiting: of("proposed"),
    };
}

/** The action that reverts a done one, or undefined when it cannot be reverted for certain. @param {AgentAction} action */
function undoFor(action) {
    if (action.status !== "done" || action.undoOf || action.undoneBy || (action.result !== null && action.result.noop)) {
        return undefined;
    }
    const result = action.result === null ? {} : action.result;
    const comment = result.commentId === undefined ? {} : { commentId: result.commentId };
    if (action.kind === "close") {
        return { kind: "reopen", payload: comment };
    }
    // Commands from the shell only say what was asked, not what the item was before.
    if (action.source === "shell") {
        return undefined;
    }
    if (action.kind === "reopen") {
        return { kind: "close", payload: { reason: result.reason === "not_planned" ? "not_planned" : "completed", ...comment } };
    }
    if (action.kind === "comment") {
        return result.commentId === undefined ? undefined : { kind: "uncomment", payload: { commentId: result.commentId } };
    }
    if (action.kind !== "label" && action.kind !== "assign") {
        return undefined;
    }
    const add = result.removed === undefined ? [] : result.removed;
    const remove = result.added === undefined ? [] : result.added;
    if (add.length === 0 && remove.length === 0) {
        return undefined;
    }
    return { kind: action.kind, payload: { add, remove } };
}

/**
 * Runs one agent write, toasts a failure, and returns its answer (undefined when it failed).
 * @param {GhPanel.App} app
 * @param {string} method
 * @param {any} input
 */
async function call(app, method, input) {
    const Toast = app.ctx.GetService("Toast");
    try {
        const result = await app.rpc.call(method, input, { rank: 0 });
        invalidate(app, input.sessionID);
        return result;
    } catch (error) {
        Toast.Error(app.t("toast.error"), format.message(error));
        return undefined;
    }
}

/**
 * @param {GhPanel.App} app
 * @param {string} sessionID
 * @param {string[]} ids
 * @param {"approve"|"skip"|"reset"} decision
 */
function decide(app, sessionID, ids, decision) {
    return call(app, "agentDecide", { sessionID, ids: [...ids], batch: null, decision });
}

/**
 * @param {GhPanel.App} app
 * @param {{ sessionID: string, id: string, body?: string, reason?: string, duplicateOf?: number | null, add?: string[], remove?: string[] }} input
 */
function edit(app, input) {
    return call(app, "agentEdit", input);
}

/** @param {GhPanel.App} app @param {string} sessionID @param {string} id */
function undo(app, sessionID, id) {
    return call(app, "agentUndo", { sessionID, id });
}

/** @param {GhPanel.App} app @param {string} sessionID @param {string[]} ids */
function retry(app, sessionID, ids) {
    return call(app, "agentRetry", { sessionID, ids: [...ids] });
}

/** @param {GhPanel.App} app @param {string} sessionID @param {boolean} auto */
function setAuto(app, sessionID, auto) {
    return call(app, "agentAuto", { sessionID, auto });
}

/**
 * The activity page's retry button, for the error state.
 * @param {GhPanel.App} app
 * @param {string} sessionID
 */
function refresh(app, sessionID) {
    invalidate(app, sessionID);
}

module.exports = {
    queueKey,
    queue,
    invalidate,
    refresh,
    describeAction,
    counts,
    triageProgress,
    undoFor,
    decide,
    edit,
    undo,
    retry,
    setAuto,
};
