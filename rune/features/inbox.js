// Inbox page: GitHub notifications grouped by repository, review requests, assigned issues and
// your open pull requests. Ported from InboxView and InboxRow in src/inbox.tsx.

const ui = require("@opencode/ui");
const widgets = require("../widgets.js");

// The panel's bell reads the same ["inbox"] entry, so the page and the count share one answer.
const INBOX_MS = 60_000;
const POLL_S = 60;

/** Notification reasons where someone asks something of the user, shown as a pill. */
const ASKS = new Set(["mention", "team_mention", "review_requested", "assign", "approval_requested", "security_alert"]);

const SECTIONS = [
    { id: "reviews", title: "inbox.reviews" },
    { id: "assigned", title: "inbox.assigned" },
    { id: "authored", title: "inbox.authored" },
];

const TITLE_TEXT = Object.freeze({ size: 13, lineHeight: 18, noWrap: true, truncate: true, grow: 1, minW: 0 });
const WHERE_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, shrink: true, maxW: 170 });
const REASON_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, maxW: 120 });
const SEGMENT_TEXT = Object.freeze({ size: 12, lineHeight: 18, noWrap: true });
const EMPTY_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint" });
const ROW = Object.freeze({ w: "full", align: "center", gap: 2, pr: 6, hover: "surface-hover" });
const OPEN = Object.freeze({ role: "link", grow: 1, minW: 0, gap: 8, align: "center", minH: 40, py: 4, pl: 12 });

/** Folded sections and repositories stay folded across refetches, as InboxView's createFolds. @type {Map<string, boolean>} */
const folds = new Map();
let unreadOnly = true;
let marking = false;

/** @param {GhPanel.App} app */
function register(app) {
    app.nav.pages.inbox = (view) => inboxPage(app, view);

    // InboxView's own signal and folds start fresh each time the page opens.
    const openInbox = app.nav.openInbox;
    app.nav.openInbox = () => {
        if (app.nav.page() !== "inbox") {
            unreadOnly = true;
            folds.clear();
        }
        openInbox();
    };

    const offInbox = app.rpc.on("inbox", () => app.store.invalidate(["inbox"]));
    const offItem = app.rpc.on("item", () => app.store.invalidate(["inbox"]));
    let disposed = false;
    app.ctx.Disposing.Connect(() => {
        disposed = true;
        offInbox();
        offItem();
    });

    // InboxView's refetchInterval: while the page shows, read GitHub again every minute.
    task.spawn(async () => {
        let waited = 0;
        while (!disposed) {
            await task.wait(1);
            if (app.nav.page() !== "inbox") {
                waited = 0;
                continue;
            }
            waited += 1;
            if (waited < POLL_S) {
                continue;
            }
            waited = 0;
            app.store.invalidate(["inbox"]);
        }
    });
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 */
function inboxPage(app, view) {
    return view.Memo("ghp-inbox", `${app.signals.changed.Version()}:${app.signals.nav.Version()}`, () => {
        const entry = inboxQuery(app);
        const children = [toolbar(app, view, entry)];
        if (entry.data === undefined) {
            children.push(entry.error === undefined ? initial() : initialError(app, entry.error));
        } else {
            children.push(scrollBody(app, view, entry.data));
        }
        return ui.col({ key: "ghp-inbox", w: "full", grow: 1, minH: 0 }, children);
    });
}

/**
 * The shared inbox answer, refreshed past the backend's cache once a version is on screen.
 * @param {GhPanel.App} app
 */
function inboxQuery(app) {
    return app.store.query(
        ["inbox"],
        (rank) => {
            const fresh = app.store.get(["inbox"])?.data !== undefined;
            return app.rpc.call("inbox", { fresh }, { rank });
        },
        { staleMs: INBOX_MS }
    );
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.QueryEntry<GhPanel.Inbox>} entry
 */
function toolbar(app, view, entry) {
    const data = entry.data;
    const hasUnread = data !== undefined && data.notifications.some((item) => item.unread);
    const children = [filter(app, view), ui.spacer()];
    if (entry.loading && data !== undefined) {
        children.push(ui.loader({ key: "ghp-inbox-loading", size: 14 }));
    }
    children.push(
        ui.iconButton({
            key: "ghp-inbox-mark-all",
            icon: "check",
            label: app.t("inbox.markAll"),
            size: "small",
            variant: "ghost",
            disabled: marking || !hasUnread,
            onPress: view.Handler(() => markAll(app)),
        }),
        ui.iconButton({
            key: "ghp-inbox-refresh",
            icon: "refresh",
            label: app.t("action.refresh"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => app.store.invalidate(["inbox"])),
        })
    );
    return ui.row({ key: "ghp-inbox-toolbar", w: "full", gap: 6, align: "center", px: 8, py: 8 }, children);
}

/**
 * Unread / All, as the segmented control of InboxView.
 * @param {GhPanel.App} app
 * @param {View} view
 */
function filter(app, view) {
    return ui.row({ key: "ghp-inbox-filter", gap: 2, align: "center", pad: 2, radius: 7, fill: "surface-2" }, [
        segment(app, view, "unread", app.t("inbox.unread"), unreadOnly),
        segment(app, view, "all", app.t("inbox.allNotifications"), !unreadOnly),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} id
 * @param {string} label
 * @param {boolean} selected
 */
function segment(app, view, id, label, selected) {
    return ui.box(
        {
            key: `ghp-inbox-filter-${id}`,
            role: "tab",
            label,
            selected,
            px: 8,
            py: 2,
            radius: 6,
            fill: selected ? "bg-base" : undefined,
            shadow: selected ? "raised" : undefined,
            hover: selected ? undefined : "surface-hover",
            onPress: view.Handler(() => {
                unreadOnly = id === "unread";
                app.signals.changed.Fire();
            }),
        },
        [ui.text(label, SEGMENT_TEXT, { color: selected ? "text-base" : "text-muted" })]
    );
}

function initial() {
    return ui.col({ key: "ghp-inbox-loading-state", w: "full", center: true, pad: 24 }, [ui.loader({ size: 16 })]);
}

/**
 * @param {GhPanel.App} app
 * @param {string} error
 */
function initialError(app, error) {
    return ui.col({ key: "ghp-inbox-error-state", w: "full", pad: 12 }, [widgets.errorBox(app, error, () => app.store.invalidate(["inbox"]))]);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Inbox} data
 */
function scrollBody(app, view, data) {
    const children = [];
    if (data.error !== null && data.error !== "") {
        children.push(ui.col({ key: "ghp-inbox-error", w: "full", pad: 12, pb: 0 }, [widgets.errorBox(app, data.error)]));
    }
    children.push(notifications(app, view, data));
    for (const section of SECTIONS) {
        /** @type {GhPanel.InboxEntry[]} */
        const entries = data[section.id];
        if (entries.length === 0) {
            continue;
        }
        children.push(
            widgets.group(
                {
                    key: `ghp-inbox-${section.id}`,
                    title: app.t(section.title),
                    count: entries.length,
                    open: fold(section.id),
                    onToggle: () => toggleFold(app, section.id),
                },
                entries.map((entry, index) => inboxRow(app, view, entry, false, `ghp-inbox-${section.id}-${index}`))
            )
        );
    }
    return ui.col({ key: "ghp-inbox-scroll", w: "full", grow: 1, minH: 0, scrollY: true, pb: 8 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Inbox} data
 */
function notifications(app, view, data) {
    const shown = data.notifications.filter((entry) => !unreadOnly || entry.unread);
    return widgets.group(
        {
            key: "ghp-inbox-notifications",
            title: app.t("inbox.notifications"),
            count: shown.length,
            open: fold("notifications"),
            onToggle: () => toggleFold(app, "notifications"),
        },
        repositories(app, view, shown)
    );
}

/**
 * Rows grouped by repository; one repository alone needs no group around them.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.InboxEntry[]} entries
 */
function repositories(app, view, entries) {
    if (entries.length === 0) {
        return [ui.text(app.t("inbox.empty"), EMPTY_TEXT, { key: "ghp-inbox-empty", px: 12, py: 4 })];
    }
    const repos = [...new Set(entries.map((entry) => entry.repo))];
    if (repos.length === 1) {
        return entries.map((entry, index) => inboxRow(app, view, entry, true, `ghp-inbox-n-${index}`));
    }
    return repos.map((repo, repoIndex) => {
        const rows = entries.filter((entry) => entry.repo === repo);
        return repoGroup(
            app,
            repo,
            `ghp-inbox-repo-${repoIndex}`,
            rows.map((entry, index) => inboxRow(app, view, entry, true, `ghp-inbox-r${repoIndex}-${index}`))
        );
    });
}

/**
 * A repository inside Notifications: quieter and indented, as InboxView's nested Group.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string} key
 * @param {UiNode[]} rows
 */
function repoGroup(app, repo, key, rows) {
    const open = fold(`repo:${repo}`);
    const content = [
        ui.row(
            {
                key: `${key}-head`,
                role: "button",
                label: `${repo}, ${rows.length}`,
                w: "full",
                gap: 6,
                align: "center",
                pl: 22,
                pr: 10,
                py: 4,
                hover: "surface-hover",
                onPress: () => toggleFold(app, `repo:${repo}`),
            },
            [
                ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                ui.text(repo, { size: 12, weight: "medium", lineHeight: 18, color: "text-weak", noWrap: true, truncate: true, grow: 1, minW: 0 }),
                ui.text(String(rows.length), { size: 12, lineHeight: 18, color: "text-faint", tabular: true }),
            ]
        ),
    ];
    if (open) {
        content.push(...rows);
    }
    return ui.col({ key, w: "full" }, content);
}

/**
 * One notification: state icon, title, where and when, reason, and a menu that reads it or opens
 * its GitHub page.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.InboxEntry} entry
 * @param {boolean} grouped the repository group already names the repository
 * @param {string} key
 */
function inboxRow(app, view, entry, grouped, key) {
    const where = whereOf(app, entry, grouped);
    const reason = reasonLabel(app, entry);
    const content = [widgets.stateIcon({ kind: entry.kind === "pr" ? "pr" : "issue", state: "OPEN" })];
    content.push(ui.text(entry.title, TITLE_TEXT, { weight: entry.unread ? "semibold" : "medium" }));
    if (where !== "") {
        content.push(ui.text(where, WHERE_TEXT, { key: `${key}-where` }));
    }
    content.push(reasonOf(entry, reason, `${key}-reason`));
    const label = [entry.title, where, reason].filter((part) => part !== "").join(" · ");
    return ui.row(ROW, { key }, [
        ui.row(
            OPEN,
            {
                key: `${key}-open`,
                label,
                help: entry.title,
                onPress: view.Handler((event) => openEntry(app, entry, event.mod === true)),
            },
            [
                ui.box({
                    key: `${key}-dot`,
                    role: "none",
                    w: 6,
                    h: 6,
                    radius: 3,
                    shrink: true,
                    fill: entry.unread ? "status-info" : undefined,
                }),
                ...content,
            ]
        ),
        ui.iconButton({
            key: `${key}-menu`,
            icon: "outline-dots",
            label: menuLabel(app, entry),
            size: "small",
            variant: "ghost",
            menuTrigger: true,
            onPress: view.Handler(() => rowMenu(app, entry, `${key}-menu`)),
        }),
    ]);
}

/**
 * A name that says which notification the menu belongs to, so rows read apart.
 * @param {GhPanel.App} app
 * @param {GhPanel.InboxEntry} entry
 */
function menuLabel(app, entry) {
    const where = entry.number === null ? entry.title : `${entry.repo}#${entry.number}`;
    return `${app.t("action.more")}: ${where}`;
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.InboxEntry} entry
 * @param {boolean} grouped
 */
function whereOf(app, entry, grouped) {
    const name = `${grouped ? "" : entry.repo}${entry.number === null ? "" : `#${entry.number}`}`;
    return [name, widgets.ago(app, entry.updated)].filter((part) => part !== "").join(" · ");
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.InboxEntry} entry
 */
function reasonLabel(app, entry) {
    const I18n = app.ctx.GetService("I18n");
    const name = `inbox.reason.${entry.reason}`;
    return I18n.Has(name) ? I18n.T(name) : entry.reason.replace(/_/g, " ");
}

/**
 * Reasons that ask something of the user stand out; the rest are context.
 * @param {GhPanel.InboxEntry} entry
 * @param {string} label
 * @param {string} key
 */
function reasonOf(entry, label, key) {
    if (!ASKS.has(entry.reason)) {
        return ui.text(label, REASON_TEXT, { key });
    }
    return ui.box({ key, shrink: true, px: 6, radius: 8, fill: "surface-2" }, [
        ui.text(label, REASON_TEXT, { color: "text-muted" }),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.InboxEntry} entry
 * @param {string} anchorKey
 */
async function rowMenu(app, entry, anchorKey) {
    const Menu = app.ctx.GetService("Menu");
    const picked = await Menu.OpenAsync({
        anchorKey,
        label: app.t("action.more"),
        align: "end",
        items: [
            { id: "read", title: app.t("inbox.markRead"), icon: "check", enabled: entry.unread && entry.thread !== null },
            { id: "github", title: app.t("inbox.openOnGitHub"), icon: "square-arrow-top-right" },
        ],
    });
    if (picked === "read") {
        await markRead(app, entry);
    } else if (picked === "github") {
        openEntry(app, entry, true);
    }
}

/**
 * Opening a notification reads it, as on GitHub; a modifier press opens GitHub instead.
 * @param {GhPanel.App} app
 * @param {GhPanel.InboxEntry} entry
 * @param {boolean} external
 */
function openEntry(app, entry, external) {
    readQuietly(app, entry);
    if (entry.number !== null && entry.kind !== "other" && !external) {
        app.nav.openItem({ repo: entry.repo, number: entry.number, kind: entry.kind });
        return;
    }
    app.ctx.GetService("System").OpenExternal(entry.url);
}

/** @param {GhPanel.App} app @param {GhPanel.InboxEntry} entry */
function readQuietly(app, entry) {
    if (!entry.unread || entry.thread === null) {
        return;
    }
    const thread = entry.thread;
    // A read that fails on the way to opening the item is not worth a toast.
    task.spawn(async () => {
        await app.rpc.call("markRead", { thread }, { rank: 0 }).catch(() => undefined);
        app.store.invalidate(["inbox"]);
    });
}

/** @param {GhPanel.App} app @param {GhPanel.InboxEntry} entry */
async function markRead(app, entry) {
    if (!entry.unread || entry.thread === null) {
        return;
    }
    const thread = entry.thread;
    await widgets.attempt(app, () => app.rpc.call("markRead", { thread }, { rank: 0 }));
    app.store.invalidate(["inbox"]);
}

/**
 * Reads every notification on GitHub, not only the ones listed here, so it asks first.
 * @param {GhPanel.App} app
 */
async function markAll(app) {
    if (marking) {
        return;
    }
    const Dialog = app.ctx.GetService("Dialog");
    const okay = await Dialog.ConfirmAsync({ title: app.t("inbox.markAll"), confirmLabel: app.t("inbox.markAll") });
    if (!okay) {
        return;
    }
    marking = true;
    app.signals.changed.Fire();
    await widgets.attempt(app, () => app.rpc.call("markRead", { thread: null }, { rank: 0 }));
    marking = false;
    app.store.invalidate(["inbox"]);
}

/** @param {string} id */
function fold(id) {
    const value = folds.get(id);
    return value === undefined ? true : value;
}

/** @param {GhPanel.App} app @param {string} id */
function toggleFold(app, id) {
    folds.set(id, !fold(id));
    app.signals.changed.Fire();
}

module.exports = { register };
