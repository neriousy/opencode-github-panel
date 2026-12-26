// The server part's RPC, called where the routed session's repository lives. It mirrors the
// Electron transport (src/transport.ts): at most two calls run at once per server, at most one
// of them a background refresh, and writes go first. `rpc.unavailable` means the server part has
// not loaded at that folder yet (plugins load lazily per directory), so retry with backoff.

const RPC_ID = "github-panel";
const PREFIX = `rpc.${RPC_ID}.`;
const PER_SERVER = 2;
const BACKGROUND = 1;
const BACKOFF = [0.5, 1, 2, 4];

/**
 * @param {WindowContext} ctx
 * @returns {GhPanel.RpcClient}
 */
function createRpc(ctx) {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Servers = ctx.GetService("Servers");
    /** @type {Map<string, GhPanel.RpcPool>} */
    const pools = new Map();

    // The routed session's server and folder; a window without a session uses its own server.
    function target() {
        const session = Sessions.Routed();
        if (session) {
            return { server: session.serverId, directory: session.directory };
        }
        const server = Servers.Current();
        return { server: server === null ? undefined : server, directory: undefined };
    }

    /** @param {string} server @returns {GhPanel.RpcPool} */
    function poolOf(server) {
        let pool = pools.get(server);
        if (pool === undefined) {
            pool = { running: 0, background: 0, waiting: [] };
            pools.set(server, pool);
        }
        return pool;
    }

    /** Starts waiting calls while the server has free slots, the first in rank order that may take one. */
    function pump(pool) {
        while (pool.running < PER_SERVER) {
            const index = pool.waiting.findIndex((entry) => entry.rank < 2 || pool.background < BACKGROUND);
            const entry = pool.waiting[index];
            if (entry === undefined) {
                return;
            }
            pool.waiting.splice(index, 1);
            pool.running += 1;
            if (entry.rank === 2) {
                pool.background += 1;
            }
            entry.start();
        }
    }

    /**
     * Runs `work` within the server's share, in rank order.
     * @template T
     * @param {string} server
     * @param {GhPanel.RpcRank} rank
     * @param {() => Promise<T>} work
     * @returns {Promise<T>}
     */
    function scheduled(server, rank, work) {
        const pool = poolOf(server);
        return new Promise((resolve, reject) => {
            const start = () => {
                Promise.resolve()
                    .then(work)
                    .then(resolve, reject)
                    .finally(() => {
                        pool.running -= 1;
                        if (rank === 2) {
                            pool.background -= 1;
                        }
                        pump(pool);
                    });
            };
            const index = pool.waiting.findIndex((entry) => entry.rank > rank);
            pool.waiting.splice(index === -1 ? pool.waiting.length : index, 0, { rank, start });
            pump(pool);
        });
    }

    /** @param {{ ok: boolean, status: number, json?: any, text: string, error?: string }} res @returns {GhPanel.RpcError} */
    function failure(res) {
        const body = res.json !== null && typeof res.json === "object" ? res.json : null;
        const message =
            body !== null && typeof body.message === "string" && body.message !== ""
                ? body.message
                : res.error || res.text || `RPC failed (HTTP ${res.status})`;
        /** @type {GhPanel.RpcError} */
        const error = new Error(message);
        error.type = body !== null && typeof body.type === "string" ? body.type : "rpc.failed";
        return error;
    }

    /**
     * @param {string} method
     * @param {any} input
     * @param {string | undefined} server
     * @param {string | undefined} directory
     */
    async function request(method, input, server, directory) {
        const location = directory === undefined ? "" : `?location%5Bdirectory%5D=${Server.EncodeUri(directory)}`;
        const path = `/api/rpc/${RPC_ID}/${method}${location}`;
        const options = server === undefined ? undefined : { server };
        for (let attempt = 0; ; attempt += 1) {
            const res = await Server.RequestAsync("POST", path, { input: input === undefined ? {} : input }, options);
            if (res.ok) {
                const body = res.json;
                return body !== null && typeof body === "object" && "output" in body ? body.output : null;
            }
            const error = failure(res);
            if (error.type !== "rpc.unavailable") {
                throw error;
            }
            if (attempt >= BACKOFF.length) {
                error.message = `${error.message}: the github-panel server part is not loaded at ${directory === undefined ? "this server" : directory}`;
                throw error;
            }
            await task.wait(BACKOFF[attempt]);
        }
    }

    /** @type {GhPanel.RpcClient} */
    const client = {
        async call(method, input, options) {
            const opts = options === undefined ? {} : options;
            const routed = target();
            const server = opts.server === undefined ? routed.server : opts.server;
            // The routed session's folder belongs to its server; another server needs its own.
            const sameServer = opts.server === undefined || opts.server === routed.server;
            const directory = opts.directory !== undefined ? opts.directory : sameServer ? routed.directory : undefined;
            return scheduled(server === undefined ? "local" : server, opts.rank === undefined ? 1 : opts.rank, () =>
                request(method, input, server, directory)
            );
        },
        on(name, listener) {
            const connection = Server.OnEvent(PREFIX, { server: "*" }).Connect((event) => {
                if (event.type.slice(PREFIX.length) === name) {
                    listener(event.data, event);
                }
            });
            return () => connection.Disconnect();
        },
        directory() {
            const routed = target();
            return routed.directory === undefined ? "" : routed.directory;
        },
        server() {
            return target().server;
        },
    };
    return client;
}

module.exports = { createRpc };