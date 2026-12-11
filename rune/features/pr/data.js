// Reading a pull request's changed files, reviews, draft reviews and workflow runs, and the
// helpers that turn GitHub patches into native diff documents and review-comment anchors.

const format = require("../../format.js");
const State = require("./state.js");

const FILES_MS = 120_000;
const REVIEWS_MS = 60_000;
const DRAFTS_MS = 30_000;
const RUNS_MS = 20_000;
const MAX_DOCS = 40;

/**
 * A changed file from `prFiles`.
 * @typedef {{ path: string, previous: string | null, status: string, additions: number, deletions: number, patch: string | null }} ChangedFile
 */

/**
 * A review thread and its comments.
 * @typedef {{ id: string, resolved: boolean, outdated: boolean, path: string, line: number | null, side: string, comments: { id: string, author: string, body: string, created: string, hunk: string }[] }} Thread
 */

/**
 * A submitted review.
 * @typedef {{ id: string, author: string, state: string, body: string, submitted: string | null }} Review
 */

/**
 * A pull request's reviews and inline threads.
 * @typedef {{ reviews: Review[], threads: Thread[], mine: boolean }} Reviews
 */

/**
 * One inline comment of a draft review.
 * @typedef {{ id: string, path: string, line: number, side: "LEFT" | "RIGHT", startLine: number | null, body: string, source: "agent" | "user", edited: boolean }} DraftComment
 */

/**
 * A review the panel edits and submits.
 * @typedef {{ sessionID: string, repo: string, number: number, sha: string, summary: string, event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES", note: string, source: "agent" | "user", comments: DraftComment[], createdAt: number, updatedAt: number }} DraftReview
 */

/** @param {GhPanel.Item} item @returns {string} */
function headOf(item) {
    return item.pr === null || item.pr === undefined ? "" : item.pr.sha;
}

/** @param {GhPanel.Item} item */
function itemKey(item) {
    return ["prFiles", item.repo, item.number, headOf(item)];
}

/**
 * The pull request's changed files at its head.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {GhPanel.QueryEntry<ChangedFile[]>}
 */
function files(app, item) {
    const head = headOf(item);
    const key = itemKey(item);
    return app.store.query(
        key,
        (rank) => app.rpc.call("prFiles", head === "" ? { repo: item.repo, number: item.number } : { repo: item.repo, number: item.number, head }, { rank }),
        { staleMs: FILES_MS, enabled: item.kind === "pr" && item.pr !== null }
    );
}

/**
 * The pull request's reviews and review threads. The same key the item tab reads, so folding or
 * switching sections never reads them twice.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {GhPanel.QueryEntry<Reviews>}
 */
function reviews(app, item) {
    return app.store.query(["item", item.repo, item.number, "reviews"], (rank) => app.rpc.call("reviews", { repo: item.repo, number: item.number }, { rank }), {
        staleMs: REVIEWS_MS,
        enabled: item.kind === "pr",
    });
}

/** @param {GhPanel.App} app @returns {string} */
function sessionId(app) {
    const routed = app.repo.sessionId();
    return routed === undefined ? "" : routed;
}

/**
 * The pull request's draft reviews: this session's first, then the newest of another session.
 * A server without the review methods keeps none.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {GhPanel.QueryEntry<DraftReview[]>}
 */
function drafts(app, item) {
    const id = sessionId(app);
    return app.store.query(
        ["reviewDrafts", item.repo, item.number, id],
        (rank) =>
            app.rpc.call("reviewDrafts", { repo: item.repo, number: item.number, sessionID: id === "" ? null : id }, { rank }).catch(() => []),
        { staleMs: DRAFTS_MS, enabled: item.kind === "pr" }
    );
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @returns {DraftReview | undefined} */
function draft(app, item) {
    const entry = drafts(app, item);
    return entry.data === undefined || entry.data === null ? undefined : entry.data[0];
}

/**
 * The workflow runs of the pull request's head branch.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {GhPanel.QueryEntry<GhPanel.Run[]>}
 */
function runs(app, item) {
    const head = item.pr === null || item.pr === undefined ? "" : item.pr.head;
    return app.store.query(
        ["prRuns", item.repo, head],
        (rank) => app.rpc.call("runs", { repo: item.repo, branch: head, fresh: false }, { rank }),
        { staleMs: RUNS_MS, enabled: item.kind === "pr" && item.pr !== null && !item.pr.cross && head !== "" }
    );
}

/** @type {WeakMap<GhPanel.App, StoreValue<Record<string, string[]>>>} */
const viewedValues = new WeakMap();

/** @param {GhPanel.App} app */
function viewedValue(app) {
    let value = viewedValues.get(app);
    if (value === undefined) {
        value = app.ctx.GetService("Store").Value("prViewed", {});
        value.Changed.Connect(() => State.bump(app));
        viewedValues.set(app, value);
    }
    return value;
}

/** The files marked viewed at this pull request's head. @param {GhPanel.App} app @param {GhPanel.Item} item @returns {Set<string>} */
function viewed(app, item) {
    const key = `${item.repo}#${item.number}@${headOf(item)}`;
    const stored = viewedValue(app).Get()[key];
    return new Set(Array.isArray(stored) ? stored : []);
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {string} path @param {boolean} value */
function setViewed(app, item, path, value) {
    const key = `${item.repo}#${item.number}@${headOf(item)}`;
    const store = viewedValue(app);
    const all = { ...store.Get() };
    const paths = new Set(Array.isArray(all[key]) ? all[key] : []);
    if (value) {
        paths.add(path);
    } else {
        paths.delete(path);
    }
    all[key] = [...paths];
    const keys = Object.keys(all);
    if (keys.length > 80) {
        for (const old of keys.slice(0, keys.length - 80)) {
            delete all[old];
        }
    }
    store.Set(all);
}

/** @param {string} status a `prFiles` status: added, removed, renamed, copied, modified, changed */
function statusLetter(status) {
    if (status === "added") {
        return "A";
    }
    if (status === "removed") {
        return "D";
    }
    if (status === "renamed") {
        return "R";
    }
    if (status === "copied") {
        return "C";
    }
    return "M";
}

/** @param {string} status */
function statusColor(status) {
    if (status === "added") {
        return "status-success";
    }
    if (status === "removed") {
        return "status-danger";
    }
    return "text-weak";
}

/** @param {string} path */
function fileName(path) {
    const slash = path.lastIndexOf("/");
    return slash === -1 ? path : path.slice(slash + 1);
}

/** @param {string} path */
function folderName(path) {
    const slash = path.lastIndexOf("/");
    return slash === -1 ? "" : path.slice(0, slash + 1);
}

/**
 * The lines a comment can go on, per side, from a GitHub patch (hunks only).
 * @param {string | null} patch
 * @returns {{ left: number[], right: number[] }}
 */
function anchorLines(patch) {
    const left = [];
    const right = [];
    if (patch === null || patch === undefined) {
        return { left, right };
    }
    let oldLine = 0;
    let newLine = 0;
    for (const line of patch.replace(/\r\n/g, "\n").split("\n")) {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        if (hunk !== null) {
            oldLine = Number(hunk[1]);
            newLine = Number(hunk[2]);
            continue;
        }
        if (line.startsWith("+")) {
            right.push(newLine);
            newLine += 1;
        } else if (line.startsWith("-")) {
            left.push(oldLine);
            oldLine += 1;
        } else if (line.startsWith(" ")) {
            left.push(oldLine);
            right.push(newLine);
            oldLine += 1;
            newLine += 1;
        }
    }
    return { left, right };
}

/**
 * Where a comment on `line` belongs: the new side unless only the old one has that line.
 * @param {string | null} patch
 * @param {number} line
 * @returns {"LEFT" | "RIGHT"}
 */
function sideOf(patch, line) {
    const lines = anchorLines(patch);
    return lines.right.includes(line) || !lines.left.includes(line) ? "RIGHT" : "LEFT";
}

/**
 * A line to start a comment on: the first added line, else the first line the diff anchors.
 * @param {string | null} patch
 * @returns {{ line: number, side: "LEFT" | "RIGHT" }}
 */
function firstAnchor(patch) {
    const lines = anchorLines(patch);
    const right = lines.right;
    return { line: right.length > 0 ? right[0] : lines.left.length > 0 ? lines.left[0] : 1, side: right.length > 0 ? "RIGHT" : "LEFT" };
}

/**
 * Whether a draft or review thread line still exists in the patch.
 * @param {string | null} patch
 * @param {{ line: number | null, side: string }} comment
 */
function anchored(patch, comment) {
    if (comment.line === null || comment.line === undefined) {
        return false;
    }
    const lines = anchorLines(patch);
    return (comment.side === "LEFT" ? lines.left : lines.right).includes(comment.line);
}

/**
 * The comments a newer head moved out of the diff.
 * @param {ChangedFile[]} files
 * @param {DraftComment[]} comments
 */
function moved(files, comments) {
    return comments.filter((comment) => {
        const file = files.find((item) => item.path === comment.path);
        return file === undefined || !anchored(file.patch, comment);
    });
}

/**
 * A file's changes as a unified patch, with the `---`/`+++` paths `Diff.FromPatch` reads.
 * @param {ChangedFile[]} files
 */
function patchText(files) {
    const parts = [];
    for (const file of files) {
        if (file.patch === null || file.patch === undefined || file.patch.trim() === "") {
            continue;
        }
        const old = file.status === "added" ? "/dev/null" : `a/${file.previous === null || file.previous === undefined ? file.path : file.previous}`;
        const next = file.status === "removed" ? "/dev/null" : `b/${file.path}`;
        parts.push(["--- " + old, "+++ " + next, file.patch.replace(/\r\n/g, "\n").replace(/\n$/, "")].join("\n"));
    }
    return parts.join("\n");
}

/**
 * The native diff document for one changed file. A document belongs to one `ui.diffView` at a
 * time, so each open file gets its own; `MAX_DOCS` keeps them within the host's budget.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {ChangedFile} file
 * @returns {{ doc: DiffDocument | null, error: string | null }}
 */
function diffDocument(app, item, file) {
    const state = State.of(app);
    const key = `${item.repo}#${item.number}@${headOf(item)}:${file.path}`;
    const found = state.diffs.get(key);
    if (found !== undefined) {
        return found;
    }
    let doc = null;
    let error = null;
    const patch = patchText([file]);
    if (patch.trim() !== "") {
        try {
            doc = app.ctx.GetService("Diff").FromPatch(patch);
        } catch (failure) {
            error = format.message(failure);
        }
    }
    const entry = { doc, error };
    state.diffs.set(key, entry);
    if (doc !== null) {
        // The host registers a new custom diff after the turn that made it; one redraw afterwards
        // is what first paints the view that asked for it.
        task.defer(() =>
            task.spawn(async () => {
                await task.wait(0.1);
                if (state.diffs.get(key) === entry) {
                    State.bump(app);
                }
            })
        );
    }
    while (state.diffs.size > MAX_DOCS) {
        const oldest = state.diffs.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        const old = state.diffs.get(oldest);
        if (old !== undefined && old.doc !== null) {
            old.doc.Close();
        }
        state.diffs.delete(oldest);
    }
    return entry;
}

/** Rows the unified diff draws: a file header, the gaps and every line of the hunks, wrapped. @param {string | null} patch */
function diffRows(patch) {
    if (patch === null || patch === undefined) {
        return 0;
    }
    let rows = 1;
    let inHunk = false;
    for (const line of patch.split("\n")) {
        if (line.startsWith("@@")) {
            rows += 2;
            inHunk = true;
        } else if (inHunk) {
            rows += Math.max(1, Math.ceil(line.length / 76));
        }
    }
    return rows;
}

/** A height that shows a file's diff without an inner scroll when it is short. @param {string | null} patch */
function diffHeight(patch) {
    return Math.min(620, Math.max(96, 16 + diffRows(patch) * 19));
}

/**
 * What the agent reads about a pull request: the description, unresolved threads, reviews,
 * changed files and comments, as the Electron panel quotes it.
 * @param {GhPanel.Item} item
 * @param {{ reviews?: Reviews, files?: ChangedFile[] }} [extra]
 * @returns {{ label: string, subject: string, text: string }}
 */
function context(item, extra) {
    const more = extra === undefined ? {} : extra;
    const pr = item.pr;
    const kind = item.kind === "pr" ? "pull request" : "issue";
    const head = [
        `# ${item.kind === "pr" ? "Pull request" : "Issue"} ${item.repo}#${item.number}: ${item.title}`,
        "",
        `- State: ${item.draft && item.state === "OPEN" ? "draft" : item.state.toLowerCase()}`,
        `- Author: @${item.author}`,
        `- URL: ${item.url}`,
    ];
    if (item.labels.length > 0) {
        head.push(`- Labels: ${item.labels.map((label) => label.name).join(", ")}`);
    }
    if (item.assignees.length > 0) {
        head.push(`- Assignees: ${item.assignees.map((login) => `@${login}`).join(", ")}`);
    }
    if (item.milestone !== null) {
        head.push(`- Milestone: ${item.milestone}`);
    }
    if (pr !== null) {
        head.push(`- Branch: ${pr.head} → ${pr.base}${pr.cross ? " (from a fork)" : ""}`);
        head.push(`- Size: +${pr.additions} −${pr.deletions} in ${pr.files} files`);
        if (pr.review !== null) {
            head.push(`- Review decision: ${pr.review.toLowerCase().replace(/_/g, " ")}`);
        }
        if (pr.checks.length > 0) {
            head.push(`- Checks: ${checksLine(pr.checks)}`);
        }
    }
    const description = ["", "## Description", "", clip(item.body.trim(), 8000) || "_No description._"];
    const threads = (more.reviews === undefined ? [] : more.reviews.threads).filter((thread) => !thread.resolved);
    const reviewLines =
        threads.length === 0 ? [] : ["", `## Unresolved review threads (${threads.length})`, ...threads.flatMap((thread) => ["", ...threadLines(thread)])];
    const reviews = (more.reviews === undefined ? [] : more.reviews.reviews).filter(
        (entry) => entry.state === "APPROVED" || entry.state === "CHANGES_REQUESTED" || entry.body.trim() !== ""
    );
    const verdicts =
        reviews.length === 0
            ? []
            : [
                  "",
                  "## Reviews",
                  ...reviews.map(
                      (entry) => `- @${entry.author}: ${entry.state.toLowerCase().replace(/_/g, " ")}${entry.body.trim() === "" ? "" : ` — ${oneLine(entry.body)}`}`
                  ),
              ];
    const list = more.files === undefined ? [] : more.files;
    const files =
        list.length === 0
            ? []
            : [
                  "",
                  "## Changed files",
                  ...list.slice(0, 300).map((file) => `- ${file.status} ${file.path} (+${file.additions} −${file.deletions})`),
                  ...(list.length > 300 ? [`- _${list.length - 300} more files omitted._`] : []),
              ];
    const comments = item.comments.map((comment) => ["", `### @${comment.author} (${comment.created.slice(0, 10)})`, "", clip(comment.body.trim(), 8000)].join("\n"));
    const fixed = [...head, ...description, ...verdicts, ...reviewLines, ...files].join("\n");
    const kept = [];
    let size = fixed.length;
    for (const comment of [...comments].reverse()) {
        if (size + comment.length > 24_000) {
            break;
        }
        kept.unshift(comment);
        size += comment.length;
    }
    const dropped = comments.length - kept.length;
    const conversation =
        comments.length === 0
            ? []
            : ["", `## Comments (${comments.length})`, ...(dropped > 0 ? ["", `_${dropped} older comments omitted._`] : []), ...kept];
    return {
        label: `#${item.number}`,
        subject: `the GitHub ${kind} ${item.repo}#${item.number} (${item.url})`,
        text: clip([fixed, ...conversation].join("\n"), 24_000),
    };
}

/**
 * What the agent reads about one review thread.
 * @param {GhPanel.Item} item
 * @param {Thread} thread
 */
function threadContext(item, thread) {
    const short = thread.path.split("/").pop();
    return {
        label: `${short === undefined ? thread.path : short}${thread.line === null ? "" : `:${thread.line}`}`,
        subject: `a review thread on ${item.repo}#${item.number} (${item.url}), file ${thread.path}${thread.line === null ? "" : ` line ${thread.line}`}`,
        text: clip(threadLines(thread).join("\n"), 24_000),
    };
}

/** @param {Thread} thread */
function threadLines(thread) {
    const first = thread.comments[0];
    const hunk = first === undefined ? "" : first.hunk.split("\n").slice(-6).join("\n");
    return [
        `### ${thread.path}${thread.line === null ? "" : `:${thread.line}`}${thread.outdated ? " (outdated)" : ""}`,
        "",
        "```diff",
        hunk,
        "```",
        ...thread.comments.flatMap((comment) => ["", `@${comment.author}: ${comment.body.trim()}`]),
    ];
}

/** @param {GhPanel.Check[]} checks */
function checksLine(checks) {
    const count = (state) => checks.filter((check) => check.state === state).length;
    const failed = checks.filter((check) => check.state === "failure").map((check) => check.name);
    return [
        failed.length > 0 ? `failing: ${failed.join(", ")}` : "",
        count("pending") > 0 ? `${count("pending")} running` : "",
        `${count("success")} passed`,
    ]
        .filter((part) => part !== "")
        .join("; ");
}

/** @param {string} text */
function oneLine(text) {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

/** @param {string} text @param {number} [limit] */
function clip(text, limit) {
    const size = limit === undefined ? 24_000 : limit;
    return text.length > size ? `${text.slice(0, size)}\n… (${text.length - size} more characters omitted)` : text;
}

/**
 * The run a GitHub Actions URL points at.
 * @param {string | null} url
 * @returns {{ repo: string, id: number } | undefined}
 */
function parseRunUrl(url) {
    if (url === null) {
        return undefined;
    }
    const match = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/actions\/runs\/(\d+)/.exec(url);
    return match === null ? undefined : { repo: `${match[1]}/${match[2]}`, id: Number(match[3]) };
}

module.exports = {
    headOf,
    files,
    reviews,
    drafts,
    draft,
    sessionId,
    runs,
    viewed,
    setViewed,
    statusLetter,
    statusColor,
    fileName,
    folderName,
    sideOf,
    firstAnchor,
    anchored,
    moved,
    diffDocument,
    diffHeight,
    context,
    threadContext,
    parseRunUrl,
};
