// The branch, remote, tag and HEAD badges on a commit row, and the pull request of each branch:
// the History tab's ref decorations, ported from RefBadges in src/panel.tsx.

const ui = require("@opencode/ui");
const graphCell = require("./graphCell.js");

/** @typedef {{ kind: "local" | "remote" | "tag" | "head", name: string, current?: boolean, synced?: boolean, pr?: GhPanel.PullRequest }} Badge */

const { pullFor } = require("../../repo.js");

/**
 * The badges a commit shows, current branch first, with its pull request.
 * @param {GhPanel.Commit} commit
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {GhPanel.Pulls | undefined} pulls
 * @returns {Badge[]}
 */
function badges(commit, overview, pulls) {
    const refs = commit.refs;
    const head = refs.some((ref) => ref.kind === "head");
    /** @param {string} name */
    const short = (name) => name.slice(name.indexOf("/") + 1);
    const locals = refs.filter((ref) => ref.kind === "local").map((ref) => ref.name);
    const remotes = refs.filter((ref) => ref.kind === "remote").map((ref) => ref.name);
    const branch = overview === null || overview === undefined ? null : overview.branch;
    const fallback = overview === null || overview === undefined ? null : overview.defaultBranch;
    /** @type {Badge[]} */
    const headBadges = head && !branch ? [{ kind: "head", name: "HEAD" }] : [];
    const local = /** @type {Badge[]} */ (
        locals
            .map((name) => ({
                kind: "local",
                name,
                current: head && name === branch,
                synced: remotes.some((remote) => short(remote) === name),
                pr: pullFor(pulls, name, commit.hash, fallback),
            }))
            .sort((a, b) => Number(b.current) - Number(a.current))
    );
    const remote = /** @type {Badge[]} */ (
        remotes
            .filter((name) => !locals.includes(short(name)))
            .map((name) => ({ kind: "remote", name, pr: pullFor(pulls, short(name), commit.hash, fallback) }))
    );
    const tags = /** @type {Badge[]} */ (refs.filter((ref) => ref.kind === "tag").map((ref) => ({ kind: "tag", name: ref.name })));
    return [...headBadges, ...local, ...remote, ...tags];
}

/**
 * The badges of one commit row.
 * @param {GhPanel.App} app
 * @param {GhPanel.Commit} commit
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {GhPanel.Pulls | undefined} pulls
 * @param {number} color the row's lane color
 * @returns {any[]}
 */
function row(app, commit, overview, pulls, color) {
    const fallback = overview === null || overview === undefined || overview.remote === null ? undefined : `${overview.remote.owner}/${overview.remote.repo}`;
    return badges(commit, overview, pulls).map((badge, index) => pill(app, badge, color, `ghp-history-badge-${commit.hash.slice(0, 7)}-${index}`, fallback));
}

/**
 * @param {GhPanel.App} app
 * @param {Badge} badge
 * @param {number} color
 * @param {string} key
 * @param {string | undefined} fallbackRepo
 */
function pill(app, badge, color, key, fallbackRepo) {
    const lane = graphCell.laneColor(color);
    const ink = badge.kind === "head" ? "bg-base" : badge.current ? "text-on-accent" : badge.kind === "remote" || badge.kind === "tag" ? "text-muted" : "text-base";
    /** @type {Color | undefined} */
    const fill = badge.kind === "head" ? "text-strong" : badge.current ? lane : badge.kind === "tag" ? "surface-2" : undefined;
    /** @type {Color | undefined} */
    const border = badge.kind === "head" ? "text-strong" : badge.kind === "remote" || badge.kind === "tag" ? "border-base" : lane;
    const children = [];
    if (badge.current) {
        children.push(ui.icon("check", { size: 10, color: "text-on-accent" }));
    }
    children.push(ui.text(badge.name, { size: 11, lineHeight: 16, weight: badge.kind === "head" ? "bold" : badge.current ? "semibold" : "medium", color: ink, noWrap: true, truncate: true, minW: 0, shrink: true }));
    if (badge.synced) {
        children.push(ui.text("☁", { size: 10, lineHeight: 12, color: ink, help: app.t("history.synced") }));
    }
    if (badge.pr !== undefined) {
        children.push(prChip(app, badge.pr, key, fallbackRepo));
    }
    return ui.row(
        {
            key,
            role: "none",
            label: badge.name,
            help: badge.name,
            align: "center",
            gap: 3,
            px: 5,
            py: 1,
            radius: badge.kind === "tag" ? 3 : 9,
            border,
            borderWidth: 1,
            fill,
            maxW: 180,
            minW: 24,
            shrink: true,
        },
        children
    );
}

/**
 * The colored #number of a branch's pull request.
 * @param {GhPanel.App} app
 * @param {GhPanel.PullRequest} pull
 * @param {string} key
 * @param {string | undefined} fallbackRepo
 */
function prChip(app, pull, key, fallbackRepo) {
    const draft = pull.draft && pull.state === "OPEN";
    /** @type {Color} */
    const fill = draft ? "surface-4" : pull.state === "MERGED" ? "status-info" : pull.state === "CLOSED" ? "status-danger" : "status-success";
    /** @type {Color} */
    const ink = draft ? "text-weak" : "text-on-accent";
    const repo = repoOf(pull.url) ?? fallbackRepo;
    const chipKey = `ghp-history-pr-${key}`;
    return ui.box(
        {
            key: chipKey,
            role: "button",
            label: app.t("chip.pr", { number: pull.number }),
            help: `#${pull.number} ${pull.title}`,
            px: 4,
            radius: 6,
            fill,
            shrink: false,
            onPress: (event) => {
                // As in the Electron panel, the command key opens the pull request on GitHub.
                if (repo !== undefined && (event === undefined || event.mod !== true)) {
                    app.nav.openItem({ repo, number: pull.number, kind: "pr" });
                    return;
                }
                app.ctx.GetService("System").OpenExternal(pull.url);
            },
        },
        [ui.text(`#${pull.number}`, { size: 10, lineHeight: 14, weight: "semibold", color: ink, tabular: true })]
    );
}

/**
 * The repository of a github.com issue or pull request URL.
 * @param {string} href
 * @returns {string | undefined}
 */
function repoOf(href) {
    const match = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/\d+(?:[/?#]|$)/.exec(href);
    return match === null ? undefined : `${match[1]}/${match[2]}`;
}

module.exports = { pullFor, badges, row, repoOf };
