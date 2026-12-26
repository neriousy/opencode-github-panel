// Bulk actions on the rows picked in a pull request or issue list (src/triage.tsx BulkBar):
// closing with a reason and an optional comment, labels, a comment, reopening, asking the agent,
// and starting a triage run. The writes are queued on the server already approved and followed
// here in a toast, as the Electron panel did.

const ui = require("@opencode/ui");
const format = require("../../format.js");
const query = require("./query.js");
const dialogs = require("./dialogs.js");
const replies = require("./replies.js");

const FINAL = new Set(["done", "failed", "skipped", "undone"]);
const COUNT_TEXT = Object.freeze({ size: 12, lineHeight: 18, weight: "semibold", noWrap: true, truncate: true, grow: 1, minW: 0 });
const SEPARATOR = /** @type {MenuEntry} */ ({ kind: "separator" });
function menuGroup(title) {
    /** @type {MenuEntry} */
    const entry = { kind: "group", title };
    return entry;
}

/**
 * @typedef {Object} ListState
 * @property {Set<number>} selected
 * @property {number|undefined} anchor
 */

/**
 * @typedef {Object} BulkWrite
 * @property {string} kind
 * @property {string} [body]
 * @property {string} [reason]
 * @property {number} [duplicateOf]
 * @property {string[]} [add]
 * @property {string[]} [remove]
 */

/**
 * The bar that takes the toolbar's place while rows are picked.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {"pr" | "issue"} kind
 * @param {string|undefined} repo
 * @param {ListState} st
 * @param {{ number: number, title: string, state: string, author: string, labels: GhPanel.Label[] }[]} items
 * @param {{ clear: () => void, selectAll: () => void, refresh: () => void }} callbacks
 */
function bar(app, view, kind, repo, st, items, callbacks) {
    if (repo === undefined) {
        return null;
    }
    const picked = items.filter((item) => st.selected.has(item.number));
    if (picked.length === 0) {
        return null;
    }
    const what = query.noun(app, kind, picked.length);
    const numbers = picked.map((item) => item.number);
    return ui.row(
        {
            key: "lists-bulk",
            role: "group",
            label: app.t("lists.bulk.toolbar"),
            w: "full",
            h: 30,
            gap: 2,
            align: "center",
            px: 4,
            fill: "accent-subtle",
        },
        [
        ui.iconButton({
            key: "lists-bulk-clear",
            icon: "xmark-small",
            label: app.t("lists.bulk.clear"),
            help: app.t("lists.bulk.clear"),
            size: "small",
            variant: "ghost",
            onPress: callbacks.clear,
        }),
        ui.text(app.t("lists.bulk.selected", { count: picked.length }), COUNT_TEXT),
        ui.button({
            key: "lists-bulk-close",
            text: app.t("lists.bulk.close"),
            icon: "circle-x",
            size: "small",
            variant: "ghost",
            onPress: () => close(app, kind, repo, what, numbers, st, callbacks.refresh),
        }),
        ui.button({
            key: "lists-bulk-label",
            text: app.t("lists.bulk.label"),
            icon: "edit",
            size: "small",
            variant: "ghost",
            onPress: () => void names(app, kind, "label", repo, what, numbers, st, callbacks.refresh),
        }),
        ui.button({
            key: "lists-bulk-comment",
            text: app.t("lists.bulk.comment"),
            icon: "speech-bubble",
            size: "small",
            variant: "ghost",
            onPress: () => comment(app, repo, what, numbers, st, callbacks.refresh),
        }),
        ui.iconButton({
            key: "lists-bulk-more",
            icon: "outline-dots",
            label: app.t("action.more"),
            size: "small",
            variant: "ghost",
            menuTrigger: true,
            onPress: async () => {
                const Menu = app.ctx.GetService("Menu");
                /** @type {MenuEntry[]} */
                const entries = [
                    { id: "reopen", title: app.t("lists.bulk.reopen"), icon: "refresh" },
                    { id: "assign", title: app.t("lists.bulk.assign"), icon: "edit" },
                    SEPARATOR,
                    { id: "ask", title: app.t("lists.bulk.ask", { what }), icon: "bubble-5" },
                    { id: "triage", title: app.t("lists.bulk.triage", { what }), icon: "brain" },
                    SEPARATOR,
                    {
                        id: "selectAll",
                        title: app.t("lists.bulk.selectAll", { count: items.length }),
                        icon: "check",
                        enabled: items.length !== picked.length,
                    },
                ];
                const pickedId = await Menu.OpenAsync({ anchorKey: "lists-bulk-more", items: entries, align: "end" });
                if (pickedId === null || pickedId === undefined) {
                    return;
                }
                if (pickedId === "reopen") await reopen(app, repo, what, numbers, st, callbacks.refresh);
                else if (pickedId === "assign") await names(app, kind, "assign", repo, what, numbers, st, callbacks.refresh);
                else if (pickedId === "ask") ask(app, kind, repo, what, picked);
                else if (pickedId === "triage") triage(app, kind, repo, numbers);
                else if (pickedId === "selectAll") callbacks.selectAll();
            },
        }),
    ]);
}

/**
 * Queues one write for the picked rows; the selection clears once it is queued.
 * @param {GhPanel.App} app
 * @param {ListState} st
 * @param {string} repo
 * @param {number[]} numbers
 * @param {BulkWrite} write
 * @param {string} title
 * @param {() => void} refresh
 * @returns {Promise<boolean>}
 */
async function run(app, st, repo, numbers, write, title, refresh) {
    const sessionID = app.repo.sessionId();
    if (sessionID === undefined) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), app.t("lists.noSession"));
        return false;
    }
    const writeKind = write.kind;
    const rest = { ...write };
    delete rest.kind;
    let result;
    try {
        result = await app.rpc.call("agentQueue", { sessionID, repo, kind: writeKind, numbers: [...numbers], ...rest }, { rank: 0 });
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
        return false;
    }
    if (result === null || result === undefined) {
        return false;
    }
    track(app, sessionID, result, title, refresh);
    st.selected.clear();
    st.anchor = undefined;
    refresh();
    return true;
}

/**
 * Follows a queued write in a toast: progress while it runs, then what failed or was left out.
 * @param {GhPanel.App} app
 * @param {string} sessionID
 * @param {{ batch: string, queued: number[], skipped: { number: number, reason: string }[] }} result
 * @param {string} title
 * @param {() => void} refresh
 */
function track(app, sessionID, result, title, refresh) {
    const Toast = app.ctx.GetService("Toast");
    const open = { label: app.t("lists.bulk.open"), run: () => app.nav.openActivity() };
    const left = result.skipped.map((entry) => `#${entry.number}: ${entry.reason}`);
    app.store.invalidate(["agentActions", sessionID]);
    if (result.queued.length === 0) {
        Toast.Show({ variant: "error", title: app.t("lists.bulk.nothing"), description: left.join("\n"), duration: 10 });
        return;
    }
    /** @param {number} done @returns {ToastSpec} */
    const progress = (done) => ({
        variant: "loading",
        persistent: true,
        title,
        description: app.t("lists.bulk.progress", { done, total: result.queued.length }),
        actions: [open],
    });
    const handle = Toast.Show(progress(0));
    task.spawn(async () => {
        let shown = 0;
        for (let second = 0; second < 900; second += 1) {
            await task.wait(1);
            let queue;
            try {
                queue = await app.rpc.call("agentActions", { sessionID, repo: null }, { rank: 2 });
            } catch {
                continue;
            }
            const mine = queue.actions.filter((action) => action.batch === result.batch);
            const done = mine.filter((action) => FINAL.has(action.status)).length;
            if (mine.length > 0 && done >= mine.length) {
                finish(mine);
                return;
            }
            if (done !== shown) {
                shown = done;
                handle.Update(progress(done));
            }
        }
        handle.Dismiss();
    });

    /** @param {any[]} list */
    function finish(list) {
        handle.Dismiss();
        const failed = list.filter((action) => action.status === "failed");
        const description = [...failed.map((action) => `#${action.number}: ${action.error === null ? "" : action.error}`), ...left].join("\n");
        /** @type {ToastSpec} */
        const spec = {
            variant: failed.length > 0 ? "error" : "success",
            title:
                failed.length > 0
                    ? app.t("lists.bulk.failed", { count: failed.length, total: list.length })
                    : app.t("lists.bulk.done", { title }),
            ...(description === "" ? {} : { description }),
            ...(failed.length > 0 || left.length > 0 ? { duration: 15 } : {}),
            actions: [open],
        };
        Toast.Show(spec);
        app.store.invalidate(["agentActions", sessionID]);
        refresh();
    }
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {string} repo
 * @param {string} what
 * @param {number[]} numbers
 * @param {ListState} st
 * @param {() => void} refresh
 */
function close(app, kind, repo, what, numbers, st, refresh) {
    dialogs.openClose(app, {
        kind,
        repo,
        what,
        onSubmit: async (write) => {
            const reason = kind === "pr" ? "" : ` ${app.t(`lists.reason.${write.reason === undefined ? "completed" : write.reason}`, { number: write.duplicateOf === undefined ? "" : write.duplicateOf })}`;
            if (!(await confirm(app, app.t("lists.bulk.confirmClose", { what, reason }), numbers.length))) {
                return false;
            }
            return run(app, st, repo, numbers, { ...write, kind: "close" }, app.t("lists.bulk.closing", { what }), refresh);
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo the list's repository, which is not the routed one after a session switch
 * @param {string} what
 * @param {number[]} numbers
 * @param {ListState} st
 * @param {() => void} refresh
 */
async function reopen(app, repo, what, numbers, st, refresh) {
    if (!(await confirm(app, app.t("lists.bulk.confirmReopen", { what }), numbers.length))) {
        return;
    }
    await run(app, st, repo, numbers, { kind: "reopen" }, app.t("lists.bulk.reopening", { what }), refresh);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string} what
 * @param {number[]} numbers
 * @param {ListState} st
 * @param {() => void} refresh
 */
function comment(app, repo, what, numbers, st, refresh) {
    dialogs.openComment(app, {
        repo,
        what,
        onSubmit: (body) => run(app, st, repo, numbers, { kind: "comment", body }, app.t("lists.bulk.commenting", { what }), refresh),
    });
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {"label" | "assign"} target
 * @param {string} repo
 * @param {string} what
 * @param {number[]} numbers
 * @param {ListState} st
 * @param {() => void} refresh
 */
async function names(app, kind, target, repo, what, numbers, st, refresh) {
    const meta = await metaOf(app, repo);
    if (meta === undefined) {
        return;
    }
    const options = target === "label" ? meta.labels.map((label) => ({ value: label.name, label })) : ["@me", ...meta.people].map((value) => ({ value }));
    dialogs.openNames(app, {
        kind: target,
        title: app.t(target === "label" ? "lists.bulk.labelTitle" : "lists.bulk.assignTitle", { what }),
        options,
        onSubmit: (mode, picked) => {
            const write = mode === "add" ? { add: picked, remove: [] } : { add: [], remove: picked };
            return run(app, st, repo, numbers, { kind: target, ...write }, app.t(target === "label" ? "lists.bulk.labeling" : "lists.bulk.assigning", { what }), refresh);
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {string} repo
 * @param {string} what
 * @param {{ number: number, title: string, state: string, author: string, labels: GhPanel.Label[] }[]} picked
 */
function ask(app, kind, repo, what, picked) {
    const text = [app.t("lists.bulk.askLabel", { what, repo }), "", query.itemList(repo, kind, picked)].join("\n");
    require("../work.js").addToChat(app, text);
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {string} repo
 * @param {number[]} numbers
 */
function triage(app, kind, repo, numbers) {
    require("../work.js").openTriage(app, { kind, repo, query: null, numbers, total: numbers.length });
}

/** @param {GhPanel.App} app @param {string} title @param {number} count */
async function confirm(app, title, count) {
    if (count <= 1) {
        return true;
    }
    return app.ctx.GetService("Dialog").ConfirmAsync({ title, confirmLabel: app.t("lists.bulk.confirm"), destructive: true });
}

/** The repository's labels, people and milestones, read once and cached. @param {GhPanel.App} app @param {string} repo */
async function metaOf(app, repo) {
    const entry = app.store.get(["meta", repo]);
    if (entry !== undefined && entry.data !== undefined && entry.data !== null) {
        return entry.data;
    }
    try {
        const data = await app.rpc.call("repoMeta", { repo }, { rank: 1 });
        app.store.setData(["meta", repo], data);
        return data;
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
        return undefined;
    }
}

module.exports = { bar, track, metaOf };
