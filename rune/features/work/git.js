// Pure helpers of the work dialogs: repository and branch names, the issue a branch belongs to,
// the pull request a branch stands for, and the "Fixes #N" line GitHub closes an issue with.

/** The repository of an overview, "owner/name". @param {GhPanel.Overview | null | undefined} overview */
function repoOf(overview) {
    return overview !== null && overview !== undefined && overview.remote !== null
        ? `${overview.remote.owner}/${overview.remote.repo}`
        : undefined;
}

/** The last part of a folder's path, as a worktree is named. @param {string} path */
function folderOf(path) {
    return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** A session title on one line of at most 80 characters. @param {string} text */
function sessionTitle(text) {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** A branch name for an issue, like `123-fix-the-thing`: its number and the first six words of its title. @param {number} number @param {string} title */
function issueBranchName(number, title) {
    const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .split("-")
        .slice(0, 6)
        .join("-");
    return slug ? `${number}-${slug}` : String(number);
}

/** The issue a branch is named after: `123-fix-x`, `feat/123-x`, `issue-123`, `fix-123`, `fix/123`, `gh-123`. @param {string} branch @returns {number | undefined} */
function issueFromBranch(branch) {
    const name = branch.slice(branch.lastIndexOf("/") + 1);
    const match = /^(\d{1,7})(?:[-_]|$)/.exec(name) ?? /(?:^|[-_])(?:issues?|fix|gh)[-_]?(\d{1,7})(?:[-_]|$)/i.exec(name);
    const number = Number(match?.[1]);
    return number > 0 ? number : undefined;
}

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:([\w.-]+\/[\w.-]+)?#(\d{1,7})\b|https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d{1,7})\b)/gi;

/** The issues a pull request body closes with GitHub's keywords, outside HTML comments. @param {string} body */
function closingRefs(body) {
    return [...body.replace(/<!--[\s\S]*?-->/g, "").matchAll(CLOSING)].map((match) => ({
        repo: match[1] ?? match[3],
        number: Number(match[2] ?? match[4]),
    }));
}

const PLACEHOLDER = /\b((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s*)#(?![\w#])/i;

/**
 * A pull request body that closes the issue: as it is when it already does; else a template's empty
 * "Closes #" line takes the number, or "Fixes #N" goes at the end.
 * @param {string} body @param {number} number
 */
function withClosing(body, number) {
    if (closingRefs(body).some((ref) => !ref.repo && ref.number === number)) return body;
    // Odd parts are HTML comments, where a template explains itself.
    const parts = body.split(/(<!--[\s\S]*?-->)/);
    const at = parts.findIndex((part, index) => index % 2 === 0 && PLACEHOLDER.test(part));
    if (at !== -1) return parts.map((part, index) => (index === at ? part.replace(PLACEHOLDER, `$1#${number}`) : part)).join("");
    const trimmed = body.trimEnd();
    return trimmed ? `${trimmed}\n\nFixes #${number}` : `Fixes #${number}`;
}

/**
 * The pull request a branch stands for: its open one, else its last merged or closed one while the
 * branch still points at that pull request's head. The default branch never shows one.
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
    if (open) return open;
    if (branch === defaultBranch) return undefined;
    const done = matching[0];
    if (!done || !tip || !done.sha) return done;
    return done.sha === tip ? done : undefined;
}

/** The issue a branch was started for: the link "Start working" stored, else the number in its name. @param {GhPanel.App} app @param {string} repo @param {string} branch @returns {number | undefined} */
function linkedIssue(app, repo, branch) {
    const links = app.prefs.get().issueBranches;
    const stored = links === undefined ? undefined : links[`${repo}:${branch}`];
    return stored ?? issueFromBranch(branch);
}

/** Stores, or forgets, the issue a branch was started for. @param {GhPanel.App} app @param {string} repo @param {string} branch @param {number | undefined} number */
function linkIssue(app, repo, branch, number) {
    app.prefs.update((draft) => {
        const links = { ...(draft.issueBranches ?? {}) };
        delete links[`${repo}:${branch}`];
        if (number !== undefined) links[`${repo}:${branch}`] = number;
        // The oldest links go first; a branch from long ago is rarely worked on again.
        draft.issueBranches = Object.fromEntries(Object.entries(links).slice(-300));
    });
}

module.exports = { repoOf, folderOf, sessionTitle, issueBranchName, withClosing, pullFor, linkedIssue, linkIssue };
