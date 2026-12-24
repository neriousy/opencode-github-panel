// The detail pane of the agent activity page: the selected action's pinned decision bar, the full
// agent note and proposed comment rendered as Markdown, and the target issue or pull request's
// full description and comments (reusing the item tab's cache and widgets).

const ui = require("@opencode/ui");
const data = require("./data.js");
const edit = require("./edit.js");
const itemData = require("../item/data.js");
const conversation = require("../item/conversation.js");
const foldsModule = require("../item/folds.js");
const widgets = require("../../widgets.js");
const { cap } = require("../../limit.js");

const LONG_COMMENTS = 12;
const RECENT_COMMENTS = 8;
const ITEM_MS = 60_000;

const META = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", wrap: true });
const FAINT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true });
const TAG = Object.freeze({ size: 11, lineHeight: 16, color: "text-muted", noWrap: true });
const LABEL = Object.freeze({ size: 11, weight: "medium", lineHeight: 16, color: "text-weak", noWrap: true });
const SECTION = Object.freeze({ size: 12, weight: "semibold", lineHeight: 18, color: "text-weak", noWrap: true });

// Per-item fold overrides in the preview pane (keyed by "repo#number:entry"), reset on session change.
/** @type {Map<string, boolean>} */
const folded = new Map();
/** @type {Set<string>} */
const showEarlier = new Set();

function reset() {
    folded.clear();
    showEarlier.clear();
}

/**
 * The GitHub URL of an action's result, loaded item, or target issue/PR.
 * @param {GhPanel.AgentAction} action
 * @param {GhPanel.Item | null | undefined} [item]
 */
function githubUrl(action, item) {
    if (action.result !== null && action.result.url !== undefined && action.result.url !== "") {
        return action.result.url;
    }
    if (item !== undefined && item !== null && item.url !== "") {
        return item.url;
    }
    const segment = action.item === "pr" ? "pull" : "issues";
    return `https://github.com/${action.repo}/${segment}/${action.number}`;
}

/**
 * Whether a proposed comment is long enough to fold in list-only mode.
 * @param {string} body
 * @param {number} [width]
 */
function isLongBody(body, width) {
    const perLine = width !== undefined && width > 0 ? Math.max(50, Math.floor((width - 72) / 7)) : 96;
    let lines = 0;
    for (const line of body.split("\n")) {
        lines += Math.max(1, Math.ceil(line.length / perLine));
    }
    return lines > 6;
}

/**
 * Other issue/PR numbers mentioned by the proposal, with `duplicateOf` first.
 * @param {GhPanel.AgentAction} action
 * @returns {{ number: number, duplicate: boolean }[]}
 */
function refsOf(action) {
    /** @type {{ number: number, duplicate: boolean }[]} */
    const out = [];
    /** @type {Set<number>} */
    const seen = new Set([action.number]);
    const dup = action.payload.duplicateOf;
    if (dup !== undefined && Number.isSafeInteger(dup) && dup > 0 && !seen.has(dup)) {
        seen.add(dup);
        out.push({ number: dup, duplicate: true });
    }
    const text = `${action.note}\n${action.payload.body === undefined ? "" : action.payload.body}`;
    const pattern = /(?:^|[^\w/])#(\d{2,7})\b/g;
    let match = pattern.exec(text);
    while (match !== null && out.length < 6) {
        const number = Number(match[1]);
        if (Number.isSafeInteger(number) && number > 0 && !seen.has(number)) {
            seen.add(number);
            out.push({ number, duplicate: false });
        }
        match = pattern.exec(text);
    }
    return out;
}

/**
 * Warms the item cache for the next row at background priority, without blocking the active read.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {number} number
 */
function prefetch(app, repo, number) {
    const key = ["item", repo, number];
    const existing = app.store.get(key);
    if (existing !== undefined && (existing.inflight || (existing.loaded && Date.now() < existing.staleAt))) {
        return;
    }
    app.store.query(key, () => app.rpc.call("item", { repo, number, fresh: false }, { rank: 2 }), {
        staleMs: ITEM_MS,
        rank: 2,
    });
}

/**
 * @typedef {Object} PreviewOptions
 * @property {string} sessionID
 * @property {GhPanel.AgentAction} action
 * @property {GhPanel.AgentAction | undefined} nextAction
 * @property {number | undefined} position
 * @property {number} total
 * @property {boolean} canPrev
 * @property {boolean} canNext
 * @property {(step: number) => void} onMove
 * @property {(ids: string[], decision: "approve" | "skip") => void} onDecide
 * @property {(action: GhPanel.AgentAction) => void} onOpenItem
 * @property {(action: GhPanel.AgentAction) => string} statusLabel
 * @property {(action: GhPanel.AgentAction) => Color} statusColor
 */

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PreviewOptions} opts
 */
function pane(app, view, opts) {
    const action = opts.action;
    const entry = itemData.item(app, action.repo, action.number);
    /** @type {GhPanel.Item | undefined} */
    const item = entry.data === null ? undefined : entry.data;
    if (entry.loaded && opts.nextAction !== undefined) {
        const next = opts.nextAction;
        if (next.repo !== action.repo || next.number !== action.number) {
            prefetch(app, next.repo, next.number);
        }
    }

    const body = [
        itemHeader(app, action, item, entry.loading),
        proposalCard(app, action),
        ...itemContent(app, action, entry, item),
    ];

    return ui.col({ key: "ghp-activity-detail", w: "full", h: "full", minW: 0, minH: 0, fill: "bg-base" }, [
        actionBar(app, view, opts, item),
        ui.divider({ key: "ghp-activity-detail-rule" }),
        ui.col(
            {
                key: `ghp-activity-detail-scroll-${action.id}`,
                w: "full",
                grow: 1,
                minW: 0,
                minH: 0,
                gap: 12,
                px: 14,
                py: 12,
                scrollY: true,
            },
            body
        ),
    ]);
}

/**
 * Pinned action bar so Approve / Edit / Skip stay in reach while reading a long issue.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PreviewOptions} opts
 * @param {GhPanel.Item | undefined} item
 */
function actionBar(app, view, opts, item) {
    const action = opts.action;
    const children = [];
    if (action.status === "proposed") {
        children.push(
            ui.button({
                key: "ghp-activity-detail-approve",
                text: app.t("activity.approve"),
                icon: "check",
                size: "small",
                variant: "contrast",
                onPress: view.Handler(() => opts.onDecide([action.id], "approve")),
            }),
            ui.button({
                key: "ghp-activity-detail-edit",
                text: app.t("activity.edit"),
                icon: "edit",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => edit.open(app, action)),
            }),
            ui.button({
                key: "ghp-activity-detail-skip",
                text: app.t("activity.skip"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => opts.onDecide([action.id], "skip")),
            })
        );
    } else if (action.status === "running" || action.status === "approved") {
        children.push(
            ui.loader({ key: "ghp-activity-detail-loader", size: 14 }),
            ui.text(opts.statusLabel(action), { size: 12, lineHeight: 18, color: opts.statusColor(action), noWrap: true })
        );
    } else if (action.status === "failed") {
        children.push(
            ui.button({
                key: "ghp-activity-detail-retry",
                text: app.t("activity.retry"),
                icon: "refresh",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => {
                    task.spawn(() => data.retry(app, opts.sessionID, [action.id]));
                }),
            }),
            ui.text(opts.statusLabel(action), { size: 12, lineHeight: 18, color: opts.statusColor(action), noWrap: true })
        );
    } else {
        if (action.status === "done" && data.undoFor(action) !== undefined) {
            children.push(
                ui.button({
                    key: "ghp-activity-detail-undo",
                    text: app.t("activity.undo"),
                    icon: "github-panel:agent-undo",
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => {
                        task.spawn(() => data.undo(app, opts.sessionID, action.id));
                    }),
                })
            );
        }
        children.push(ui.text(opts.statusLabel(action), { size: 12, lineHeight: 18, color: opts.statusColor(action), noWrap: true }));
    }

    children.push(ui.spacer());
    if (opts.position !== undefined && opts.total > 0) {
        children.push(
            ui.text(`${opts.position} / ${opts.total}`, FAINT, {
                key: "ghp-activity-detail-pos",
                tabular: true,
                pr: 2,
            })
        );
    }
    children.push(
        ui.iconButton({
            key: "ghp-activity-detail-prev",
            icon: "chevron-left",
            label: app.t("activity.prev"),
            help: app.t("activity.prev"),
            size: "small",
            variant: "ghost",
            disabled: !opts.canPrev,
            onPress: view.Handler(() => opts.onMove(-1)),
        }),
        ui.iconButton({
            key: "ghp-activity-detail-next",
            icon: "chevron-right",
            label: app.t("activity.next"),
            help: app.t("activity.next"),
            size: "small",
            variant: "ghost",
            disabled: !opts.canNext,
            onPress: view.Handler(() => opts.onMove(1)),
        }),
        ui.iconButton({
            key: "ghp-activity-detail-tab",
            icon: "arrow-up-right",
            label: app.t("activity.openInTab"),
            help: app.t("activity.openInTab"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => opts.onOpenItem(action)),
        }),
        ui.iconButton({
            key: "ghp-activity-detail-github",
            icon: "square-arrow-top-right",
            label: app.t("activity.openOnGitHub"),
            help: app.t("activity.openOnGitHub"),
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => app.ctx.GetService("System").OpenExternal(githubUrl(action, item))),
        })
    );
    return ui.row({ key: "ghp-activity-detail-bar", w: "full", gap: 4, align: "center", px: 14, py: 6, minW: 0 }, children);
}

/**
 * Title, reference, state, author, counts and labels of the target issue or pull request.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 * @param {GhPanel.Item | undefined} item
 * @param {boolean} loading
 */
function itemHeader(app, action, item, loading) {
    const title = item !== undefined && item.title !== "" ? item.title : action.title === "" ? `${action.repo}#${action.number}` : action.title;
    const isLocal = itemData.local(app, action.repo);
    const ref = isLocal ? `#${action.number}` : `${action.repo}#${action.number}`;
    const children = [
        ui.row({ key: "detail-title-row", w: "full", gap: 8, align: "start", minW: 0 }, [
            ui.text(title, { size: 15, weight: "semibold", lineHeight: 21, color: "text-strong", wrap: true, grow: 1, minW: 0 }),
            ui.text(ref, { size: 12, lineHeight: 21, color: "text-faint", tabular: true, noWrap: true }),
            loading && item !== undefined ? ui.loader({ key: "detail-refresh", size: 13 }) : null,
        ]),
    ];
    if (item === undefined) {
        return ui.col({ key: "detail-header", w: "full", gap: 6, minW: 0 }, children);
    }

    /** @type {UiRichSegment[]} */
    const meta = [{ text: item.author, weight: "semibold" }];
    if (item.pr !== null) {
        meta.push(
            { text: ` ${app.t("item.wantsToMerge")} ` },
            { text: item.pr.head, mono: true },
            { text: " → " },
            { text: item.pr.base, mono: true },
            { text: ` · ${widgets.ago(app, item.created)}` },
            { text: ` · +${item.pr.additions} −${item.pr.deletions}` }
        );
    } else {
        meta.push({ text: ` ${app.t("item.openedAt", { ago: widgets.ago(app, item.created) })}` });
    }
    meta.push({ text: ` · ${app.t("item.comments", { count: item.comments.length })}` });

    const metaRow = [widgets.stateChip(app, item)];
    if (action.status === "proposed" && action.kind === "close" && item.state !== "OPEN") {
        metaRow.push(
            ui.box({ key: "detail-already-closed", px: 6, py: 2, radius: 999, fill: "status-warning-bg" }, [
                ui.text(app.t("activity.alreadyClosed"), { size: 11, weight: "medium", lineHeight: 16, color: "status-warning", noWrap: true }),
            ])
        );
    }
    metaRow.push(ui.rich(meta, META));
    if (item.pr !== null) {
        metaRow.push(
            ui.button({
                key: "detail-pr-files",
                text: app.t("item.files", { count: item.pr.files }),
                size: "small",
                variant: "outline",
                onPress: () => app.nav.openItem({ repo: item.repo, number: item.number, kind: "pr", section: "files" }),
            })
        );
    }
    children.push(ui.row({ key: "detail-meta", w: "full", gap: 6, align: "center", wrap: true }, metaRow));

    const pills = [];
    for (const label of item.labels) {
        pills.push(widgets.labelPill(label));
    }
    for (const login of item.assignees) {
        pills.push(tag(`@${login}`));
    }
    if (item.milestone !== null) {
        pills.push(tag(`◇ ${item.milestone}`));
    }
    if (pills.length > 0) {
        children.push(ui.row({ key: "detail-labels", w: "full", gap: 4, align: "center", wrap: true }, pills));
    }
    return ui.col({ key: "detail-header", w: "full", gap: 6, minW: 0 }, children);
}

/**
 * What the agent proposes, its full note, any referenced #numbers, and the full rendered comment.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 */
function proposalCard(app, action) {
    const head = [
        ui.icon("brain", { size: 14, color: action.status === "proposed" ? "status-warning" : "icon-weak" }),
        ui.text(data.describeAction(app, action), { size: 12, weight: "semibold", lineHeight: 18, color: "text-strong", wrap: true, grow: 1, minW: 0 }),
    ];
    if (action.edited) {
        head.push(tag(app.t("activity.edited")));
    }
    if (action.source !== "tool") {
        head.push(tag(app.t(action.undoOf ? "activity.source.undo" : `activity.source.${action.source}`)));
    }
    const children = [ui.row({ key: "proposal-head", w: "full", gap: 6, align: "center", wrap: true }, head)];

    if (action.note !== "") {
        children.push(
            ui.col({ key: "proposal-note", w: "full", gap: 2, minW: 0 }, [
                ui.text(app.t("activity.reasonLabel"), LABEL),
                ui.markdown({ key: `${action.id}-detail-note`, source: action.note, size: 12, lineHeight: 18, w: "full" }),
            ])
        );
    }

    const refs = refsOf(action);
    if (refs.length > 0) {
        const chips = [ui.text(app.t("activity.refs"), LABEL)];
        for (const ref of refs) {
            const text = ref.duplicate ? app.t("activity.duplicateRef", { number: ref.number }) : `#${ref.number}`;
            chips.push(
                ui.box(
                    {
                        key: `proposal-ref-${ref.number}`,
                        role: "button",
                        label: `${action.repo}#${ref.number}`,
                        help: app.t("activity.openInTab"),
                        px: 6,
                        py: 1,
                        radius: 6,
                        fill: "surface-2",
                        hover: "surface-hover",
                        cursor: "pointer",
                        onPress: () => app.nav.openItem({ repo: action.repo, number: ref.number }),
                    },
                    [ui.text(text, { size: 11, weight: "medium", lineHeight: 16, color: "text-interactive", tabular: true, noWrap: true })]
                )
            );
        }
        children.push(ui.row({ key: "proposal-refs", w: "full", gap: 4, align: "center", wrap: true }, chips));
    }

    if (action.payload.body !== undefined && action.payload.body !== "") {
        children.push(
            ui.col({ key: "proposal-body", w: "full", gap: 6, px: 10, py: 8, radius: 6, fill: "bg-base", border: "border-weak", minW: 0 }, [
                ui.row({ gap: 5, align: "center" }, [
                    ui.icon("comment", { size: 12, color: "icon-weak" }),
                    ui.text(action.status === "proposed" ? app.t("activity.proposedComment") : app.t("activity.dialog.body"), LABEL),
                ]),
                ui.markdown({ key: `${action.id}-detail-body`, source: action.payload.body, size: 13, lineHeight: 20, w: "full" }),
            ])
        );
    }

    if (action.error !== null && action.error !== "") {
        children.push(ui.text(action.error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true }));
    }

    return ui.col({ key: "detail-proposal", w: "full", gap: 8, pad: 10, radius: 8, fill: "surface-1", border: "border-base", minW: 0 }, children);
}

/**
 * The full description and comments of the target item, or its loading/error state.
 * @param {GhPanel.App} app
 * @param {GhPanel.AgentAction} action
 * @param {GhPanel.QueryEntry<GhPanel.Item>} entry
 * @param {GhPanel.Item | undefined} item
 */
function itemContent(app, action, entry, item) {
    if (item === undefined) {
        if (entry.error !== undefined) {
            return [widgets.errorBox(app, entry.error, () => itemData.refresh(app, action.repo, action.number))];
        }
        return [widgets.loading(app.t("item.loading"), `detail-loading-${action.id}`)];
    }
    const prefix = `${item.repo}#${item.number}`;
    const nodes = [entryCard(app, `${prefix}:desc`, app.t("item.description"), "", item.body, false, true)];
    const comments = item.comments;
    if (comments.length === 0) {
        return nodes;
    }
    const expanded = showEarlier.has(prefix) || comments.length <= LONG_COMMENTS;
    const split = expanded ? 0 : comments.length - RECENT_COMMENTS;
    const list = [ui.text(app.t("item.comments", { count: comments.length }), SECTION, { key: "detail-comments-title" })];
    if (split > 0) {
        list.push(
            ui.box(
                {
                    key: "detail-earlier",
                    role: "button",
                    label: app.t("item.earlier", { count: split }),
                    w: "full",
                    center: true,
                    py: 6,
                    radius: 6,
                    border: "border-weak",
                    hover: "surface-hover",
                    onPress: () => {
                        showEarlier.add(prefix);
                        cap(showEarlier, 100);
                        app.signals.changed.Fire();
                    },
                },
                [ui.text(app.t("item.earlier", { count: split }), { size: 12, weight: "medium", lineHeight: 18, color: "text-interactive" })]
            )
        );
    }
    for (let i = split; i < comments.length; i += 1) {
        const comment = comments[i];
        const id = `${prefix}:c:${i}:${comment.author}:${comment.created}`;
        list.push(entryCard(app, id, comment.author, comment.created, comment.body, conversation.isBot(comment.author), false));
    }
    nodes.push(ui.col({ key: "detail-comments", w: "full", gap: 8, minW: 0 }, list));
    return nodes;
}

/**
 * One foldable, unclamped Markdown card for the description or a comment.
 * @param {GhPanel.App} app
 * @param {string} id
 * @param {string} title
 * @param {string} created
 * @param {string} body
 * @param {boolean} defaultFolded
 * @param {boolean} isDescription
 */
function entryCard(app, id, title, created, body, defaultFolded, isDescription) {
    const own = folded.get(id);
    const isFolded = own === undefined ? defaultFolded : own;
    const head = [
        ui.icon(isFolded ? "chevron-right" : "chevron-down", { size: 12, color: "icon-weak" }),
        ui.text(title, {
            size: 12,
            weight: "semibold",
            lineHeight: 18,
            color: isDescription ? "text-weak" : "text-base",
            noWrap: true,
            truncate: true,
            maxW: isDescription ? undefined : 180,
        }),
    ];
    if (created !== "") {
        head.push(ui.text(widgets.ago(app, created), FAINT));
    }
    if (isFolded) {
        head.push(ui.text(foldsModule.firstLine(body), { size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 }));
    } else {
        head.push(ui.spacer());
    }
    const children = [
        ui.row(
            {
                key: `${id}-head`,
                role: "button",
                label: title,
                w: "full",
                gap: 6,
                align: "center",
                px: 10,
                py: 6,
                hover: "surface-hover",
                onPress: () => {
                    folded.set(id, !isFolded);
                    cap(folded, 300);
                    app.signals.changed.Fire();
                },
            },
            head
        ),
    ];
    if (!isFolded) {
        const content =
            body.trim() === ""
                ? ui.text(app.t("item.noBody"), { size: 12, lineHeight: 18, color: "text-faint" })
                : ui.markdown({ key: `${id}-md`, source: body, size: 13, lineHeight: 20, w: "full" });
        children.push(ui.col({ key: `${id}-body`, w: "full", px: 10, pb: 10, minW: 0 }, [content]));
    }
    return ui.col({ key: `card-${id}`, w: "full", radius: 8, border: "border-weak", minW: 0 }, children);
}

/** @param {string} text */
function tag(text) {
    return ui.box({ key: `tag-${text}`, shrink: true, px: 6, py: 1, radius: 8, fill: "surface-2" }, [ui.text(text, TAG)]);
}

module.exports = { pane, prefetch, reset, githubUrl, isLongBody, refsOf };
