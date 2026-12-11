// The routed session's repository: its folder, the overview the panel draws and polls, and the
// pull request of the current branch. Local git state refreshes every 4 s while the side region
// is open and every 15 s otherwise, as the Electron panel's overview does.

const PANEL = "main";
const VISIBLE_MS = 4_000;
const HIDDEN_MS = 15_000;
const PULLS_MS = 120_000;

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
    const initial = Sessions.Routed();
    let session = initial === undefined ? null : initial;
    let disposed = false;

    Sessions.RoutedChanged.Connect((next) => {
        session = next === undefined || next === null ? null : next;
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
            (rank) => rpc.call("branchPulls", { cwd: root, names: [branch], fresh: false }, { rank }),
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
        return all.items.find((item) => item.state === "OPEN" && (current.branch === null || item.head === current.branch));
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
    }

    async function overviewNow() {
        const dir = directory();
        if (dir === "") {
            return null;
        }
        const data = await rpc.call("overview", { cwd: dir }, { rank: 1 });
        store.setData(["repo", dir, "overview"], data);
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
        overviewNow,
        refresh,
        invalidatePulls,
    };
}

module.exports = { create, PANEL };