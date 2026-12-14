// The Checks section of a pull request: status checks grouped by outcome, failing first, and the
// GitHub Actions runs of the pull request's latest commit.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Folds = require("./folds.js");
const State = require("./state.js");

const STATES = ["failure", "pending", "success", "skipped"];
/** @type {Record<string, Color>} */
const DOT = { success: "status-success", failure: "status-danger", pending: "status-warning", skipped: "icon-weak" };
const SMALL = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, tabular: true });
const TITLE = Object.freeze({ size: 12, weight: "semibold", lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true });

/** @param {GhPanel.Item} item */
function keyOf(item) {
    return `${item.repo}#${item.number}`;
}

/**
 * The Checks section.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @returns {UiNode | null}
 */
function section(app, view, item) {
    if (item.kind !== "pr" || item.pr === null || item.pr === undefined) {
        return null;
    }
    const runsEntry = Data.runs(app, item);
    const folds = Folds.of(app, `checks:${keyOf(item)}`);
    const version = [
        State.version(app),
        runsEntry.version,
        app.prefs.get().foldItems === true ? 1 : 0,
        app.store.version(),
        folds.version(),
        app.ctx.GetService("I18n").Locale().id,
    ].join(":");
    return view.Memo(`ghp-pr-checks-${item.repo}-${item.number}`, version, () => build(app, view, item, folds));
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {ReturnType<typeof Folds.of>} folds
 */
function build(app, view, item, folds) {
    const pr = item.pr;
    if (pr === null || pr === undefined) {
        return null;
    }
    const rows = [];
    if (pr.checks.some((check) => check.state === "pending")) {
        State.later(app, `checks:${keyOf(item)}`, 30_000, () => app.store.invalidate(["item", item.repo, item.number]));
    }
    if (pr.checks.length === 0) {
        rows.push(ui.text(app.t("pr.checks.none"), { key: "pr-checks-none", size: 12, lineHeight: 18, color: "text-faint", px: 2 }));
    }
    for (const state of STATES) {
        const checks = pr.checks.filter((check) => check.state === state);
        if (checks.length === 0) {
            continue;
        }
        const open = folds.flag(`checks:${state}`, state === "failure" || state === "pending");
        rows.push(group(app, `checks-${state}`, app.t(`pr.checks.${state}`, { count: checks.length }), undefined, open, () =>
            folds.setFlag(`checks:${state}`, !open), state, checks.map((check) => checkRow(app, item, check))
        ));
    }
    if (!pr.cross) {
        rows.push(
            view.Memo(
                `ghp-pr-runs-${item.number}`,
                // Busy buttons and loaders inside the group follow the shared signal too.
                `${State.version(app)}:${Data.runs(app, item).version}:${folds.version()}:${app.ctx.GetService("I18n").Locale().id}`,
                () => runsGroup(app, item, folds)
            )
        );
    }
    return ui.col({ key: "pr-checks", w: "full", grow: 1, minH: 0, gap: 2, px: 6, pb: 12, scrollY: true }, rows);
}

/**
 * A foldable group of checks or runs.
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {string} title
 * @param {number | undefined} count
 * @param {boolean} open
 * @param {() => void} onToggle
 * @param {string} [dotState]
 * @param {UiNode[]} [children]
 * @param {UiNode[]} [trailing]
 */
function group(app, key, title, count, open, onToggle, dotState, children, trailing) {
    const head = [Folds.chevron(open)];
    if (dotState !== undefined) {
        head.push(ui.box({ key: `${key}-dot`, w: 8, h: 8, radius: 4, fill: DOT[dotState] }));
    }
    head.push(ui.text(title, TITLE, { grow: 1, minW: 0 }));
    if (count !== undefined) {
        head.push(ui.text(String(count), { size: 11, lineHeight: 16, color: "text-faint", tabular: true }));
    }
    if (trailing !== undefined) {
        head.push(...trailing);
    }
    const rows = [ui.row({ key: `${key}-head`, role: "button", label: title, w: "full", gap: 6, align: "center", px: 8, py: 4, radius: 6, hover: "surface-hover", onPress: onToggle }, head)];
    if (open && children !== undefined) {
        rows.push(ui.col({ key: `${key}-body`, w: "full", gap: 0 }, children));
    }
    return ui.col({ key: `pr-${key}`, w: "full", gap: 0 }, rows);
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {GhPanel.Check} check */
function checkRow(app, item, check) {
    const url = check.url;
    const known = Data.parseRunUrl(url);
    const open = () => {
        if (url === null || url === "") {
            return;
        }
        if (known !== undefined) {
            app.nav.openRun({ repo: known.repo, id: known.id, job: known.job });
            return;
        }
        app.ctx.GetService("System").OpenExternal(url);
    };
    const children = [
        ui.box({ key: "pr-check-dot", w: 8, h: 8, radius: 4, fill: DOT[check.state] }),
        ui.text(check.name, { size: 12, lineHeight: 18, color: "text-base", noWrap: true, truncate: true, grow: 1, minW: 0 }),
        ui.text(app.t(`pr.checks.state.${check.state}`), SMALL),
    ];
    /** @type {UiBoxProps} */
    const props = {
        key: `pr-check-${check.state}-${check.name}`,
        w: "full",
        gap: 6,
        align: "center",
        px: 8,
        py: 3,
        radius: 6,
    };
    if (url !== null && url !== "") {
        props.role = "button";
        props.label = check.name;
        props.help = known === undefined ? app.t("pr.openOnGitHub") : app.t("pr.checks.open");
        props.hover = "surface-hover";
        props.onPress = open;
    } else {
        props.opacity = 0.7;
    }
    return ui.row(props, children);
}

/**
 * The workflow runs of the pull request's latest commit.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {ReturnType<typeof Folds.of>} folds
 */
function runsGroup(app, item, folds) {
    const entry = Data.runs(app, item);
    const pr = item.pr;
    const head = pr === null || pr === undefined ? "" : pr.sha;
    const current = (entry.data === undefined || entry.data === null ? [] : entry.data).filter((run) => run.sha === head);
    const open = folds.flag("runs", true);
    const rows = [];
    if (entry.data !== undefined && entry.data !== null) {
        if (current.length === 0) {
            rows.push(ui.row({ key: "pr-runs-none", w: "full", px: 8, py: 3 }, [ui.text(app.t("pr.checks.noRuns"), { size: 12, lineHeight: 18, color: "text-faint" })]));
        }
        for (const run of current) {
            rows.push(runRow(app, item, run));
        }
        if (current.some((run) => run.status !== "completed")) {
            State.later(app, `runs:${keyOf(item)}`, 10_000, () => app.store.invalidate(["prRuns", item.repo, pr === null ? "" : pr.head]));
        }
    } else if (entry.error !== undefined) {
        rows.push(
            ui.row({ key: "pr-runs-error", w: "full", gap: 6, align: "center", px: 8, py: 3 }, [
                ui.text(entry.error, { size: 12, lineHeight: 18, color: "text-faint", wrap: true, grow: 1, minW: 0 }),
                ui.button({
                    key: "pr-runs-retry",
                    text: app.t("action.retry"),
                    size: "small",
                    variant: "ghost",
                    onPress: () => app.store.invalidate(entry.key),
                }),
            ])
        );
    } else {
        rows.push(ui.row({ key: "pr-runs-loading", w: "full", gap: 6, align: "center", px: 8, py: 3 }, [ui.loader({ size: 12 }), ui.text(app.t("pr.loading"), SMALL)]));
    }
    return group(
        app,
        "runs",
        app.t("pr.checks.runs"),
        entry.data === undefined || entry.data === null ? undefined : current.length,
        open,
        () => folds.setFlag("runs", !open),
        undefined,
        rows,
        entry.loading ? [ui.loader({ key: "pr-runs-spinner", size: 12 })] : undefined
    );
}

/**
 * One workflow run: its status, workflow, title and commit, opening its tab.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.Run} run
 */
function runRow(app, item, run) {
    const active = run.status !== "completed";
    const sameTitle = run.title === item.title;
    const meta = [run.event, run.sha.slice(0, 7), widgets.ago(app, run.created), run.attempt > 1 ? app.t("pr.run.attempt", { count: run.attempt }) : ""]
        .filter((part) => part !== "")
        .join(" · ");
    return ui.row(
        {
            key: `pr-run-${run.id}`,
            role: "button",
            label: run.workflow,
            help: run.title,
            w: "full",
            gap: 8,
            align: "center",
            px: 8,
            py: 4,
            radius: 6,
            hover: "surface-hover",
            onPress: () => app.nav.openRun({ repo: item.repo, id: run.id }),
        },
        [
            widgets.runIcon(run.status, run.conclusion, 14),
            ui.col({ key: "pr-run-main", gap: 0, grow: 1, minW: 0 }, [
                ui.row({ key: "pr-run-title", w: "full", gap: 6, align: "center" }, [
                    ui.text(run.workflow, { size: 12, lineHeight: 18, color: "text-base", noWrap: true, truncate: true, grow: sameTitle ? 1 : undefined, minW: 0 }),
                    ...(sameTitle
                        ? []
                        : [ui.text(run.title, { size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 })]),
                ]),
                ui.text(meta, SMALL, { w: "full" }),
            ]),
            ui.iconButton({
                key: `pr-run-menu-${run.id}`,
                icon: "outline-dots",
                label: app.t("action.more"),
                size: "small",
                variant: "ghost-muted",
                menuTrigger: true,
                onPress: () => runMenu(app, item, run, active),
            }),
        ]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.Run} run
 * @param {boolean} active
 */
function runMenu(app, item, run, active) {
    const Menu = app.ctx.GetService("Menu");
    task.spawn(async () => {
        const picked = await Menu.OpenAsync({
            anchorKey: `pr-run-menu-${run.id}`,
            label: app.t("action.more"),
            items: [
                {
                    id: "failed",
                    title: app.t("pr.run.rerunFailed"),
                    icon: "refresh",
                    enabled: !active && run.conclusion === "failure",
                },
                { id: "all", title: app.t("pr.run.rerunAll"), icon: "outline-rotate-clockwise", enabled: !active },
                { id: "cancel", title: app.t("pr.run.cancel"), icon: "stop", enabled: active },
                { kind: "separator" },
                { id: "github", title: app.t("pr.openOnGitHub"), icon: "square-arrow-top-right" },
            ],
        });
        if (picked === null || picked === undefined) {
            return;
        }
        if (picked === "github") {
            app.ctx.GetService("System").OpenExternal(run.url);
            return;
        }
        if (picked === "cancel") {
            await widgets.attempt(app, () => app.rpc.call("cancelRun", { repo: item.repo, id: run.id }, { rank: 0 }));
            app.store.invalidate(["prRuns", item.repo, item.pr === null ? "" : item.pr.head]);
            return;
        }
        await widgets.attempt(
            app,
            () => app.rpc.call("rerun", { repo: item.repo, id: run.id, failed: picked === "failed" }, { rank: 0 }),
            app.t("pr.run.rerunStarted")
        );
        app.store.invalidate(["prRuns", item.repo, item.pr === null ? "" : item.pr.head]);
    });
}

module.exports = { section };
