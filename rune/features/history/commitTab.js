// A commit tab: one commit from GitHub, with its message, parents and changed files, each file's
// diff folded open. Ported from CommitView in src/commit.tsx.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const actions = require("./actions.js");
const files = require("./commitFiles.js");
const message = require("./message.js");

const LINES = 1500;
const { cap } = require("../../limit.js");
/** Changed lines past which a file starts collapsed when there are others to read. */
const LARGE = 600;

/**
 * Commit tab bodies, with each tab's folded files and shown line counts kept between renders.
 * @param {GhPanel.App} app
 * @returns {GhPanel.TabRenderer}
 */
function createTab(app) {
    /** @type {Map<string, Map<string, boolean>>} */
    const folds = new Map();
    /** @type {Map<string, Map<string, number>>} */
    const limits = new Map();
    /** @type {Map<string, boolean>} */
    const opened = new Map();
    return (view, _props, target) => {
        if (target.kind !== "commit") {
            return null;
        }
        return view.Memo(`ghp-commit-${target.repo}-${target.sha}`, version(app, view), () => render(app, target, folds, limits, opened));
    };
}

/** @param {GhPanel.App} app @param {View} view */
function version(app, view) {
    const I18n = app.ctx.GetService("I18n");
    return `${app.signals.changed.Version()}:${view.dark ? "dark" : "light"}:${I18n.Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.TabTarget & { kind: "commit" }} target
 * @param {Map<string, Map<string, boolean>>} folds
 * @param {Map<string, Map<string, number>>} limits
 * @param {Map<string, boolean>} opened
 * @returns {any}
 */
function render(app, target, folds, limits, opened) {
    const id = `${target.repo}@${target.sha}`;
    const query = app.store.query(
        ["history", "commit", target.repo, target.sha],
        (rank) => app.rpc.call("remoteCommit", { repo: target.repo, sha: target.sha }, { rank }),
        { staleMs: 1_000_000_000_000 }
    );
    const children = [];
    if (query.data !== undefined) {
        children.push(...commit(app, target, id, query.data, folds, limits, opened));
    } else if (query.error !== undefined) {
        children.push(
            ui.box({ key: "ghp-commit-error", w: "full", pad: 12 }, [
                widgets.errorBox(app, query.error, () => app.store.invalidate(["history", "commit", target.repo, target.sha])),
            ])
        );
    } else {
        children.push(widgets.loading("", "ghp-commit-loading"));
    }
    return ui.col({ key: `ghp-commit-${id}`, w: "full", h: "full", scrollY: true, fill: "bg-base" }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.TabTarget & { kind: "commit" }} target
 * @param {string} id
 * @param {any} commit
 * @param {Map<string, Map<string, boolean>>} folds
 * @param {Map<string, Map<string, number>>} limits
 * @param {Map<string, boolean>} opened
 */
function commit(app, target, id, commit, folds, limits, opened) {
    const short = commit.sha.slice(0, 7);
    const lines = String(commit.message).split("\n");
    const rest = lines.slice(1).join("\n").trim();
    const children = [
        ui.col({ key: "ghp-commit-header", w: "full", gap: 8, px: 12, pt: 10, pb: 8 }, [
            ui.row({ key: "ghp-commit-top", w: "full", gap: 6, align: "center" }, [
                ui.box(
                    {
                        key: "ghp-commit-hash",
                        role: "button",
                        label: app.t("history.copyHash"),
                        help: app.t("history.copyHash"),
                        align: "center",
                        gap: 4,
                        px: 6,
                        py: 1,
                        radius: 4,
                        fill: "surface-2",
                        hover: "surface-hover",
                        onPress: () => actions.copy(app, commit.sha),
                    },
                    [ui.icon("copy", { size: 11, color: "icon-weak" }), ui.text(short, { size: 11, lineHeight: 16, mono: true, noWrap: true })]
                ),
                ui.text(target.repo, { size: 12, lineHeight: 18, color: "text-faint", grow: 1, minW: 0, noWrap: true, truncate: true }),
                ui.iconButton({
                    key: "ghp-commit-github",
                    icon: "arrow-up-right",
                    label: app.t("history.openOnGitHub"),
                    size: "small",
                    variant: "ghost",
                    onPress: () => app.ctx.GetService("System").OpenExternal(commit.url),
                }),
            ]),
            ui.text(lines[0], { size: 15, lineHeight: 20, weight: "semibold", wrap: true }),
            rest === "" ? null : commitMessage(app, rest, opened, id),
            ui.row({ key: "ghp-commit-meta", w: "full", gap: 6, align: "center", wrap: true }, [
                ui.text(`${commit.author} · ${widgets.ago(app, commit.date)}`, { size: 12, lineHeight: 18, color: "text-base", noWrap: true }),
                ...commit.parents.map((parent, index) =>
                    ui.box(
                        {
                            key: `ghp-commit-parent-${index}`,
                            role: "button",
                            label: app.t("history.parent", { sha: parent.slice(0, 7) }),
                            help: parent,
                            px: 6,
                            py: 1,
                            radius: 4,
                            fill: "surface-2",
                            hover: "surface-hover",
                            onPress: () => app.nav.openCommit({ repo: target.repo, sha: parent }),
                        },
                        [ui.text(`↑ ${parent.slice(0, 7)}`, { size: 11, lineHeight: 16, mono: true, noWrap: true })]
                    )
                ),
            ]),
        ]),
    ];
    const changed = commit.files;
    const fold = foldMap(folds, id);
    const limit = limitMap(limits, id);
    const additions = changed.reduce((sum, file) => sum + file.additions, 0);
    const deletions = changed.reduce((sum, file) => sum + file.deletions, 0);
    const allOpen = changed.every((file) => isOpen(file, changed, fold));
    const summary = `${app.t("history.files", { count: changed.length })} · +${additions} −${deletions}`;
    const bar = [ui.text(summary, { size: 12, lineHeight: 18, color: "text-faint", grow: 1, minW: 0, noWrap: true, truncate: true })];
    if (changed.length > 1) {
        bar.push(
            ui.button({
                key: "ghp-commit-fold-all",
                text: allOpen ? app.t("history.collapseAll") : app.t("history.expandAll"),
                size: "small",
                variant: "ghost-muted",
                icon: allOpen ? "collapse" : "expand",
                onPress: () => {
                    for (const file of changed) {
                        fold.set(file.path, !allOpen);
                    }
                    app.signals.changed.Fire();
                },
            })
        );
    }
    children.push(ui.row({ key: "ghp-commit-files-bar", w: "full", gap: 6, align: "center", px: 12, py: 4 }, bar));
    const cards = changed.map((file, index) => fileCard(app, target, file, index, isOpen(file, changed, fold), fold, limit));
    children.push(ui.col({ key: "ghp-commit-files", w: "full", gap: 6, px: 12, py: 6 }, cards));
    return children;
}

/**
 * The message after its subject, clamped to twelve lines with a Show more toggle.
 * @param {GhPanel.App} app
 * @param {string} rest
 * @param {Map<string, boolean>} opened
 * @param {string} id
 */
function commitMessage(app, rest, opened, id) {
    const lines = rest.split("\n");
    const open = opened.get(id) === true;
    const clamped = lines.length > 14 && !open;
    const children = [message.block(rest, "ghp-commit-message", clamped ? 12 : undefined)];
    if (lines.length > 14) {
        children.push(
            ui.button({
                key: "ghp-commit-message-toggle",
                text: open ? app.t("history.showLess") : app.t("history.more"),
                size: "small",
                variant: "ghost-muted",
                onPress: () => {
                    opened.set(id, !open);
                    cap(opened, 40);
                    app.signals.changed.Fire();
                },
            })
        );
    }
    return ui.col({ key: "ghp-commit-message-block", w: "full", gap: 2 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.TabTarget & { kind: "commit" }} target
 * @param {any} file
 * @param {number} index
 * @param {boolean} open
 * @param {Map<string, boolean>} fold
 * @param {Map<string, number>} limit
 */
function fileCard(app, target, file, index, open, fold, limit) {
    const key = `ghp-commit-file-${index}`;
    const slash = file.path.lastIndexOf("/");
    const write = app.t("history.addToChat");
    const head = [
        ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        ui.text(files.statusLetter(file.status), {
            size: 11,
            lineHeight: 16,
            mono: true,
            weight: "semibold",
            color: files.statusColor(file.status),
            w: 12,
            textAlign: "center",
            noWrap: true,
        }),
        ui.rich(
            [
                { text: slash === -1 ? "" : file.path.slice(0, slash + 1), color: "text-faint" },
                { text: slash === -1 ? file.path : file.path.slice(slash + 1) },
            ],
            { key: `${key}-path`, size: 12, lineHeight: 18, mono: true, noWrap: true, truncate: true, grow: 1, minW: 0, help: file.path }
        ),
    ];
    if (file.patch !== null) {
        head.push(ui.iconButton({ key: `ghp-commit-attach-${index}`, icon: "comment", label: write, size: "small", variant: "ghost-muted", onPress: () => actions.attachDiff(app, target.repo, target.sha, file) }));
    }
    head.push(ui.text(`+${file.additions}`, { size: 11, lineHeight: 16, tabular: true, color: "status-success", noWrap: true }));
    head.push(ui.text(`−${file.deletions}`, { size: 11, lineHeight: 16, tabular: true, color: "status-danger", noWrap: true }));
    const rows = [
        ui.row(
            {
                key: `${key}-head`,
                role: "button",
                label: file.path,
                w: "full",
                h: 28,
                gap: 6,
                align: "center",
                px: 10,
                hover: "surface-hover",
                onPress: (event) => {
                    if (event !== undefined && typeof event.key === "string" && event.key.startsWith("ghp-commit-attach-")) {
                        return;
                    }
                    fold.set(file.path, !open);
                    app.signals.changed.Fire();
                },
            },
            head
        ),
    ];
    if (open) {
        rows.push(patch(app, file, index, limit));
    }
    return ui.col({ key, w: "full", border: "border-weak", borderWidth: 1, radius: 8, clip: true }, rows);
}

/**
 * @param {GhPanel.App} app
 * @param {any} file
 * @param {number} index
 * @param {Map<string, number>} limit
 */
function patch(app, file, index, limit) {
    if (file.patch === null) {
        return ui.text(app.t("history.noPatch"), { key: `ghp-commit-nopatch-${index}`, size: 12, lineHeight: 18, color: "text-faint", wrap: true, px: 12, py: 8 });
    }
    const all = String(file.patch).replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
    const shown = limit.get(file.path) ?? LINES;
    const parts = [
        ui.code({ key: `ghp-commit-code-${index}`, content: all.slice(0, shown).join("\n"), language: "diff", lineNumbers: true }),
    ];
    if (all.length > shown) {
        parts.push(
            ui.row({ key: `ghp-commit-more-${index}`, w: "full", justify: "center", py: 6 }, [
                ui.button({
                    key: `ghp-commit-more-lines-${index}`,
                    text: app.t("history.showMoreLines", { count: all.length - shown }),
                    size: "small",
                    variant: "ghost",
                    onPress: () => {
                        limit.set(file.path, shown + LINES);
                        app.signals.changed.Fire();
                    },
                }),
            ])
        );
    }
    return ui.col({ key: `ghp-commit-patch-${index}`, w: "full" }, parts);
}

/**
 * Whether a file starts folded: with many files, large ones start collapsed.
 * @param {any} file
 * @param {any[]} changed
 * @param {Map<string, boolean>} fold
 */
function isOpen(file, changed, fold) {
    const explicit = fold.get(file.path);
    if (explicit !== undefined) {
        return explicit;
    }
    return !(changed.length > 1 && (changed.length > 15 || file.additions + file.deletions > LARGE));
}

/** @param {Map<string, Map<string, boolean>>} folds @param {string} id */
function foldMap(folds, id) {
    let map = folds.get(id);
    if (map === undefined) {
        map = new Map();
        folds.set(id, map);
        cap(folds, 40);
    }
    return map;
}

/** @param {Map<string, Map<string, number>>} limits @param {string} id */
function limitMap(limits, id) {
    let map = limits.get(id);
    if (map === undefined) {
        map = new Map();
        limits.set(id, map);
        cap(limits, 40);
    }
    return map;
}

module.exports = { createTab };
