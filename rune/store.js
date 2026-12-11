// A tiny query cache in place of TanStack Query (src/queries.ts): views read an entry
// synchronously and a fetch starts in the background when it is missing or stale. Per window.

const DEFAULT_STALE_MS = 30_000;
const ERROR_STALE_MS = 5_000;
const MAX_ENTRIES = 600;

/**
 * @param {GhPanel.Signals} signals
 * @returns {GhPanel.QueryStore}
 */
function create(signals) {
    /** @type {Map<string, GhPanel.QueryEntry<any>>} */
    const entries = new Map();
    let version = 0;

    /** @param {any} key */
    function keyOf(key) {
        return Array.isArray(key) ? JSON.stringify(key) : String(key);
    }

    // Drops the oldest answers nobody is reading; a view that still shows one reads it again.
    function trim() {
        if (entries.size < MAX_ENTRIES) {
            return;
        }
        for (const [id, entry] of entries) {
            if (!entry.inflight) {
                entries.delete(id);
                return;
            }
        }
    }

    /** @param {any[]} entryKey @param {any} prefix */
    function matches(entryKey, prefix) {
        const parts = Array.isArray(prefix) ? prefix : [prefix];
        if (parts.length > entryKey.length) {
            return false;
        }
        return parts.every((part, index) => entryKey[index] === part);
    }

    function bump() {
        version += 1;
        signals.changed.Fire();
    }

    /** @param {GhPanel.QueryEntry<any>} entry */
    function start(entry) {
        if (entry.inflight) {
            return;
        }
        entry.inflight = true;
        entry.loading = true;
        const fetcher = entry.fetcher;
        const options = entry.options;
        const revision = entry.revision;
        // A refresh of data already on screen yields to what the user is waiting for.
        const rank = options.rank === undefined ? (entry.loaded ? 2 : 1) : options.rank;
        // Start after the frame, as a render kicks these: the fetch never runs mid-render.
        task.defer(() => task.spawn(async () => {
            try {
                const data = await fetcher(rank);
                if (entry.revision !== revision) {
                    // A write or an invalidation landed while this ran: read again rather than
                    // replacing newer data with this answer.
                    entry.staleAt = 0;
                } else {
                    entry.data = data;
                    entry.loaded = true;
                    entry.error = undefined;
                    entry.staleAt = Date.now() + (options.staleMs === undefined ? DEFAULT_STALE_MS : options.staleMs);
                }
                entry.version += 1;
            } catch (error) {
                entry.error = error instanceof Error ? error.message : String(error);
                entry.staleAt = Date.now() + ERROR_STALE_MS;
                entry.version += 1;
            } finally {
                entry.inflight = false;
                entry.loading = false;
                bump();
            }
        }));
    }

    /** @type {GhPanel.QueryStore} */
    const store = {
        query(key, fetcher, options) {
            const opts = options === undefined ? {} : options;
            const id = keyOf(key);
            let entry = entries.get(id);
            if (entry === undefined) {
                trim();
                entry = {
                    key: Array.isArray(key) ? key.slice() : [key],
                    id,
                    data: undefined,
                    loaded: false,
                    error: undefined,
                    loading: false,
                    version: 0,
                    revision: 0,
                    staleAt: 0,
                    inflight: false,
                    fetcher,
                    options: opts,
                };
                entries.set(id, entry);
            }
            entry.fetcher = fetcher;
            entry.options = opts;
            if (opts.enabled !== false && (!entry.loaded || Date.now() >= entry.staleAt)) {
                start(entry);
            }
            return entry;
        },
        invalidate(prefix) {
            let touched = false;
            for (const entry of entries.values()) {
                if (!matches(entry.key, prefix)) {
                    continue;
                }
                entry.staleAt = 0;
                entry.revision += 1;
                touched = true;
            }
            if (touched) {
                bump();
            }
        },
        setData(key, data) {
            const id = keyOf(key);
            let entry = entries.get(id);
            if (entry === undefined) {
                trim();
                entry = {
                    key: Array.isArray(key) ? key.slice() : [key],
                    id,
                    data: undefined,
                    loaded: false,
                    error: undefined,
                    loading: false,
                    version: 0,
                    revision: 0,
                    staleAt: 0,
                    inflight: false,
                    fetcher: async () => data,
                    options: {},
                };
                entries.set(id, entry);
            }
            entry.data = data;
            entry.loaded = true;
            entry.error = undefined;
            entry.staleAt = Date.now() + DEFAULT_STALE_MS;
            entry.revision += 1;
            entry.version += 1;
            bump();
        },
        get(key) {
            return entries.get(keyOf(key));
        },
        clear() {
            if (entries.size === 0) {
                return;
            }
            entries.clear();
            version += 1;
            signals.changed.Fire();
        },
        version() {
            return version;
        },
    };
    return store;
}

module.exports = { create };