// The data the branch bar and pickers read: the repository's branches, the pull request of each
// and what the current branch has that no remote has yet. Cached in the shared query store under
// keys starting with "branches", so this feature's writes can drop them all at once.

/**
 * A branch as the server reports it (src/schemas.ts Branch).
 * @typedef {{
 *   name: string,
 *   remote: boolean,
 *   current: boolean,
 *   upstream: string | null,
 *   ahead: number,
 *   behind: number,
 *   gone: boolean,
 *   sha: string,
 *   date: number,
 *   subject: string,
 *   worktree?: string
 * }} Branch
 */

const LIST_MS = 30_000;
const PULLS_MS = 120_000;
const ITEM_MS = 60_000;

/**
 * The pull request of a branch: the open one, else a finished one only while the branch still
 * points at its head.
 * @param {GhPanel.Pulls | undefined} pulls
 * @param {string | null | undefined} branch
 * @param {string | null | undefined} [tip]
 * @param {string | null | undefined} [defaultBranch]
 * @returns {GhPanel.PullRequest | undefined}
 */
function pullFor(pulls, branch, tip, defaultBranch) {
    if (pulls === undefined || !branch) return undefined;
    const matching = pulls.items.filter((item) => item.head === branch && !item.cross);
    const open = matching.find((item) => item.state === "OPEN");
    if (open !== undefined) return open;
    if (branch === defaultBranch) return undefined;
    const done = matching[0];
    if (done === undefined || !tip || !done.sha) return done;
    return done.sha === tip ? done : undefined;
}

/** @param {{ name: string, remote: boolean }} branch */
function shortName(branch) {
    return branch.remote ? branch.name.slice(branch.name.indexOf("/") + 1) : branch.name;
}

/** @param {GhPanel.Overview | null | undefined} overview */
function repoOf(overview) {
    return overview === null || overview === undefined || overview.remote === null
        ? undefined
        : `${overview.remote.owner}/${overview.remote.repo}`;
}

/** @param {string} url */
function itemRefOf(url) {
    const match = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(url);
    return match === null ? undefined : { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

/** @param {string} folder */
function folderOf(folder) {
    return folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
}

/** @param {string} a @param {string} b */
function samePath(a, b) {
    const clean = (value) => value.replace(/[\\/]+$/, "").replaceAll("\\", "/");
    return clean(a) === clean(b);
}

/** The issue a branch was started for, named the way "Start working" names it. @param {string} branch */
function issueFromBranch(branch) {
    const name = branch.slice(branch.lastIndexOf("/") + 1);
    const match = /^(\d{1,7})(?:[-_]|$)/.exec(name) ?? /(?:^|[-_])(?:issues?|fix|gh)[-_]?(\d{1,7})(?:[-_]|$)/i.exec(name);
    const number = Number(match?.[1]);
    return number > 0 ? number : undefined;
}

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:([\w.-]+\/[\w.-]+)?#(\d{1,7})\b|https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d{1,7})\b)/gi;

/**
 * The issues a pull request body closes with GitHub's keywords ("Fixes #12", "closes owner/repo#3").
 * @param {string} body
 * @returns {{ repo: string | undefined, number: number }[]}
 */
function closingRefs(body) {
    return [...body.replace(/<!--[\s\S]*?-->/g, "").matchAll(CLOSING)].map((match) => ({
        repo: match[1] ?? match[3],
        number: Number(match[2] ?? match[4]),
    }));
}

/**
 * The queries shared by the bar, the picker and clean up.
 * @param {GhPanel.App} app
 * @param {string} [cwd] the folder asked for when the overview is not there yet
 */
function createData(app, cwd) {
    const overview = () => app.repo.overview();
    // A dialog reads one repository: the folder it opened for wins over a later route change.
    const fixed = cwd !== undefined && cwd !== "" ? cwd : undefined;
    const root = () => {
        if (fixed !== undefined) return fixed;
        const current = overview();
        return current !== null && current !== undefined && current.root !== "" ? current.root : app.repo.cwd();
    };
    const hasRemote = () => {
        const current = overview();
        return current !== null && current !== undefined && current.remote !== null;
    };

    function branchesEntry() {
        const dir = root();
        if (dir === "") return undefined;
        return app.store.query(
            ["branches", dir, "list"],
            (rank) => app.rpc.call("branches", { cwd: dir }, { rank }),
            { staleMs: LIST_MS }
        );
    }

    function branches() {
        const entry = branchesEntry();
        return entry === undefined ? undefined : entry.data;
    }

    function locals() {
        const all = branches();
        return all === undefined ? [] : all.filter((branch) => !branch.remote);
    }

    function names() {
        return locals().map((branch) => branch.name);
    }

    function branchPullsEntry() {
        if (!hasRemote()) return undefined;
        const list = names();
        if (list.length === 0) return undefined;
        return app.store.query(
            ["branches", root(), "branchPulls", list.join("\n")],
            (rank) => app.rpc.call("branchPulls", { cwd: root(), names: list, fresh: false }, { rank }),
            { staleMs: PULLS_MS }
        );
    }

    /** @param {string} name @param {string | null | undefined} [tip] */
    function prFor(name, tip) {
        return lookup()(name, tip);
    }

    /**
     * A pull request lookup by head branch, built once: the picker asks it for every branch, and
     * scanning the whole pull list per branch would be quadratic on a busy repository.
     * @returns {(name: string, tip?: string | null) => GhPanel.PullRequest | undefined}
     */
    function lookup() {
        /** @type {Map<string, GhPanel.PullRequest[]>} */
        const byHead = new Map();
        const add = (pulls) => {
            if (pulls === undefined) return;
            for (const item of pulls.items) {
                if (item.cross) continue;
                const list = byHead.get(item.head);
                if (list === undefined) byHead.set(item.head, [item]);
                else list.push(item);
            }
        };
        const entry = branchPullsEntry();
        add(entry === undefined ? undefined : entry.data);
        add(app.repo.pulls());
        const base = overview()?.defaultBranch;
        return (name, tip) => {
            const matching = byHead.get(name);
            if (matching === undefined) return undefined;
            const open = matching.find((item) => item.state === "OPEN");
            if (open !== undefined) return open;
            if (name === base) return undefined;
            const done = matching[0];
            if (done === undefined || !tip || !done.sha) return done;
            return done.sha === tip ? done : undefined;
        };
    }

    /** @param {Branch} branch */
    function prOf(branch) {
        return prFor(shortName(branch), branch.sha);
    }

    /** Pull requests are known for every branch, or cannot be: no GitHub remote, or the lookup failed. */
    function prsSettled() {
        if (!hasRemote() || names().length === 0) return true;
        const entry = branchPullsEntry();
        return entry !== undefined && (entry.loaded || entry.error !== undefined);
    }

    function mergedEntry() {
        const dir = root();
        if (dir === "") return undefined;
        return app.store.query(
            ["branches", dir, "merged"],
            (rank) => app.rpc.call("mergedBranches", { cwd: dir }, { rank }),
            { staleMs: LIST_MS }
        );
    }

    function outgoingEntry() {
        const dir = root();
        if (dir === "") return undefined;
        return app.store.query(
            ["branches", dir, "outgoing"],
            (rank) => app.rpc.call("outgoing", { cwd: dir }, { rank }),
            { staleMs: LIST_MS }
        );
    }

    /**
     * The full pull request or issue behind a reference: its checks, whether it can merge and what it closes.
     * @param {{ repo: string, number: number } | undefined} ref
     * @param {number} [staleMs]
     */
    function itemEntry(ref, staleMs) {
        if (ref === undefined) return undefined;
        return app.store.query(
            ["branches", "item", ref.repo, ref.number],
            (rank) => app.rpc.call("item", { repo: ref.repo, number: ref.number, fresh: false }, { rank }),
            { staleMs: staleMs === undefined ? ITEM_MS : staleMs }
        );
    }

    return {
        root,
        branches,
        branchesEntry,
        branchPullsEntry,
        names,
        prFor,
        lookup,
        prOf,
        prsSettled,
        mergedEntry,
        outgoingEntry,
        itemEntry,
        error() {
            const entry = branchesEntry();
            if (entry !== undefined && entry.error !== undefined) return entry.error;
            return app.repo.error();
        },
    };
}

module.exports = { pullFor, shortName, repoOf, itemRefOf, folderOf, samePath, issueFromBranch, closingRefs, createData };
