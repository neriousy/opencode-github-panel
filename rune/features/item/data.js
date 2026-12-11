// Reading and writing one issue or pull request: the queries behind its tab and its linked work,
// the optimistic state a close or reopen leaves, and the text "Add to chat" quotes.

const ITEM_MS = 60_000;

/** @param {string} repo @param {number} number */
function itemKey(repo, number) {
    return ["item", repo, number];
}

/**
 * The item's tab reads it here; the lists prefetch the same key while their rows load.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} number
 */
function item(app, repo, number) {
    return app.store.query(itemKey(repo, number), (rank) => app.rpc.call("item", { repo, number, fresh: rank === 2 }, { rank }), {
        staleMs: ITEM_MS,
    });
}

/**
 * A pull request's reviews and review threads; disabled for issues.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} number
 * @param {boolean} enabled
 */
function reviews(app, repo, number, enabled) {
    return app.store.query(
        ["item", repo, number, "reviews"],
        (rank) => app.rpc.call("reviews", { repo, number }, { rank }),
        { staleMs: ITEM_MS, enabled }
    );
}

/**
 * The repository's labels, people and milestones, read only when an edit menu asks for them.
 * @param {GhPanel.App} app
 * @param {string} repo
 */
async function meta(app, repo) {
    const entry = app.store.get(["meta", repo]);
    if (entry !== undefined && entry.data !== undefined) {
        return entry.data;
    }
    try {
        const data = await app.rpc.call("repoMeta", { repo }, { rank: 1 });
        app.store.setData(["meta", repo], data);
        return data;
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), require("../../format.js").message(error));
        return null;
    }
}

/**
 * The repository's local branches, for the work started on an issue.
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {boolean} enabled
 */
function branches(app, cwd, enabled) {
    return app.store.query(["item", "branches", cwd], (rank) => app.rpc.call("branches", { cwd }, { rank }), { staleMs: 10_000, enabled });
}

/**
 * The pull requests whose head is one of these branches.
 * @param {GhPanel.App} app
 * @param {string} cwd
 * @param {string[]} names
 * @param {boolean} enabled
 */
function branchPulls(app, cwd, names, enabled) {
    return app.store.query(
        ["item", "branchPulls", cwd, names.join("\n")],
        (rank) => app.rpc.call("branchPulls", { cwd, names, fresh: false }, { rank }),
        { staleMs: 120_000, enabled: enabled && names.length > 0 }
    );
}

/** Marks the item and everything read beside it stale. @param {GhPanel.App} app @param {string} repo @param {number} number */
function refresh(app, repo, number) {
    app.store.invalidate(["item", repo, number]);
}

/**
 * Shows a state before GitHub's answer catches up.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} number
 * @param {Partial<GhPanel.Item>} patch
 */
function patch(app, repo, number, patch) {
    const entry = app.store.get(itemKey(repo, number));
    if (entry === undefined || entry.data === undefined || entry.data === null) {
        return;
    }
    const merged = { ...entry.data, ...patch };
    if (merged.state !== "CLOSED" || merged.kind !== "issue") {
        delete merged.reason;
    }
    app.store.setData(itemKey(repo, number), merged);
}

/** Shows another window's, the agent's or the server part's item changes at once. @param {GhPanel.App} app */
function watch(app) {
    app.rpc.on("item", (event) => {
        if (event === null || typeof event !== "object" || typeof event.repo !== "string" || typeof event.number !== "number") {
            return;
        }
        if (event.state !== undefined) {
            patch(app, event.repo, event.number, event.state === "CLOSED" ? { state: event.state, reason: event.reason } : { state: event.state });
        }
        refresh(app, event.repo, event.number);
    });
}

/** Whether GitHub lets the signed-in user do this. Unknown counts as yes: GitHub then refuses. */
function allowed(item, what) {
    return item === null || item === undefined || item.can === undefined || item.can[what] !== false;
}

/** "owner/repo" of the routed repository's remote, when it has one. */
function local(app, repo) {
    const overview = app.repo.overview();
    if (overview === null || overview === undefined || overview.remote === null) {
        return false;
    }
    return `${overview.remote.owner}/${overview.remote.repo}`.toLowerCase() === repo.toLowerCase();
}

/** The issue a branch was started for: the link "Start working" stored, else the number in its name. */
function linkedIssue(app, repo, branch) {
    const links = app.prefs.get().issueBranches;
    const stored = links === undefined || links === null ? undefined : links[`${repo}:${branch}`];
    return stored === undefined ? issueFromBranch(branch) : stored;
}

/** The issue a branch is named after: `123-fix-x`, `feat/123-x`, `issue-123`, `fix-123`, `fix/123`, `gh-123`. */
function issueFromBranch(branch) {
    const name = branch.slice(branch.lastIndexOf("/") + 1);
    const match = /^(\d{1,7})(?:[-_]|$)/.exec(name) ?? /(?:^|[-_])(?:issues?|fix|gh)[-_]?(\d{1,7})(?:[-_]|$)/i.exec(name);
    const number = Number(match === null ? undefined : match[1]);
    return number > 0 ? number : undefined;
}

/** The item a github.com link points at. */
function parseItemUrl(href) {
    const match = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)(?:[/?#]|$)/.exec(href);
    if (match === null) {
        return undefined;
    }
    return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

/** The pull request a branch belongs to: an open one first, else the most recent. */
function pullFor(pulls, branch) {
    if (pulls === undefined || pulls === null || branch === null || branch === undefined) {
        return undefined;
    }
    const matching = pulls.items.filter((item) => item.head === branch && !item.cross);
    return matching.find((item) => item.state === "OPEN") ?? matching[0];
}

/** What the agent reads about an item, as the Electron panel quotes it. */
function itemContext(item) {
    const kind = item.kind === "pr" ? "pull request" : "issue";
    const pr = item.pr;
    const lines = [
        `# ${item.kind === "pr" ? "Pull request" : "Issue"} ${item.repo}#${item.number}: ${item.title}`,
        "",
        `- State: ${item.draft && item.state === "OPEN" ? "draft" : item.state.toLowerCase()}`,
        `- Author: @${item.author}`,
        `- URL: ${item.url}`,
    ];
    if (item.labels.length > 0) {
        lines.push(`- Labels: ${item.labels.map((label) => label.name).join(", ")}`);
    }
    if (item.assignees.length > 0) {
        lines.push(`- Assignees: ${item.assignees.map((login) => `@${login}`).join(", ")}`);
    }
    if (item.milestone !== null) {
        lines.push(`- Milestone: ${item.milestone}`);
    }
    if (pr !== null) {
        lines.push(`- Branch: ${pr.head} → ${pr.base}${pr.cross ? " (from a fork)" : ""}`);
        lines.push(`- Size: +${pr.additions} −${pr.deletions} in ${pr.files} files`);
        if (pr.review !== null) {
            lines.push(`- Review decision: ${pr.review.toLowerCase().replace(/_/g, " ")}`);
        }
        if (pr.checks.length > 0) {
            lines.push(`- Checks: ${checksSummary(pr.checks)}`);
        }
    }
    lines.push("", "## Description", "", clip(item.body.trim(), 6000) || "_No description._");
    // The newest comments matter most; older ones go first when the text is too long.
    const comments = [];
    let size = lines.join("\n").length;
    for (const comment of [...item.comments].reverse()) {
        const piece = ["", `### @${comment.author} (${comment.created.slice(0, 10)})`, "", clip(comment.body.trim(), 4000)].join("\n");
        if (size + piece.length > 12_000) {
            break;
        }
        comments.unshift(piece);
        size += piece.length;
    }
    if (comments.length > 0) {
        lines.push("", `## Comments (${item.comments.length})`, ...comments);
    }
    return { label: `#${item.number}`, subject: `the GitHub ${kind} ${item.repo}#${item.number} (${item.url})`, text: clip(lines.join("\n"), 16_000) };
}

/** One line about a check list, for the agent's context. */
function checksSummary(checks) {
    const count = (state) => checks.filter((check) => check.state === state).length;
    const parts = [];
    if (count("success") > 0) parts.push(`${count("success")} passed`);
    if (count("failure") > 0) parts.push(`${count("failure")} failed`);
    if (count("pending") > 0) parts.push(`${count("pending")} running`);
    if (count("skipped") > 0) parts.push(`${count("skipped")} skipped`);
    return parts.join(", ");
}

function clip(text, limit) {
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

module.exports = { item, reviews, meta, branches, branchPulls, refresh, patch, watch, allowed, local, linkedIssue, issueFromBranch, parseItemUrl, pullFor, itemContext };
