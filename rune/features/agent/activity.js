// The agent activity page (src/activity.tsx ActivityView, TriageHeader, ActionRow): what the
// agent proposed in the routed session, grouped by triage batch, with the note, the target item,
// the status and the Approve, Skip, Edit, Undo and Retry actions; auto-run; triage progress; and
// the y, n, e, a, u, o, j and k keys.

const ui = require("@opencode/ui");
const data = require("./data.js");
const edit = require("./edit.js");
const widgets = require("../../widgets.js");
const { cap } = require("../../limit.js");


const TITLE = Object.freeze({ size: 12, weight: "medium", lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true });
const SMALL = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak" });
const FAINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint", noWrap: true });
const SECTION = Object.freeze({ size: 12, weight: "semibold", lineHeight: 18, color: "text-weak", noWrap: true, truncate: true });
const WHAT = Object.freeze({ size: 12, lineHeight: 18, color: "text-base", wrap: true });
const NOTE = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", wrap: true, maxLines: 3 });
const BODY = Object.freeze({ size: 12, lineHeight: 18, color: "text-base", wrap: true });
const TAG = Object.freeze({ size: 11, lineHeight: 16, color: "text-muted", noWrap: true });
const HINT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true });

const KEYS = ["j", "k", "ArrowDown", "ArrowUp", "y", "n", "e", "a", "u", "o"];

// The page's own state, reset when it shows another session: the row j/k moved to, the row to
// reveal, its foldable sections, the user's decisions to take back, and the bodies left open.
let owner;
let activeId;
let pendingScroll;
const folds = new Map();
const history = [];
const openBodies = new Set();
/** @type {LayoutService} */
let layout;
let focusPending = false;

/** @param {GhPanel.App} app */
function register(app) {
    layout = app.ctx.GetService("Layout");
    app.nav.pages.activity = (view) => page(app, view);

    // Focus the page as it opens over the tabs, so y and n work at once; the panel's brain button
    // keeps the keyboard otherwise (Electron's page needed a click first).
    const nav = /** @type {ScriptSignal} */ (/** @type {unknown} */ (app.signals.nav));
    let lastPage = app.nav.page();
    nav.Connect(() => {
        const current = app.nav.page();
        if (current === "activity" && lastPage !== "activity") {
            focusPending = true;
        }
        lastPage = current;
    });

    // The server announces every change; while an approved action runs, polling covers a missed
    // event, as the Electron query's refetchInterval did.
    app.rpc.on("agent", (changed) => {
        if (changed !== null && typeof changed === "object" && typeof changed.sessionID === "string") {
            data.invalidate(app, changed.sessionID);
        }
    });
    let disposed = false;
    app.ctx.Disposing.Connect(() => {
        disposed = true;
    });
    task.spawn(async () => {
        let tick = 0;
        while (!disposed) {
            await task.wait(1);
            if (disposed) {
                return;
            }
            tick = (tick + 1) % 3;
            if (tick !== 0) {
                continue;
            }
            const sessionID = app.repo.sessionId();
            if (sessionID === undefined) {
                continue;
            }
            const entry = app.store.get(data.queueKey(sessionID));
            const actions = entry !== undefined && entry.data !== undefined ? entry.data.actions : [];
            if (actions.some((action) => action.status === "approved" || action.status === "running")) {
                data.invalidate(app, sessionID);
            }
        }
    });
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 */
function page(app, view) {
    const sessionID = app.repo.sessionId();
    if (sessionID !== owner) {
        owner = sessionID;
        activeId = undefined;
        pendingScroll = undefined;
        folds.clear();
        history.length = 0;
        openBodies.clear();
    }
    const I18n = app.ctx.GetService("I18n");
    const version = `${app.signals.changed.Version()}:${app.signals.nav.Version()}:${I18n.Locale().id}`;
    return view.Memo("ghp-agent-activity", version, () => build(app, view, sessionID, version));
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string | undefined} sessionID
 * @param {string} version
 */
function build(app, view, sessionID, version) {
    if (sessionID === undefined) {
        return ui.col({ key: "ghp-agent-activity", w: "full", grow: 1, minH: 0, center: true, pad: 24 }, [
            ui.text(app.t("activity.empty"), SMALL, { textAlign: "center", wrap: true }),
        ]);
    }
    const entry = data.queue(app, sessionID);
    const actions = entry.data === undefined ? [] : entry.data.actions;
    const triage = entry.data === undefined ? undefined : entry.data.triage;
    const groups = proposalGroups(actions, triage);
    const sections = sectionLists(actions);
    const flat = flatten(groups, sections);
    const rows = flat.filter((item) => item.kind === "action");
    const active = rows.find((item) => item.action.id === activeId) === undefined
        ? (rows.length === 0 ? undefined : rows[0].action.id)
        : activeId;
    if (focusPending) {
        focusPending = false;
        if (active !== undefined) {
            task.delay(0.1, () => layout.Focus(`ghp-activity-row-${active}`));
        }
    }

    const takeBack = () => {
        const last = history.pop();
        if (last === undefined) {
            return;
        }
        app.signals.changed.Fire();
        task.spawn(async () => {
            const message = await data.decide(app, sessionID, last, "reset");
            if (message !== undefined) {
                app.ctx.GetService("Toast").Info(message);
            }
        });
    };
    const decideIds = (ids, decision) => {
        if (ids.length === 0) {
            return;
        }
        history.push([...ids]);
        if (history.length > 50) {
            history.shift();
        }
        app.signals.changed.Fire();
        task.spawn(() => data.decide(app, sessionID, ids, decision));
    };
    const move = (step) => {
        if (rows.length === 0) {
            return;
        }
        const index = rows.findIndex((item) => item.action.id === active);
        const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))];
        if (next === undefined) {
            return;
        }
        activeId = next.action.id;
        pendingScroll = flat.indexOf(next);
        app.signals.changed.Fire();
        layout.Focus(`ghp-activity-row-${next.action.id}`);
    };
    const groupOf = (action) => groups.find((group) => group.list.some((item) => item.id === (action === undefined ? undefined : action.id))) ?? groups[0];
    const current = rows.find((item) => item.action.id === active);
    const onKey = (event) => {
        const key = event.keyName;
        if (key === "j" || key === "ArrowDown") {
            move(1);
        } else if (key === "k" || key === "ArrowUp") {
            move(-1);
        } else if (key === "y" || key === "n") {
            if (current === undefined || current.action.status !== "proposed") {
                return;
            }
            move(1);
            decideIds([current.action.id], key === "y" ? "approve" : "skip");
        } else if (key === "a") {
            const group = groupOf(current === undefined ? undefined : current.action);
            if (group !== undefined) {
                decideIds(group.list.map((item) => item.id), "approve");
            }
        } else if (key === "u") {
            takeBack();
        } else if (key === "e") {
            if (current !== undefined && current.action.status === "proposed") {
                edit.open(app, current.action);
            }
        } else if (key === "o") {
            if (current !== undefined) {
                openItem(app, current.action);
            }
        }
    };

    const children = [toolbar(app, view, entry, sessionID, takeBack)];
    if (triage !== undefined) {
        children.push(triageHeader(app, actions, triage));
    }
    if (actions.length === 0) {
        children.push(stateView(app, entry, sessionID, triage !== undefined));
    } else {
        children.push(
            ui.box({ key: "ghp-activity-rows", w: "full", grow: 1, minH: 0 }, [
                ui.virtualList({
                    key: "ghp-activity-list",
                    w: "full",
                    h: "full",
                    count: flat.length,
                    estimatedRowHeight: 96,
                    version: `${version}:${flat.length}`,
                    scrollToIndex: pendingScroll,
                    rowKey: (index) => keyOf(flat[index]),
                    renderRow: (index) => renderRow(app, view, sessionID, flat[index], active, decideIds),
                }),
            ])
        );
        children.push(ui.text(app.t("activity.keys"), HINT, { key: "ghp-activity-keys", px: 12, py: 6 }));
    }
    return ui.frame(
        {
            key: "ghp-agent-activity",
            w: "full",
            grow: 1,
            minH: 0,
            direction: "col",
            focusable: true,
            keys: KEYS,
            onKey,
        },
        children
    );
}

/**
 * The toolbar: auto-run for this session, a loader while reading, take back, refresh.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.QueryEntry<GhPanel.AgentQueue>} entry
 * @param {string} sessionID
 * @param {() => void} takeBack
 */
function toolbar(app, view, entry, sessionID, takeBack) {
    const auto = entry.data !== undefined && entry.data.auto;
    const children = [
        ui.tooltip({ key: "ghp-activity-auto", side: "bottom" }, [
            ui.row({ gap: 6, align: "center" }, [
                ui.switch({
                    checked: auto,
                    label: app.t("activity.auto"),
                    onChange: view.Handler((event) => {
                        task.spawn(() => data.setAuto(app, sessionID, event.checked === true));
                    }),
                }),
                ui.text(app.t("activity.auto"), SMALL, { noWrap: true }),
            ]),
            ui.text(app.t("activity.autoWarning"), { size: 12, lineHeight: 18, wrap: true }),
        ]),
        ui.spacer(),
    ];
    if (entry.loading && entry.data !== undefined) {
        children.push(ui.loader({ key: "ghp-activity-loading", size: 14 }));
    }
    if (history.length > 0) {
        children.push(
            ui.iconButton({
                key: "ghp-activity-take-back",
                icon: "github-panel:agent-undo",
                label: app.t("activity.takeBack"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => takeBack()),
            })
        );
    }
    children.push(
        ui.iconButton({
            key: "ghp-activity-refresh",
            icon: "refresh",
            label: app.t("action.refresh"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => data.refresh(app, sessionID)),
        })
    );
    return ui.col({ key: "ghp-activity-toolbar", w: "full", gap: 0 }, [
        ui.row({ w: "full", gap: 6, align: "center", px: 8, py: 6 }, children),
        ui.divider({ key: "ghp-activity-toolbar-rule" }),
    ]);
}

/**
 * The triage run at the top of its session's activity: what it goes through, its rules and how far it got.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction[]} actions
 * @param {GhPanel.AgentTriage} triage
 */
function triageHeader(app, actions, triage) {
    const progress = data.triageProgress(triage, actions);
    const finished = progress.reviewed >= progress.total && progress.waiting === 0;
    const share = progress.total > 0 ? Math.min(100, Math.round((progress.reviewed / progress.total) * 100)) : 0;
    const I18n = app.ctx.GetService("I18n");
    const nounKey = `triage.noun.${triage.kind}`;
    const workKey = `work.triage.noun.${triage.kind}`;
    const noun = I18n.Has(nounKey)
        ? app.t(nounKey, { count: progress.total })
        : I18n.Has(workKey)
          ? app.t(workKey, { count: progress.total })
          : app.t(`activity.triage.items.${triage.kind}`, { count: progress.total });
    const children = [
        ui.row({ w: "full", gap: 8, align: "center", minW: 0 }, [
            ui.text(app.t("activity.triage.title"), { size: 13, weight: "semibold", lineHeight: 18, noWrap: true }),
            ui.text(`${triage.repo} · ${noun}`, SMALL, { grow: 1, minW: 0, truncate: true, noWrap: true }),
        ]),
    ];
    if (triage.query !== null && triage.query !== "") {
        children.push(ui.text(triage.query, { size: 12, lineHeight: 18, color: "text-weak", mono: true, noWrap: true, truncate: true }));
    } else {
        const shown = triage.numbers.slice(0, 30).map((number) => `#${number}`).join(", ");
        children.push(ui.text(triage.numbers.length > 30 ? `${shown} …` : shown, SMALL, { wrap: true }));
    }
    children.push(
        ui.box({ key: "ghp-activity-progress", w: "full", h: 4, radius: 2, fill: "surface-3" }, [
            ui.box({ key: "ghp-activity-progress-bar", w: `${share}%`, h: 4, radius: 2, fill: finished ? "status-success" : "accent" }),
        ])
    );
    /** @type {UiRichSegment[]} */
    const counts = [
        {
            text: app.t("activity.triage.progress", {
                reviewed: progress.reviewed,
                total: progress.total,
                approved: progress.approved,
                skipped: progress.skipped,
                waiting: progress.waiting,
            }),
        },
    ];
    if (finished) {
        counts.push({ text: ` · ${app.t("activity.triage.finished")}`, color: "status-success", weight: "medium" });
    }
    children.push(ui.rich(counts, { size: 12, lineHeight: 18, color: "text-muted", wrap: true, tabular: true }));
    const rules = triageRules(triage);
    if (rules !== "") {
        const open = fold("triage-rules", false);
        children.push(
            ui.box(
                {
                    key: "ghp-activity-rules",
                    role: "button",
                    label: app.t("activity.triage.title"),
                    help: open ? undefined : rules,
                    w: "full",
                    cursor: "pointer",
                    onPress: () => {
                        folds.set("triage-rules", !open);
                        app.signals.changed.Fire();
                    },
                },
                [ui.text(rules, { size: 12, lineHeight: 18, color: "text-base", wrap: true, maxLines: open ? undefined : 2 })]
            )
        );
    }
    return ui.col({ key: "ghp-activity-triage", w: "full", gap: 4, px: 12, py: 8 }, [
        ...children,
        ui.divider({ key: "ghp-activity-triage-rule" }),
    ]);
}

/** The rules the run was given, trimmed. @param {GhPanel.AgentTriage} triage */
function triageRules(triage) {
    return triage.rules.trim();
}

/**
 * The proposed actions grouped the way the run made them: one group per batch in a triage run,
 * one group otherwise.
 * @param {GhPanel.AgentAction[]} actions
 * @param {GhPanel.AgentTriage | undefined} triage
 */
function proposalGroups(actions, triage) {
    const proposed = actions.filter((action) => action.status === "proposed");
    if (triage === undefined) {
        return proposed.length === 0 ? [] : [{ round: undefined, list: proposed }];
    }
    const rounds = [...new Set(proposed.map((action) => action.round))].sort((a, b) => (a === undefined ? 0 : a) - (b === undefined ? 0 : b));
    return rounds.map((round) => ({ round, list: proposed.filter((action) => action.round === round) }));
}

/** @param {GhPanel.AgentAction[]} actions */
function sectionLists(actions) {
    const newest = (list) => [...list].sort((a, b) => b.updatedAt - a.updatedAt);
    return [
        { id: "running", title: "activity.section.running", open: true, list: actions.filter((action) => action.status === "approved" || action.status === "running") },
        { id: "failed", title: "activity.section.failed", open: true, list: newest(actions.filter((action) => action.status === "failed")) },
        { id: "done", title: "activity.section.done", open: true, list: newest(actions.filter((action) => action.status === "done")) },
        { id: "closed", title: "activity.section.closed", open: false, list: newest(actions.filter((action) => action.status === "skipped" || action.status === "undone")) },
    ];
}

/**
 * @param {{ round: number | undefined, list: GhPanel.AgentAction[] }[]} groups
 * @param {{ id: string, title: string, open: boolean, list: GhPanel.AgentAction[] }[]} sections
 */
function flatten(groups, sections) {
    /** @type {any[]} */
    const flat = [];
    for (const group of groups) {
        flat.push({ kind: "group", group });
        for (const action of group.list) {
            flat.push({ kind: "action", action });
        }
    }
    for (const section of sections) {
        if (section.list.length === 0) {
            continue;
        }
        flat.push({ kind: "section", section });
        if (fold(section.id, section.open)) {
            for (const action of section.list) {
                flat.push({ kind: "action", action });
            }
        }
    }
    return flat;
}

/** @param {any} item */
function keyOf(item) {
    if (item.kind === "group") {
        return `ghp-activity-group-${item.group.round}`;
    }
    if (item.kind === "section") {
        return `ghp-activity-section-${item.section.id}`;
    }
    return `ghp-activity-row-${item.action.id}`;
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sessionID
 * @param {any} item
 * @param {string | undefined} active
 * @param {(ids: string[], decision: "approve" | "skip") => void} decideIds
 */
function renderRow(app, view, sessionID, item, active, decideIds) {
    if (item.kind === "group") {
        return groupHeader(app, view, item.group, decideIds);
    }
    if (item.kind === "section") {
        return sectionHeader(app, item.section);
    }
    return actionRow(app, view, sessionID, item.action, active === item.action.id, decideIds);
}

/**
 * The header of a batch of proposals: its name and count, Skip all and Approve all.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {{ round: number | undefined, list: GhPanel.AgentAction[] }} group
 * @param {(ids: string[], decision: "approve" | "skip") => void} decideIds
 */
function groupHeader(app, view, group, decideIds) {
    const title = group.round === undefined ? app.t("activity.section.proposed") : app.t("activity.section.round", { round: group.round });
    const ids = group.list.map((action) => action.id);
    return ui.row({ key: `ghp-activity-group-${group.round}`, w: "full", gap: 6, align: "center", px: 10, pt: 8, pb: 4 }, [
        ui.text(title, SECTION, { grow: 1, minW: 0 }),
        ui.text(String(group.list.length), FAINT, { tabular: true }),
        ui.button({
            text: group.round === undefined ? app.t("activity.skipAll") : app.t("activity.skipBatch"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => decideIds(ids, "skip")),
        }),
        ui.button({
            text: group.round === undefined ? app.t("activity.approveAll") : app.t("activity.approveBatch"),
            icon: "check",
            size: "small",
            variant: "contrast",
            onPress: view.Handler(() => decideIds(ids, "approve")),
        }),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {{ id: string, title: string, open: boolean, list: GhPanel.AgentAction[] }} section
 */
function sectionHeader(app, section) {
    const open = fold(section.id, section.open);
    return ui.row(
        {
            key: `ghp-activity-section-${section.id}`,
            role: "button",
            label: app.t(section.title),
            w: "full",
            gap: 6,
            align: "center",
            px: 10,
            pt: 8,
            pb: 4,
            hover: "surface-hover",
            onPress: () => {
                folds.set(section.id, !open);
                app.signals.changed.Fire();
            },
        },
        [
            ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
            ui.text(app.t(section.title), SECTION, { grow: 1, minW: 0 }),
            ui.text(String(section.list.length), FAINT, { tabular: true }),
        ]
    );
}

/**
 * One proposed, running, failed or done action.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sessionID
 * @param {GhPanel.AgentAction} action
 * @param {boolean} active
 * @param {(ids: string[], decision: "approve" | "skip") => void} decideIds
 */
function actionRow(app, view, sessionID, action, active, decideIds) {
    const children = [rowLine(app, action)];
    const what = [ui.text(data.describeAction(app, action), WHAT, { grow: 1, minW: 0 })];
    if (action.edited) {
        what.push(tag(app.t("activity.edited")));
    }
    if (action.source !== "tool") {
        what.push(tag(app.t(action.undoOf ? "activity.source.undo" : `activity.source.${action.source}`)));
    }
    children.push(ui.row({ w: "full", gap: 6, align: "center", wrap: true }, what));
    if (action.note !== "") {
        children.push(ui.rich([{ text: action.note, italic: true }], NOTE, { key: `${action.id}-note` }));
    }
    if (action.payload.body !== undefined && action.payload.body !== "") {
        children.push(bodyView(app, action));
    }
    if (action.error !== null && action.error !== "") {
        children.push(ui.text(action.error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true }));
    }
    children.push(buttons(app, view, sessionID, action, decideIds));
    return ui.row(
        {
            key: `ghp-activity-row-${action.id}`,
            w: "full",
            align: "stretch",
            fill: active ? "surface-1" : undefined,
            hover: active ? undefined : "surface-hover",
            onPress: () => {
                activeId = action.id;
                app.signals.changed.Fire();
            },
        },
        [
            ui.box({ key: `${action.id}-stripe`, w: 2, shrink: true, h: "full", fill: active ? "accent" : undefined, radius: 1 }),
            ui.col({ key: `${action.id}-content`, grow: 1, minW: 0, gap: 3, px: 8, py: 8 }, children),
        ]
    );
}

/**
 * The item and its status.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 */
function rowLine(app, action) {
    const label = `${action.repo}#${action.number}`;
    const children = [
        ui.text(`#${action.number}`, FAINT),
        ui.text(action.title === "" ? action.repo : action.title, TITLE, { w: 0, grow: 1, minW: 0 }),
    ];
    const line = [
        ui.row(
            {
                key: `${action.id}-ref`,
                role: "button",
                label: `${label} ${action.title}`,
                help: label,
                w: 0,
                grow: 1,
                minW: 0,
                gap: 6,
                align: "center",
                onPress: () => openItem(app, action),
            },
            children
        ),
    ];
    if (action.status !== "proposed") {
        line.push(ui.text(statusLabel(app, action), { size: 11, lineHeight: 16, color: statusColor(action), noWrap: true }));
    }
    return ui.row({ key: `${action.id}-line`, w: "full", gap: 8, align: "center" }, line);
}

/** @param {GhPanel.App} app @param {GhPanel.AgentAction} action */
function statusLabel(app, action) {
    if (action.status === "done" && action.result !== null && action.result.noop) {
        return app.t("activity.noop");
    }
    return app.t(`activity.status.${action.status}`);
}

/** @param {GhPanel.AgentAction} action */
function statusColor(action) {
    if (action.status === "done") {
        return "status-success";
    }
    if (action.status === "failed") {
        return "status-danger";
    }
    if (action.status === "running" || action.status === "approved") {
        return "status-info";
    }
    return "text-faint";
}

/**
 * @param {string} text
 */
function tag(text) {
    return ui.box({ key: `tag-${text}`, shrink: true, px: 6, radius: 8, fill: "surface-2" }, [ui.text(text, TAG)]);
}

/**
 * The comment the action would post: three lines until clicked, then all of it.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 */
function bodyView(app, action) {
    const open = openBodies.has(action.id);
    return ui.row({ key: `${action.id}-body`, w: "full", align: "stretch" }, [
        ui.box({ key: `${action.id}-body-rule`, w: 2, shrink: true, h: "full", fill: "border-weak", radius: 1 }),
        ui.box(
            {
                key: `${action.id}-body-text`,
                role: "button",
                label: app.t("activity.dialog.body"),
                w: 0,
                grow: 1,
                minW: 0,
                pl: 8,
                cursor: "pointer",
                onPress: () => {
                    if (open) {
                        openBodies.delete(action.id);
                    } else {
                        openBodies.add(action.id);
                        cap(openBodies, 200);
                    }
                    app.signals.changed.Fire();
                },
            },
            [ui.text(action.payload.body === undefined ? "" : action.payload.body, BODY, { w: "full", maxLines: open ? undefined : 3 })]
        ),
    ]);
}

/**
 * The row's actions: Approve, Edit and Skip while it waits; a loader while it runs; Retry when it
 * failed; Undo when it is done and can be taken back; and GitHub once it has a URL.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string} sessionID
 * @param {GhPanel.AgentAction} action
 * @param {(ids: string[], decision: "approve" | "skip") => void} decideIds
 */
function buttons(app, view, sessionID, action, decideIds) {
    const children = [];
    if (action.status === "proposed") {
        children.push(
            ui.button({
                key: `${action.id}-approve`,
                text: app.t("activity.approve"),
                icon: "check",
                size: "small",
                variant: "contrast",
                onPress: view.Handler(() => decideIds([action.id], "approve")),
            }),
            ui.button({
                key: `${action.id}-edit`,
                text: app.t("activity.edit"),
                icon: "edit",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => edit.open(app, action)),
            }),
            ui.button({
                key: `${action.id}-skip`,
                text: app.t("activity.skip"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => decideIds([action.id], "skip")),
            })
        );
    } else if (action.status === "running" || action.status === "approved") {
        children.push(ui.loader({ key: `${action.id}-loader`, size: 14 }));
    } else if (action.status === "failed") {
        children.push(
            ui.button({
                key: `${action.id}-retry`,
                text: app.t("activity.retry"),
                icon: "refresh",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => {
                    task.spawn(() => data.retry(app, sessionID, [action.id]));
                }),
            })
        );
    } else if (action.status === "done" && data.undoFor(action) !== undefined) {
        children.push(
            ui.button({
                key: `${action.id}-undo`,
                text: app.t("activity.undo"),
                icon: "github-panel:agent-undo",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                    task.spawn(() => data.undo(app, sessionID, action.id));
                }),
            })
        );
    }
    children.push(ui.spacer());
    const url = action.result === null || action.result.url === undefined ? "" : action.result.url;
    if (url !== "") {
        children.push(
            ui.iconButton({
                key: `${action.id}-github`,
                icon: "square-arrow-top-right",
                label: app.t("activity.openOnGitHub"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => app.ctx.GetService("System").OpenExternal(url)),
            })
        );
    }
    return ui.row({ key: `${action.id}-buttons`, w: "full", gap: 4, align: "center", wrap: true, pt: 2 }, children);
}

/** @param {GhPanel.App} app @param {GhPanel.AgentAction} action */
function openItem(app, action) {
    app.nav.openItem({ repo: action.repo, number: action.number, kind: action.item === null ? undefined : action.item });
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.QueryEntry<GhPanel.AgentQueue>} entry
 * @param {string} sessionID
 * @param {boolean} triage
 */
function stateView(app, entry, sessionID, triage) {
    if (entry.data === undefined) {
        if (entry.error !== undefined) {
            return ui.col({ key: "ghp-activity-state", w: "full", pad: 12 }, [
                widgets.errorBox(app, entry.error, () => data.refresh(app, sessionID)),
            ]);
        }
        return ui.col({ key: "ghp-activity-state", w: "full", grow: 1, minH: 0, center: true, pad: 24 }, [ui.loader({ size: 16 })]);
    }
    const title = triage ? app.t("activity.triage.empty") : app.t("activity.empty");
    return ui.col({ key: "ghp-activity-state", w: "full", grow: 1, minH: 0, center: true }, [widgets.empty(title, undefined, "brain")]);
}

/** @param {string} id @param {boolean} fallback */
function fold(id, fallback) {
    const value = folds.get(id);
    return value === undefined ? fallback : value;
}

module.exports = { register };
