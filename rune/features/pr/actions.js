// The pull request actions in the item header: Checkout, Ready for review, Merge with a method,
// and Pre-review with the agent.

const format = require("../../format.js");
const ui = require("@opencode/ui");
const Data = require("./data.js");
const State = require("./state.js");

/** Pre-reads already running, by item. @type {Set<string>} */
const reading = new Set();

/** @param {{ repo: string, number: number }} item */
function keyOf(item) {
    return `${item.repo}#${item.number}`;
}

/** @param {GhPanel.App} app @param {{ repo: string }} item @returns {string} */
function cwdOf(app, item) {
    const overview = app.repo.overview();
    return overview === null || overview === undefined ? app.repo.directory() : overview.root;
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @returns {boolean} */
function isLocal(app, item) {
    const slug = app.repo.slug();
    return slug !== undefined && slug.toLowerCase() === item.repo.toLowerCase();
}

/**
 * Pull request actions for the item header. The item tab places them in its header row; each is
 * a node, so the tab can put them in a row beside its own buttons.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {UiNode[]}
 */
function headerActions(app, item) {
    if (item.kind !== "pr" || item.pr === null || item.pr === undefined) {
        return [];
    }
    const pr = item.pr;
    const open = item.state === "OPEN";
    const busy = State.busyWith(app, keyOf(item));
    const overview = app.repo.overview();
    const nodes = [];
    if (open) {
        const preReading = reading.has(keyOf(item));
        nodes.push(
            ui.iconButton({
                key: "pr-pre-review",
                icon: "brain",
                label: app.t("pr.preReview"),
                size: "small",
                variant: "ghost",
                disabled: preReading,
                onPress: () => preReview(app, item),
            })
        );
    }
    if (open) {
        nodes.push(
            ui.button({
                key: "pr-ready",
                text: app.t(item.draft ? "pr.ready" : "pr.toDraft"),
                icon: "check",
                size: "small",
                variant: "outline",
                loading: busy === "draft",
                disabled: busy !== undefined,
                onPress: () => setDraft(app, item),
            })
        );
    }
    const canMerge = item.can === undefined || item.can === null || item.can.merge !== false;
    if (open && !item.draft && canMerge) {
        const children = [
            ui.button({
                key: "pr-merge",
                text: app.t("pr.merge"),
                icon: "branch",
                size: "small",
                variant: "outline",
                loading: busy === "merge",
                disabled: busy !== undefined,
                onPress: () => merge(app, item),
            }),
        ];
        if (pr.mergeable === "CONFLICTING") {
            children.unshift(ui.text(app.t("pr.conflicts"), { key: "pr-conflicts", size: 11, lineHeight: 16, color: "status-danger", noWrap: true }));
        }
        nodes.push(ui.row({ key: "pr-merge-box", gap: 6, align: "center" }, children));
    }
    if (open && isLocal(app, item)) {
        const onBranch = overview !== null && overview !== undefined && overview.branch === pr.head;
        nodes.push(
            ui.iconButton({
                key: "pr-checkout",
                icon: "enter",
                label: app.t("pr.checkout"),
                size: "small",
                variant: "ghost",
                disabled: busy !== undefined || onBranch,
                onPress: () => checkout(app, item),
            })
        );
    }
    return nodes;
}

/**
 * Checks a pull request's head branch out locally. Takes an item or a search row
 * (`{ repo, number, title, head }`), so the lists can offer it too.
 * @param {GhPanel.App} app
 * @param {{ repo: string, number: number, pr?: GhPanel.ItemPull | null, head?: string | null }} item
 */
function checkout(app, item) {
    const head = item.pr === undefined || item.pr === null ? item.head : item.pr.head;
    if (typeof head !== "string" || head === "") {
        return;
    }
    task.spawn(async () => {
        await State.run(
            app,
            keyOf(item),
            "checkout",
            async () => {
                await app.rpc.call("checkoutPr", { cwd: cwdOf(app, item), number: item.number, repo: item.repo }, { rank: 0 });
                app.repo.refresh();
                app.store.invalidate(["pulls"]);
                return true;
            },
            app.t("pr.switched", { name: head })
        );
    });
}

/**
 * Marks a draft pull request ready, or a ready one as a draft.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 */
function setDraft(app, item) {
    task.spawn(async () => {
        const done = await State.run(app, keyOf(item), "draft", async () => {
            await app.rpc.call("setDraft", { repo: item.repo, number: item.number, draft: !item.draft }, { rank: 0 });
            app.store.invalidate(["item", item.repo, item.number]);
            app.store.invalidate(["branches"]);
            return true;
        });
        if (done === true) {
            const entry = app.store.get(["item", item.repo, item.number]);
            if (entry !== undefined && entry.data !== undefined && entry.data !== null) {
                app.store.setData(["item", item.repo, item.number], { ...entry.data, draft: !item.draft });
            }
        }
    });
}

/**
 * Merges the pull request: the method, then whether to delete its branch, as the Electron panel
 * asks. The RPC is built here and runs through the server part. Takes an item or a search row
 * (`{ repo, number, title, head }`).
 * @param {GhPanel.App} app
 * @param {{ repo: string, number: number, title: string, pr?: GhPanel.ItemPull | null, head?: string | null }} item
 */
async function merge(app, item) {
    const head = item.pr === undefined || item.pr === null ? item.head : item.pr.head;
    if (typeof head !== "string" || head === "") {
        return;
    }
    const title = item.title;
    const Dialog = app.ctx.GetService("Dialog");
    const method = await Dialog.SelectAsync({
        title: app.t("pr.mergeTitle", { number: item.number }),
        options: [
            { value: "squash", label: app.t("pr.squash"), description: title },
            { value: "merge", label: app.t("pr.createMerge"), description: title },
            { value: "rebase", label: app.t("pr.rebase"), description: title },
        ],
    });
    if (method === null || method === undefined) {
        return;
    }
    const branch = await Dialog.SelectAsync({
        title: app.t("pr.deleteAfterMerge"),
        options: [
            { value: "delete", label: app.t("pr.deleteBranch"), description: head },
            { value: "keep", label: app.t("pr.keepBranch"), description: head },
        ],
    });
    if (branch === null || branch === undefined) {
        return;
    }
    task.spawn(async () => {
        const done = await State.run(
            app,
            keyOf(item),
            "merge",
            async () => {
                await app.rpc.call(
                    "mergePr",
                    { cwd: cwdOf(app, item), repo: item.repo, number: item.number, method, deleteBranch: branch === "delete" },
                    { rank: 0 }
                );
                app.repo.refresh();
                app.store.invalidate(["item", item.repo, item.number]);
                app.store.invalidate(["pulls"]);
                return true;
            },
            app.t("pr.merged")
        );
        if (done === true) {
            const entry = app.store.get(["item", item.repo, item.number]);
            if (entry !== undefined && entry.data !== undefined && entry.data !== null) {
                app.store.setData(["item", item.repo, item.number], { ...entry.data, state: "MERGED" });
            }
        }
    });
}

/**
 * Starts an agent session that pre-reviews the pull request with the same prompt the Electron
 * panel sends, the item's description, reviews and changed files quoted into it.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 */
function preReview(app, item) {
    const key = keyOf(item);
    if (reading.has(key)) {
        return;
    }
    reading.add(key);
    State.bump(app);
    // The session it starts belongs to the repository this tab was opened in.
    const directory = app.repo.directory();
    task.spawn(async () => {
        const Toast = app.ctx.GetService("Toast");
        const toast = Toast.Show({ variant: "loading", title: app.t("pr.reading", { ref: key }), persistent: true });
        try {
            const [reviews, files] = await Promise.all([
                app.rpc.call("reviews", { repo: item.repo, number: item.number }, { rank: 1 }).catch(() => undefined),
                Data.headOf(item) === ""
                    ? Promise.resolve(undefined)
                    : app.rpc.call("prFiles", { repo: item.repo, number: item.number, head: Data.headOf(item) }, { rank: 1 }).catch(() => undefined),
            ]);
            const context = Data.context(item, { reviews, files });
            const prompt = app.t("pr.preReviewPrompt", { ref: key });
            const Work = require("../work.js");
            await Work.startSession(app, {
                title: app.t("pr.sessionTitle", { number: item.number, title: item.title }),
                prompt: withContext(prompt, context),
                directory,
            });
        } catch (error) {
            Toast.Error(app.t("toast.error"), format.message(error));
        } finally {
            toast.Dismiss();
            reading.delete(key);
            State.bump(app);
        }
    });
}

/**
 * @param {string} prompt
 * @param {{ subject: string, text: string }} context
 */
function withContext(prompt, context) {
    return `${prompt}\n\n<context source="${context.subject.replaceAll('"', "'")}">\n${context.text}\n</context>`;
}

module.exports = { headerActions, checkout, merge };
