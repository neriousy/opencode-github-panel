// The Files section of a pull request: the changed files with a Viewed box each, their diffs in
// the native diff view, the review threads and draft comments under them, and a line comment box.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Chip = require("./chip.js");
const Data = require("./data.js");
const Draft = require("./draft.js");
const Folds = require("./folds.js");
const Quote = require("./quote.js");
const State = require("./state.js");
const Threads = require("./threads.js");

const SMALL = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, tabular: true });
/** Changed lines past which a file starts collapsed when there are others to read. */
const LARGE = 600;

/** @param {GhPanel.Item} item */
function keyOf(item) {
    return `${item.repo}#${item.number}`;
}

/**
 * The Files section.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {ReturnType<typeof Folds.of>} [folds] the item tab's conversation folds, shared with the threads
 * @returns {UiNode | null}
 */
function section(app, view, item, folds) {
    const entry = Data.files(app, item);
    const reviewsEntry = Data.reviews(app, item);
    const draftsEntry = Data.drafts(app, item);
    const head = Data.headOf(item);
    const threads = folds === undefined ? Folds.of(app, `threads:${keyOf(item)}`) : folds;
    const version = [
        State.version(app),
        entry.version,
        reviewsEntry.version,
        draftsEntry.version,
        app.prefs.get().foldItems === true ? 1 : 0,
        item.state,
        head,
        app.store.version(),
        app.prefs.version(),
        Folds.of(app, `files:${keyOf(item)}`, true).version(),
        threads.version(),
        app.ctx.GetService("I18n").Locale().id,
    ].join(":");
    return view.Memo(`ghp-pr-files-${item.repo}-${item.number}`, version, () => build(app, view, item, entry, reviewsEntry, threads));
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item */
function retry(app, item) {
    app.store.invalidate(Data.files(app, item).key);
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {GhPanel.QueryEntry<GhPanel.ChangedFile[]>} entry
 * @param {GhPanel.QueryEntry<GhPanel.Reviews>} reviewsEntry
 * @param {ReturnType<typeof Folds.of>} threads
 */
function build(app, view, item, entry, reviewsEntry, threads) {
    if (item.kind !== "pr" || item.pr === null || item.pr === undefined) {
        return null;
    }
    if (entry.data === undefined || entry.data === null) {
        if (entry.error !== undefined) {
            return ui.col({ key: "pr-files-error", w: "full", pad: 10 }, [widgets.errorBox(app, entry.error, () => retry(app, item))]);
        }
        return widgets.loading(app.t("pr.loading"), "pr-files-loading");
    }
    const files = entry.data;
    const reviews = reviewsEntry.data;
    const folds = Folds.of(app, `files:${keyOf(item)}`, true);
    const viewed = Data.viewed(app, item);
    const draft = Data.draft(app, item);
    const rows = [];
    const bar = Draft.bar(app, item, files);
    if (bar !== null) {
        rows.push(bar);
    }
    rows.push(summaryRow(app, files, viewed.size, folds));
    if (files.length === 0) {
        rows.push(ui.text(app.t("pr.none"), { key: "pr-files-none", size: 12, lineHeight: 18, color: "text-faint", px: 2 }));
    }
    const draftComments = draft === undefined ? [] : draft.comments;
    for (const file of files) {
        rows.push(
            view.Memo(
                `ghp-pr-file-${item.number}-${file.path}`,
                `${versionOf(app, item, file, viewed, draftComments)}:${folds.version()}:${threads.version()}`,
                () => fileCard(app, item, file, files, reviews, draft, viewed, folds, threads)
            )
        );
    }
    const orphans = draftComments.filter((comment) => !files.some((file) => file.path === comment.path));
    if (orphans.length > 0) {
        rows.push(
            ui.col({ key: "pr-draft-orphans", w: "full", gap: 6, pt: 4 }, [
                ui.text(app.t("pr.draft.orphan"), { size: 12, weight: "semibold", lineHeight: 18, color: "text-weak" }),
                ...orphans.map((comment) => Draft.note(app, item, comment, threads, true)),
            ])
        );
    }
    return ui.col({ key: "pr-files", w: "full", grow: 1, minH: 0, gap: 8, px: 10, pb: 12, scrollY: true }, rows);
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {GhPanel.ChangedFile} file @param {Set<string>} viewed @param {GhPanel.DraftComment[]} drafts */
function versionOf(app, item, file, viewed, drafts) {
    return [
        State.version(app),
        Data.reviews(app, item).version,
        Data.files(app, item).version,
        // A draft edited elsewhere (the agent, another session) keeps its comment count; its
        // version is what says the file card below must be built again.
        Data.drafts(app, item).version,
        viewed.has(file.path) ? 1 : 0,
        drafts.filter((comment) => comment.path === file.path).length,
        app.ctx.GetService("I18n").Locale().id,
    ].join(":");
}

/**
 * How many files, how many viewed, and Collapse all.
 * @param {GhPanel.App} app
 * @param {GhPanel.ChangedFile[]} files
 * @param {number} viewed
 * @param {ReturnType<typeof Folds.of>} folds
 */
function summaryRow(app, files, viewed, folds) {
    const children = [
        ui.text(`${app.t("pr.files", { count: files.length })} · ${app.t("pr.viewedSome", { count: viewed })}`, {
            size: 12,
            lineHeight: 18,
            color: "text-weak",
            noWrap: true,
            truncate: true,
            grow: 1,
            minW: 0,
        }),
    ];
    if (files.length > 1) {
        const all = folds.all() === true;
        children.push(
            ui.button({
                key: "pr-files-fold-all",
                text: app.t(all ? "pr.expandAll" : "pr.collapseAll"),
                icon: all ? "expand" : "collapse",
                size: "small",
                variant: "ghost-muted",
                onPress: () => folds.foldAll(!all),
            })
        );
    }
    return ui.row({ key: "pr-files-summary", w: "full", gap: 6, align: "center", px: 2 }, children);
}

/**
 * One changed file: its header with the Viewed box, and its diff, threads and draft comments.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ChangedFile} file
 * @param {GhPanel.ChangedFile[]} files
 * @param {GhPanel.Reviews | undefined | null} reviews
 * @param {GhPanel.DraftReview | undefined} draft
 * @param {Set<string>} viewed
 * @param {ReturnType<typeof Folds.of>} folds
 * @param {ReturnType<typeof Folds.of>} threads
 */
function fileCard(app, item, file, files, reviews, draft, viewed, folds, threads) {
    const isViewed = viewed.has(file.path);
    const drafted = draft !== undefined && draft.comments.some((comment) => comment.path === file.path);
    const large = files.length > 15 || file.additions + file.deletions > LARGE;
    const open = !folds.folded(file.path, isViewed || (files.length > 1 && large && !drafted));
    const fileThreads = reviews === undefined || reviews === null ? [] : reviews.threads.filter((thread) => thread.path === file.path);
    const fileDrafts = draft === undefined ? [] : draft.comments.filter((comment) => comment.path === file.path);
    const renamed = file.previous !== null && file.previous !== undefined && file.previous !== file.path;
    const title = renamed ? `${file.previous} → ${file.path}` : file.path;
    const header = [Folds.chevron(open)];
    // Open, the native diff's own file header below says the status, path and size; this row keeps
    // the controls without repeating them.
    if (!open) {
        header.push(ui.text(Data.statusLetter(file.status), { size: 12, weight: "semibold", lineHeight: 18, mono: true, color: Data.statusColor(file.status), noWrap: true }));
        header.push(
            ui.rich(
                renamed
                    ? [
                          { text: `${file.previous} → `, color: "text-faint" },
                          { text: file.path },
                      ]
                    : [{ text: Data.folderName(file.path), color: "text-faint" }, { text: Data.fileName(file.path) }],
                { size: 12, lineHeight: 18, mono: true, noWrap: true, truncate: true, grow: 1, minW: 0, help: title }
            )
        );
    }
    if (fileThreads.length > 0) {
        header.push(Chip.chip({ key: "pr-file-threads", text: String(fileThreads.length), icon: "comment" }));
    }
    if (fileDrafts.length > 0) {
        header.push(Chip.chip({ key: "pr-file-drafts", text: String(fileDrafts.length), icon: "edit", tone: "warning" }));
    }
    header.push(
        ui.text(`+${file.additions}`, SMALL, { color: "status-success" }),
        ui.text(`−${file.deletions}`, SMALL, { color: "status-danger" })
    );
    const actions = [];
    if (file.patch !== null && file.patch !== undefined) {
        actions.push(
            ui.iconButton({
                key: "pr-file-chat",
                icon: "bubble-5",
                label: app.t("pr.addToChat"),
                size: "small",
                variant: "ghost-muted",
                onPress: () => {
                    Quote.quote(
                        app,
                        {
                            label: Data.fileName(file.path),
                            subject: `the diff of ${file.path} in pull request ${item.repo}#${item.number}`,
                            text: `diff of ${file.path}\n\n${file.patch === null ? "" : file.patch}`,
                        },
                        app.t("pr.promptDiff")
                    );
                },
            })
        );
    }
    actions.push(
        ui.checkbox({
            key: "pr-file-viewed",
            text: app.t("pr.viewed"),
            checked: isViewed,
            onChange: (event) => {
                const value = event.checked === true;
                Data.setViewed(app, item, file.path, value);
                folds.fold(file.path, value);
            },
        })
    );
    const children = [
        ui.row({ key: "pr-file-head", w: "full", gap: 6, align: "center", px: 8, py: 4 }, [
            ui.box(
                {
                    key: "pr-file-toggle",
                    role: "button",
                    label: title,
                    gap: 6,
                    align: "center",
                    grow: 1,
                    minW: 0,
                    onPress: () => folds.fold(file.path, open),
                },
                [ui.row({ gap: 6, align: "center", minW: 0, grow: 1 }, header)]
            ),
            ui.row({ key: "pr-file-actions", gap: 6, align: "center" }, actions),
        ]),
    ];
    if (open) {
        children.push(...body(app, item, file, fileThreads, fileDrafts, draft, threads));
    }
    return ui.col({ key: `pr-file-${file.path}`, w: "full", radius: 8, fill: "surface-1", border: "border-weak", clip: true }, children);
}

/**
 * An open file: the native diff, its threads and draft comments, and the line comment box.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ChangedFile} file
 * @param {GhPanel.ReviewThread[]} fileThreads
 * @param {GhPanel.DraftComment[]} fileDrafts
 * @param {GhPanel.DraftReview | undefined} draft
 * @param {ReturnType<typeof Folds.of>} threads
 */
function body(app, item, file, fileThreads, fileDrafts, draft, threads) {
    const children = [];
    if (file.patch === null || file.patch === undefined || file.patch.trim() === "") {
        children.push(ui.row({ key: "pr-file-no-patch", w: "full", px: 8, pb: 6 }, [ui.text(app.t("pr.noPatch"), { size: 12, lineHeight: 18, color: "text-faint", wrap: true })]));
        for (const thread of fileThreads) {
            children.push(ui.box({ key: `pr-file-thread-${thread.id}`, w: "full", px: 8, py: 3 }, [Threads.threadView(app, item, thread, threads)]));
        }
        for (const comment of fileDrafts) {
            children.push(ui.box({ key: `pr-file-draft-${comment.id}`, w: "full", px: 8, py: 3 }, [Draft.note(app, item, comment, threads, true)]));
        }
        return children;
    }
    const diff = Data.diffDocument(app, item, file);
    if (diff.doc !== null) {
        children.push(ui.box({ key: "pr-file-diff", w: "full", px: 0, pb: 2 }, [ui.diffView({ key: "pr-diff", diff: diff.doc, mode: "unified", h: Data.diffHeight(file.patch), w: "full" })]));
    } else {
        children.push(
            ui.row({ key: "pr-file-diff-failed", w: "full", gap: 6, align: "center", px: 8, py: 4 }, [
                ui.text(app.t("pr.tooLarge"), { size: 12, lineHeight: 18, color: "text-faint", wrap: true, grow: 1, minW: 0 }),
                ui.button({
                    key: "pr-file-open",
                    text: app.t("pr.openOnGitHub"),
                    icon: "square-arrow-top-right",
                    size: "small",
                    variant: "ghost",
                    onPress: () => app.ctx.GetService("System").OpenExternal(`${item.url}/files`),
                }),
            ])
        );
    }
    for (const thread of fileThreads) {
        children.push(ui.box({ key: `pr-file-thread-${thread.id}`, w: "full", px: 8, py: 3 }, [Threads.threadView(app, item, thread, threads)]));
    }
    for (const comment of fileDrafts) {
        children.push(
            ui.box({ key: `pr-file-draft-${comment.id}`, w: "full", px: 8, py: 3 }, [
                Draft.note(app, item, comment, threads, !Data.anchored(file.patch, comment)),
            ])
        );
    }
    if (item.state === "OPEN" && item.pr !== null && item.pr !== undefined && item.pr.sha !== "") {
        children.push(commentBox(app, item, file, draft, threads));
    }
    children.push(ui.box({ key: "pr-file-gap", w: "full", h: 4 }));
    return children;
}

/**
 * The line comment box under a file: a line number, the comment, and either a single comment or
 * one added to the draft review.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ChangedFile} file
 * @param {GhPanel.DraftReview | undefined} draft
 * @param {ReturnType<typeof Folds.of>} folds
 */
function commentBox(app, item, file, draft, folds) {
    // The same path in another pull request is another line comment, and another draft to type.
    const id = `comment:${keyOf(item)}:${file.path}`;
    const open = folds.flag(id);
    if (!open) {
        return ui.row({ key: "pr-file-comment-open", w: "full", px: 8, pb: 6, justify: "start" }, [
            ui.button({
                key: "pr-file-comment-toggle",
                text: app.t("pr.commentOnLine"),
                icon: "comment",
                size: "small",
                variant: "ghost",
                onPress: () => {
                    const anchor = Data.firstAnchor(file.patch);
                    const lineEditor = State.editor(app, `${id}:line`, String(anchor.line));
                    lineEditor.SetText(String(anchor.line));
                    State.editor(app, `${id}:body`, "").SetText("");
                    folds.setFlag(id, true);
                },
            }),
        ]);
    }
    const anchor = Data.firstAnchor(file.patch);
    const lineEditor = State.editor(app, `${id}:line`, String(anchor.line));
    const bodyEditor = State.editor(app, `${id}:body`, "");
    const busy = State.busyWith(app, keyOf(item));
    const line = Number(lineEditor.Text());
    const valid = Number.isSafeInteger(line) && line > 0 && bodyEditor.Text().trim() !== "";
    const side = Data.sideOf(file.patch, Number.isFinite(line) ? line : anchor.line);
    const close = () => folds.setFlag(id, false);
    const asReview = draft !== undefined;
    /** The line and side as typed now, not as they were when this render made the button. */
    const current = () => {
        const typed = Number(lineEditor.Text());
        const body = bodyEditor.Text().trim();
        const ok = Number.isSafeInteger(typed) && typed > 0 && body !== "";
        return { line: typed, side: Data.sideOf(file.patch, Number.isFinite(typed) ? typed : anchor.line), body, ok };
    };
    const sendSingle = () => {
        if (!valid || busy !== undefined) {
            return;
        }
        task.spawn(async () => {
            const now = current();
            if (!now.ok) {
                return;
            }
            const done = await State.run(app, keyOf(item), "line-comment", async () => {
                await app.rpc.call(
                    "lineComment",
                    { repo: item.repo, number: item.number, sha: Data.headOf(item), path: file.path, line: now.line, side: now.side, body: now.body },
                    { rank: 0 }
                );
                app.store.invalidate(["item", item.repo, item.number]);
                return true;
            });
            if (done === true) {
                bodyEditor.SetText("");
                close();
            }
        });
    };
    const sendReview = () => {
        if (!valid || busy !== undefined) {
            return;
        }
        task.spawn(async () => {
            const now = current();
            if (!now.ok) {
                return;
            }
            const done = await Draft.addComment(app, item, file.path, { line: now.line, side: now.side }, now.body);
            if (done) {
                bodyEditor.SetText("");
                close();
            }
        });
    };
    return ui.col({ key: "pr-file-comment", w: "full", gap: 6, px: 8, pb: 8 }, [
        ui.row({ key: "pr-file-comment-head", w: "full", gap: 6, align: "center" }, [
            ui.text(app.t("pr.commentLine"), { size: 12, lineHeight: 18, color: "text-weak", noWrap: true }),
            ui.field({ key: "pr-file-comment-line", editor: lineEditor, w: 72, size: "small" }),
            Chip.chip({ key: "pr-file-comment-side", text: side }),
            ui.box({ key: "pr-file-comment-space", grow: 1 }),
        ]),
        ui.field({
            key: "pr-file-comment-body",
            editor: bodyEditor,
            multiline: true,
            h: 76,
            placeholder: app.t("pr.commentPlaceholder"),
            onSubmit: () => (asReview ? sendReview() : sendSingle()),
        }),
        ui.row({ key: "pr-file-comment-actions", w: "full", gap: 6, justify: "end" }, [
            ui.button({ key: "pr-file-comment-cancel", text: app.t("pr.cancel"), size: "small", variant: "ghost", onPress: close }),
            ui.button({
                key: "pr-file-comment-single",
                text: app.t("pr.addSingle"),
                size: "small",
                variant: asReview ? "outline" : "contrast",
                loading: busy === "line-comment",
                disabled: !valid || busy !== undefined,
                onPress: sendSingle,
            }),
            ui.button({
                key: "pr-file-comment-review",
                text: app.t(asReview ? "pr.addReview" : "pr.startReview"),
                icon: "review",
                size: "small",
                variant: "contrast",
                loading: busy === "review-edit",
                disabled: !valid || busy !== undefined,
                onPress: sendReview,
            }),
        ]),
    ]);
}

module.exports = { section };
