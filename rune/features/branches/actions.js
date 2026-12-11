// The branch feature's writes: syncing, stashing, switching, deleting, ready-for-review and merging.
// Every one reports its own outcome and refreshes what the bar reads.

const format = require("../../format.js");
const Data = require("./data.js");

/** @param {GhPanel.App} app */
function createActions(app) {
    const { ctx, t, rpc, store, repo } = app;
    const Toast = ctx.GetService("Toast");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Tabs = ctx.GetService("Tabs");
    const Server = ctx.GetService("Server");

    /**
     * Runs a write, shows its success toast or its error, and returns what it returned.
     * @param {() => Promise<any>} work
     * @param {string} [success]
     */
    async function attempt(work, success) {
        try {
            const value = await work();
            if (success !== undefined) Toast.Success(success);
            return value;
        } catch (error) {
            Toast.Error(t("toast.error"), format.message(error));
            return undefined;
        }
    }

    /**
     * Shows a loading toast while a slow remote command runs, then its outcome.
     * @param {string} title
     * @param {() => Promise<any>} work
     * @param {string} [success]
     */
    async function progress(title, work, success) {
        const toast = Toast.Show({ variant: "loading", title, persistent: true });
        const result = await attempt(work, success);
        toast.Dismiss();
        return result;
    }

    /** @param {string} method @param {any} input */
    function write(method, input) {
        return rpc.call(method, input, { rank: 0 });
    }

    function refresh() {
        store.invalidate(["branches"]);
        repo.invalidatePulls();
        repo.refresh();
    }

    async function fetchAll(cwd) {
        const done = await progress(t("action.fetch"), () => write("fetch", { cwd }), t("toast.fetched"));
        if (done !== undefined) {
            store.invalidate(["branches"]);
            repo.invalidatePulls();
        }
        return done;
    }

    async function pull(cwd) {
        const done = await progress(t("branches.action.pull"), () => write("pull", { cwd }), t("branches.toast.pulled"));
        if (done !== undefined) refresh();
        return done;
    }

    async function push(cwd, force, branch) {
        if (force) {
            const ok = await Dialog.ConfirmAsync({
                title: t("branches.dialog.forcePush", { branch: branch === undefined ? "HEAD" : branch }),
                body: t("branches.dialog.forcePushDescription"),
                confirmLabel: t("branches.action.forcePush"),
                destructive: true,
            });
            if (!ok) return undefined;
        }
        const done = await progress(t("branches.action.push"), () => write("push", { cwd, force }), t("branches.toast.pushed"));
        if (done !== undefined) refresh();
        return done;
    }

    async function pushBranch(cwd, name) {
        const done = await progress(t("branches.action.push"), () => write("pushBranch", { cwd, name }), t("branches.toast.pushed"));
        if (done !== undefined) refresh();
        return done;
    }

    async function stash(cwd) {
        const done = await attempt(() => write("stash", { cwd }), t("branches.toast.stashed"));
        if (done !== undefined) refresh();
        return done;
    }

    async function stashPop(cwd) {
        const done = await attempt(() => write("stashPop", { cwd }));
        if (done !== undefined) refresh();
        return done;
    }

    /** @param {string} cwd @param {{ ref: string, label: string }} [start] */
    async function newBranch(cwd, start) {
        const name = await Dialog.PromptAsync({
            title: start === undefined
                ? t("branches.dialog.newBranch")
                : t("branches.dialog.newBranchFrom", { start: start.label }),
            placeholder: t("branches.dialog.branchName"),
            confirmLabel: t("branches.dialog.newBranch"),
        });
        const trimmed = name === null || name === undefined ? "" : name.trim().replace(/\s+/g, "-");
        if (trimmed === "") return undefined;
        const done = await attempt(
            () => write("createBranch", { cwd, name: trimmed, start: start === undefined ? null : start.ref, checkout: true }),
            t("branches.toast.branchCreated", { name: trimmed })
        );
        if (done !== undefined) refresh();
        return done;
    }

    /**
     * Switches to a branch, tracking its remote copy when there is no local one.
     * @param {string} cwd
     * @param {{ name: string, remote: boolean }} branch
     * @param {readonly string[]} locals
     */
    async function checkoutBranch(cwd, branch, locals) {
        const ref = branch.remote ? Data.shortName(branch) : branch.name;
        const track = branch.remote && !locals.includes(ref) ? branch.name : null;
        const done = await attempt(() => write("checkout", { cwd, ref, track }), t("branches.toast.switched", { name: ref }));
        if (done !== undefined) refresh();
        return done;
    }

    async function deleteBranch(cwd, name) {
        const ok = await Dialog.ConfirmAsync({
            title: t("branches.dialog.deleteBranch", { name }),
            confirmLabel: t("branches.dialog.delete"),
            destructive: true,
        });
        if (!ok) return undefined;
        try {
            await write("deleteBranch", { cwd, name, force: false });
            refresh();
            return true;
        } catch (error) {
            if (!/not fully merged/i.test(format.message(error))) {
                Toast.Error(t("toast.error"), format.message(error));
                return undefined;
            }
            const force = await Dialog.ConfirmAsync({
                title: t("branches.dialog.forceDelete", { name }),
                confirmLabel: t("branches.dialog.forceDeleteConfirm"),
                destructive: true,
            });
            if (!force) return undefined;
            const done = await attempt(() => write("deleteBranch", { cwd, name, force: true }));
            if (done !== undefined) refresh();
            return done;
        }
    }

    async function deleteRemoteBranch(cwd, full) {
        const remote = full.slice(0, full.indexOf("/"));
        const name = full.slice(remote.length + 1);
        const ok = await Dialog.ConfirmAsync({
            title: t("branches.dialog.deleteRemote", { name, remote }),
            confirmLabel: t("branches.dialog.delete"),
            destructive: true,
        });
        if (!ok) return undefined;
        const done = await progress(t("branches.action.deleteRemote"), () => write("deleteRemoteBranch", { cwd, remote, name }));
        if (done !== undefined) refresh();
        return done;
    }

    async function merge(cwd, ref) {
        const done = await attempt(() => write("merge", { cwd, ref }));
        if (done !== undefined) refresh();
        return done;
    }

    async function rebase(cwd, ref) {
        const done = await attempt(() => write("rebase", { cwd, ref }));
        if (done !== undefined) refresh();
        return done;
    }

    async function abort(cwd) {
        const ok = await Dialog.ConfirmAsync({
            title: t("branches.dialog.abort"),
            body: t("branches.dialog.abortDescription"),
            confirmLabel: t("branches.action.abort"),
            destructive: true,
        });
        if (!ok) return undefined;
        const done = await attempt(() => write("abort", { cwd }));
        if (done !== undefined) refresh();
        return done;
    }

    async function resume(cwd) {
        const done = await attempt(() => write("continue", { cwd }));
        if (done !== undefined) refresh();
        return done;
    }

    /** @param {{ repo: string, number: number }} ref */
    async function markReady(ref) {
        const done = await attempt(
            () => write("setDraft", { repo: ref.repo, number: ref.number, draft: false }),
            t("branches.action.ready")
        );
        if (done !== undefined) {
            store.invalidate(["branches"]);
            store.invalidate(["item", ref.repo, ref.number]);
            repo.invalidatePulls();
        }
        return done;
    }

    /** @param {string} cwd @param {GhPanel.PullRequest} pr */
    async function mergePullRequest(cwd, pr) {
        const method = await Dialog.SelectAsync({
            title: t("branches.dialog.mergeMethod", { number: String(pr.number) }),
            options: [
                { value: "squash", label: t("branches.dialog.squash"), description: pr.title },
                { value: "merge", label: t("branches.dialog.merge"), description: pr.title },
                { value: "rebase", label: t("branches.dialog.rebase"), description: pr.title },
            ],
        });
        if (method === null || method === undefined) return undefined;
        const choice = await Dialog.SelectAsync({
            title: t("branches.dialog.deleteAfterMerge"),
            options: [
                { value: "delete", label: t("branches.dialog.deleteAfterMergeConfirm"), description: pr.head },
                { value: "keep", label: t("branches.dialog.keepBranch"), description: pr.head },
            ],
        });
        if (choice === null || choice === undefined) return undefined;
        const done = await progress(
            t("branches.action.mergePr"),
            () =>
                write("mergePr", {
                    cwd,
                    repo: Data.repoOf(repo.overview()) ?? null,
                    number: pr.number,
                    method,
                    deleteBranch: choice === "delete",
                }),
            t("branches.toast.prMerged")
        );
        if (done !== undefined) {
            store.invalidate(["branches"]);
            repo.invalidatePulls();
            repo.refresh();
        }
        return done;
    }

    /** @param {string} directory */
    function openFolder(directory) {
        const server = rpc.server();
        const open = Tabs.List().find(
            (tab) => Data.samePath(tab.directory, directory) && (server === undefined || tab.server === server)
        );
        if (open !== undefined) {
            Tabs.Focus(open.id);
            return;
        }
        Tabs.Open(server === undefined ? { directory, focus: true } : { server, directory, focus: true });
    }

    /** @param {string} text */
    function copy(text) {
        System.CopyText(text);
        Toast.Success(t("branches.toast.copied"));
    }

    /**
     * A merged branch: switch to the default branch, pull it and delete the branch. Asking first;
     * a branch git will not delete without force is deleted only after another warning.
     */
    async function finishBranch(cwd, overview, pr) {
        const branch = overview.branch;
        const base = overview.defaultBranch;
        if (branch === null || base === null) return undefined;
        const ok = await Dialog.ConfirmAsync({
            title: t("branches.finish.title", { base, branch }),
            body: t("branches.finish.description", { number: String(pr.number) }),
            confirmLabel: t("branches.finish.confirm"),
        });
        if (!ok) return undefined;
        const branches = (await attempt(() => rpc.call("branches", { cwd }, { rank: 1 }), undefined)) ?? [];
        const locals = branches.filter((item) => !item.remote).map((item) => item.name);
        const remote = overview.remote === null ? "origin" : overview.remote.name;
        const target = locals.includes(base) ? { name: base, remote: false } : { name: `${remote}/${base}`, remote: true };
        if ((await checkoutBranch(cwd, target, locals)) === undefined) return undefined;
        if (!target.remote && overview.remote !== null) await attempt(() => write("pull", { cwd }));
        const tip = branches.find((item) => !item.remote && item.name === branch)?.sha;
        const deleted = await dropMerged(cwd, branch, tip, pr);
        if (!deleted) return undefined;
        // The branch is gone; so is the issue it was started for.
        const name = Data.repoOf(overview);
        if (name !== undefined) require("../work/git.js").linkIssue(app, name, branch, undefined);
        Toast.Success(t("branches.finish.done", { base, branch }));
        refresh();
        return true;
    }

    /** @param {string} cwd @param {string} branch @param {string | undefined} tip @param {GhPanel.PullRequest} pr */
    async function dropMerged(cwd, branch, tip, pr) {
        const force = !!tip && !!pr.sha && pr.sha.startsWith(tip);
        try {
            await write("deleteBranch", { cwd, name: branch, force });
            return true;
        } catch (error) {
            if (!/not fully merged/i.test(format.message(error))) {
                Toast.Error(t("toast.error"), format.message(error));
                return false;
            }
            const ok = await Dialog.ConfirmAsync({
                title: t("branches.dialog.forceDelete", { name: branch }),
                body: t("branches.finish.moved", { number: String(pr.number) }),
                confirmLabel: t("branches.dialog.forceDeleteConfirm"),
                destructive: true,
            });
            if (!ok) return false;
            return (await attempt(() => write("deleteBranch", { cwd, name: branch, force: true }))) !== undefined;
        }
    }

    /** Why a server request failed, as its body says it. @param {ServerResponse} res */
    function responseError(res) {
        const body = res.json;
        if (body !== null && typeof body === "object" && typeof body.message === "string" && body.message !== "") return body.message;
        return res.error || res.text || `HTTP ${res.status}`;
    }

    /**
     * A merged branch checked out in a linked worktree: removes the worktree on its server, then
     * deletes the branch from the project root, as Electron's finishWorktree does.
     * @param {string} cwd the worktree's folder
     * @param {GhPanel.Overview} overview
     * @param {GhPanel.PullRequest} pr
     */
    async function finishWorktree(cwd, overview, pr) {
        const branch = overview.branch;
        if (branch === null) return undefined;
        const project = await attempt(() => repo.project(), undefined);
        if (project === undefined) return undefined;
        const ok = await Dialog.ConfirmAsync({
            title: t("branches.finish.worktree.title", { branch }),
            body: t("branches.finish.worktree.description", { number: String(pr.number), directory: cwd }),
            confirmLabel: t("branches.finish.worktree.confirm"),
        });
        if (!ok) return undefined;
        const server = rpc.server();
        /** @param {boolean} force */
        const remove = (force) =>
            Server.RequestAsync("DELETE", "/api/worktree", { projectID: project.id, directory: cwd, force }, server === undefined ? {} : { server });
        /** @param {ServerResponse} res */
        const fail = (res) => {
            throw new Error(responseError(res));
        };
        const removed = await remove(false).then(
            (res) => (res.ok ? true : fail(res)),
            (error) => fail({ ok: false, status: 0, error: format.message(error), json: null, text: "" })
        ).catch(async (error) => {
            const message = format.message(error);
            if (!/modified or untracked|--force/i.test(message)) {
                Toast.Error(t("branches.finish.worktree.failed"), message);
                return false;
            }
            const force = await Dialog.ConfirmAsync({
                title: t("branches.finish.worktree.forceTitle"),
                body: t("branches.finish.worktree.forceDescription", { directory: cwd }),
                confirmLabel: t("branches.finish.worktree.forceConfirm"),
                destructive: true,
            });
            if (!force) return false;
            return remove(true).then(
                (res) => (res.ok ? true : fail(res)),
                (failure) => fail({ ok: false, status: 0, error: format.message(failure), json: null, text: "" })
            ).catch((failure) => {
                Toast.Error(t("branches.finish.worktree.failed"), format.message(failure));
                return false;
            });
        });
        if (!removed) return undefined;
        const open = [{ label: t("branches.finish.worktree.openRoot"), run: () => openFolder(project.root) }];
        const branches = (await attempt(() => rpc.call("branches", { cwd: project.root }, { rank: 1 }), undefined)) ?? [];
        const tip = branches.find((item) => !item.remote && item.name === branch)?.sha;
        if (!(await dropMerged(project.root, branch, tip, pr))) {
            Toast.Show({ title: t("branches.finish.worktree.removed"), actions: open });
            return true;
        }
        const name = Data.repoOf(overview);
        if (name !== undefined) require("../work/git.js").linkIssue(app, name, branch, undefined);
        Toast.Show({ variant: "success", title: t("branches.finish.worktree.done", { branch }), actions: open });
        refresh();
        return true;
    }

    return {
        attempt,
        write,
        refresh,
        fetchAll,
        pull,
        push,
        pushBranch,
        stash,
        stashPop,
        newBranch,
        checkoutBranch,
        deleteBranch,
        deleteRemoteBranch,
        merge,
        rebase,
        abort,
        resume,
        markReady,
        mergePullRequest,
        finishBranch,
        finishWorktree,
        openFolder,
        copy,
    };
}

module.exports = { createActions };
