// The agent activity page (src/activity.tsx ActivityView, TriageHeader, ActionRow): what the
// agent proposed in the routed session, grouped by triage batch, with a resizable split preview of
// the full proposal and target issue/PR (or a full-width list), auto-run, triage progress, and the
// y, n, e, a, u, o, p, j and k keys.

const ui = require("@opencode/ui");
const data = require("./data.js");
const edit = require("./edit.js");
const preview = require("./preview.js");
const rowViews = require("./rows.js");
const widgets = require("../../widgets.js");

const SPLIT_WIDE_MIN = 680;
const SMALL = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak" });
const HINT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true });

const KEYS = ["j", "k", "ArrowDown", "ArrowUp", "y", "n", "e", "a", "u", "o", "p"];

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
    app.nav.pages.activity = (view, props) => page(app, view, props);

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
 * @param {PanelProps | undefined} props
 */
function page(app, view, props) {
    const sessionID = app.repo.sessionId();
    if (sessionID !== owner) {
        owner = sessionID;
        activeId = undefined;
        pendingScroll = undefined;
        folds.clear();
        history.length = 0;
        openBodies.clear();
        preview.reset();
    }
    const width = props !== undefined && typeof props.width === "number" ? props.width : 0;
    const wide = width >= SPLIT_WIDE_MIN;
    const I18n = app.ctx.GetService("I18n");
    const version = `${app.signals.changed.Version()}:${app.signals.nav.Version()}:${I18n.Locale().id}:${wide ? "w" : "n"}:${Math.floor(width / 200)}`;
    return view.Memo("ghp-agent-activity", version, () => build(app, view, sessionID, version, wide, width));
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {string | undefined} sessionID
 * @param {string} version
 * @param {boolean} wide
 * @param {number} width
 */
function build(app, view, sessionID, version, wide, width) {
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
    const proposed = rows.filter((item) => item.action.status === "proposed");
    const multiRepo = new Set(actions.map((action) => action.repo)).size > 1;
    const showPreview = app.prefs.get().activityPreview !== false;
    const active = rows.find((item) => item.action.id === activeId) === undefined
        ? (rows.length === 0 ? undefined : rows[0].action.id)
        : activeId;
    if (focusPending) {
        focusPending = false;
        if (active !== undefined) {
            task.delay(0.1, () => layout.Focus(`ghp-activity-row-${active}`));
        }
    }

    const setPreview = (enabled) => {
        const target = activeId ?? active;
        if (target !== undefined) {
            const idx = flat.findIndex((item) => item.kind === "action" && item.action.id === target);
            if (idx !== -1) {
                pendingScroll = idx;
            }
            focusPending = true;
        }
        app.prefs.set({ activityPreview: enabled });
    };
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
    /** @param {string[]} ids @param {"approve" | "skip"} decision */
    const decideIds = (ids, decision) => {
        if (ids.length === 0) {
            return;
        }
        // When deciding the active proposal (by button or key), move to the next waiting proposal
        // so the selection doesn't follow the decided item down into Running/Done.
        if (active !== undefined && ids.includes(active)) {
            const removed = new Set(ids);
            const at = proposed.findIndex((item) => item.action.id === active);
            if (at !== -1) {
                const after = proposed.slice(at + 1).find((item) => !removed.has(item.action.id));
                const before = after === undefined ? proposed.slice(0, at).reverse().find((item) => !removed.has(item.action.id)) : undefined;
                const next = after ?? before;
                if (next !== undefined) {
                    activeId = next.action.id;
                    pendingScroll = flat.indexOf(next);
                }
            }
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
    const currentIndex = rows.findIndex((item) => item.action.id === active);
    const current = currentIndex === -1 ? undefined : rows[currentIndex];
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
        } else if (key === "p") {
            setPreview(!showPreview);
        }
    };

    const scrollTo = pendingScroll;
    pendingScroll = undefined;
    const compact = showPreview && current !== undefined;
    const children = [toolbar(app, view, entry, sessionID, takeBack, showPreview, wide, setPreview)];
    if (triage !== undefined) {
        children.push(triageHeader(app, actions, triage));
    }
    if (actions.length === 0) {
        children.push(stateView(app, entry, sessionID, triage !== undefined));
    } else {
        const rowCtx = {
            sessionID,
            active,
            compact,
            multiRepo,
            width,
            openBodies,
            isOpen: fold,
            setOpen: (id, open) => {
                folds.set(id, open);
                app.signals.changed.Fire();
            },
            onSelect: (id) => {
                activeId = id;
                app.signals.changed.Fire();
            },
            onOpenItem: (action) => openItem(app, action),
            onDecide: decideIds,
            onPreview: (id) => {
                activeId = id;
                setPreview(true);
            },
        };
        const list = ui.box({ key: "ghp-activity-rows", w: "full", h: "full", grow: 1, minW: 0, minH: 0 }, [
            ui.virtualList({
                key: compact ? "ghp-activity-list-compact" : "ghp-activity-list",
                w: "full",
                h: "full",
                count: flat.length,
                estimatedRowHeight: compact ? 68 : 132,
                version: `${version}:${flat.length}:${compact ? "c" : "f"}`,
                scrollToIndex: scrollTo,
                rowKey: (index) => keyOf(flat[index]),
                renderRow: (index) => rowViews.renderRow(app, view, flat[index], rowCtx),
            }),
        ]);
        if (compact) {
            const proposedIndex = proposed.findIndex((item) => item.action.id === current.action.id);
            const nextRow = currentIndex + 1 < rows.length ? rows[currentIndex + 1] : undefined;
            const detail = preview.pane(app, view, {
                sessionID,
                action: current.action,
                nextAction: nextRow === undefined ? undefined : nextRow.action,
                position: proposedIndex === -1 ? undefined : proposedIndex + 1,
                total: proposed.length,
                canPrev: currentIndex > 0,
                canNext: currentIndex + 1 < rows.length,
                onMove: move,
                onDecide: decideIds,
                onOpenItem: (action) => openItem(app, action),
                statusLabel: (action) => rowViews.statusLabel(app, action),
                statusColor: rowViews.statusColor,
            });
            children.push(
                ui.box({ key: "ghp-activity-split-wrap", w: "full", grow: 1, minW: 0, minH: 0 }, [
                    ui.splitPane(
                        {
                            key: wide ? "ghp-activity-split-h" : "ghp-activity-split-v",
                            dir: wide ? "horizontal" : "vertical",
                            size: wide ? 320 : 185,
                            minSize: wide ? 230 : 120,
                            maxSize: wide ? 520 : 420,
                            w: "full",
                            h: "full",
                        },
                        [list, detail]
                    ),
                ])
            );
        } else {
            children.push(list);
        }
        children.push(
            ui.col({ key: "ghp-activity-footer", w: "full", gap: 0 }, [
                ui.divider({ key: "ghp-activity-footer-rule" }),
                ui.box({ w: "full", px: 12, py: 6 }, [ui.text(app.t("activity.keys"), HINT, { key: "ghp-activity-keys", w: "full" })]),
            ])
        );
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
 * The toolbar: auto-run for this session, a loader while reading, layout toggle, take back, refresh.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.QueryEntry<GhPanel.AgentQueue>} entry
 * @param {string} sessionID
 * @param {() => void} takeBack
 * @param {boolean} showPreview
 * @param {boolean} wide
 * @param {(enabled: boolean) => void} setPreview
 */
function toolbar(app, view, entry, sessionID, takeBack, showPreview, wide, setPreview) {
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
    children.push(
        ui.segmented({
            key: "ghp-activity-layout",
            value: showPreview ? "split" : "list",
            items: [
                { id: "split", key: "ghp-activity-layout-split", icon: wide ? "layout-right" : "layout-bottom", label: app.t("activity.layout.split") },
                { id: "list", key: "ghp-activity-layout-list", icon: "bullet-list", label: app.t("activity.layout.list") },
            ],
            onChange: view.Handler((event) => setPreview(event.value === "split")),
        })
    );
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
    const rules = triage.rules.trim();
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
