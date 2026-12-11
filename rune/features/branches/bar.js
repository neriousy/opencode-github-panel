// The branch bar shared by Changes and History: switching, syncing, an operation in progress and
// the current branch's pull request; its strip names the next step or offers to create one.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Picker = require("./picker.js");
const Work = require("../work.js");

const LABEL = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true });
const TRACK = Object.freeze({ size: 11, lineHeight: 16, tabular: true, color: "text-muted", noWrap: true });

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 */
function render(app, view, state, actions) {
    const overview = app.repo.overview();
    if (overview === null || overview === undefined) return null;
    return view.Memo("ghp-branchbar", version(app, state), () => {
        const data = Data.createData(app);
        return bar(app, view, state, actions, data, overview);
    });
}

/** @param {GhPanel.App} app @param {*} state */
function version(app, state) {
    return `${app.signals.changed.Version()}:${state.version.Version()}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Overview} overview
 */
function bar(app, view, state, actions, data, overview) {
    const { t } = app;
    const cwd = overview.root;
    const note = upstreamNote(app, overview);
    const row = [
        branchButton(app, state, overview),
    ];
    if (note !== undefined) row.push(ui.text(note, LABEL, { key: "ghp-branch-upstream", maxW: 150, shrink: true }));
    row.push(ui.spacer());
    if (overview.branch !== null && overview.upstream === null) {
        row.push(
            ui.button({
                key: "ghp-branch-publish",
                text: t("branches.action.publish"),
                size: "small",
                variant: "ghost",
                icon: "github-panel:branches-push",
                loading: state.busy === "push",
                disabled: state.busy !== undefined,
                onPress: () => state.run("push", () => actions.push(cwd, false, overview.branch)),
            })
        );
    } else {
        row.push(
            countButton(app, state, "ghp-branch-pull", "download", t("branches.action.pull"), overview.behind, overview.upstream !== null, "pull", () =>
                state.run("pull", () => actions.pull(cwd))
            )
        );
        row.push(
            countButton(app, state, "ghp-branch-push", "github-panel:branches-push", t("branches.action.push"), overview.ahead, overview.upstream !== null, "push", () =>
                state.run("push", () => actions.push(cwd, false, overview.branch))
            )
        );
    }
    row.push(fetchButton(app, state, () => state.run("fetch", () => actions.fetchAll(cwd))));
    row.push(moreButton(app, view, state, actions, overview));

    const children = [ui.row({ key: "ghp-branchbar-row", w: "full", gap: 2, align: "center", px: 6, pt: 4, pb: 4 }, row)];
    if (overview.operation !== null) children.push(operationBanner(app, state, actions, cwd, overview.operation));
    const strip = stripNode(app, view, state, actions, data, overview);
    if (strip !== null) children.push(strip);
    children.push(ui.divider({ key: "ghp-branchbar-rule", color: "border-weak" }));
    return ui.col({ key: "ghp-branchbar", w: "full" }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {GhPanel.Overview} overview
 */
function branchButton(app, state, overview) {
    const { t } = app;
    const name =
        overview.branch === null
            ? `${t("repo.detached")} ${overview.head === null ? "" : overview.head.slice(0, 7)}`.trim()
            : overview.branch;
    const help = [t("branches.action.switchBranch"), overview.upstream].filter((part) => part !== null && part !== "").join(" · ");
    return ui.row(
        {
            key: "ghp-branch-button",
            role: "button",
            label: t("branches.action.switchBranch"),
            help,
            gap: 6,
            align: "center",
            px: 6,
            py: 4,
            radius: 6,
            hover: "surface-hover",
            shrink: true,
            minW: 0,
            maxW: 280,
            onPress: () => Picker.open(app, state, overview.root),
        },
        [
            ui.icon("github-panel:branches-branch", { size: 14, color: "icon-weak" }),
            ui.text(name, { size: 13, weight: "medium", lineHeight: 18, noWrap: true, truncate: true, shrink: true, minW: 0 }),
            ui.icon("chevron-down", { size: 12, color: "icon-weaker" }),
        ]
    );
}

/** A ghost button carrying an icon and a count, the count highlighted while it is not zero. */
function countButton(app, state, key, icon, label, count, enabled, busyId, onPress) {
    const blocked = state.busy !== undefined || !enabled;
    const busy = state.busy === busyId;
    return ui.row(
        {
            key,
            role: "button",
            label: `${label} (${count})`,
            help: label,
            gap: 4,
            align: "center",
            px: 6,
            py: 4,
            radius: 6,
            hover: blocked ? undefined : "surface-hover",
            press: blocked ? undefined : "surface-press",
            opacity: enabled ? undefined : 0.5,
            onPress: blocked || busy ? undefined : onPress,
        },
        [
            busy ? ui.loader({ size: 14 }) : ui.icon(icon, { size: 14, color: "icon-weak" }),
            ui.text(String(count), {
                size: 12,
                lineHeight: 18,
                tabular: true,
                noWrap: true,
                color: count > 0 ? "text-base" : "text-faint",
                weight: count > 0 ? "semibold" : "regular",
            }),
        ]
    );
}

function fetchButton(app, state, onPress) {
    const busy = state.busy === "fetch";
    const blocked = state.busy !== undefined;
    return ui.row(
        {
            key: "ghp-branch-fetch",
            role: "button",
            label: app.t("action.fetch"),
            help: app.t("action.fetch"),
            w: 26,
            h: 26,
            center: true,
            radius: 6,
            opacity: blocked ? 0.5 : undefined,
            hover: blocked ? undefined : "surface-hover",
            press: blocked ? undefined : "surface-press",
            onPress: busy || blocked ? undefined : onPress,
        },
        [busy ? ui.loader({ size: 14 }) : ui.icon("outline-rotate-clockwise", { size: 14, color: "icon-weak" })]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 * @param {GhPanel.Overview} overview
 */
function moreButton(app, view, state, actions, overview) {
    const { ctx, t } = app;
    return ui.iconButton({
        key: "ghp-branch-more",
        icon: "outline-dots",
        label: t("branches.branch.more"),
        size: "small",
        variant: "ghost",
        menuTrigger: true,
        disabled: state.busy !== undefined,
        onPress: view.Handler(async () => {
            const Menu = ctx.GetService("Menu");
            const cwd = overview.root;
            /** @type {MenuEntry[]} */
            const items = [
                { id: "new", title: t("branches.action.newBranch"), icon: "plus", enabled: state.busy === undefined },
                {
                    id: "pr",
                    title: t("branches.action.createPr"),
                    icon: "github",
                    enabled: overview.branch !== null && overview.remote !== null && state.busy === undefined,
                },
                {
                    id: "force",
                    title: t("branches.action.forcePush"),
                    icon: "github-panel:branches-push",
                    enabled: overview.branch !== null && state.busy === undefined,
                },
                { kind: "separator" },
                {
                    id: "stash",
                    title: t("branches.action.stash"),
                    icon: "github-panel:branches-stash",
                    enabled: overview.files.length > 0 && state.busy === undefined,
                },
                {
                    id: "pop",
                    title: t("branches.action.stashPop", { count: overview.stashes }),
                    icon: "github-panel:branches-pop",
                    enabled: overview.stashes > 0 && state.busy === undefined,
                },
            ];
            const picked = await Menu.OpenAsync({ anchorKey: "ghp-branch-more", label: t("branches.branch.more"), items });
            if (picked === "new") await state.run("branch", () => actions.newBranch(cwd));
            else if (picked === "pr") await Work.createPullRequest(app);
            else if (picked === "force") await state.run("push", () => actions.push(cwd, true, overview.branch));
            else if (picked === "stash") await state.run("stash", () => actions.stash(cwd));
            else if (picked === "pop") await state.run("stash", () => actions.stashPop(cwd));
        }),
    });
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {string} cwd
 * @param {string} operation
 */
function operationBanner(app, state, actions, cwd, operation) {
    const { t } = app;
    const blocked = state.busy !== undefined;
    return ui.row(
        {
            key: "ghp-branch-banner",
            w: "full",
            gap: 8,
            align: "center",
            wrap: true,
            mx: 2,
            mt: 4,
            mb: 2,
            px: 8,
            py: 4,
            radius: 6,
            fill: "status-warning-bg",
        },
        [
            ui.icon("warning", { size: 14, color: "status-warning" }),
            ui.text(t(`branches.operation.${operation}`), { size: 12, lineHeight: 18, color: "text-base", wrap: true, grow: 1, minW: 0 }),
            ui.button({
                key: "ghp-branch-abort",
                text: t("branches.action.abort"),
                size: "small",
                variant: "ghost",
                loading: state.busy === "abort",
                disabled: blocked,
                onPress: () => state.run("abort", () => actions.abort(cwd)),
            }),
            ui.button({
                key: "ghp-branch-continue",
                text: t("branches.action.continue"),
                size: "small",
                variant: "contrast",
                loading: state.busy === "continue",
                disabled: blocked,
                onPress: () => state.run("continue", () => actions.resume(cwd)),
            }),
        ]
    );
}

/** The upstream, worth a word only when it is not the branch's namesake on the remote. */
function upstreamNote(app, overview) {
    if (overview.branch === null) return undefined;
    if (overview.upstream === null) return app.t("branches.repo.noUpstream");
    return overview.upstream.endsWith(`/${overview.branch}`) ? undefined : `→ ${overview.upstream}`;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Overview} overview
 */
function stripNode(app, view, state, actions, data, overview) {
    const { t } = app;
    const pulls = app.repo.pulls();
    if (
        overview.branch === null ||
        overview.remote === null ||
        overview.branch === overview.defaultBranch ||
        pulls === undefined ||
        pulls.error !== null
    ) {
        return null;
    }
    const pr = app.repo.pullFor(pulls, overview.branch, overview.head, overview.defaultBranch);
    const ref = pr === undefined ? undefined : Data.itemRefOf(pr.url);
    const pending = pr !== undefined && pr.checks === "pending";
    const itemEntry = data.itemEntry(ref, pending ? 30_000 : 60_000);
    const item = itemEntry === undefined ? undefined : itemEntry.data;
    const checks = checksOf(item, pr);
    const checkState = checkStateOf(checks, pr);
    const outgoing = outgoingOf(data);
    const linked = linkedIssue(app, overview) ?? linkedFromItem(item, overview);
    const issueEntry = linked === undefined ? undefined : data.itemEntry({ repo: repoOf(overview), number: linked }, 60_000);
    const issue = issueOf(issueEntry, linked);
    const issueShown = issue !== undefined || (issueEntry !== undefined && !issueEntry.loaded && issueEntry.error === undefined);

    const row = [];
    if (linked !== undefined && (issue !== undefined || issueShown)) row.push(issueChip(app, overview, linked, issue, pr));
    if (pr === undefined) {
        if (!issueShown) row.push(ui.text(t("branches.strip.noPr"), { key: "ghp-strip-none", size: 12, lineHeight: 18, color: "text-muted", noWrap: true }));
        if (outgoing !== undefined) {
            row.push(
                ui.text(
                    outgoing.ahead > 0
                        ? t("branches.strip.ahead", { count: outgoing.ahead, base: outgoing.base === null ? "" : outgoing.base })
                        : t("branches.strip.even", { base: outgoing.base === null ? "" : outgoing.base }),
                    LABEL,
                    { key: "ghp-strip-outgoing" }
                )
            );
        }
    } else {
        row.push(widgets.prChip(app, repoOf(overview), pr));
        if (pr.state === "OPEN" && checkState !== "none") row.push(checksChip(app, pr, checkState, checks));
        if (pr.state === "OPEN" && pr.review !== null) row.push(reviewPill(app, pr.review));
    }
    row.push(ui.spacer());
    const action = nextAction(app, state, actions, data, overview, pr, ref, item, checkState);
    if (action !== undefined) {
        row.push(
            ui.button({
                key: `ghp-strip-${action.id}`,
                text: action.label,
                size: "small",
                variant: "neutral",
                icon: action.icon,
                loading: state.busy === action.id,
                disabled: state.busy !== undefined,
                onPress: () => state.run(action.id, action.run),
            })
        );
    }
    if (pr === undefined && outgoing !== undefined && outgoing.ahead > 0) {
        row.push(
            ui.button({
                key: "ghp-strip-create-pr",
                text: t("branches.strip.createPr"),
                size: "small",
                variant: "neutral",
                icon: "github",
                disabled: state.busy !== undefined,
                onPress: () => Work.createPullRequest(app),
            })
        );
    }
    row.push(
        ui.row(
            {
                key: "ghp-strip-runs",
                role: "button",
                label: t("branches.strip.runs"),
                help: t("page.runs"),
                px: 4,
                py: 2,
                radius: 4,
                hover: "surface-hover",
                onPress: () => app.nav.openRuns(),
            },
            [ui.text(t("branches.strip.runs"), { size: 12, lineHeight: 18, color: "text-muted", noWrap: true })]
        )
    );
    return ui.row({ key: "ghp-branch-strip", w: "full", gap: 8, align: "center", wrap: true, minH: 28, pl: 8, pr: 2, py: 2 }, row);
}

/** @param {{failed:number,pending:number,passed:number,total:number} | undefined} checks @param {GhPanel.PullRequest | undefined} pr */
function checkStateOf(checks, pr) {
    if (checks === undefined) return pr === undefined ? "none" : pr.checks;
    if (checks.failed > 0) return "failure";
    if (checks.pending > 0) return "pending";
    return checks.total === 0 ? "none" : "success";
}

/** @param {GhPanel.Item | undefined} item @param {GhPanel.PullRequest | undefined} pr */
function checksOf(item, pr) {
    if (item === undefined || pr === undefined || item.number !== pr.number || item.pr === null) return undefined;
    const list = item.pr.checks.filter((check) => check.state !== "skipped");
    return {
        total: list.length,
        passed: list.filter((check) => check.state === "success").length,
        failed: list.filter((check) => check.state === "failure").length,
        pending: list.filter((check) => check.state === "pending").length,
    };
}

/** @param {GhPanel.App} app @param {GhPanel.PullRequest} pr @param {string} state @param {{failed:number,pending:number,passed:number,total:number} | undefined} counts */
function checksChip(app, pr, state, counts) {
    const tone = state === "failure" ? "status-danger" : state === "pending" ? "status-warning" : "status-success";
    const text =
        state === "failure"
            ? `✕ ${counts === undefined ? app.t("branches.pulls.checks.failure") : app.t("branches.strip.failing", { count: counts.failed })}`
            : state === "pending"
              ? `● ${counts === undefined ? app.t("branches.pulls.checks.pending") : app.t("branches.strip.pending", { count: counts.pending })}`
              : `✓ ${counts === undefined ? app.t("branches.pulls.checks.success") : `${counts.passed}/${counts.total}`}`;
    return ui.row(
        {
            key: "ghp-strip-checks",
            role: "button",
            label: text,
            help: app.t(`branches.pulls.checks.${state}`),
            px: 4,
            py: 2,
            radius: 4,
            hover: "surface-hover",
            onPress: () => {
                const ref = Data.itemRefOf(pr.url);
                if (ref !== undefined) app.nav.openItem({ repo: ref.repo, number: ref.number, kind: "pr", section: "checks" });
            },
        },
        [ui.text(text, { size: 12, lineHeight: 18, weight: "semibold", color: tone, noWrap: true })]
    );
}

/** @param {GhPanel.App} app @param {string} review */
function reviewPill(app, review) {
    const text = app.t(`branches.pulls.review.${review}`);
    const color = review === "APPROVED" ? "status-success" : review === "CHANGES_REQUESTED" ? "status-danger" : "text-weak";
    return ui.row(
        { key: "ghp-strip-review", px: 6, py: 2, radius: 999, fill: "surface-2" },
        [ui.text(text, { size: 11, lineHeight: 16, color, noWrap: true })]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Overview} overview
 * @param {number} number
 * @param {GhPanel.Item | undefined} issue
 * @param {GhPanel.PullRequest | undefined} pr
 */
function issueChip(app, overview, number, issue, pr) {
    const closedTogether = pr !== undefined && pr.state === "MERGED" && issue !== undefined && issue.state === "CLOSED";
    const children = [widgets.stateIcon({ kind: "issue", state: issue === undefined ? "OPEN" : issue.state }, 14)];
    if (closedTogether) {
        children.push(ui.text(app.t("branches.strip.issueClosed", { number: String(number) }), { size: 12, lineHeight: 18, color: "text-muted", noWrap: true }));
    } else {
        children.push(ui.text(`#${number}`, { size: 12, lineHeight: 18, weight: "semibold", tabular: true, noWrap: true }));
        if (issue === undefined) {
            children.push(ui.loader({ size: 12 }));
        } else {
            children.push(
                ui.text(issue.title, { size: 12, lineHeight: 18, color: "text-base", noWrap: true, truncate: true, shrink: true, minW: 0, maxW: 180 })
            );
            if (issue.state !== "OPEN") {
                children.push(ui.text(app.t("branches.strip.closed"), { size: 12, lineHeight: 18, color: "text-muted", noWrap: true }));
            }
        }
    }
    return ui.row(
        {
            key: "ghp-strip-issue",
            role: "button",
            label: issue === undefined ? `#${number}` : `#${number} ${issue.title}`,
            gap: 4,
            align: "center",
            px: 4,
            py: 2,
            radius: 4,
            hover: "surface-hover",
            shrink: true,
            minW: 0,
            maxW: 280,
            onPress: (event) => {
                if (issue !== undefined && (event.meta === true || event.ctrl === true)) {
                    app.ctx.GetService("System").OpenExternal(issue.url);
                    return;
                }
                app.nav.openItem({ repo: repoOf(overview), number, kind: "issue" });
            },
        },
        children
    );
}

/** The issue this branch works on, from the pull request's links or its "Fixes #N" lines. @param {GhPanel.Item | undefined} item @param {GhPanel.Overview} overview */
function linkedFromItem(item, overview) {
    const repo = Data.repoOf(overview);
    if (item === undefined || item.kind !== "pr" || repo === undefined) return undefined;
    const link = item.links?.find((entry) => entry.repo === repo);
    if (link !== undefined) return link.number;
    return Data.closingRefs(item.body).find((entry) => entry.repo === undefined || entry.repo === repo)?.number;
}

/** @param {GhPanel.App} app @param {GhPanel.Overview} overview */
function linkedIssue(app, overview) {
    const branch = overview.branch;
    if (branch === null) return undefined;
    const repo = repoOf(overview);
    if (repo === undefined) return undefined;
    const stored = app.prefs.get().issueBranches;
    const linked = stored !== null && typeof stored === "object" ? stored[`${repo}:${branch}`] : undefined;
    return typeof linked === "number" ? linked : Data.issueFromBranch(branch);
}

/** @param {GhPanel.Overview} overview */
function repoOf(overview) {
    return Data.repoOf(overview) ?? "";
}

/** The commits the current branch has that no remote has yet. @param {ReturnType<typeof Data.createData>} data */
function outgoingOf(data) {
    const entry = data.outgoingEntry();
    return entry === undefined ? undefined : entry.data;
}

/** @param {{ data: GhPanel.Item | undefined, loaded: boolean, error: string | undefined } | undefined} entry @param {number | undefined} number */
function issueOf(entry, number) {
    if (entry === undefined || number === undefined || entry.data === undefined) return undefined;
    const item = entry.data;
    return item.kind === "issue" && item.number === number ? item : undefined;
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Overview} overview
 * @param {GhPanel.PullRequest | undefined} pr
 * @param {{ repo: string, number: number } | undefined} ref
 * @param {GhPanel.Item | undefined} item
 * @param {string} checkState
 */
function nextAction(app, state, actions, data, overview, pr, ref, item, checkState) {
    if (pr === undefined) return undefined;
    const outgoing = outgoingOf(data);
    const unpushed = overview.upstream !== null ? overview.ahead : outgoing === undefined ? 0 : outgoing.unpushed.length;
    const cwd = overview.root;
    if (pr.state === "MERGED") {
        // A linked worktree is finished by removing it; the root checkout by switching and deleting.
        if (app.repo.worktree() !== undefined) {
            return {
                id: "finish",
                label: app.t("branches.strip.finishWorktree"),
                icon: "github-panel:branches-branch",
                run: () => actions.finishWorktree(cwd, overview, pr),
            };
        }
        if (overview.defaultBranch === null) return undefined;
        return {
            id: "finish",
            label: app.t("branches.strip.finish", { base: overview.defaultBranch }),
            icon: "github-panel:branches-branch",
            run: () => actions.finishBranch(cwd, overview, pr),
        };
    }
    if (unpushed > 0) {
        return {
            id: "push",
            label: app.t("branches.action.push"),
            icon: "github-panel:branches-push",
            run: () => actions.push(cwd, false, overview.branch),
        };
    }
    if (pr.state !== "OPEN") return undefined;
    if (pr.draft) {
        return {
            id: "ready",
            label: app.t("branches.action.ready"),
            icon: "github-panel:branches-ready",
            run: () => ref === undefined ? undefined : actions.markReady(ref),
        };
    }
    const mergeable = item !== undefined && item.number === pr.number && item.pr !== null && item.pr.mergeable === "MERGEABLE";
    const allowed = pr.can?.merge !== false && (item === undefined || item.can?.merge !== false);
    if (
        mergeable &&
        allowed &&
        checkState !== "failure" &&
        checkState !== "pending" &&
        pr.review !== "CHANGES_REQUESTED"
    ) {
        return {
            id: "merge",
            label: app.t("branches.action.mergePr"),
            icon: "github-panel:branches-merge",
            run: () => actions.mergePullRequest(cwd, pr),
        };
    }
    return undefined;
}

module.exports = { render };
