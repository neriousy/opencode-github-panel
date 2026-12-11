// Changes view: the commit box, staged, unstaged and conflicted files with their inline diffs,
// and the commits on this branch that no remote has yet. Ported from ChangesView in
// src/panel.tsx.

const ui = require("@opencode/ui");
const branches = require("./branches.js");
const widgets = require("../widgets.js");
const chat = require("./changes/chat.js");
const diff = require("./changes/diff.js");

const SECTION_TEXT = Object.freeze({
    size: 11,
    weight: "semibold",
    lineHeight: 16,
    tracking: 0.04,
    color: "text-muted",
    noWrap: true,
    truncate: true,
});
const COUNT_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", tabular: true });
const NAME_TEXT = Object.freeze({ size: 13, lineHeight: 18, noWrap: true, truncate: true, shrink: true, maxW: 240 });
const DIR_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 });
const STATUS_TEXT = Object.freeze({ size: 11, weight: "bold", lineHeight: 16, mono: true, w: 12, textAlign: "center" });
const META_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true });
const CLEAN_TEXT = Object.freeze({ size: 13, lineHeight: 18, color: "text-weak", textAlign: "center", wrap: true });

/**
 * One commit on the current branch that no remote has (`outgoing` in src/schemas.ts).
 * @typedef {Object} OutgoingCommit
 * @property {string} hash
 * @property {string[]} parents
 * @property {string} author
 * @property {string} email
 * @property {number} date
 * @property {string} subject
 */

/**
 * @typedef {Object} FileAction
 * @property {string} icon
 * @property {string} label
 * @property {string} [bulk] shown as the section's own action
 * @property {(files: GhPanel.FileChange[]) => void} run
 */

/**
 * @typedef {Object} Section
 * @property {"conflict" | "staged" | "unstaged"} id
 * @property {string} title
 * @property {GhPanel.FileChange[]} files
 * @property {FileAction[]} actions
 */

/** @typedef {{ kind: "head", section: Section } | { kind: "file", section: Section, file: GhPanel.FileChange }} ListRow */

/** @type {string | undefined} */
let busy;
/** @type {string | undefined} */
let expanded;
const collapsed = { conflict: false, staged: false, unstaged: false, unpushed: false };

/** @param {GhPanel.App} app */
function register(app) {
    const message = app.ctx.CreateEditor("");
    app.ctx.GetService("Sessions").RoutedChanged.Connect(() => {
        message.SetText("");
        expanded = undefined;
        collapsed.conflict = false;
        collapsed.staged = false;
        collapsed.unstaged = false;
        collapsed.unpushed = false;
    });
    app.nav.views.changes = (view) => changesView(app, view, message);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 */
function changesView(app, view, message) {
    const overview = app.repo.overview();
    const children = [];
    const bar = branches.branchBar(app, view);
    if (bar !== null && bar !== undefined) {
        children.push(bar);
    }
    if (overview === undefined) {
        const error = app.repo.error();
        children.push(
            error === undefined
                ? widgets.loading(app.t("repo.loading"), "ghp-changes-loading")
                : widgets.errorBox(app, error, () => app.repo.refresh())
        );
    } else if (overview === null) {
        children.push(widgets.empty(app.t("repo.none"), undefined, "branch"));
    } else {
        children.push(scrollBody(app, view, message, overview));
    }
    return ui.col({ key: "ghp-changes", w: "full", grow: 1, minH: 0 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 */
function scrollBody(app, view, message, overview) {
    const empty = overview.files.length === 0;
    const rows = empty ? [] : rowsOf(sectionsOf(app, overview.files));
    const children = [empty ? cleanState(app, view, overview) : commitBox(app, view, message)];
    if (rows.length > 0) {
        children.push(fileList(app, view, rows));
    }
    const commits = unpushedSection(app, view, message, overview);
    if (commits !== null) {
        children.push(commits);
    }
    return ui.col({ key: "ghp-changes-scroll", w: "full", grow: 1, minH: 0, scrollY: true, pb: 8 }, children);
}

/* Commit box */

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 */
function commitBox(app, view, message) {
    return view.Memo("ghp-changes-commit", `${message.Version()}:${app.signals.changed.Version()}`, () => {
        const overview = app.repo.overview();
        if (overview === null || overview === undefined || overview.files.length === 0) {
            return null;
        }
        const staged = stagedFiles(overview.files).length;
        const ready = canCommit(overview, message);
        return ui.col({ key: "ghp-commit-box", w: "full", gap: 6, pad: 8 }, [
            ui.field({
                key: "ghp-commit-message",
                editor: message,
                multiline: true,
                minH: 56,
                label: app.t("changes.message"),
                placeholder: app.t("changes.placeholder"),
                onSubmit: view.Handler(() => {
                    const current = app.repo.overview();
                    if (current !== null && current !== undefined && canCommit(current, message)) {
                        task.spawn(() => commit(app, message, {}));
                    }
                }),
            }),
            ui.row({ key: "ghp-commit-actions", w: "full", gap: 4, align: "center" }, [
                ui.button({
                    key: "ghp-commit-main",
                    grow: 1,
                    size: "small",
                    variant: "contrast",
                    icon: "check",
                    text: staged > 0 ? app.t("changes.commit") : app.t("changes.commitAll"),
                    loading: busy === "commit",
                    disabled: !ready,
                    onPress: view.Handler(() => commit(app, message, {})),
                }),
                ui.iconButton({
                    key: "ghp-commit-options",
                    icon: "chevron-down",
                    label: app.t("changes.commitOptions"),
                    size: "small",
                    variant: "ghost",
                    menuTrigger: true,
                    onPress: view.Handler(() => commitMenu(app, message)),
                }),
            ]),
        ]);
    });
}

/**
 * @param {GhPanel.Overview} overview
 * @param {Editor} message
 */
function canCommit(overview, message) {
    return (
        overview.files.length > 0 &&
        message.Text().trim() !== "" &&
        !overview.files.some((file) => file.conflicted) &&
        busy === undefined
    );
}

/**
 * @param {GhPanel.App} app
 * @param {Editor} message
 */
async function commitMenu(app, message) {
    const overview = app.repo.overview();
    if (overview === null || overview === undefined) {
        return;
    }
    const blocked = busy !== undefined || overview.files.some((file) => file.conflicted);
    const ready = canCommit(overview, message);
    const Menu = app.ctx.GetService("Menu");
    const picked = await Menu.OpenAsync({
        anchorKey: "ghp-commit-options",
        label: app.t("changes.commitOptions"),
        side: "bottom",
        align: "end",
        items: [
            { id: "push", title: app.t("changes.commitPush"), icon: "cloud-upload", enabled: ready },
            { id: "all", title: app.t("changes.commitAll"), icon: "checklist", enabled: ready },
            { id: "amend", title: app.t("changes.amend"), icon: "edit", enabled: overview.head !== null && !blocked },
        ],
    });
    if (picked === "push") {
        await commit(app, message, { push: true });
    } else if (picked === "all") {
        await commit(app, message, { all: true });
    } else if (picked === "amend") {
        await commit(app, message, { amend: true });
    }
}

/**
 * Commits the box's message, optionally amending, staging everything or pushing right after.
 * @param {GhPanel.App} app
 * @param {Editor} message
 * @param {{ amend?: boolean, all?: boolean, push?: boolean }} options
 */
async function commit(app, message, options) {
    if (busy !== undefined) {
        return;
    }
    const overview = app.repo.overview();
    if (overview === null || overview === undefined || overview.files.some((file) => file.conflicted)) {
        return;
    }
    const text = message.Text().trim();
    const amend = options.amend === true;
    if (!amend && !canCommit(overview, message)) {
        return;
    }
    if (amend && overview.head === null) {
        return;
    }
    // The last commit is already on the remote: amending it means a force push later.
    if (amend && overview.upstream !== null && overview.ahead === 0) {
        const Dialog = app.ctx.GetService("Dialog");
        const okay = await Dialog.ConfirmAsync({
            title: app.t("changes.amendPushed"),
            body: app.t("changes.amendPushedDescription"),
            confirmLabel: app.t("changes.amend"),
            destructive: true,
        });
        if (!okay) {
            return;
        }
    }
    // Amending takes only what is staged; sweeping in every change would rewrite history.
    const all = options.all === undefined ? !amend && stagedFiles(overview.files).length === 0 : options.all === true;
    const pushed = options.push === true;
    const done = await write(
        app,
        "commit",
        async () => {
            await app.rpc.call("commit", { cwd: overview.root, message: text, amend, all }, { rank: 0 });
            if (pushed) {
                await app.rpc.call("push", { cwd: overview.root, force: false }, { rank: 0 });
            }
            return true;
        },
        app.t(pushed ? "changes.pushed" : "changes.committed")
    );
    if (done) {
        message.SetText("");
    }
}

/* Clean tree */

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Overview} overview
 */
function cleanState(app, view, overview) {
    const children = [
        ui.icon("circle-check", { size: 20, color: "status-success" }),
        ui.text(app.t("changes.clean"), CLEAN_TEXT),
    ];
    if (overview.upstream !== null && (overview.behind > 0 || overview.ahead > 0)) {
        const buttons = [];
        if (overview.behind > 0) {
            buttons.push(
                ui.button({
                    key: "ghp-clean-pull",
                    size: "small",
                    variant: "neutral",
                    icon: "download",
                    text: app.t("changes.pullCount", { count: overview.behind }),
                    loading: busy === "pull",
                    disabled: busy !== undefined,
                    onPress: view.Handler(() => pull(app)),
                })
            );
        }
        if (overview.ahead > 0) {
            buttons.push(
                ui.button({
                    key: "ghp-clean-push",
                    size: "small",
                    variant: "neutral",
                    icon: "cloud-upload",
                    text: app.t("changes.pushCount", { count: overview.ahead }),
                    loading: busy === "push",
                    disabled: busy !== undefined,
                    onPress: view.Handler(() => push(app)),
                })
            );
        }
        children.push(ui.row({ key: "ghp-clean-next", gap: 6, wrap: true, justify: "center" }, buttons));
    }
    return ui.col({ key: "ghp-changes-clean", w: "full", center: true, gap: 6, pad: 24 }, children);
}

/* File sections */

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.FileChange[]} files
 * @returns {Section[]}
 */
function sectionsOf(app, files) {
    const conflicts = files.filter((file) => file.conflicted);
    const staged = stagedFiles(files);
    const unstaged = files.filter((file) => !file.conflicted && (file.untracked || file.worktree !== "."));
    return [
        {
            id: "conflict",
            title: app.t("changes.conflicts"),
            files: conflicts,
            actions: [
                { icon: "bubble-5", label: app.t("changes.addToChat"), run: (list) => void chat.attachDiff(app, list[0], false) },
                { icon: "check", label: app.t("changes.stage"), run: (list) => void stage(app, list.map((file) => file.path)) },
            ],
        },
        {
            id: "staged",
            title: app.t("changes.staged"),
            files: staged,
            actions: [
                { icon: "bubble-5", label: app.t("changes.addToChat"), run: (list) => void chat.attachDiff(app, list[0], true) },
                {
                    icon: "minus",
                    label: app.t("changes.unstage"),
                    bulk: app.t("changes.unstageAll"),
                    run: (list) => void unstage(app, list.map((file) => file.path)),
                },
            ],
        },
        {
            id: "unstaged",
            title: app.t("changes.unstaged"),
            files: unstaged,
            actions: [
                { icon: "bubble-5", label: app.t("changes.addToChat"), run: (list) => void chat.attachDiff(app, list[0], false) },
                {
                    icon: "outline-undo",
                    label: app.t("changes.discard"),
                    bulk: app.t("changes.discardAll"),
                    run: (list) => void discard(app, list),
                },
                {
                    icon: "plus",
                    label: app.t("changes.stage"),
                    bulk: app.t("changes.stageAll"),
                    run: (list) => void stage(app, list.map((file) => file.path)),
                },
            ],
        },
    ];
}

/** @param {GhPanel.FileChange[]} files */
function stagedFiles(files) {
    return files.filter((file) => !file.conflicted && !file.untracked && file.index !== ".");
}

/**
 * The section headers and, while open, their files, as rows of one list.
 * @param {Section[]} sections
 * @returns {ListRow[]}
 */
function rowsOf(sections) {
    /** @type {ListRow[]} */
    const rows = [];
    for (const section of sections) {
        if (section.files.length === 0) {
            continue;
        }
        rows.push({ kind: "head", section });
        if (collapsed[section.id] === true) {
            continue;
        }
        for (const file of section.files) {
            rows.push({ kind: "file", section, file });
        }
    }
    return rows;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {ListRow[]} rows
 */
function fileList(app, view, rows) {
    const identity = rows.map((row) => (row.kind === "head" ? row.section.id : `${row.file.path}:${row.file.index}${row.file.worktree}`)).join("|");
    return ui.virtualList({
        key: "ghp-changes-files",
        w: "full",
        count: rows.length,
        estimatedRowHeight: 26,
        version: `${identity}:${expanded === undefined ? "" : expanded}:${busy === undefined ? "" : busy}:${app.store.version()}`,
        scrollY: false,
        rowKey: (index) => {
            const row = rows[index];
            return row.kind === "head" ? `ghp-section-${row.section.id}` : `ghp-file-${row.section.id}:${row.file.path}`;
        },
        renderRow: (index) => rowNode(app, view, rows[index]),
    });
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {ListRow} row
 */
function rowNode(app, view, row) {
    return row.kind === "head" ? sectionHeader(app, view, row.section) : fileRow(app, view, row.section, row.file);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Section} section
 */
function sectionHeader(app, view, section) {
    const open = collapsed[section.id] !== true;
    const bulk = section.actions
        .filter((action) => action.bulk !== undefined)
        .map((action) =>
            ui.iconButton({
                key: `ghp-section-${section.id}-${action.icon}`,
                icon: action.icon,
                label: action.bulk,
                help: action.bulk,
                size: "small",
                variant: "ghost",
                disabled: busy !== undefined,
                onPress: view.Handler(() => action.run(section.files)),
            })
        );
    return ui.row({ key: `ghp-section-${section.id}`, w: "full", h: 28, gap: 2, align: "center", pl: 4, pr: 8 }, [
        ui.row(
            {
                key: `ghp-section-${section.id}-toggle`,
                role: "button",
                label: section.title,
                grow: 1,
                minW: 0,
                h: "full",
                gap: 6,
                align: "center",
                px: 4,
                radius: 5,
                hover: "surface-hover",
                onPress: view.Handler(() => {
                    collapsed[section.id] = open;
                    app.signals.changed.Fire();
                }),
            },
            [
                ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                ui.text(section.title, SECTION_TEXT, { grow: 1 }),
                ui.text(String(section.files.length), COUNT_TEXT),
            ]
        ),
        ...bulk,
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Section} section
 * @param {GhPanel.FileChange} file
 */
function fileRow(app, view, section, file) {
    const key = `${section.id}:${file.path}`;
    const open = expanded === key;
    const trimmed = file.path.replace(/\/$/, "");
    const slash = trimmed.lastIndexOf("/");
    const name = slash === -1 ? trimmed : trimmed.slice(slash + 1);
    const renamed = file.origPath === null ? "" : `${file.origPath} →`;
    const folder = [renamed, slash === -1 ? "" : trimmed.slice(0, slash)].filter(Boolean).join(" ");
    const letter = statusLetter(section.id, file);
    const actions = section.actions.map((action) =>
        ui.iconButton({
            key: `ghp-file-${section.id}-${action.icon}-${file.path}`,
            icon: action.icon,
            label: action.label,
            help: action.label,
            size: "small",
            variant: "ghost",
            disabled: busy !== undefined,
            onPress: view.Handler(() => action.run([file])),
        })
    );
    const children = [
        ui.row(
            {
                key: `ghp-file-row-${key}`,
                w: "full",
                h: 26,
                pl: 8,
                pr: 4,
                gap: 2,
                align: "center",
                radius: 4,
                hover: "surface-hover",
                hoverGroup: true,
                selected: open,
            },
            [
                ui.row(
                    {
                        key: `ghp-file-open-${key}`,
                        role: "button",
                        label: `${letter} ${file.path}`,
                        grow: 1,
                        minW: 0,
                        h: "full",
                        gap: 8,
                        align: "center",
                        onPress: view.Handler(() => {
                            expanded = open ? undefined : key;
                            app.signals.changed.Fire();
                        }),
                    },
                    [
                        ui.text(letter, STATUS_TEXT, { color: statusColor(letter) }),
                        ui.text(file.path.endsWith("/") ? `${name}/` : name, NAME_TEXT),
                        folder === "" ? ui.box({ grow: 1 }) : ui.text(folder, DIR_TEXT),
                    ]
                ),
                ui.row({ key: `ghp-file-actions-${key}`, gap: 0, align: "center", revealOnHover: true }, actions),
            ]
        ),
    ];
    if (open) {
        children.push(diff.block(app, file, section.id === "staged"));
    }
    return ui.col({ key: `ghp-file-${key}`, w: "full" }, children);
}

/** @param {"conflict" | "staged" | "unstaged"} section @param {GhPanel.FileChange} file */
function statusLetter(section, file) {
    if (section === "conflict") {
        return "!";
    }
    if (section === "staged") {
        return file.index;
    }
    return file.untracked ? "U" : file.worktree;
}

/** @param {string} letter @returns {Color} */
function statusColor(letter) {
    if (letter === "M" || letter === "T") {
        return "status-warning";
    }
    if (letter === "A" || letter === "U" || letter === "?") {
        return "status-success";
    }
    if (letter === "D" || letter === "!") {
        return "status-danger";
    }
    if (letter === "R" || letter === "C") {
        return "status-info";
    }
    return "text-weak";
}

/* Unpushed commits */

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 */
function unpushedSection(app, view, message, overview) {
    // A commit, push or switch shows in the overview first; the fingerprint reads what is unpushed again at once.
    const fingerprint = `${overview.branch}\n${overview.head}\n${overview.upstream}\n${overview.ahead}`;
    const entry = app.store.query(
        ["changes", overview.root, "outgoing", fingerprint],
        (rank) => app.rpc.call("outgoing", { cwd: overview.root }, { rank }),
        { staleMs: 10_000, enabled: overview.branch !== null }
    );
    const outgoing = /** @type {{ unpushed: OutgoingCommit[] } | undefined} */ (entry.data);
    const commits = outgoing === undefined ? [] : outgoing.unpushed;
    if (commits.length === 0) {
        return null;
    }
    const open = collapsed.unpushed !== true;
    const rows = open ? commits.map((commit) => unpushedRow(app, view, message, overview, commit)) : [];
    return ui.col({ key: "ghp-unpushed", w: "full", pb: 8 }, [
        ui.row({ key: "ghp-unpushed-head", w: "full", h: 28, gap: 2, align: "center", pl: 4, pr: 8 }, [
            ui.row(
                {
                    key: "ghp-unpushed-toggle",
                    role: "button",
                    label: app.t("changes.unpushed"),
                    grow: 1,
                    minW: 0,
                    h: "full",
                    gap: 6,
                    align: "center",
                    px: 4,
                    radius: 5,
                    hover: "surface-hover",
                    onPress: view.Handler(() => {
                        collapsed.unpushed = open;
                        app.signals.changed.Fire();
                    }),
                },
                [
                    ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                    ui.text(app.t("changes.unpushed"), SECTION_TEXT, { grow: 1 }),
                    ui.text(commits.length >= 50 ? "50+" : String(commits.length), COUNT_TEXT),
                ]
            ),
            ui.iconButton({
                key: "ghp-unpushed-push",
                icon: "cloud-upload",
                label: app.t("changes.push"),
                help: overview.upstream === null ? app.t("changes.publish") : app.t("changes.push"),
                size: "small",
                variant: "ghost",
                disabled: busy !== undefined,
                onPress: view.Handler(() => push(app)),
            }),
        ]),
        ...rows,
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {Editor} message
 * @param {GhPanel.Overview} overview
 * @param {OutgoingCommit} entry
 */
function unpushedRow(app, view, message, overview, entry) {
    // Only the commit HEAD points at, and not a merge: undoing anything else would rewrite more than the last step.
    const undoable = entry.hash === overview.head && entry.parents.length === 1;
    const actions = undoable
        ? ui.row({ key: `ghp-unpushed-actions-${entry.hash}`, gap: 0, align: "center" }, [
              ui.iconButton({
                  key: `ghp-unpushed-amend-${entry.hash}`,
                  icon: "edit",
                  label: app.t("changes.amendStaged"),
                  help: app.t("changes.amendStaged"),
                  size: "small",
                  variant: "ghost",
                  disabled: busy !== undefined,
                  onPress: view.Handler(() => commit(app, message, { amend: true })),
              }),
              ui.iconButton({
                  key: `ghp-unpushed-undo-${entry.hash}`,
                  icon: "outline-undo",
                  label: app.t("changes.undo"),
                  help: app.t("changes.undo"),
                  size: "small",
                  variant: "ghost",
                  disabled: busy !== undefined,
                  onPress: view.Handler(() => undoCommit(app, message, entry)),
              }),
          ])
        : null;
    return ui.row(
        {
            key: `ghp-unpushed-${entry.hash}`,
            w: "full",
            h: 26,
            pl: 16,
            pr: 4,
            gap: 2,
            align: "center",
            hover: "surface-hover",
        },
        [
            ui.row(
                {
                    key: `ghp-unpushed-open-${entry.hash}`,
                    role: "button",
                    label: entry.subject,
                    help: `${entry.author} · ${new Date(entry.date * 1000).toLocaleString()}`,
                    grow: 1,
                    minW: 0,
                    h: "full",
                    gap: 10,
                    align: "center",
                    onPress: view.Handler(() => app.nav.show("graph")),
                },
                [
                    ui.text(entry.subject, { size: 13, lineHeight: 18, noWrap: true, truncate: true, grow: 1, minW: 0 }),
                    ui.text(entry.hash.slice(0, 7), META_TEXT, { mono: true }),
                    ui.text(widgets.ago(app, entry.date * 1000), META_TEXT),
                ]
            ),
            actions,
        ]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {Editor} message
 * @param {OutgoingCommit} commit
 */
async function undoCommit(app, message, commit) {
    const Dialog = app.ctx.GetService("Dialog");
    const okay = await Dialog.ConfirmAsync({
        title: app.t("changes.undoTitle"),
        body: app.t("changes.undoDescription", { subject: commit.subject }),
        confirmLabel: app.t("changes.undo"),
    });
    if (!okay) {
        return;
    }
    const cwd = app.repo.cwd();
    const done = await write(app, "undo", () => app.rpc.call("undoCommit", { cwd }, { rank: 0 }), app.t("changes.undone"));
    if (done && message.Text().trim() === "") {
        message.SetText(commit.subject);
    }
}

/* Writes */

/**
 * Runs one git write with the busy marker and a refresh after it, as ChangesView's `run` does.
 * @param {GhPanel.App} app
 * @param {string} id
 * @param {() => Promise<boolean>} work
 * @param {string} [success]
 * @returns {Promise<boolean>} whether the write succeeded
 */
async function write(app, id, work, success) {
    if (busy !== undefined) {
        return false;
    }
    busy = id;
    app.signals.changed.Fire();
    let done = false;
    try {
        done = await widgets.attempt(app, work, success);
    } finally {
        busy = undefined;
        app.store.invalidate(["changes"]);
        app.repo.refresh();
        app.signals.changed.Fire();
    }
    return done;
}

/** @param {GhPanel.App} app @param {string[]} paths */
function stage(app, paths) {
    const cwd = app.repo.cwd();
    return write(app, "stage", () => app.rpc.call("stage", { cwd, paths }, { rank: 0 }));
}

/** @param {GhPanel.App} app @param {string[]} paths */
function unstage(app, paths) {
    const cwd = app.repo.cwd();
    return write(app, "stage", () => app.rpc.call("unstage", { cwd, paths }, { rank: 0 }));
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.FileChange[]} files
 */
async function discard(app, files) {
    const Dialog = app.ctx.GetService("Dialog");
    const target = files.length === 1 ? files[0].path : app.t("changes.allFiles", { count: files.length });
    const okay = await Dialog.ConfirmAsync({
        title: app.t("changes.discardTitle", { target }),
        body: app.t("changes.discardDescription"),
        confirmLabel: app.t("changes.discard"),
        destructive: true,
    });
    if (!okay) {
        return;
    }
    const cwd = app.repo.cwd();
    await write(app, "discard", () =>
        app.rpc.call(
            "discard",
            {
                cwd,
                tracked: files.filter((file) => !file.untracked).map((file) => file.path),
                untracked: files.filter((file) => file.untracked).map((file) => file.path),
            },
            { rank: 0 }
        )
    );
}

/** @param {GhPanel.App} app */
function push(app) {
    const cwd = app.repo.cwd();
    return write(app, "push", () => app.rpc.call("push", { cwd, force: false }, { rank: 0 }), app.t("changes.pushed"));
}

/** @param {GhPanel.App} app */
function pull(app) {
    const cwd = app.repo.cwd();
    return write(app, "pull", () => app.rpc.call("pull", { cwd }, { rank: 0 }), app.t("changes.pulled"));
}

module.exports = { register };