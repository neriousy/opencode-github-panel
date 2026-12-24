// The panel: repository name, the four tabs, the inbox and agent buttons, and the body of the
// selected tab or page. Tab bodies come from `nav.views` and `nav.pages`, and an issue, pull
// request, run or commit tab from `nav.itemTabs`, so a feature plugs in by registering a renderer.

const ui = require("@opencode/ui");
const format = require("../format.js");

const PANEL = "main";
const TABS_PANEL = "tabs";
// The Electron view ids (src/definition.ts), with History as the graph; a feature registering
// `nav.views.graph` plugs the History tab.
const TABS = ["changes", "graph", "pulls", "issues"];
const VIEW_KEYS = { changes: "view.changes", graph: "view.history", pulls: "view.pulls", issues: "view.issues" };
const INBOX_MS = 120_000;

const TAB_TEXT = Object.freeze({ size: 13, lineHeight: 18, tracking: -0.04, noWrap: true, truncate: true });
const REPO_TEXT = Object.freeze({ size: 13, weight: "semibold", lineHeight: 18, noWrap: true, truncate: true, minW: 0 });
const SMALL = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true });
const SOON_TITLE = Object.freeze({ size: 13, weight: "medium", color: "text-weak", textAlign: "center" });
const SOON_BODY = Object.freeze({ size: 12, lineHeight: 18, color: "text-weaker", textAlign: "center", wrap: true });

module.exports = { register, titleFor };

/** @param {GhPanel.App} app */
function register(app) {
    const { ctx, t, nav } = app;

    // Rune offers only single-tab panels in the + menu and the New tab view, so the main tab and
    // the issue, pull request, run and commit tabs are two panels.
    ctx.AddPanel({
        id: PANEL,
        title: t("panel.title"),
        description: t("panel.description"),
        icon: "github",
        order: 46,
        fallback: true,
        mobile: { title: t("panel.title"), order: 46, kind: "menu", icon: "github" },
        label(view, props) {
            return mainLabel(app, props);
        },
        render(view, props) {
            const band = typeof props.width === "number" ? `${props.width >= 680 ? "w" : "n"}${Math.floor(props.width / 200)}` : "n0";
            return view.Memo(`ghp-${PANEL}`, `${version(app)}:${props.sessionId}:${props.active}:${props.placement}:${band}`, () => main(app, view, props));
        },
    });

    ctx.AddPanel({
        id: TABS_PANEL,
        title: t("panel.title"),
        icon: "github",
        launcher: false,
        // Item tabs keep the ids the Electron panel used.
        list(sessionId, open) {
            const tabs = [];
            for (const instance of open) {
                const target = nav.parseTab(instance);
                if (target === undefined) {
                    continue;
                }
                tabs.push({ instance, title: titleFor(app, target), icon: iconFor(target, nav.hint(instance)) });
            }
            return tabs;
        },
        // The host reports a tab becoming selected here; a pending section or job is shown then.
        onFocus(props) {
            const instance = props.instance === undefined ? "" : props.instance;
            const target = nav.parseTab(instance);
            const want = target === undefined ? undefined : nav.focus(instance);
            if (target === undefined || want === undefined) {
                return;
            }
            const apply = nav.focusers[target.kind];
            if (apply !== undefined) {
                apply(instance, target, want);
            }
        },
        label(view, props) {
            const target = nav.parseTab(props.instance === undefined ? "" : props.instance);
            if (target === undefined) {
                return null;
            }
            const custom = nav.labels[target.kind];
            return custom === undefined ? defaultLabel(app, props, target) : custom(view, props, target);
        },
        render(view, props) {
            const instance = props.instance === undefined ? "" : props.instance;
            // The props a tab body reads (its session and whether it is selected) belong in the
            // memo's version: a tab becoming selected is what hands it the keyboard.
            return view.Memo(`ghp-${instance}`, `${version(app)}:${props.sessionId}:${props.active}:${props.placement}`, () =>
                item(app, view, props, instance)
            );
        },
    });
}

/** @param {GhPanel.App} app */
function version(app) {
    return `${app.signals.changed.Version()}:${app.signals.nav.Version()}:${app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 */
function main(app, view, props) {
    const overview = app.repo.overview();
    const page = app.nav.page();
    const children = [topBar(app, view, overview)];
    if (page !== undefined) {
        children.push(pageBar(app, page, overview));
        const renderer = app.nav.pages[page];
        const node = renderer === undefined ? comingSoon(app, app.t(`page.${page}`)) : renderer(view, props);
        if (node !== null && node !== undefined) {
            children.push(node);
        }
    } else {
        const name = app.nav.view();
        const renderer = app.nav.views[name];
        const node = renderer === undefined ? comingSoon(app, viewTitle(app, name)) : renderer(view, props);
        if (node !== null && node !== undefined) {
            children.push(node);
        }
    }
    return ui.col({ key: "ghp-panel", w: "full", h: "full", fill: "bg-base" }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {string} instance
 */
function item(app, view, props, instance) {
    const target = app.nav.parseTab(instance);
    if (target === undefined) {
        return comingSoon(app, instance);
    }
    const renderer = app.nav.itemTabs[target.kind];
    if (renderer === undefined) {
        return comingSoon(app, titleFor(app, target));
    }
    const node = renderer(view, props, target);
    return node === undefined ? comingSoon(app, titleFor(app, target)) : node;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Overview | null | undefined} overview
 */
function topBar(app, view, overview) {
    return ui.col({ key: "ghp-topbar", w: "full", gap: 6, px: 10, pt: 8, pb: 6 }, [
        ui.row({ key: "ghp-repo-row", w: "full", gap: 6, align: "center" }, [
            ui.box({ key: "ghp-repo", grow: 1, minW: 0 }, [repoLabel(app, overview)]),
            actions(app, view, overview),
        ]),
        tabs(app, overview),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Overview | null | undefined} overview
 */
function repoLabel(app, overview) {
    if (overview === undefined) {
        const error = app.repo.error();
        if (error !== undefined && error !== "") {
            return ui.box(
                {
                    key: "ghp-repo-error",
                    role: "button",
                    help: error,
                    grow: 1,
                    minW: 0,
                    onPress: () => app.repo.refresh(),
                },
                [ui.text(app.t("repo.failed"), SMALL, { color: "status-danger" })]
            );
        }
        return ui.shimmer(app.t("repo.loading"), SMALL);
    }
    if (overview === null) {
        return ui.text(app.t("repo.none"), SMALL, { key: "ghp-repo-none", help: app.repo.directory() });
    }
    if (overview.remote === null) {
        return ui.text(overview.name, REPO_TEXT, { key: "ghp-repo-name", help: overview.root });
    }
    return ui.rich(
        [
            { text: `${overview.remote.owner}/`, color: "text-faint" },
            { text: overview.remote.repo },
        ],
        { key: "ghp-repo-remote", size: 13, weight: "semibold", lineHeight: 18, noWrap: true, truncate: true, help: overview.root }
    );
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Overview | null | undefined} overview
 */
function actions(app, view, overview) {
    const page = app.nav.page();
    const inbox = app.store.query(["inbox"], (rank) => app.rpc.call("inbox", { fresh: false }, { rank }), { staleMs: INBOX_MS });
    const unread = inbox.data === undefined || inbox.data === null ? 0 : inbox.data.notifications.filter((entry) => entry.unread).length;
    const bell = [];
    bell.push(ui.icon("notifications", { size: 16, color: page === "inbox" ? "text-chrome" : "icon-weak" }));
    if (unread > 0) {
        bell.push(ui.badge({ key: "ghp-bell-count", text: unread > 99 ? "99+" : String(unread) }));
    }
    const pending = activityCount(app);
    const activity = [ui.icon("brain", { size: 16, color: page === "activity" ? "text-chrome" : "icon-weak" })];
    if (pending > 0) {
        activity.push(ui.badge({ key: "ghp-activity-count", text: pending > 99 ? "99+" : String(pending) }));
    }
    const children = [
        ui.box(
            {
                key: "ghp-bell",
                role: "button",
                label: app.t("page.inbox"),
                help: app.t("page.inbox"),
                selected: page === "inbox",
                px: 6,
                py: 4,
                radius: 6,
                hover: "surface-hover",
                onPress: () => app.nav.openInbox(),
            },
            [ui.row({ gap: 4, align: "center" }, bell)]
        ),
        ui.box(
            {
                key: "ghp-activity",
                role: "button",
                label: app.t("page.activity"),
                help: app.t("page.activity"),
                selected: page === "activity",
                px: 6,
                py: 4,
                radius: 6,
                hover: "surface-hover",
                onPress: () => app.nav.openActivity(),
            },
            [ui.row({ gap: 4, align: "center" }, activity)]
        ),
        ui.iconButton({
            key: "ghp-menu",
            icon: "outline-dots",
            label: app.t("action.more"),
            size: "small",
            variant: "ghost",
            menuTrigger: true,
            onPress: view.Handler(async () => openMenu(app, overview)),
        }),
    ];
    return ui.row({ key: "ghp-actions", gap: 2, align: "center" }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Overview | null | undefined} overview
 */
async function openMenu(app, overview) {
    const Menu = app.ctx.GetService("Menu");
    const remote = overview === null || overview === undefined ? null : overview.remote;
    const picked = await Menu.OpenAsync({
        anchorKey: "ghp-menu",
        label: app.t("action.more"),
        items: [
            { id: "fetch", title: app.t("action.fetch"), icon: "outline-rotate-clockwise", enabled: overview !== null && overview !== undefined },
            { kind: "separator" },
            { id: "runs", title: app.t("page.runs"), icon: "status", enabled: remote !== null },
            { id: "github", title: app.t("repo.github"), icon: "square-arrow-top-right", enabled: remote !== null },
            { kind: "separator" },
            { id: "refresh", title: app.t("action.refresh"), icon: "refresh" },
        ],
    });
    if (picked === null || picked === undefined) {
        return;
    }
    if (picked === "fetch") {
        await fetchAll(app);
    } else if (picked === "runs") {
        app.nav.openRuns();
    } else if (picked === "github") {
        if (remote !== null) {
            app.ctx.GetService("System").OpenExternal(remote.web);
        }
    } else if (picked === "refresh") {
        app.repo.refresh();
        app.store.invalidate(["inbox"]);
    }
}

/** @param {GhPanel.App} app */
async function fetchAll(app) {
    const cwd = app.repo.cwd();
    if (cwd === "") {
        return;
    }
    const Toast = app.ctx.GetService("Toast");
    try {
        await app.rpc.call("fetch", { cwd }, { rank: 0 });
        Toast.Success(app.t("toast.fetched"));
        app.repo.refresh();
    } catch (error) {
        Toast.Error(app.t("toast.error"), format.message(error));
    }
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Overview | null | undefined} overview
 */
function tabs(app, overview) {
    const current = app.nav.view();
    const page = app.nav.page();
    const remote = overview !== null && overview !== undefined && overview.remote !== null;
    const buttons = [];
    for (const id of TABS) {
        if (!remote && (id === "pulls" || id === "issues")) {
            continue;
        }
        const selected = page === undefined && current === id;
        const children = [
            ui.text(viewTitle(app, id), TAB_TEXT, { color: selected ? "text-chrome" : "text-muted" }),
        ];
        if (id === "changes" && overview !== null && overview !== undefined && overview.files.length > 0) {
            children.push(ui.badge({ key: "ghp-tab-count", text: String(overview.files.length) }));
        }
        buttons.push(
            ui.box(
                {
                    key: `ghp-tab-${id}`,
                    role: "tab",
                    label: viewTitle(app, id),
                    selected,
                    px: 8,
                    py: 4,
                    radius: 6,
                    hover: selected ? undefined : "surface-hover",
                    onPress: () => app.nav.show(id),
                },
                [ui.row({ gap: 5, align: "center", minW: 0 }, children)]
            )
        );
    }
    return ui.row({ key: "ghp-tabs", role: "group", label: app.t("panel.title"), w: "full", gap: 2 }, buttons);
}

/**
 * @param {GhPanel.App} app
 * @param {string} page
 * @param {GhPanel.Overview | null | undefined} overview
 */
function pageBar(app, page, overview) {
    const children = [
        ui.iconButton({
            key: "ghp-page-back",
            icon: "arrow-left",
            label: app.t("page.back"),
            size: "small",
            variant: "ghost",
            onPress: () => app.nav.closePage(),
        }),
        ui.text(app.t(`page.${page}`), { size: 13, weight: "semibold", lineHeight: 18, grow: 1, truncate: true }),
    ];
    if (overview !== null && overview !== undefined && overview.branch !== null) {
        children.push(ui.text(overview.branch, SMALL, { key: "ghp-page-branch", maxW: 120 }));
    }
    return ui.row({ key: "ghp-pagebar", w: "full", gap: 6, align: "center", px: 10, py: 6 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} name
 * @param {string} [title]
 */
function comingSoon(app, name, title) {
    return ui.col({ key: "ghp-soon", w: "full", h: "full", center: true, gap: 6, pad: 24 }, [
        ui.icon("github", { size: 24, color: "icon-weaker" }),
        ui.text(title === undefined ? app.t("soon.title") : title, SOON_TITLE),
        ui.text(app.t("soon.description", { name }), SOON_BODY),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {PanelTabLabelProps} props
 * @param {GhPanel.TabTarget} target
 */
function defaultLabel(app, props, target) {
    const color = props.active ? "text-chrome" : "text-muted";
    const instance = props.instance === undefined ? "" : props.instance;
    return ui.row({ gap: 6, align: "center", minW: 0 }, [
        ui.icon(iconFor(target, app.nav.hint(instance)), { size: 14, color }),
        ui.text(titleFor(app, target), { size: 13, lineHeight: 16, tracking: -0.04, tabular: true, noWrap: true, truncate: true, color, maxW: 160 }),
    ]);
}

/**
 * The main tab's label: returning null would leave the strip's tab empty.
 * @param {GhPanel.App} app
 * @param {PanelTabLabelProps} props
 */
function mainLabel(app, props) {
    const color = props.active ? "text-chrome" : "text-muted";
    return ui.row({ gap: 6, align: "center", minW: 0 }, [
        ui.icon("github", { size: 14, color }),
        ui.text(app.t("panel.title"), { size: 13, lineHeight: 16, tracking: -0.04, noWrap: true, truncate: true, color, maxW: 160 }),
    ]);
}

/** @param {GhPanel.TabTarget} target @param {GhPanel.ItemKind | undefined} hint */
function iconFor(target, hint) {
    if (target.kind === "run") {
        return "status";
    }
    if (target.kind === "commit") {
        return "code";
    }
    return hint === "issue" ? "comment" : "github";
}

/** @param {GhPanel.App} app @param {string} id */
function viewTitle(app, id) {
    const key = VIEW_KEYS[id];
    return app.t(key === undefined ? id : key);
}

/** The agent actions waiting for the user in this session, for the activity badge. @param {GhPanel.App} app */
function activityCount(app) {
    return require("./agent.js").pendingCount(app);
}

/** @param {GhPanel.App} app @param {GhPanel.TabTarget} target */
function titleFor(app, target) {
    if (target.kind === "item") {
        const entry = app.store.get(["item", target.repo, target.number]);
        const item = entry === undefined ? undefined : entry.data;
        return item === undefined || item === null ? `#${target.number}` : `#${target.number} ${item.title}`;
    }
    if (target.kind === "run") {
        return app.t("tab.run", { repo: target.repo, id: target.id });
    }
    return target.sha.slice(0, 7);
}