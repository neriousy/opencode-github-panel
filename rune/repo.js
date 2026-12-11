// The routed session's repository: its folder, the overview the panel draws and polls, and the
// pull request of the current branch. Local git state refreshes every 4 s while the side region
// is open and every 15 s otherwise, as the Electron panel's overview does.

const PANEL = "main";
const VISIBLE_MS = 4_000;
const HIDDEN_MS = 15_000;
const PULLS_MS = 120_000;

/**
 * The pull request a branch stands for: its open one, else its last finished one while the
 * branch still points at that pull request's head. The default branch never shows one.
 * @param {GhPanel.Pulls | undefined} pulls
 * @param {string | null | undefined} branch
 * @param {string | null | undefined} [tip]
 * @param {string | null | undefined} [defaultBranch]
 * @returns {GhPanel.PullRequest | undefined}
 */
function pullFor(pulls, branch, tip, defaultBranch) {
    if (pulls === undefined || !branch) {
        return undefined;
    }
    const matching = pulls.items.filter((item) => item.head === branch && !item.cross);
    const open = matching.find((item) => item.state === "OPEN");
    if (open !== undefined) {
        return open;
    }
    if (branch === defaultBranch) {
        return undefined;
    }
    const done = matching[0];
    if (done === undefined || !tip || !done.sha) {
        return done;
    }
    return done.sha === tip ? done : undefined;
}

/** @param {string} a @param {string} b */
function samePath(a, b) {
    const clean = (value) => value.replace(/[\\/]+$/, "").replaceAll("\\", "/");
    return clean(a) === clean(b);
}

/**
 * @param {WindowContext} ctx
 * @param {GhPanel.RpcClient} rpc
 * @param {GhPanel.QueryStore} store
 * @param {GhPanel.Signals} signals
 * @returns {GhPanel.Repo}
 */
function create(ctx, rpc, store, signals) {
    const Sessions = ctx.GetService("Sessions");
    const Layout = ctx.GetService("Layout");
    const Server = ctx.GetService("Server");
    const initial = Sessions.Routed();
    let session = initial === undefined ? null : initial;
    /** The server the cached queries belong to; paths alone do not tell two checkouts apart. */
    let server = session === null ? undefined : session.serverId;
    let disposed = false;
    /** @type {GhPanel.ProjectRef | undefined} */
    let linked;
    let linkedFor = "";

    Sessions.RoutedChanged.Connect((next) => {
        const nextServer = next === undefined || next === null ? undefined : next.serverId;
        // A checkout at the same path on another machine is another repository; never show its
        // overview, branches or pull requests under this session.
        if (server !== undefined && nextServer !== undefined && nextServer !== server) {
            store.clear();
            // A dialog opened for the old server (a branch to delete, a pull request to create)
            // must not be submitted against the new one.
            ctx.GetService("Dialog").Close();
        }
        if (nextServer !== undefined) {
            server = nextServer;
        }
        session = next === undefined || next === null ? null : next;
        linked = undefined;
        linkedFor = "";
        signals.changed.Fire();
    });
    ctx.Disposing.Connect(() => {
        disposed = true;
    });

    function sessionId() {
        return session === null ? undefined : session.id;
    }

    function directory() {
        return session === null ? "" : session.directory;
    }

    function regionOpen() {
        return session !== null && Layout.RegionOpen(session.id);
    }

    function overviewEntry() {
        const dir = directory();
        if (dir === "") {
            return undefined;
        }
        return store.query(
            ["repo", dir, "overview"],
            (rank) => rpcOverview(dir, rank),
            { staleMs: regionOpen() ? VISIBLE_MS : HIDDEN_MS }
        );
    }

    /** @param {string} dir @param {GhPanel.RpcRank} rank */
    function rpcOverview(dir, rank) {
        return rpc.call("overview", { cwd: dir }, { rank });
    }

    function overview() {
        const entry = overviewEntry();
        return entry === undefined ? undefined : entry.data;
    }

    function cwd() {
        const current = overview();
        return current === null || current === undefined || current.root === "" ? directory() : current.root;
    }

    function pullsEntry() {
        const current = overview();
        if (current === null || current === undefined || current.remote === null || current.branch === null) {
            return undefined;
        }
        const root = current.root;
        const branch = current.branch;
        return store.query(
            ["repo", root, "branchPulls", `${current.remote.owner}/${current.remote.repo}`, branch],
            (rank) => rpc.call("branchPulls", { cwd: root, names: [branch], fresh: rank === 2 }, { rank }),
            { staleMs: PULLS_MS }
        );
    }

    function pulls() {
        const entry = pullsEntry();
        return entry === undefined ? undefined : entry.data;
    }

    function pull() {
        const all = pulls();
        const current = overview();
        if (all === undefined || current === null || current === undefined) {
            return undefined;
        }
        // The same rule as the branch strip and the header chip: the open pull request of this branch,
        // never one from a fork, and none on the default branch.
        return pullFor(all, current.branch, current.head, current.defaultBranch);
    }

    function refresh() {
        store.invalidate(["repo"]);
        tick();
    }

    function invalidatePulls() {
        const current = overview();
        if (current !== null && current !== undefined) {
            store.invalidate(["repo", current.root, "branchPulls"]);
        }
        pullsEntry();
    }

    // Starts the reads the panel shows when they are stale; a hidden panel still polls the overview
    // slowly, as the session header's chip needs it.
    function tick() {
        overviewEntry();
        pullsEntry();
        readProject();
    }

    /**
     * The project this session's folder belongs to, when that folder is a linked worktree of
     * another checkout. The server's location route answers with the project's canonical root.
     */
    async function project() {
        const current = session;
        const dir = directory();
        if (current === null || dir === "") {
            return undefined;
        }
        const res = await Server.RequestAsync(
            "GET",
            `/api/location?location%5Bdirectory%5D=${Server.EncodeUri(dir)}`,
            undefined,
            { server: current.serverId }
        );
        // A location answer is the info itself; the wrapped endpoints put it under `data`.
        const body = res.ok && res.json !== null && typeof res.json === "object" ? res.json : undefined;
        // A session switch while the location was read: this answer belongs to another checkout.
        if (session !== current || dir !== directory()) {
            return undefined;
        }
        const info = body === undefined ? undefined : body.data === undefined ? body : body.data;
        if (info === undefined || info === null || typeof info !== "object" || info.project === undefined || info.project === null) {
            return undefined;
        }
        // `directory` is this checkout's root and `canonical` the main checkout it is a worktree
        // of; only a linked worktree differs from the main checkout.
        const checkout = info.project.directory;
        const root = typeof info.project.canonical === "string" ? info.project.canonical : checkout;
        if (typeof checkout !== "string" || typeof root !== "string" || root === "" || samePath(checkout, root)) {
            return undefined;
        }
        const found = { id: String(info.project.id), root };
        linked = found;
        linkedFor = dir;
        signals.changed.Fire();
        return found;
    }

    /** Reads the project of the session's worktree in the background, for the branch strip. */
    function readProject() {
        const dir = directory();
        if (dir === "" || dir === linkedFor) {
            return;
        }
        linkedFor = dir;
        void project().catch(() => {
            // A server that was not ready is asked again on the next tick.
            if (linkedFor === dir) {
                linkedFor = "";
            }
        });
    }

    /** The linked worktree read for this folder, once known. */
    function worktree() {
        return linked !== undefined && samePath(linkedFor, directory()) ? linked : undefined;
    }

    async function overviewNow() {
        const dir = directory();
        if (dir === "") {
            return null;
        }
        const server = rpc.server();
        const data = await rpc.call("overview", { cwd: dir }, { rank: 1 });
        // Do not cache another server's answer under this path after the session switched.
        if (rpc.server() === server) {
            store.setData(["repo", dir, "overview"], data);
        }
        return data;
    }

    rpc.on("changed", (data, event) => {
        if (data === null || typeof data !== "object" || typeof data.cwd !== "string") {
            return;
        }
        if (data.cwd !== cwd() && data.cwd !== directory()) {
            return;
        }
        const server = rpc.server();
        if (event !== undefined && server !== undefined && event.serverId !== server) {
            return;
        }
        if (data.pulls === true) {
            invalidatePulls();
            return;
        }
        refresh();
    });

    // An issue or pull request changed through the panel: the branch strip and the session
    // header chip show its pull request and checks from the repository's pull list.
    const offItem = rpc.on("item", (data, event) => {
        if (data === null || typeof data !== "object" || typeof data.repo !== "string") {
            return;
        }
        const current = overview();
        if (current === null || current === undefined || current.remote === null) {
            return;
        }
        if (`${current.remote.owner}/${current.remote.repo}`.toLowerCase() !== data.repo.toLowerCase()) {
            return;
        }
        const server = rpc.server();
        if (event !== undefined && server !== undefined && event.serverId !== server) {
            return;
        }
        invalidatePulls();
    });
    ctx.Disposing.Connect(() => offItem());

    // Waits a second at a time, so opening or hiding the region changes the pace within a second.
    task.spawn(async () => {
        let waited = 0;
        while (!disposed) {
            await task.wait(1);
            waited += 1;
            if (waited < (regionOpen() ? VISIBLE_MS : HIDDEN_MS) / 1000) {
                continue;
            }
            waited = 0;
            tick();
        }
    });

    return {
        sessionId,
        directory,
        cwd,
        overview,
        loading() {
            const entry = store.get(["repo", directory(), "overview"]);
            return entry !== undefined && entry.loading;
        },
        error() {
            const entry = store.get(["repo", directory(), "overview"]);
            return entry === undefined ? undefined : entry.error;
        },
        remote() {
            const current = overview();
            return current === null || current === undefined ? current : current.remote;
        },
        slug() {
            const current = overview();
            if (current === null || current === undefined || current.remote === null) {
                return undefined;
            }
            return `${current.remote.owner}/${current.remote.repo}`;
        },
        branch() {
            const current = overview();
            return current === null || current === undefined ? current : current.branch;
        },
        upstream() {
            const current = overview();
            return current === null || current === undefined ? current : current.upstream;
        },
        ahead() {
            const current = overview();
            return current === null || current === undefined ? current : current.ahead;
        },
        behind() {
            const current = overview();
            return current === null || current === undefined ? current : current.behind;
        },
        defaultBranch() {
            const current = overview();
            return current === null || current === undefined ? current : current.defaultBranch;
        },
        files() {
            const current = overview();
            return current === null || current === undefined ? current : current.files;
        },
        fileCount() {
            const current = overview();
            return current === null || current === undefined ? current : current.files.length;
        },
        operation() {
            const current = overview();
            return current === null || current === undefined ? current : current.operation;
        },
        pull,
        pulls,
        pullFor: (pulls, branch, tip, defaultBranch) => pullFor(pulls, branch, tip, defaultBranch),
        project,
        worktree,
        overviewNow,
        refresh,
        invalidatePulls,
    };
}

module.exports = { create, PANEL, pullFor };