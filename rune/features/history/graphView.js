// The History tab: the commit graph with lanes and ref badges, a commit's details inline, the
// branch scope (current, local, all) and Show more. Ported from GraphView in src/panel.tsx.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const actions = require("./actions.js");
const cell = require("./graphCell.js");
const files = require("./commitFiles.js");
const graph = require("./graph.js");
const message = require("./message.js");
const refBadges = require("./refBadges.js");

/** @typedef {{ col: number, color: number, edges: { kind: "pass" | "in" | "out", from: number, to: number, color: number }[], below: { lane: number, color: number }[], width: number }} GraphRow */

const WORKTREE = "*worktree";
const INITIAL_LIMIT = 300;
const MORE = 500;
const ROW = 28;
const META = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, tabular: true, shrink: false });

/**
 * The History view, with the selection, page size and scroll target kept between renders.
 * @param {GhPanel.App} app
 * @returns {GhPanel.ViewRenderer}
 */
function createView(app) {
    /** @type {{ limit: number, selected?: string, scrollTo?: number, scope?: string, cwd: string, data?: any[], busy?: string }} */
    const state = { limit: INITIAL_LIMIT, cwd: "" };
    return (view) => view.Memo("ghp-history", version(app, view), () => render(app, view, state));
}

/** @param {GhPanel.App} app @param {View} view */
function version(app, view) {
    const I18n = app.ctx.GetService("I18n");
    return `${app.signals.changed.Version()}:${app.signals.nav.Version()}:${app.prefs.version()}:${view.dark ? "dark" : "light"}:${I18n.Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {{ limit: number, selected?: string, scrollTo?: number, scope?: string, cwd: string, data?: any[], busy?: string }} state
 * @returns {any}
 */
function render(app, view, state) {
    const I18n = app.ctx.GetService("I18n");
    const overview = app.repo.overview();
    const cwd = app.repo.cwd();
    /** @type {"current" | "local" | "all"} */
    const scope = app.prefs.get().graphScope === undefined ? "local" : app.prefs.get().graphScope;
    // Another scope starts at its newest commit, not wherever the previous list was anchored.
    if (state.scope !== undefined && state.scope !== scope) {
        state.scrollTo = 0;
    }
    const data = historyData(app, state, cwd, scope, overview);
    state.scope = scope;

    const children = [];
    const bar = require("../branches.js").branchBar(app, view);
    if (bar !== null && bar !== undefined) {
        children.push(bar);
    }
    children.push(toolbar(app, scope, data.loading));
    children.push(body(app, state, cwd, scope, data, overview, I18n));
    return ui.col({ key: "ghp-history", w: "full", h: "full", fill: "bg-base" }, children);
}

/**
 * The rows the graph shows for a scope. Rows stay on screen while another page or scope loads.
 *
 * Local scope asks git for the local branches and their upstreams, and git refuses the whole log
 * when one of those upstream refs was pruned (a deleted remote branch): the server then answers
 * with no commits. In that case the all-branches log is read and narrowed to the commits the
 * local tips and HEAD reach, so History still shows the user's own work.
 * @param {GhPanel.App} app
 * @param {{ limit: number, scope?: string, cwd: string, data?: any[] }} state
 * @param {string} cwd
 * @param {"current" | "local" | "all"} scope
 * @param {GhPanel.Overview | null | undefined} overview
 * @returns {{ commits?: any[], loading: boolean, error?: string, total: number, version: string }}
 */
function historyData(app, state, cwd, scope, overview) {
    /** @param {string} value */
    const fetch = (value) => (rank) => app.rpc.call("log", { cwd, limit: state.limit, scope: value }, { rank });
    const log = app.store.query(["history", "log", cwd, scope, state.limit], fetch(scope), { staleMs: 8_000 });
    let commits = log.data;
    let loading = log.loading;
    let error = log.error;
    let total = commits === undefined ? 0 : commits.length;
    let rev = `${log.version}:0`;
    const empty = commits !== undefined ? commits.length === 0 : error !== undefined;
    if (scope === "local" && empty && overview !== null && overview !== undefined && overview.head !== null) {
        const all = app.store.query(["history", "log", cwd, "all", state.limit], fetch("all"), { staleMs: 8_000 });
        commits = all.data === undefined ? undefined : localOnly(all.data, overview.head);
        loading = loading || all.loading;
        error = all.error === undefined ? error : all.error;
        total = all.data === undefined ? 0 : all.data.length;
        rev = `${log.version}:${all.version}`;
    }
    if (commits === undefined && state.cwd === cwd) {
        commits = state.data;
    }
    if (commits !== undefined) {
        state.data = commits;
        state.cwd = cwd;
    }
    return { commits, loading, error, total, version: rev };
}

/**
 * The commits reachable from HEAD and from the loaded local branch tips, in their topological order.
 * @param {any[]} commits
 * @param {string} head
 * @returns {any[]}
 */
function localOnly(commits, head) {
    const index = new Map();
    for (const commit of commits) {
        index.set(commit.hash, commit);
    }
    const locals = new Set();
    const roots = [];
    for (const commit of commits) {
        for (const ref of commit.refs) {
            if (ref.kind === "local") {
                locals.add(ref.name);
                roots.push(commit.hash);
            }
        }
    }
    for (const commit of commits) {
        const upstream = commit.refs.some(
            (ref) => ref.kind === "remote" && locals.has(ref.name.slice(ref.name.indexOf("/") + 1))
        );
        if (commit.hash === head || upstream) {
            roots.push(commit.hash);
        }
    }
    const reached = new Set();
    while (roots.length > 0) {
        const hash = roots.pop();
        if (hash === undefined || reached.has(hash)) {
            continue;
        }
        reached.add(hash);
        const commit = index.get(hash);
        if (commit === undefined) {
            continue;
        }
        for (const parent of commit.parents) {
            if (index.has(parent)) {
                roots.push(parent);
            }
        }
    }
    return commits.filter((commit) => reached.has(commit.hash));
}

/**
 * @param {GhPanel.App} app
 * @param {string} scope
 * @param {boolean} loading
 */
function toolbar(app, scope, loading) {
    const children = [scopeSwitch(app, scope), ui.spacer()];
    if (loading) {
        children.push(ui.loader({ key: "ghp-history-loader", size: 12 }));
    }
    return ui.row({ key: "ghp-history-toolbar", w: "full", align: "center", gap: 6, px: 10, py: 6 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} scope
 */
function scopeSwitch(app, scope) {
    /** @type {(["current" | "local" | "all", string])[]} */
    const options = [
        ["local", "history.local"],
        ["current", "history.current"],
        ["all", "history.all"],
    ];
    const buttons = options.map(([id, key]) => {
        const selected = scope === id;
        return ui.box(
            {
                key: `ghp-history-scope-${id}`,
                role: "button",
                label: app.t(key),
                selected,
                px: 8,
                py: 2,
                radius: 6,
                hover: selected ? undefined : "surface-hover",
                onPress: () => {
                    app.prefs.set({ graphScope: id });
                    app.signals.nav.Fire();
                },
            },
            [ui.text(app.t(key), { size: 12, lineHeight: 16, weight: selected ? "medium" : "regular", color: selected ? "text-chrome" : "text-muted" })]
        );
    });
    return ui.row({ key: "ghp-history-scopes", role: "group", label: app.t("history.scope"), gap: 2, pad: 2, radius: 8, fill: "surface-2" }, buttons);
}

/**
 * @param {GhPanel.App} app
 * @param {{ limit: number, selected?: string, scrollTo?: number, scope?: string, cwd: string, data?: any[], busy?: string }} state
 * @param {string} cwd
 * @param {string} scope
 * @param {{ commits?: any[], loading: boolean, error?: string, total: number, version: string }} data
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {I18nService} I18n
 */
function body(app, state, cwd, scope, data, overview, I18n) {
    const commits = data.commits;
    if (commits === undefined) {
        if (data.error !== undefined) {
            return ui.box({ key: "ghp-history-error", w: "full", pad: 12 }, [
                widgets.errorBox(app, data.error, () => app.store.invalidate(["history"])),
            ]);
        }
        return widgets.loading("", "ghp-history-loading");
    }
    const nodes = withWorktree(app, commits, overview);
    if (nodes.length === 0) {
        return ui.col({ key: "ghp-history-empty", w: "full", grow: 1 }, [widgets.empty(app.t("history.empty"), undefined, "history")]);
    }
    const rows = graph.layout(nodes);
    const lanes = Math.min(cell.MAX_LANES, Math.max(1, ...rows.slice(0, 60).map((row) => row.width)));
    const names = branchNames(commits);
    const pulls =
        names.length === 0
            ? undefined
            : app.store.query(
                  ["history", "branchPulls", cwd, names.join("\n")],
                  (rank) => app.rpc.call("branchPulls", { cwd, names, fresh: false }, { rank }),
                  { staleMs: 120_000 }
              );
    const detail =
        state.selected === undefined
            ? undefined
            : app.store.query(
                  ["history", "show", cwd, state.selected],
                  (rank) => app.rpc.call("show", { cwd, hash: state.selected }, { rank }),
                  { staleMs: 1_000_000_000_000 }
              );
    const more = data.total >= state.limit;
    const listVersion = [
        data.version,
        state.limit,
        scope,
        cwd,
        lanes,
        overview === null || overview === undefined ? "" : overview.head,
        overview === null || overview === undefined ? "" : overview.branch,
        overview === null || overview === undefined ? "" : overview.defaultBranch,
        overview === null || overview === undefined ? 0 : overview.files.length,
        pulls === undefined ? 0 : pulls.version,
        I18n.Locale().id,
    ].join(":");
    const rowVersions = nodes.map((commit) =>
        [state.selected === commit.hash ? "open" : "", state.selected === commit.hash && detail !== undefined ? detail.version : 0].join(":")
    );
    if (more) {
        rowVersions.push(`more:${data.loading ? 1 : 0}`);
    }
    return ui.virtualList({
        key: `ghp-history-list-${scope}-${cwd}`,
        w: "full",
        grow: 1,
        minH: 0,
        count: nodes.length + (more ? 1 : 0),
        estimatedRowHeight: ROW,
        gap: 0,
        version: listVersion,
        rowVersions,
        rowKey: (index) => (index < nodes.length ? nodes[index].hash : "more"),
        scrollToIndex: state.scrollTo,
        renderRow: (index) =>
            index < nodes.length
                ? commitRow(app, state, nodes[index], rows[index], lanes, index, overview, pulls === undefined ? undefined : pulls.data, detail)
                : moreRow(app, state),
    });
}

/**
 * The uncommitted work of the repository, right above HEAD, like a commit that is not made yet.
 * @param {GhPanel.App} app
 * @param {any[]} commits
 * @param {GhPanel.Overview | null | undefined} overview
 */
function withWorktree(app, commits, overview) {
    if (overview === null || overview === undefined || overview.files.length === 0 || overview.head === null) {
        return commits;
    }
    const at = commits.findIndex((commit) => commit.hash === overview.head);
    if (at === -1) {
        return commits;
    }
    const worktree = {
        hash: WORKTREE,
        parents: [overview.head],
        author: "",
        email: "",
        date: Date.now() / 1000,
        subject: app.t("history.worktree"),
        refs: [],
    };
    return [...commits.slice(0, at), worktree, ...commits.slice(at)];
}

/**
 * The local branches whose tips the loaded rows show, for their pull requests.
 * @param {any[]} commits
 * @returns {string[]}
 */
function branchNames(commits) {
    const names = new Set();
    for (const commit of commits) {
        for (const ref of commit.refs) {
            if (ref.kind === "local") {
                names.add(ref.name);
            }
        }
    }
    return [...names].sort();
}

/**
 * One commit row, with its details under it when selected.
 * @param {GhPanel.App} app
 * @param {{ limit: number, selected?: string, scrollTo?: number, scope?: string, cwd: string, busy?: string }} state
 * @param {any} commit
 * @param {GraphRow} row
 * @param {number} lanes
 * @param {number} index
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {any} pulls
 * @param {GhPanel.QueryEntry<any> | undefined} detail
 */
function commitRow(app, state, commit, row, lanes, index, overview, pulls, detail) {
    const worktree = commit.hash === WORKTREE;
    const head = !worktree && overview !== null && overview !== undefined && commit.hash === overview.head;
    const kind = worktree ? "worktree" : head ? "head" : commit.parents.length > 1 ? "merge" : "commit";
    const selected = state.selected === commit.hash;
    const badges = refBadges.row(app, commit, overview, pulls, row.color);
    const subject = ui.text(commit.subject, {
        size: 13,
        lineHeight: 18,
        weight: head ? "semibold" : "regular",
        color: worktree ? "text-weak" : "text-base",
        noWrap: true,
        truncate: true,
        grow: 1,
        minW: 40,
    });
    const children = [
        cell.cell(row, lanes, kind, `ghp-history-graph-${commit.hash}`),
        ui.row({ key: `ghp-history-main-${commit.hash}`, grow: 1, minW: 0, align: "center", gap: 4 }, [...badges, subject]),
    ];
    if (!worktree) {
        const I18n = app.ctx.GetService("I18n");
        const meta = `${initials(commit.author)} · ${widgets.ago(app, commit.date * 1000)}`;
        children.push(
            ui.text(meta, { ...META, key: `ghp-history-meta-${commit.hash}`, help: `${commit.author} · ${I18n.Date(commit.date * 1000, "dateTime")}` })
        );
    }
    const line = ui.row(
        {
            key: `ghp-history-commit-${commit.hash}`,
            role: "button",
            label: commit.subject,
            w: "full",
            h: ROW,
            align: "center",
            gap: 6,
            pr: 8,
            hover: "surface-hover",
            selected,
            onPress: (event) => select(app, state, index, commit.hash, event),
        },
        children
    );
    if (!selected) {
        return ui.col({ key: `ghp-history-row-${commit.hash}`, w: "full" }, [line]);
    }
    return ui.col({ key: `ghp-history-row-${commit.hash}`, w: "full" }, [line, details(app, state, commit, row, lanes, overview, detail)]);
}

/**
 * @param {GhPanel.App} app
 * @param {{ limit: number, selected?: string, scrollTo?: number, scope?: string, cwd: string, busy?: string }} state
 * @param {number} index
 * @param {string} hash
 * @param {UiEvent | undefined} event
 */
function select(app, state, index, hash, event) {
    // A pull request chip inside the row handles its own press.
    if (event !== undefined && typeof event.key === "string" && event.key.startsWith("ghp-history-pr-")) {
        return;
    }
    if (hash === WORKTREE) {
        app.nav.show("changes");
        return;
    }
    if (state.selected === hash) {
        state.selected = undefined;
        state.scrollTo = undefined;
    } else {
        state.selected = hash;
        state.scrollTo = index;
    }
    app.signals.changed.Fire();
}

/**
 * @param {GhPanel.App} app
 * @param {{ selected?: string, busy?: string }} state
 * @param {any} commit
 * @param {GraphRow} row
 * @param {number} lanes
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {GhPanel.QueryEntry<any> | undefined} detail
 */
function details(app, state, commit, row, lanes, overview, detail) {
    const I18n = app.ctx.GetService("I18n");
    const cwd = app.repo.cwd();
    const short = commit.hash.slice(0, 7);
    const children = [
        ui.row({ key: `ghp-history-details-head-${commit.hash}`, w: "full", gap: 8, align: "center" }, [
            hashButton(app, commit.hash),
            ui.text(`${commit.author} · ${I18n.Date(commit.date * 1000, "dateTime")}`, {
                size: 12,
                lineHeight: 18,
                color: "text-faint",
                grow: 1,
                minW: 0,
                noWrap: true,
                truncate: true,
            }),
        ]),
    ];
    if (detail !== undefined && detail.data !== undefined) {
        const rest = restOf(detail.data.body);
        if (rest !== "") {
            children.push(
                ui.box({ key: `ghp-history-message-${commit.hash}`, w: "full", maxH: 160, scrollY: true }, [
                    message.block(rest, `ghp-history-message-text-${commit.hash}`),
                ])
            );
        }
        children.push(ui.text(app.t("history.files", { count: detail.data.files.length }), { size: 12, lineHeight: 18, color: "text-faint" }));
        children.push(fileList(detail.data.files, `ghp-history-files-${commit.hash}`));
    } else if (detail !== undefined && detail.error !== undefined) {
        children.push(ui.text(detail.error, { size: 12, lineHeight: 18, color: "text-faint", wrap: true }));
    } else {
        children.push(ui.row({ key: `ghp-history-loading-${commit.hash}`, h: 20, align: "center" }, [ui.loader({ size: 12 })]));
    }
    children.push(buttons(app, state, commit, overview, cwd, short, detail));
    return ui.row(
        {
            key: `ghp-history-details-${commit.hash}`,
            w: "full",
            align: "stretch",
            fill: "surface-1",
            border: "border-weak",
            borderWidth: 1,
        },
        [cell.below(row, lanes, `ghp-history-below-${commit.hash}`), ui.col({ grow: 1, minW: 0, gap: 6, px: 10, pt: 8, pb: 10 }, children)]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {string} hash
 */
function hashButton(app, hash) {
    return ui.box(
        {
            key: `ghp-history-hash-${hash}`,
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
            onPress: () => actions.copy(app, hash),
        },
        [
            ui.icon("copy", { size: 11, color: "icon-weak" }),
            ui.text(hash.slice(0, 7), { size: 11, lineHeight: 16, mono: true, noWrap: true }),
        ]
    );
}

/**
 * @param {any[]} changed
 * @param {string} key
 */
function fileList(changed, key) {
    const rows = changed.slice(0, 50).map((file, index) =>
        ui.row({ key: `${key}-${index}`, h: 20, gap: 8, align: "center" }, [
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
            ui.text(file.path, { size: 11, lineHeight: 16, mono: true, noWrap: true, truncate: true, grow: 1, minW: 0 }),
        ])
    );
    return ui.box({ key, w: "full", maxH: 180, scrollY: true }, [ui.col({ w: "full", gap: 0 }, rows)]);
}

/**
 * Checkout buttons for the branches here, New branch from here, and the More menu.
 * @param {GhPanel.App} app
 * @param {{ busy?: string }} state
 * @param {any} commit
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {string} cwd
 * @param {string} short
 * @param {GhPanel.QueryEntry<any> | undefined} detail
 */
function buttons(app, state, commit, overview, cwd, short, detail) {
    const t = app.t;
    const branch = overview === null || overview === undefined ? null : overview.branch;
    const disabled = state.busy !== undefined;
    const children = commit.refs
        .filter((ref) => ref.kind === "local" && ref.name !== branch)
        .map((ref) =>
            ui.button({
                key: `ghp-history-checkout-${commit.hash}-${ref.name}`,
                text: `${t("history.checkout")} ${ref.name}`,
                size: "small",
                variant: "neutral",
                icon: "branch",
                disabled,
                onPress: () => run(app, state, () => actions.checkout(app, cwd, ref.name, ref.name)),
            })
        );
    children.push(
        ui.button({
            key: `ghp-history-branch-${commit.hash}`,
            text: t("history.branchFrom"),
            size: "small",
            variant: "ghost",
            icon: "branch-out",
            disabled,
            onPress: () => run(app, state, () => actions.newBranch(app, cwd, commit.hash, short)),
        })
    );
    children.push(moreButton(app, state, commit, overview, cwd, short, detail));
    return ui.row({ key: `ghp-history-actions-${commit.hash}`, w: "full", gap: 4, align: "center", wrap: true }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {{ busy?: string }} state
 * @param {any} commit
 * @param {GhPanel.Overview | null | undefined} overview
 * @param {string} cwd
 * @param {string} short
 * @param {GhPanel.QueryEntry<any> | undefined} detail
 */
function moreButton(app, state, commit, overview, cwd, short, detail) {
    const t = app.t;
    const key = `ghp-history-more-${commit.hash}`;
    const disabled = state.busy !== undefined;
    const remote = overview === null || overview === undefined ? null : overview.remote;
    return ui.iconButton({
        key,
        icon: "outline-dots",
        label: t("history.commitActions"),
        help: t("action.more"),
        size: "small",
        variant: "ghost",
        disabled,
        menuTrigger: true,
        onPress: async () => {
            const Menu = app.ctx.GetService("Menu");
            const picked = await Menu.OpenAsync({
                anchorKey: key,
                label: t("history.commitActions"),
                items: [
                    { id: "checkout", title: `${t("history.checkout")} ${short}`, icon: "enter" },
                    { id: "cherry", title: t("history.cherryPick"), icon: "fork" },
                    { id: "revert", title: t("history.revert"), icon: "undo" },
                    { kind: "separator" },
                    { id: "chat", title: t("history.addToChat"), icon: "comment" },
                    { id: "copy", title: t("history.copyHash"), icon: "copy" },
                    { id: "github", title: t("history.openOnGitHub"), icon: "github", enabled: remote !== null },
                ],
            });
            if (picked === null || picked === undefined) {
                return;
            }
            if (picked === "checkout") {
                await run(app, state, () => actions.checkout(app, cwd, commit.hash, short));
            } else if (picked === "cherry") {
                await run(app, state, () => actions.cherryPick(app, cwd, commit.hash));
            } else if (picked === "revert") {
                await run(app, state, () => actions.revert(app, cwd, commit.hash));
            } else if (picked === "chat") {
                actions.attachCommit(app, commit, detail === undefined ? undefined : detail.data);
            } else if (picked === "copy") {
                actions.copy(app, commit.hash);
            } else if (picked === "github") {
                actions.openOnGitHub(app, remote, commit.hash);
            }
        },
    });
}

/**
 * Runs one write with the row's buttons disabled until it ends.
 * @param {GhPanel.App} app
 * @param {{ busy?: string }} state
 * @param {() => Promise<unknown>} work
 */
async function run(app, state, work) {
    if (state.busy !== undefined) {
        return;
    }
    state.busy = "write";
    app.signals.changed.Fire();
    try {
        await work();
    } finally {
        state.busy = undefined;
        app.signals.changed.Fire();
    }
}

/**
 * @param {GhPanel.App} app
 * @param {{ limit: number }} state
 */
function moreRow(app, state) {
    return ui.row({ key: "ghp-history-more-row", w: "full", justify: "center", py: 6 }, [
        ui.button({
            key: "ghp-history-show-more",
            text: app.t("history.more"),
            size: "small",
            variant: "ghost",
            onPress: () => {
                state.limit += MORE;
                app.signals.changed.Fire();
            },
        }),
    ]);
}

/**
 * @param {string} body
 * @returns {string}
 */
function restOf(body) {
    return body.split("\n").slice(1).join("\n").trim();
}

/** @param {string} name */
function initials(name) {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => (part[0] === undefined ? "" : part[0].toUpperCase()))
        .join("");
}

module.exports = { createView };
