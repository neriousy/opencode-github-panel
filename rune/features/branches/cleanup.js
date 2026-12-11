// Clean up: local branches that look done with, each with why, and the ones that may hold
// commits nobody else has left unchecked.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");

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

const DIALOG = "branches-cleanup";
const ROW_H = 30;

/**
 * Why a local branch looks done with.
 * @typedef {{ kind: "merged-pr" | "closed-pr", number: number } | { kind: "gone" } | { kind: "merged", base: string }} CleanupReason
 */

/**
 * @typedef {{
 *   name: string,
 *   reasons: CleanupReason[],
 *   risk: "unpushed" | "moved" | "unmerged" | null
 * }} CleanupCandidate
 */

/**
 * Local branches that look done with: their pull request is merged or closed, their upstream was
 * deleted, or they are merged into the default branch. Never the current or the default branch,
 * one with an open pull request, nor one checked out in another worktree (git refuses to delete
 * it; removing the worktree comes first).
 * @param {{
 *   branches: readonly Branch[],
 *   current: string | null,
 *   base: string | null,
 *   merged: readonly string[],
 *   pullFor: (name: string) => GhPanel.PullRequest | undefined
 * }} input
 * @returns {CleanupCandidate[]}
 */
function candidates(input) {
    return input.branches.flatMap((branch) => {
        if (
            branch.remote ||
            branch.current ||
            branch.worktree !== undefined ||
            branch.name === input.current ||
            branch.name === input.base
        ) {
            return [];
        }
        const pr = input.pullFor(branch.name);
        if (pr !== undefined && pr.state === "OPEN") return [];
        const merged = input.merged.includes(branch.name);
        /** @type {CleanupReason[]} */
        const reasons = [];
        if (pr !== undefined) reasons.push({ kind: pr.state === "MERGED" ? "merged-pr" : "closed-pr", number: pr.number });
        if (branch.gone) reasons.push({ kind: "gone" });
        if (merged && input.base !== null) reasons.push({ kind: "merged", base: input.base });
        if (reasons.length === 0) return [];
        return [{ name: branch.name, reasons, risk: merged ? null : riskOf(branch, pr) }];
    });
}

/** @param {Branch} branch @param {GhPanel.PullRequest | undefined} pr @returns {CleanupCandidate["risk"]} */
function riskOf(branch, pr) {
    if (branch.ahead > 0) return "unpushed";
    const published = branch.upstream !== null && !branch.gone;
    // GitHub keeps a pull request's commits after its branch is deleted; only commits made after it are at stake.
    if (pr !== undefined) return !published && pr.sha !== undefined && !pr.sha.startsWith(branch.sha) ? "moved" : null;
    return published ? null : "unmerged";
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 */
function register(app, state, actions) {
    state.cleanup = { cwd: "", current: null, base: null, open: false, overrides: {}, busy: false };
    app.ctx.AddDialog({
        id: DIALOG,
        title: app.t("branches.cleanup.title"),
        size: "large",
        render: (view) =>
            view.Memo("ghp-branch-cleanup", cleanupVersion(app, state), () => {
                if (!state.cleanup.open) return null;
                return body(app, state, actions);
            }),
        onDismiss: () => {
            state.cleanup.open = false;
        },
    });
}

/** @param {GhPanel.App} app @param {*} state */
function cleanupVersion(app, state) {
    return `${app.signals.changed.Version()}:${state.version.Version()}:${String(state.cleanup.busy)}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {string} cwd
 */
function open(app, state, actions, cwd) {
    const overview = app.repo.overview();
    state.cleanup.cwd = cwd;
    state.cleanup.current = overview === null || overview === undefined ? null : overview.branch;
    state.cleanup.base = overview === null || overview === undefined ? null : overview.defaultBranch;
    state.cleanup.overrides = {};
    state.cleanup.busy = false;
    state.cleanup.open = true;
    state.version.Fire();
    app.ctx.GetService("Dialog").Open(DIALOG);
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 */
function body(app, state, actions) {
    const { t } = app;
    const data = Data.createData(app, state.cleanup.cwd);
    const mergedEntry = data.mergedEntry();
    const merged = mergedEntry === undefined ? undefined : mergedEntry.data;
    const ready = data.branches() !== undefined && merged !== undefined && data.prsSettled();
    const candidates = ready
        ? candidatesOf(data, state.cleanup.current, state.cleanup.base, merged)
        : [];
    const chosen = candidates.filter((candidate) => checked(state, candidate));
    const error = mergedEntry === undefined ? undefined : mergedEntry.error ?? data.error();

    let content;
    if (!ready && error !== undefined) {
        content = ui.col({ key: "ghp-cleanup-failed", w: "full", grow: 1, px: 8, pt: 8 }, [
            widgets.errorBox(app, error, () => {
                app.store.invalidate(["branches"]);
                state.version.Fire();
            }),
        ]);
    } else if (!ready) {
        content = ui.col({ key: "ghp-cleanup-loading", w: "full", grow: 1, center: true, py: 32 }, [ui.loader({ size: 16 })]);
    } else if (candidates.length === 0) {
        content = ui.col({ key: "ghp-cleanup-empty", w: "full", grow: 1, px: 8, pt: 12 }, [
            ui.text(t("branches.cleanup.none"), { size: 12, lineHeight: 18, color: "text-faint", wrap: true }),
        ]);
    } else {
        content = ui.virtualList({
            key: "ghp-cleanup-list",
            w: "full",
            grow: 1,
            minH: 0,
            count: candidates.length,
            estimatedRowHeight: ROW_H,
            version: `${candidates.length}:${JSON.stringify(state.cleanup.overrides)}:${String(state.cleanup.busy)}`,
            rowKey: (index) => candidates[index].name,
            renderRow: (index) => cleanupRow(app, state, candidates[index], index),
        });
    }

    return ui.col({ key: "ghp-cleanup", w: "full", h: "full" }, [
        ui.dialogHeader({
            key: "ghp-cleanup-header",
            title: t("branches.cleanup.title"),
            description: t("branches.cleanup.description"),
            wrapTitle: false,
        }),
        ui.col({ key: "ghp-cleanup-body", w: "full", grow: 1, minH: 0, px: 16, pt: 4, pb: 8 }, [content]),
        ui.row({ key: "ghp-cleanup-footer", w: "full", px: 16, py: 12, gap: 8, align: "center" }, [
            ui.spacer(),
            ui.button({
                key: "ghp-cleanup-cancel",
                text: t("branches.cancel"),
                variant: "ghost",
                disabled: state.cleanup.busy,
                onPress: () => app.ctx.GetService("Dialog").Close(),
            }),
            ui.button({
                key: "ghp-cleanup-delete",
                text: t("branches.cleanup.delete", { count: chosen.length }),
                variant: "danger",
                icon: "outline-trash",
                loading: state.cleanup.busy,
                disabled: chosen.length === 0,
                onPress: () => void remove(app, state, actions, data, chosen),
            }),
        ]),
    ]);
}

/** @param {ReturnType<typeof Data.createData>} data @param {string | null} current @param {string | null} base @param {string[]} merged */
function candidatesOf(data, current, base, merged) {
    const lookup = data.lookup();
    return candidates({
        branches: data.branches() ?? [],
        current,
        base,
        merged,
        pullFor: (name) => lookup(name),
    });
}

/** @param {*} state @param {CleanupCandidate} candidate */
function checked(state, candidate) {
    const override = state.cleanup.overrides[candidate.name];
    return override === undefined ? candidate.risk === null : override;
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {CleanupCandidate} candidate
 * @param {number} index
 */
function cleanupRow(app, state, candidate, index) {
    const tone = candidate.risk === null ? "text-muted" : "status-warning";
    const children = [
        ui.checkbox({ key: `ghp-cleanup-box-${index}`, text: "", checked: checked(state, candidate), presentation: true }),
        ui.text(candidate.name, { size: 13, lineHeight: 18, weight: "medium", noWrap: true, truncate: true, shrink: true, minW: 0, maxW: 300 }),
        ui.text(candidate.reasons.map((reason) => reasonText(app, reason)).join(" · "), {
            key: `ghp-cleanup-reasons-${index}`,
            size: 12,
            lineHeight: 18,
            color: "text-muted",
            noWrap: true,
            truncate: true,
            grow: 1,
            minW: 0,
        }),
    ];
    if (candidate.risk !== null) {
        children.push(
            ui.text(app.t(`branches.cleanup.risk.${candidate.risk}`), {
                key: `ghp-cleanup-risk-${index}`,
                size: 12,
                lineHeight: 18,
                weight: "semibold",
                color: tone,
                noWrap: true,
            })
        );
    }
    return ui.row(
        {
            key: `ghp-cleanup-row-${candidate.name}`,
            role: "button",
            label: [
                candidate.name,
                candidate.reasons.map((reason) => reasonText(app, reason)).join(" · "),
                candidate.risk === null ? undefined : app.t(`branches.cleanup.risk.${candidate.risk}`),
            ]
                .filter((part) => part !== undefined)
                .join(" · "),
            w: "full",
            h: ROW_H,
            px: 8,
            gap: 10,
            align: "center",
            radius: 6,
            hover: "surface-hover",
            hoverTransition: "instant",
            disabled: state.cleanup.busy,
            onPress: () => {
                state.cleanup.overrides[candidate.name] = !checked(state, candidate);
                state.version.Fire();
            },
        },
        children
    );
}

/** @param {GhPanel.App} app @param {CleanupReason} reason */
function reasonText(app, reason) {
    if (reason.kind === "gone") return app.t("branches.cleanup.reason.gone");
    if (reason.kind === "merged") return app.t("branches.cleanup.reason.merged", { base: reason.base });
    return app.t(`branches.cleanup.reason.${reason.kind}`, { number: String(reason.number) });
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {CleanupCandidate[]} chosen
 */
async function remove(app, state, actions, data, chosen) {
    const names = chosen.map((candidate) => candidate.name);
    if (names.length === 0 || state.cleanup.busy) return;
    state.cleanup.busy = true;
    state.version.Fire();
    // Squash-merged branches are not merged as far as git can tell; the reasons listed are why forcing is safe.
    const results = await actions.attempt(() => actions.write("deleteBranches", { cwd: data.root(), names, force: true }));
    state.cleanup.busy = false;
    state.version.Fire();
    if (results === undefined) return;
    app.ctx.GetService("Dialog").Close();
    actions.refresh();
    const failed = results.filter((result) => result.error);
    const deleted = app.t("branches.cleanup.deleted", { count: results.length - failed.length });
    const Toast = app.ctx.GetService("Toast");
    if (failed.length === 0) {
        Toast.Success(deleted);
        return;
    }
    Toast.Error(`${deleted} · ${app.t("branches.cleanup.failed", { count: failed.length })}`, failed.map((result) => `${result.name}: ${(result.error ?? "").split("\n")[0]}`).join("\n"));
}

module.exports = { register, open, candidates };
