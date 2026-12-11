// The conversation of an item: the description, then comments, reviews and review threads in the
// order they happened, with the folding the tab remembers.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const foldsModule = require("./folds.js");
const Model = require("./model.js");

/** Past this many entries, a conversation shows its latest few until asked for the rest. */
const LONG = 12;
const RECENT = 5;
// Accounts GitHub reports without the `[bot]` suffix, or whose reports are long and rarely read in full.
const BOTS = new Set([
    "github-actions",
    "coderabbitai",
    "codecov",
    "codecov-commenter",
    "vercel",
    "changeset-bot",
    "netlify",
    "dependabot",
    "renovate",
    "sonarcloud",
    "copilot-pull-request-reviewer",
]);

const REVIEW_ICON = { APPROVED: "circle-check", CHANGES_REQUESTED: "circle-exclamation", DISMISSED: "circle-x" };
const REVIEW_COLOR = { APPROVED: "status-success", CHANGES_REQUESTED: "status-danger", DISMISSED: "icon-weak" };

/** @param {string} login */
function isBot(login) {
    const name = login.toLowerCase();
    return name.endsWith("[bot]") || BOTS.has(name);
}

/** Everything someone wrote after the description: comments, reviews with text, and every reply in review threads. */
function writtenCount(item, reviews) {
    return (
        item.comments.length +
        (reviews === undefined || reviews === null ? [] : reviews.reviews).filter((review) => review.state !== "PENDING" && review.body.trim() !== "").length +
        (reviews === undefined || reviews === null ? [] : reviews.threads).reduce((total, thread) => total + thread.comments.length, 0)
    );
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {ReturnType<typeof Model.create>} model
 */
function conversation(app, view, model) {
    const item = model.item;
    const folds = model.folds;
    const entries = buildEntries(model);
    const earlier = folds.smart() && folds.all() !== false && !folds.flag("earlier") && entries.length > LONG;
    const split = Math.max(0, entries.length - RECENT);
    const head = earlier ? [] : entries.slice(0, split);
    const tail = entries.slice(split);

    /** @type {{ key: string, build: () => UiNode }[]} */
    const rows = [
        {
            key: "description",
            build: () => note(app, "description", item.author, item.created, item.body, folds, 12, false, undefined, undefined, true),
        },
    ];
    for (const entry of head) {
        rows.push({ key: entry.id, build: () => entryNode(app, entry, folds) });
    }
    if (earlier) {
        rows.push({
            key: "earlier",
            build: () =>
                ui.box(
                    {
                        key: "item-earlier",
                        role: "button",
                        label: app.t("item.earlier", { count: split }),
                        w: "full",
                        center: true,
                        py: 6,
                        radius: 6,
                        border: "border-weak",
                        hover: "surface-hover",
                        onPress: () => folds.setFlag("earlier", true),
                    },
                    [ui.text(app.t("item.earlier", { count: split }), { size: 12, weight: "medium", lineHeight: 18, color: "text-interactive" })]
                ),
        });
    }
    for (const entry of tail) {
        rows.push({ key: entry.id, build: () => entryNode(app, entry, folds) });
    }
    const locale = app.ctx.GetService("I18n").Locale().id;
    // The list rides in the conversation's scroll column, so the review threads and the draft review
    // the pull request feature adds sit under it in one scroller.
    const list = ui.virtualList({
        key: "item-conversation-list",
        w: "full",
        count: rows.length,
        estimatedRowHeight: 96,
        scrollY: false,
        version: `${model.entry.version}:${model.reviewsEntry.version}:${app.signals.changed.Version()}:${locale}:${view.dark}`,
        rowKey: (index) => rows[index].key,
        gap: 8,
        renderRow: (index) => rows[index].build(),
    });
    const extras = require("../pr.js").conversationExtras(app, view, item, folds);
    return ui.col({ key: "item-conversation", w: "full", grow: 1, minH: 0, gap: 8, px: 12, pb: 12, scrollY: true }, [
        list,
        ...(Array.isArray(extras) ? extras : []),
    ]);
}

/**
 * The description's comments and reviews, sorted by when they happened. Review threads and the
 * draft review come from the pull request feature and follow the list.
 * @param {ReturnType<typeof Model.create>} model
 */
function buildEntries(model) {
    const item = model.item;
    const reviews = model.reviews;
    const known = [];
    for (const comment of item.comments) {
        known.push({
            kind: "comment",
            id: `c:${comment.author}:${comment.created}`,
            at: comment.created,
            author: comment.author,
            body: comment.body,
        });
    }
    // Each inline comment arrives inside an empty COMMENTED review; its thread shows it, so the empty review is noise.
    for (const review of reviews === undefined || reviews === null ? [] : reviews.reviews) {
        if (review.state === "PENDING" || (review.state === "COMMENTED" && review.body.trim() === "")) {
            continue;
        }
        known.push({ kind: "review", id: `r:${review.id}`, at: review.submitted === null ? "" : review.submitted, review });
    }
    return known.sort((left, right) => left.at.localeCompare(right.at));
}

function entryNode(app, entry, folds) {
    if (entry.kind === "comment") {
        return note(app, entry.id, entry.author, entry.at, entry.body, folds, 8, isBot(entry.author), undefined, undefined, false);
    }
    if (entry.kind === "review") {
        const review = entry.review;
        if (review.body.trim() === "") {
            return ui.row({ key: `item-${entry.id}`, w: "full", gap: 6, align: "center", px: 10, py: 4 }, [
                reviewIcon(review.state),
                ui.rich(
                    [
                        { text: review.author, weight: "semibold" },
                        { text: ` ${app.t(`item.review.${review.state}`)}` },
                    ],
                    { size: 12, lineHeight: 18, color: "text-weak", grow: 1, minW: 0, truncate: true, noWrap: true }
                ),
                ui.text(entry.at === "" ? "" : widgets.ago(app, entry.at), { size: 11, lineHeight: 16, color: "text-faint", noWrap: true }),
            ]);
        }
        return note(app, entry.id, review.author, entry.at, review.body, folds, 8, isBot(review.author), review.state, `item.review.${review.state}`, false);
    }
    return null;
}

/**
 * A comment, a review or the description: its header folds it to one line, and long text clamps.
 * The description stays out of Fold all.
 */
function note(app, id, author, at, body, folds, lines, suggested, state, verbKey, description) {
    const folded = description ? folds.flag("description:folded") : folds.folded(id, suggested);
    const toggle = () => {
        if (description) {
            folds.setFlag("description:folded", !folded);
            return;
        }
        folds.fold(id, !folded);
    };
    const head = [ui.icon(folded ? "chevron-right" : "chevron-down", { key: `${id}-chevron`, size: 12, color: "icon-weak" })];
    if (description) {
        head.push(ui.text(app.t("item.description"), { size: 12, weight: "semibold", lineHeight: 18, color: "text-weak", noWrap: true }));
    } else {
        head.push(ui.text(author, { size: 12, weight: "semibold", lineHeight: 18, noWrap: true, truncate: true, maxW: 140 }));
        if (verbKey !== undefined) {
            head.push(reviewIcon(state));
            head.push(ui.text(app.t(verbKey), { size: 12, lineHeight: 18, color: "text-weak", noWrap: true }));
        }
        head.push(ui.text(at === "" ? "" : widgets.ago(app, at), { size: 11, lineHeight: 16, color: "text-faint", noWrap: true }));
    }
    if (folded) {
        head.push(ui.text(foldsModule.firstLine(body), { size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 }));
    } else {
        head.push(ui.spacer());
    }
    const children = [
        ui.row({ key: `${id}-head`, role: "button", label: description ? app.t("item.description") : author, w: "full", gap: 6, align: "center", px: 10, py: 6, hover: "surface-hover", onPress: toggle }, head),
    ];
    if (!folded) {
        const content = body.trim() === ""
            ? [ui.text(app.t("item.noBody"), { size: 12, lineHeight: 18, color: "text-faint" })]
            : [foldsModule.clamp(app, id, folds.smart() ? lines : 0, body, folds)];
        children.push(ui.col({ key: `${id}-body`, w: "full", px: 10, pb: 10 }, content));
    }
    return ui.col({ key: `item-${id}`, w: "full", radius: 8, border: "border-weak", fill: description ? "surface-1" : undefined }, children);
}

function reviewIcon(state) {
    return ui.icon(REVIEW_ICON[state] ?? "comment", { key: `item-review-${state}`, size: 12, color: REVIEW_COLOR[state] ?? "icon-weak" });
}

module.exports = { conversation, writtenCount, isBot };