// One row of a list (src/search.tsx ItemRow): state icon or pick box, title, labels, author,
// checks, comments and age, its "..." menu and the prefetch a hover or the keyboard starts.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const query = require("./query.js");
const { redraw, togglePick } = require("./state.js");

const TITLE_TEXT = Object.freeze({ size: 13, lineHeight: 18, noWrap: true, truncate: true, grow: 1, minW: 0 });
const NUMBER_TEXT = Object.freeze({ size: 13, lineHeight: 18, color: "text-faint", tabular: true, noWrap: true });
const SUB_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-weaker", noWrap: true, truncate: true, grow: 1, minW: 0 });
const META_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", tabular: true, noWrap: true });
const AUTHOR_TEXT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, maxW: 76 });
const MARK_NEW = Object.freeze({ w: 7, h: 7, radius: 3.5, fill: "status-info", shrink: true });
const MARK_UPDATED = Object.freeze({ w: 5, h: 5, radius: 2.5, border: "status-info", borderWidth: 1.5, shrink: true });
const PENDING = Object.freeze({ w: 7, h: 7, radius: 3.5, fill: "status-warning" });
const SEPARATOR = /** @type {MenuEntry} */ ({ kind: "separator" });

function menuGroup(title) {
    /** @type {MenuEntry} */
    const entry = { kind: "group", title };
    return entry;
}
/**
 * @typedef {Object} ListState
 * @property {"pr" | "issue"} kind
 * @property {string | undefined} repo
 * @property {string | null} query
 * @property {GhPanel.SearchPage[]} pages
 * @property {string | null} cursor
 * @property {number | undefined} total
 * @property {boolean} loaded
 * @property {boolean} loading
 * @property {boolean} refreshing
 * @property {string | undefined} error
 * @property {string | undefined} moreError
 * @property {boolean} loadingMore
 * @property {number} active
 * @property {Set<number>} selected
 * @property {number | undefined} anchor
 * @property {number | undefined} since
 * @property {string | undefined} seenKey
 * @property {boolean} wantMeta
 * @property {number} fetchedAt
 * @property {{ first: number, last: number }} visible
 * @property {number} highlight
 * @property {boolean} suggesting
 * @property {boolean} focused
 * @property {string} text
 * @property {string} search
 * @property {number} caret
 * @property {number | undefined} timer
 * @property {number} scrollTo
 * @property {number} generation
 * @property {boolean} applying
 */

/**
 * @typedef {Object} SearchContext
 * @property {ScriptSignal} signal
 * @property {{ pr: Editor, issue: Editor }} editors
 * @property {Map<string, ListState>} states
 * @property {string | undefined} focusOwner
 * @property {string | undefined} activeKey
 * @property {"pr" | "issue" | undefined} activeKind
 * @property {boolean} menuOpen
 * @property {number | undefined} prefetchTimer
 * @property {Set<string>} prefetching
 * @property {boolean} disposed
 */


/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {"pr" | "issue"} kind
 * @param {ListState} state
 * @param {GhPanel.SearchItem} item
 * @param {number} index
 * @param {Map<number, string>} checks
 * @param {boolean} compact
 */
function row(app, view, kind, context, state, item, index, checks, compact) {
    const active = state.active === index;
    const picked = state.selected.has(item.number);
    const selecting = state.selected.size > 0;
    const mark = query.freshness(state.since, item);
    const time = query.timeField(query.sortIdOf(app, kind, state.search));
    const rowKey = `lists-${kind}-row-${item.number}`;
    const titleChildren = [];
    if (mark !== undefined) {
        titleChildren.push(ui.box({ key: `${rowKey}-mark`, ...(mark === "new" ? MARK_NEW : MARK_UPDATED), help: app.t(`lists.mark.${mark}`) }));
    }
    titleChildren.push(ui.text(item.title, TITLE_TEXT, { key: `${rowKey}-title`, weight: mark === "new" ? "semibold" : "regular", help: item.title }));
    titleChildren.push(ui.text(`#${item.number}`, NUMBER_TEXT));
    const agent = require("../agent.js").rowMark(app, item.repo, item.number);
    if (agent !== null && agent !== undefined) {
        titleChildren.push(agent);
    }
    if (compact) {
        const labels = labelsNode(app, item, true);
        if (labels !== null) {
            titleChildren.push(labels);
        }
    }
    const main = [ui.row({ key: `${rowKey}-title-row`, w: "full", gap: 6, align: "center", minW: 0 }, titleChildren)];
    if (!compact) {
        main.push(
            ui.row({ key: `${rowKey}-sub`, w: "full", gap: 6, align: "center", minW: 0 }, [
                ui.text(`${item.author} · ${whenText(app, time, item)}${item.head === null ? "" : ` · ${item.head} → ${item.base}`}`, SUB_TEXT, {
                    key: `${rowKey}-sub-text`,
                    help: whenFull(app, time, item),
                }),
                labelsNode(app, item, false),
            ])
        );
    }
    const meta = rowMeta(app, kind, item, checks, compact, time, rowKey);
    return ui.frame(
        {
            key: rowKey,
            direction: "row",
            w: "full",
            h: compact ? query.ROW.compact : query.ROW.comfortable,
            gap: 8,
            pl: 12,
            pr: 8,
            align: "center",
            fill: picked || active ? "surface-selected" : undefined,
            hover: picked || active ? undefined : "surface-hover",
            hoverTransition: "instant",
            hoverGroup: true,
            border: "border-weak",
            borderSides: [0, 0, 1, 0],
            label: `${item.title} #${item.number}`,
            onPress: (event) => {
                state.active = index;
                if (event.shift === true) {
                    togglePick(state, index, true);
                    redraw(app, context);
                    return;
                }
                openItem(app, item, event.mod === true);
            },
            onHover: (event) => {
                if (event.entered) {
                    prefetchLater(app, context, item.repo, item.number);
                }
            },
            onContextMenu: (event) => {
                state.active = index;
                redraw(app, context);
                void openRowMenu(app, context, kind, state, item, rowKey, { x: event.x === undefined ? 0 : event.x, y: event.y === undefined ? 0 : event.y });
            },
        },
        [stateCell(app, context, state, item, index, picked, selecting), ui.col({ key: `${rowKey}-main`, grow: 1, minW: 0, gap: 0, justify: "center" }, main), meta, actions(app, context, state, item, index, rowKey)]
    );
}

/**
 * The state icon, or the selection checkbox over it.
 * @param {GhPanel.App} app
 * @param {SearchContext} context
 * @param {ListState} state
 * @param {GhPanel.SearchItem} item
 * @param {number} index
 * @param {boolean} picked
 * @param {boolean} selecting
 */
function stateCell(app, context, state, item, index, picked, selecting) {
    const help = item.kind === "issue" && item.state === "CLOSED" && item.reason !== undefined ? app.t(`lists.closed.${item.reason}`) : undefined;
    return ui.box({ key: `lists-state-${item.number}`, w: 16, h: 16, center: true, shrink: true, hoverGroup: true, help }, [
        widgets.stateIcon(item, 16),
        ui.box(
            {
                key: `lists-check-${item.number}`,
                pin: { left: 0, top: 0 },
                w: 16,
                h: 16,
                radius: 4,
                center: true,
                role: "checkbox",
                label: app.t("lists.pick", { number: item.number }),
                border: picked ? "accent" : "border-base",
                borderWidth: 1.5,
                fill: picked ? "accent" : "bg-base",
                revealOnHover: !picked && !selecting,
                onPress: (event) => {
                    state.active = index;
                    togglePick(state, index, event.shift === true);
                    redraw(app, context);
                },
            },
            [picked ? ui.icon("check-small", { size: 12, color: "text-on-accent" }) : null]
        ),
    ]);
}

/**
 * The right side: review decision, checks, comments, and for compact rows the author and age.
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {GhPanel.SearchItem} item
 * @param {Map<number, string>} checks
 * @param {boolean} compact
 * @param {"created" | "updated"} time
 * @param {string} rowKey
 */
function rowMeta(app, kind, item, checks, compact, time, rowKey) {
    const children = [];
    if (!compact && item.state === "OPEN" && item.review !== null) {
        const tones = { APPROVED: "status-success", CHANGES_REQUESTED: "status-danger", REVIEW_REQUIRED: "status-warning" };
        const tone = tones[item.review] === undefined ? "text-weak" : tones[item.review];
        children.push(
            ui.row({ key: `${rowKey}-review`, px: 6, py: 1, radius: 999, fill: "surface-2", shrink: true }, [
                ui.text(app.t(`lists.reviewPill.${item.review}`), { size: 11, lineHeight: 16, noWrap: true, color: tone }),
            ])
        );
    }
    if (item.kind === "pr") {
        const value = checks.get(item.number) === undefined ? item.checks : checks.get(item.number);
        children.push(checksCell(app, item, value));
    }
    if (item.comments > 0) {
        children.push(
            ui.row({ key: `${rowKey}-comments`, gap: 3, align: "center", minW: 28, justify: "end", shrink: true, help: app.t("lists.comments", { count: item.comments }) }, [
                ui.icon("speech-bubble", { size: 12, color: "icon-weak" }),
                ui.text(String(item.comments), META_TEXT),
            ])
        );
    }
    if (compact) {
        children.push(ui.text(item.author, AUTHOR_TEXT, { key: `${rowKey}-author`, help: item.author }));
        children.push(
            ui.text(query.shortAgo(time === "created" ? item.created : item.updated), META_TEXT, {
                key: `${rowKey}-time`,
                minW: 26,
                textAlign: "end",
                help: whenFull(app, time, item),
            })
        );
    }
    return ui.row({ key: `${rowKey}-meta`, gap: 6, align: "center", shrink: true }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.SearchItem} item
 * @param {string} checks
 */
function checksCell(app, item, checks) {
    const children = [];
    if (item.state === "OPEN") {
        if (checks === "success") children.push(ui.icon("check-small", { size: 12, color: "status-success" }));
        else if (checks === "failure") children.push(ui.icon("xmark-small", { size: 12, color: "status-danger" }));
        else if (checks === "pending") children.push(ui.box({ key: `lists-pending-${item.number}`, ...PENDING }));
    }
    const help = item.state === "OPEN" && checks !== "none" ? app.t(`lists.checks.${checks}`) : undefined;
    return ui.box({ key: `lists-checks-${item.number}`, w: 14, h: 14, center: true, shrink: true, help }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.SearchItem} item
 * @param {boolean} compact
 */
function labelsNode(app, item, compact) {
    if (item.labels.length === 0) {
        return null;
    }
    const shown = item.labels.slice(0, 2);
    const hidden = item.labels.slice(2);
    const children = shown.map((label) => widgets.labelPill(label));
    if (hidden.length > 0) {
        children.push(ui.text(`+${hidden.length}`, { size: 11, lineHeight: 16, color: "text-faint", noWrap: true }));
    }
    return ui.row(
        {
            key: "lists-labels",
            gap: 4,
            align: "center",
            shrink: true,
            minW: 0,
            maxW: compact ? 170 : 220,
            help: item.labels.map((label) => label.name).join(", "),
        },
        children
    );
}

/**
 * The row's "..." menu, which the keyboard's `.` also opens.
 * @param {GhPanel.App} app
 * @param {ListState} state
 * @param {GhPanel.SearchItem} item
 * @param {number} index
 * @param {string} rowKey
 */
function actions(app, context, state, item, index, rowKey) {
    return ui.box({ key: `${rowKey}-actions`, w: 24, h: 24, center: true, shrink: true }, [
        ui.box({ key: `${rowKey}-actions-reveal`, revealOnHover: true, center: true }, [
            ui.iconButton({
                key: `${rowKey}-menu`,
                icon: "outline-dots",
                label: app.t("action.more"),
                size: "small",
                variant: "ghost",
                menuTrigger: true,
                onPress: async () => {
                    state.active = index;
                    await openRowMenu(app, context, kindOf(item), state, item, `${rowKey}-actions`, undefined);
                },
            }),
        ]),
    ]);
}

/** @param {GhPanel.SearchItem} item @returns {"pr" | "issue"} */
function kindOf(item) {
    return item.kind === "pr" ? "pr" : "issue";
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.SearchItem} item
 * @param {boolean} external
 */
function openItem(app, item, external) {
    if (external) {
        app.ctx.GetService("System").OpenExternal(item.url);
        return;
    }
    app.nav.openItem({ repo: item.repo, number: item.number, kind: item.kind });
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} state
 * @param {GhPanel.SearchItem} item
 * @param {string} anchor
 * @param {{ x: number, y: number } | undefined} point
 */
async function openRowMenu(app, context, kind, state, item, anchor, point) {
    if (context.menuOpen) {
        return;
    }
    context.menuOpen = true;
    let keepFocus = true;
    try {
        const Menu = app.ctx.GetService("Menu");
        const allowed = item.can === undefined || item.can.close !== false;
        /** @type {MenuEntry[]} */
        const items = [
            { id: "open", title: app.t("lists.openDetails"), icon: "info" },
            { id: "github", title: app.t("lists.openOnGitHub"), icon: "square-arrow-top-right" },
            { id: "copy", title: app.t("lists.copyLink"), icon: "link" },
            SEPARATOR,
            ...(item.kind === "issue" && item.state === "OPEN" ? [{ id: "start", title: app.t("lists.startIssue"), icon: "branch-out" }] : []),
            ...require("../agent.js").menuItems(app, { repo: item.repo, number: item.number }, item.kind),
            ...(item.state === "OPEN" && allowed
                ? [
                      SEPARATOR,
                      menuGroup(app.t("lists.close.group")),
                      ...(item.kind === "pr"
                          ? [{ id: "close:pr", title: app.t("lists.close.pr"), icon: "circle-x" }]
                          : [
                                { id: "close:completed", title: app.t("lists.close.completed"), icon: "circle-check" },
                                { id: "close:not_planned", title: app.t("lists.close.not_planned"), icon: "circle-x" },
                                { id: "close:duplicate", title: app.t("lists.close.duplicate"), icon: "copy" },
                            ]),
                  ]
                : []),
            ...(item.kind === "pr" && item.state === "OPEN"
                ? [
                      SEPARATOR,
                      {
                          id: "checkout",
                          title: app.t("lists.checkoutPr"),
                          icon: "enter",
                          enabled: item.head === null || app.repo.branch() !== item.head,
                      },
                      ...(item.can === undefined || item.can === null || item.can.merge !== false
                          ? [{ id: "merge", title: app.t("lists.mergePr"), icon: "branch" }]
                          : []),
                  ]
                : []),
        ];
        const picked = await Menu.OpenAsync(point === undefined ? { anchorKey: anchor, items, align: "end" } : { x: point.x, y: point.y, items });
        if (picked === null || picked === undefined) {
            return;
        }
        if (picked === "open") {
            keepFocus = false;
            openItem(app, item, false);
        } else if (picked === "github") {
            keepFocus = false;
            openItem(app, item, true);
        } else if (picked === "copy") {
            app.ctx.GetService("System").CopyText(item.url);
            app.ctx.GetService("Toast").Show({ variant: "success", title: app.t("lists.copied"), duration: 1.5 });
        } else if (picked === "start") {
            keepFocus = false;
            await require("../work.js").startWork(app, { repo: item.repo, number: item.number, title: item.title, kind: "issue" });
        } else if (picked.startsWith("agent:")) {
            await require("../agent.js").pick(app, { repo: item.repo, number: item.number }, picked);
        } else if (picked === "checkout") {
            require("../pr.js").checkout(app, item);
        } else if (picked === "merge") {
            await require("../pr.js").merge(app, item);
        } else if (picked.startsWith("close:")) {
            const reason = picked.slice("close:".length);
            await closeItem(app, context, state, item, reason === "completed" || reason === "not_planned" || reason === "duplicate" ? reason : undefined);
        }
    } finally {
        context.menuOpen = false;
        if (keepFocus) {
            task.delay(0.05, () => app.ctx.GetService("Layout").Focus(`lists-${kind}-rows`));
        }
    }
}

/**
 * @param {GhPanel.App} app
 * @param {ListState} state
 * @param {GhPanel.SearchItem} item
 * @param {"completed" | "not_planned" | "duplicate" | undefined} reason
 */
async function closeItem(app, context, state, item, reason) {
    const Dialog = app.ctx.GetService("Dialog");
    const Toast = app.ctx.GetService("Toast");
    let duplicateOf;
    if (reason === "duplicate") {
        const input = await Dialog.PromptAsync({
            title: app.t("lists.duplicateOf", { number: item.number }),
            placeholder: "#123",
            confirmLabel: app.t("lists.close.duplicateSubmit"),
        });
        if (input === null || input === undefined) {
            return;
        }
        const match = /^#?(\d+)$/.exec(input.trim());
        const number = match === null ? 0 : Number(match[1]);
        if (!Number.isSafeInteger(number) || number <= 0 || number === item.number) {
            if (input.trim() !== "") {
                Toast.Error(app.t("lists.close.badDuplicate"));
            }
            return;
        }
        duplicateOf = number;
    }
    const done = await widgets.attempt(
        app,
        () =>
            app.rpc.call(
                "setState",
                {
                    repo: item.repo,
                    number: item.number,
                    kind: item.kind,
                    open: false,
                    ...(reason === undefined ? {} : { reason }),
                    ...(duplicateOf === undefined ? {} : { duplicateOf }),
                },
                { rank: 0 }
            ),
        app.t(`lists.closedToast.${item.kind === "pr" ? "pr" : reason === undefined ? "completed" : reason}`, { number: item.number })
    );
    if (!done) {
        return;
    }
    patchItem(state, item.number, { state: "CLOSED", reason: reason === undefined ? "completed" : reason });
    app.store.invalidate(["item", item.repo, item.number]);
    redraw(app, context);
}

/**
 * @param {ListState} state
 * @param {number} number
 * @param {{ state: GhPanel.ItemState, reason?: GhPanel.StateReason }} patch
 */
function patchItem(state, number, patch) {
    state.pages = state.pages.map((page) => ({
        ...page,
        items: page.items.map((item) => {
            if (item.number !== number) {
                return item;
            }
            /** @type {GhPanel.SearchItem} */
            const next = { ...item, ...patch };
            if (next.state !== "CLOSED" || next.kind !== "issue") {
                delete next.reason;
            }
            return next;
        }),
    }));
}

/** Rows load their details on hover or under the keyboard, so opening one is instant. @param {GhPanel.App} app @param {string} repo @param {number} number */
function prefetchLater(app, context, repo, number) {
    if (context.prefetchTimer !== undefined) {
        clearTimeout(context.prefetchTimer);
    }
    context.prefetchTimer = setTimeout(() => {
        context.prefetchTimer = undefined;
        prefetch(app, context, repo, number);
    }, 150);
}

/** @param {GhPanel.App} app @param {string} repo @param {number} number */
function prefetch(app, context, repo, number) {
    const key = ["item", repo, number];
    const entry = app.store.get(key);
    if (entry !== undefined && entry.data !== undefined && Date.now() < entry.staleAt) {
        return;
    }
    const id = `${repo}#${number}`;
    if (context.prefetching.has(id)) {
        return;
    }
    context.prefetching.add(id);
    task.spawn(async () => {
        try {
            const data = await app.rpc.call("item", { repo, number, fresh: false }, { rank: 2 });
            app.store.setData(key, data);
        } catch {
            // The row stays a summary; its tab reads the item itself.
        } finally {
            context.prefetching.delete(id);
        }
    });
}

/**
 * @param {GhPanel.App} app
 * @param {"created" | "updated"} time
 * @param {GhPanel.SearchItem} item
 */
function whenText(app, time, item) {
    const short = query.shortAgo(time === "created" ? item.created : item.updated);
    if (short === "now") {
        return app.t(time === "created" ? "lists.time.openedNow" : "lists.time.updatedNow");
    }
    return app.t(time === "created" ? "lists.time.opened" : "lists.time.updated", { time: short });
}

/**
 * @param {GhPanel.App} app
 * @param {"created" | "updated"} time
 * @param {GhPanel.SearchItem} item
 */
function whenFull(app, time, item) {
    const iso = time === "created" ? item.created : item.updated;
    const at = Date.parse(iso);
    return app.t(time === "created" ? "lists.time.openedFull" : "lists.time.updatedFull", {
        time: widgets.ago(app, iso),
        date: app.ctx.GetService("I18n").Date(at, "monthDayYearTime"),
    });
}


module.exports = { row, openItem, openRowMenu, prefetchLater };
