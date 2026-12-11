// The Changes view's file sections: conflicted, staged and unstaged files, their actions, and the
// inline diff each opens.

const ui = require("@opencode/ui");
const chat = require("./chat.js");
const diff = require("./diff.js");
const Commit = require("./commit.js");
const { state } = require("./state.js");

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

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.FileChange[]} files
 * @returns {Section[]}
 */
function sectionsOf(app, files) {
    const conflicts = files.filter((file) => file.conflicted);
    const staged = Commit.stagedFiles(files);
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
        if (state.collapsed[section.id] === true) {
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
        version: `${identity}:${state.expanded === undefined ? "" : state.expanded}:${state.busy === undefined ? "" : state.busy}:${app.store.version()}:${app.ctx.GetService("I18n").Locale().id}`,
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
    const open = state.collapsed[section.id] !== true;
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
                disabled: state.busy !== undefined,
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
                    state.collapsed[section.id] = open;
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
    const open = state.expanded === key;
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
            disabled: state.busy !== undefined,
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
                            state.expanded = open ? undefined : key;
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

/** @param {GhPanel.App} app @param {string[]} paths */
function stage(app, paths) {
    const cwd = app.repo.cwd();
    return Commit.write(app, "stage", () => app.rpc.call("stage", { cwd, paths }, { rank: 0 }));
}

/** @param {GhPanel.App} app @param {string[]} paths */
function unstage(app, paths) {
    const cwd = app.repo.cwd();
    return Commit.write(app, "stage", () => app.rpc.call("unstage", { cwd, paths }, { rank: 0 }));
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
    await Commit.write(app, "discard", () =>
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

module.exports = { sectionsOf, rowsOf, fileList };