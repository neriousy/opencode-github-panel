// The session header's branch chip: the current branch, a dot for uncommitted changes and the
// branch's pull request. A press toggles the panel; the `headerChip` preference hides it.

const ui = require("@opencode/ui");

module.exports = { register };

/** @param {GhPanel.App} app */
function register(app) {
    app.ctx.AddSlot({
        id: "branch",
        at: "session.header",
        order: 30,
        render(view, props) {
            // The slot draws in two rows; which one is active decides whether the chip belongs here.
            return view.Memo(`ghp-chip-${props.sessionId === undefined ? "" : props.sessionId}`, `${version(app)}:${String(props.active)}`, () =>
                chip(app, props)
            );
        },
    });
}

/** @param {GhPanel.App} app */
function version(app) {
    return `${app.signals.changed.Version()}:${app.prefs.version()}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {SlotProps} props
 */
function chip(app, props) {
    if (!app.prefs.get().headerChip) {
        return null;
    }
    // The header slot draws in the title row too; the chip belongs to the timeline's row.
    if (props.active === false) {
        return null;
    }
    const current = app.repo.sessionId();
    if (props.sessionId !== undefined && current !== undefined && props.sessionId !== current) {
        return null;
    }
    const overview = app.repo.overview();
    if (overview === null || overview === undefined) {
        return null;
    }

    const branch =
        overview.branch === null
            ? `${app.t("repo.detached")} ${overview.head === null ? "" : overview.head.slice(0, 7)}`
            : overview.branch;
    const parts = [
        ui.icon("branch", { size: 14, color: "icon-weak" }),
        ui.text(branch, { size: 12, lineHeight: 16, color: "text-muted", noWrap: true, truncate: true, maxW: 160 }),
    ];
    if (overview.files.length > 0) {
        parts.push(
            ui.box({
                key: "ghp-chip-dirty",
                role: "img",
                label: app.t("chip.files", { count: overview.files.length }),
                w: 6,
                h: 6,
                radius: 3,
                fill: "status-warning",
            })
        );
    }

    const children = [
        ui.row(
            {
                key: "ghp-chip-branch",
                role: "button",
                label: branch,
                help: app.t("command.open"),
                align: "center",
                gap: 5,
                px: 6,
                py: 3,
                radius: 5,
                hover: "surface-hover",
                shrink: true,
                minW: 0,
                onPress: () => app.nav.toggleMain(),
            },
            parts
        ),
    ];

    const pull = app.repo.pull();
    if (pull !== undefined && overview.remote !== null) {
        const repo = `${overview.remote.owner}/${overview.remote.repo}`;
        children.push(
            ui.row(
                {
                    key: "ghp-chip-pr",
                    role: "button",
                    label: app.t("chip.pr", { number: pull.number }),
                    help: app.t("action.openPr"),
                    align: "center",
                    gap: 3,
                    px: 5,
                    py: 2,
                    radius: 5,
                    hover: "surface-hover",
                    onPress: () => app.nav.openItem({ repo, number: pull.number, kind: "pr" }),
                },
                [
                    ui.icon("github", { size: 12, color: "icon-weak" }),
                    ui.text(`#${pull.number}`, { size: 12, lineHeight: 16, color: "text-muted", tabular: true }),
                ]
            )
        );
    }

    return ui.row({ key: "ghp-chip", align: "center", gap: 4, shrink: true, minW: 0 }, children);
}