// What the composer quotes and a new session's first prompt carries: an issue or pull request
// with its conversation, review state and changed files, as Markdown for the agent (src/context.ts).

const LIMIT = 24_000;
const DESCRIPTION = 8_000;
const FILES = 300;

/**
 * @typedef {{ label: string, subject: string, text: string }} Context
 * @typedef {{ author: string, state: string, body: string }} Review
 * @typedef {{ path: string, line: number | null, resolved: boolean, outdated: boolean, comments: { author: string, body: string, hunk?: string | null }[] }} Thread
 * @typedef {{ reviews?: { reviews: Review[], threads: Thread[] }, files?: { status: string, path: string, additions: number, deletions: number }[] }} Extra
 */

/** An issue or pull request with its conversation, review state and changed files, as Markdown for the agent. @param {GhPanel.Item} item @param {Extra} [extra] @returns {Context} */
function itemContext(item, extra) {
    const more = extra === undefined ? {} : extra;
    const kind = item.kind === "pr" ? "pull request" : "issue";
    const pr = item.pr;
    const head = [
        `# ${item.kind === "pr" ? "Pull request" : "Issue"} ${item.repo}#${item.number}: ${item.title}`,
        "",
        `- State: ${item.draft && item.state === "OPEN" ? "draft" : item.state.toLowerCase()}`,
        `- Author: @${item.author}`,
        `- URL: ${item.url}`,
        ...(item.labels.length > 0 ? [`- Labels: ${item.labels.map((label) => label.name).join(", ")}`] : []),
        ...(item.assignees.length > 0 ? [`- Assignees: ${item.assignees.map((login) => `@${login}`).join(", ")}`] : []),
        ...(item.milestone !== null ? [`- Milestone: ${item.milestone}`] : []),
        ...(pr === null
            ? []
            : [
                  `- Branch: ${pr.head} → ${pr.base}${pr.cross ? " (from a fork)" : ""}`,
                  `- Size: +${pr.additions} −${pr.deletions} in ${pr.files} files`,
                  ...(pr.review !== null ? [`- Review decision: ${pr.review.toLowerCase().replace(/_/g, " ")}`] : []),
                  ...(pr.checks.length > 0 ? [`- Checks: ${checks(pr.checks)}`] : []),
              ]),
    ];
    const description = ["", "## Description", "", clip(item.body.trim(), DESCRIPTION) || "_No description._"];
    const threads = (more.reviews?.threads ?? []).filter((thread) => !thread.resolved);
    const review = threads.length > 0 ? ["", `## Unresolved review threads (${threads.length})`, ...threads.flatMap((thread) => ["", ...threadLines(thread)])] : [];
    const reviews = (more.reviews?.reviews ?? []).filter((entry) => entry.state === "APPROVED" || entry.state === "CHANGES_REQUESTED" || entry.body.trim() !== "");
    const verdicts = reviews.length > 0 ? ["", "## Reviews", ...reviews.map((entry) => `- @${entry.author}: ${entry.state.toLowerCase().replace(/_/g, " ")}${entry.body.trim() ? ` — ${oneLine(entry.body)}` : ""}`)] : [];
    const files =
        more.files !== undefined && more.files.length > 0
            ? [
                  "",
                  "## Changed files",
                  ...more.files.slice(0, FILES).map((file) => `- ${file.status} ${file.path} (+${file.additions} −${file.deletions})`),
                  ...(more.files.length > FILES ? [`- _${more.files.length - FILES} more files omitted._`] : []),
              ]
            : [];
    // The newest comments matter most; older ones go first when the text is too long.
    const comments = item.comments.map((comment) => ["", `### @${comment.author} (${comment.created.slice(0, 10)})`, "", clip(comment.body.trim(), DESCRIPTION)].join("\n"));
    const fixed = [...head, ...description, ...verdicts, ...review, ...files].join("\n");
    const kept = [];
    let size = fixed.length;
    for (const comment of [...comments].reverse()) {
        if (size + comment.length > LIMIT) break;
        kept.unshift(comment);
        size += comment.length;
    }
    const dropped = comments.length - kept.length;
    const conversation = comments.length > 0 ? ["", `## Comments (${comments.length})`, ...(dropped > 0 ? ["", `_${dropped} older comments omitted._`] : []), ...kept] : [];
    return {
        label: `#${item.number}`,
        subject: `the GitHub ${kind} ${item.repo}#${item.number} (${item.url})`,
        text: clip([fixed, ...conversation].join("\n")),
    };
}

/** @param {Thread} thread */
function threadLines(thread) {
    const hunk = (thread.comments[0]?.hunk ?? "").split("\n").slice(-6).join("\n");
    return [
        `### ${thread.path}${thread.line !== null ? `:${thread.line}` : ""}${thread.outdated ? " (outdated)" : ""}`,
        "",
        "```diff",
        hunk,
        "```",
        ...thread.comments.flatMap((comment) => ["", `@${comment.author}: ${comment.body.trim()}`]),
    ];
}

/** @param {{ name: string, state: string }[]} list */
function checks(list) {
    const failed = list.filter((check) => check.state === "failure").map((check) => check.name);
    const pending = list.filter((check) => check.state === "pending").length;
    const passed = list.filter((check) => check.state === "success").length;
    return [failed.length > 0 ? `failing: ${failed.join(", ")}` : "", pending > 0 ? `${pending} running` : "", `${passed} passed`].filter(Boolean).join("; ");
}

/** @param {string} text */
function oneLine(text) {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

/** Text cut to a size, saying how much was left out. @param {string} text @param {number} [limit] */
function clip(text, limit) {
    const size = limit === undefined ? LIMIT : limit;
    return text.length > size ? `${text.slice(0, size)}\n… (${text.length - size} more characters omitted)` : text;
}

module.exports = { itemContext };
