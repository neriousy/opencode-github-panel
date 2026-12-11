// The branch picker: one searchable dialog with the current branch, recent ones, those with an
// open pull request, the rest locally and the remote copies, and every action a branch has.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Cleanup = require("./cleanup.js");
const Work = require("../work.js");

const DIALOG = "branches-picker";
const RECENT = 5;
const REMOTE_LIMIT = 200;
const ROW_H = 32;
const HEADING_H = 28;

const ROW = Object.freeze({ size: 13, lineHeight: 18, weight: "regular", noWrap: true, truncate: true });
const SUBJECT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true });
const AGE = Object.freeze({ size: 11, lineHeight: 16, tabular: true, color: "text-faint", noWrap: true });
const TRACK = Object.freeze({ size: 11, lineHeight: 16, tabular: true, color: "text-muted", noWrap: true });

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 */
function register(app, state, actions) {
    const filter = app.ctx.CreateEditor("");
    state.picker = { cwd: "", filter, showRemote: false, open: false, opened: 0 };
    filter.Changed.Connect(() => {
        if (state.picker.open) state.version.Fire();
    });
    app.ctx.AddDialog({
        id: DIALOG,
        title: app.t("branches.picker.title"),
        size: "large",
        render: (view) =>
            view.Memo("ghp-branch-picker", pickerVersion(app, state), () => {
                if (!state.picker.open) return null;
                return body(app, view, state, actions);
            }),
        onDismiss: () => {
            state.picker.open = false;
        },
    });
}

/** @param {GhPanel.App} app @param {*} state */
function pickerVersion(app, state) {
    return `${app.signals.changed.Version()}:${state.version.Version()}:${state.picker.filter.Version()}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * Opens the picker for the repository at `cwd`.
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {string} [cwd]
 */
function open(app, state, cwd) {
    const directory = cwd === undefined || cwd === "" ? app.repo.cwd() : cwd;
    if (directory === "") {
        app.ctx.GetService("Toast").Error(app.t("toast.noRepo"));
        return;
    }
    state.picker.cwd = directory;
    state.picker.opened += 1;
    state.picker.showRemote = false;
    state.picker.filter.SetText("");
    state.picker.open = true;
    state.version.Fire();
    app.ctx.GetService("Dialog").Open(DIALOG);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 */
function body(app, view, state, actions) {
    const { t } = app;
    const data = Data.createData(app, state.picker.cwd);
    const overview = app.repo.overview();
    const root = data.root();
    const description =
        overview !== null && overview !== undefined
            ? overview.remote !== null
                ? `${overview.remote.owner}/${overview.remote.repo}`
                : overview.name
            : Data.folderOf(root);
    const rows = rowsOf(app, state, data);
    const loaded = data.branches();
    const busy = state.busy !== undefined;

    const search = ui.row({ key: "ghp-picker-search", w: "full", gap: 4, align: "center", pt: 2, pb: 8 }, [
        ui.field({
            key: "ghp-picker-filter",
            editor: state.picker.filter,
            placeholder: t("branches.branches.search"),
            label: t("branches.branches.search"),
            size: "large",
            grow: 1,
            shrink: true,
            minW: 0,
            clearable: state.picker.filter.Text() !== "",
            focusDown: "ghp-picker-list",
            onSubmit: () => {
                const first = rows.find((row) => row.type === "branch" && !row.branch.current);
                if (first !== undefined) void checkout(app, state, actions, data, first.branch);
            },
        }),
        ui.button({
            key: "ghp-picker-new",
            text: t("branches.action.newBranchShort"),
            size: "small",
            variant: "ghost",
            icon: "plus",
            disabled: busy,
            onPress: view.Handler(async () => {
                const done = await state.run("branch", () => actions.newBranch(root));
                if (done !== undefined) app.ctx.GetService("Dialog").Close();
            }),
        }),
        ui.button({
            key: "ghp-picker-cleanup",
            text: t("branches.cleanup.open"),
            size: "small",
            variant: "ghost",
            icon: "outline-trash",
            disabled: busy || loaded === undefined,
            onPress: () => Cleanup.open(app, state, actions, root),
        }),
    ]);

    let list;
    if (loaded === undefined && data.error() !== undefined) {
        list = ui.col({ key: "ghp-picker-failed", w: "full", grow: 1, px: 8, pt: 8 }, [
            widgets.errorBox(app, data.error(), () => {
                app.store.invalidate(["branches"]);
                state.version.Fire();
            }),
        ]);
    } else if (loaded === undefined) {
        list = ui.col({ key: "ghp-picker-loading", w: "full", grow: 1, center: true, py: 32 }, [ui.loader({ size: 16 })]);
    } else if (rows.length === 0) {
        list = ui.col({ key: "ghp-picker-empty", w: "full", grow: 1, px: 8, pt: 12 }, [
            ui.text(t("branches.branches.empty"), { size: 12, lineHeight: 18, color: "text-faint", wrap: true }),
        ]);
    } else {
        list = ui.listbox(
            { key: "ghp-picker-list", label: t("branches.picker.title"), w: "full", grow: 1, minH: 0, focusGroup: true },
            [
                ui.virtualList({
                    key: `ghp-picker-rows-${state.picker.opened}`,
                    w: "full",
                    h: "full",
                    count: rows.length,
                    estimatedRowHeight: ROW_H,
                    version: rowsKey(app, state, data, rows),
                    rowKey: (index) => rows[index].key,
                    renderRow: (index) => rowNode(app, view, state, actions, data, rows, rows[index], index),
                }),
            ]
        );
    }

    return ui.col({ key: "ghp-picker", w: "full", h: "full" }, [
        ui.dialogHeader({ key: "ghp-picker-header", title: t("branches.picker.title"), description, wrapTitle: false }),
        ui.col({ key: "ghp-picker-body", w: "full", grow: 1, minH: 0, px: 16, pt: 4, pb: 12, gap: 0 }, [search, list]),
    ]);
}

/** A version that changes whenever a row's content could: the filter, branch data, or a write ending. */
function rowsKey(app, state, data, rows) {
    const pulls = data.branchPullsEntry();
    const open = data.pullsEntry();
    const branches = data.branchesEntry();
    // Pull requests, branches and the item behind each badge come from the shared store; any of
    // its answers changing can change a row.
    return `${state.picker.filter.Text()}:${state.picker.showRemote}:${rows.length}:${pulls === undefined ? "" : pulls.version}:${open === undefined ? "" : open.version}:${branches === undefined ? "" : branches.version}:${state.busy ?? ""}:${app.store.version()}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * The rows the picker shows, headings included, in the order Electron built them.
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {ReturnType<typeof Data.createData>} data
 */
function rowsOf(app, state, data) {
    const all = data.branches() ?? [];
    const locals = all.filter((branch) => !branch.remote);
    const query = state.picker.filter.Text().trim().toLowerCase();
    const names = new Set(locals.map((branch) => branch.name));
    const current = locals.filter((branch) => branch.current);
    const others = locals.filter((branch) => !branch.current);
    const recent = others.slice(0, RECENT);
    const rest = others.slice(RECENT);
    const lookup = data.lookup();
    const prs = new Map();
    for (const branch of all) prs.set(branch.name, lookup(Data.shortName(branch), branch.sha));
    const withPull = (branch) => prs.get(branch.name)?.state === "OPEN";
    const pulls = rest.filter(withPull);
    const local = rest.filter((branch) => !withPull(branch));
    const remote = all.filter((branch) => branch.remote && !names.has(Data.shortName(branch)));
    const matches = (branch) => {
        if (query === "") return true;
        const pr = prs.get(branch.name);
        return branch.name.toLowerCase().includes(query) || (pr !== undefined && `#${pr.number}`.startsWith(query));
    };
    /** @type {{ type: string, key: string, section?: string, branch?: GhPanel.Branch }[]} */
    const rows = [];
    const section = (name, list, limit) => {
        const matched = list.filter(matches);
        if (matched.length === 0) return;
        rows.push({ type: "heading", key: `head-${name}`, section: name });
        for (const branch of limit === undefined ? matched : matched.slice(0, limit)) {
            rows.push({ type: "branch", key: `${name}-${branch.name}`, section: name, branch });
        }
    };
    section("current", current);
    section("recent", recent);
    section("pulls", pulls);
    section("local", local);
    if (state.picker.showRemote || query !== "") section("remote", remote, REMOTE_LIMIT);
    const remoteCount = all.filter((branch) => branch.remote).length;
    if (query === "" && remoteCount > 0) rows.push({ type: "more", key: "more" });
    return rows;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {{ type: string, key: string, section?: string, branch?: GhPanel.Branch }[]} rows
 * @param {{ type: string, key: string, section?: string, branch?: GhPanel.Branch }} row
 * @param {number} index
 */
function rowNode(app, view, state, actions, data, rows, row, index) {
    if (row.type === "heading") {
        return ui.row({ key: `ghp-pick-heading-${row.section}`, w: "full", h: HEADING_H, pt: 8, pb: 2, px: 8, align: "end" }, [
            ui.text(app.t(`branches.picker.section.${row.section}`).toUpperCase(), {
                size: 11,
                weight: "semibold",
                lineHeight: 16,
                tracking: 0.44,
                color: "text-muted",
                noWrap: true,
            }),
        ]);
    }
    if (row.type === "more") {
        const remoteCount = (data.branches() ?? []).filter((branch) => branch.remote).length;
        return ui.row(
            {
                key: "ghp-pick-more",
                role: "button",
                label: state.picker.showRemote ? app.t("branches.picker.hideRemote") : app.t("branches.picker.showRemote", { count: remoteCount }),
                w: "full",
                minH: 28,
                mt: 4,
                px: 8,
                gap: 6,
                align: "center",
                radius: 6,
                hover: "surface-hover",
                onPress: () => {
                    state.picker.showRemote = !state.picker.showRemote;
                    state.version.Fire();
                },
            },
            [
                ui.icon(state.picker.showRemote ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                ui.text(
                    state.picker.showRemote
                        ? app.t("branches.picker.hideRemote")
                        : app.t("branches.picker.showRemote", { count: remoteCount }),
                    { size: 12, lineHeight: 18, color: "text-muted", noWrap: true }
                ),
            ]
        );
    }
    return pickerRow(app, view, state, actions, data, row.branch, index);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Branch} branch
 * @param {number} index
 */
function pickerRow(app, view, state, actions, data, branch, index) {
    const { t } = app;
    const pr = data.prOf(branch);
    const busy = state.busy !== undefined;
    const children = [ui.icon(branch.current ? "check" : "github-panel:branches-branch", { size: 14, color: branch.current ? "status-success" : "icon-weak" })];
    children.push(
        ui.text(branch.name, ROW, {
            key: "name",
            weight: branch.current ? "semibold" : "regular",
            color: branch.current ? "text-strong" : "text-base",
            shrink: true,
            minW: 0,
            maxW: 240,
        })
    );
    if (branch.ahead > 0) {
        children.push(ui.text(`↑${branch.ahead}`, TRACK, { key: "ahead", help: t("branches.action.push") }));
    }
    if (branch.behind > 0) {
        children.push(ui.text(`↓${branch.behind}`, TRACK, { key: "behind", help: t("branches.action.pull") }));
    }
    if (branch.gone) {
        children.push(pill(t("branches.branches.gone"), "text-muted"));
    }
    if (branch.worktree !== undefined) {
        children.push(
            ui.row(
                {
                    key: "worktree",
                    gap: 3,
                    align: "center",
                    px: 5,
                    py: 1,
                    radius: 999,
                    border: "border-weak",
                    shrink: true,
                    maxW: 160,
                    help: t("branches.picker.worktreeTitle", { directory: branch.worktree }),
                },
                [
                    ui.icon("folder", { size: 12, color: "icon-weak" }),
                    ui.text(Data.folderOf(branch.worktree), { size: 11, lineHeight: 16, color: "text-muted", noWrap: true, truncate: true, shrink: true, minW: 0 }),
                ]
            )
        );
    }
    if (pr !== undefined) children.push(prBadge(app, pr, Data.repoOf(app.repo.overview()) ?? ""));
    children.push(ui.text(branch.subject, SUBJECT, { key: "subject", grow: 1, minW: 0 }));
    children.push(ui.text(widgets.ago(app, branch.date * 1000), AGE, { key: "age" }));
    const trailing = [];
    if (!branch.current) {
        const label = branch.worktree !== undefined ? t("branches.picker.openWorktree") : t("branches.action.checkout");
        trailing.push(
            ui.iconButton({
                key: `ghp-pick-go-${index}`,
                icon: branch.worktree !== undefined ? "folder" : "enter",
                label,
                size: "small",
                variant: "ghost",
                disabled: busy,
                onPress: () => void checkout(app, state, actions, data, branch),
            })
        );
    }
    trailing.push(
        ui.iconButton({
            key: `ghp-pick-menu-${index}`,
            icon: "outline-dots",
            label: t("branches.picker.rowMenu", { name: branch.name }),
            size: "small",
            variant: "ghost",
            menuTrigger: true,
            disabled: busy,
            onPress: view.Handler(async () => {
                const picked = await openRowMenu(app, state, data, branch, `ghp-pick-menu-${index}`);
                if (picked !== undefined) await runRowAction(app, state, actions, data, branch, picked);
            }),
        })
    );
    children.push(ui.row({ key: "actions", gap: 2, align: "center" }, trailing));
    return ui.option(
        {
            key: `ghp-pick-${branch.name}`,
            direction: "row",
            w: "full",
            h: ROW_H,
            px: 8,
            gap: 8,
            align: "center",
            radius: 6,
            hover: "surface-hover",
            hoverTransition: "instant",
            onPress: () => void checkout(app, state, actions, data, branch),
        },
        children
    );
}

/** @param {string} text @param {Color} color */
function pill(text, color) {
    return ui.row({ key: `pill-${text}`, px: 5, py: 1, radius: 999, border: "border-weak", shrink: true }, [
        ui.text(text, { size: 11, lineHeight: 16, color, noWrap: true }),
    ]);
}

/**
 * The branch's pull request as a chip, opening its tab; a modified click opens GitHub.
 * @param {GhPanel.App} app
 * @param {GhPanel.PullRequest} pr
 * @param {string} repo
 */
function prBadge(app, pr, repo) {
    const look = widgets.stateLook({ kind: "pr", state: pr.state, draft: pr.draft });
    // The pull request's own repository, which a session switch cannot change under this badge.
    const target = Data.itemRefOf(pr.url)?.repo ?? repo;
    return ui.row(
        {
            key: `pr-badge-${pr.number}`,
            role: "button",
            label: `#${pr.number} ${pr.title}`,
            help: pr.title,
            gap: 3,
            align: "center",
            shrink: true,
            px: 4,
            py: 1,
            radius: 4,
            hover: "surface-hover",
            onPress: (event) => {
                if (event.meta === true || event.ctrl === true) {
                    app.ctx.GetService("System").OpenExternal(pr.url);
                    return;
                }
                if (target !== "") app.nav.openItem({ repo: target, number: pr.number, kind: "pr" });
            },
        },
        [
            ui.icon(look.icon, { size: 14, color: look.color }),
            ui.text(`#${pr.number}`, { size: 12, lineHeight: 18, tabular: true, noWrap: true }),
        ]
    );
}

/**
 * Opens a branch's own menu and returns the id picked.
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Branch} branch
 * @param {string} anchorKey
 * @returns {Promise<string | undefined>}
 */
async function openRowMenu(app, state, data, branch, anchorKey) {
    const { t } = app;
    const overview = app.repo.overview();
    const current = overview === null || overview === undefined ? null : overview.branch;
    const remote = overview === null || overview === undefined ? null : overview.remote;
    const pr = data.prOf(branch);
    const busy = state.busy !== undefined;
    /** @type {MenuEntry[]} */
    const items = [];
    if (branch.worktree !== undefined) {
        items.push({ id: "worktree", title: t("branches.picker.openWorktree"), icon: "folder" });
    } else {
        items.push({ id: "checkout", title: t("branches.action.checkout"), icon: "enter", enabled: !branch.current && !busy });
    }
    items.push({ id: "from", title: t("branches.action.branchFrom"), icon: "plus", enabled: !busy });
    items.push({ kind: "separator" });
    items.push({
        id: "merge",
        title: t("branches.action.mergeInto") + (current !== null ? ` (${current})` : ""),
        icon: "split",
        enabled: !branch.current && current !== null && !busy,
    });
    items.push({ id: "rebase", title: t("branches.action.rebaseOnto"), icon: "split", enabled: !branch.current && current !== null && !busy });
    if (!branch.remote) {
        items.push({ id: "push", title: t("branches.action.pushBranch"), icon: "github-panel:branches-push", enabled: !busy });
    }
    items.push({ kind: "separator" });
    if (pr !== undefined) {
        items.push({ id: "pr", title: `${t("action.openPr")} #${pr.number}`, icon: "github" });
    } else {
        items.push({ id: "create-pr", title: t("branches.action.createPr"), icon: "github", enabled: branch.current && remote !== null && !busy });
    }
    items.push({ id: "github", title: t("branches.action.openOnGitHub"), icon: "arrow-up-right", enabled: remote !== null });
    items.push({ id: "copy", title: t("branches.action.copyName"), icon: "copy" });
    items.push({ kind: "separator" });
    if (branch.remote) {
        items.push({ id: "delete-remote", title: t("branches.action.deleteRemote"), icon: "outline-trash", enabled: !busy, danger: true });
    } else {
        items.push({
            id: "delete",
            title: t(branch.worktree !== undefined ? "branches.picker.deleteInWorktree" : "branches.action.delete"),
            icon: "outline-trash",
            enabled: !branch.current && branch.worktree === undefined && !busy,
            danger: true,
        });
    }
    const picked = await app.ctx.GetService("Menu").OpenAsync({ anchorKey, label: t("action.more"), items });
    return picked === null ? undefined : picked;
}

/**
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Branch} branch
 * @param {string} id
 */
async function runRowAction(app, state, actions, data, branch, id) {
    const { t } = app;
    const cwd = data.root();
    const overview = app.repo.overview();
    const remote = overview === null || overview === undefined ? null : overview.remote;
    if (id === "worktree" || id === "checkout") {
        await checkout(app, state, actions, data, branch);
        return;
    }
    if (id === "from") {
        const done = await state.run("branch", () => actions.newBranch(cwd, { ref: branch.name, label: branch.name }));
        if (done !== undefined) app.ctx.GetService("Dialog").Close();
        return;
    }
    if (id === "merge") {
        await state.run("merge", () => actions.merge(cwd, branch.name));
        return;
    }
    if (id === "rebase") {
        await state.run("rebase", () => actions.rebase(cwd, branch.name));
        return;
    }
    if (id === "push") {
        await state.run("push", () => actions.pushBranch(cwd, branch.name));
        return;
    }
    if (id === "pr" || id === "create-pr") {
        app.ctx.GetService("Dialog").Close();
        const pr = data.prOf(branch);
        if (id === "pr" && pr !== undefined) {
            app.ctx.GetService("System").OpenExternal(pr.url);
            return;
        }
        await Work.createPullRequest(app);
        return;
    }
    if (id === "github") {
        if (remote !== null) {
            const path = Data.shortName(branch).split("/").map(encodeURIComponent).join("/");
            app.ctx.GetService("System").OpenExternal(`${remote.web}/tree/${path}`);
        }
        return;
    }
    if (id === "copy") {
        actions.copy(Data.shortName(branch));
        return;
    }
    if (id === "delete-remote") {
        await state.run("delete", () => actions.deleteRemoteBranch(cwd, branch.name));
        return;
    }
    if (id === "delete") {
        await state.run("delete", () => actions.deleteBranch(cwd, branch.name));
    }
}

/**
 * Switches to a branch, or opens the worktree its folder is checked out in.
 * @param {GhPanel.App} app
 * @param {*} state
 * @param {*} actions
 * @param {ReturnType<typeof Data.createData>} data
 * @param {GhPanel.Branch} branch
 */
async function checkout(app, state, actions, data, branch) {
    if (branch.current) return;
    if (branch.worktree !== undefined) {
        app.ctx.GetService("Dialog").Close();
        actions.openFolder(branch.worktree);
        return;
    }
    const done = await state.run("checkout", () => actions.checkoutBranch(data.root(), branch, data.names()));
    if (done !== undefined) app.ctx.GetService("Dialog").Close();
}

module.exports = { register, open };
