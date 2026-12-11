// A pull request's draft review: the bar above its files (verdict, summary, submit or discard),
// the summary entry in its conversation, and the draft comments under its files.

const ui = require("@opencode/ui");
const Chip = require("./chip.js");
const Data = require("./data.js");
const Folds = require("./folds.js");
const State = require("./state.js");
const { cap } = require("../../limit.js");

const EVENTS = ["COMMENT", "APPROVE", "REQUEST_CHANGES"];
/** Summary fields already watching their blur, so a remount does not stack connections. @type {WeakSet<Editor>} */
const watching = new WeakSet();
/** The summary each draft's field last agreed with, so an edit made elsewhere is not overwritten with stale text. @type {Map<string, string>} */
const summaries = new Map();
const BODY = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", noWrap: true, truncate: true });

/** @param {GhPanel.Item} item @returns {string} */
function keyOf(item) {
    return `${item.repo}#${item.number}`;
}

/**
 * Applies one review edit and reads the drafts again.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {any} change the `reviewEdit` fields beside repo, number and sessionID
 * @returns {Promise<boolean>} whether the server took it
 */
async function edit(app, item, change) {
    const current = Data.draft(app, item);
    const sessionID = current === undefined ? Data.sessionId(app) : current.sessionID;
    if (sessionID === "") {
        return false;
    }
    const done = await State.run(app, keyOf(item), "review-edit", async () => {
        await app.rpc.call("reviewEdit", { repo: item.repo, number: item.number, sessionID, ...change }, { rank: 0 });
        app.store.invalidate(["reviewDrafts", item.repo, item.number]);
        return true;
    });
    return done === true;
}

/**
 * Adds a comment to the draft review, starting one when there is none.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {string} path
 * @param {{ line: number, side: "LEFT" | "RIGHT" }} at
 * @param {string} body
 */
function addComment(app, item, path, at, body) {
    return edit(app, item, {
        add: { path, line: at.line, side: at.side, startLine: null, body },
        sha: Data.headOf(item),
    });
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {string} summary @returns {Promise<boolean>} */
function setSummary(app, item, summary) {
    return edit(app, item, { summary });
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {string} event @returns {Promise<boolean>} */
function setEvent(app, item, event) {
    return edit(app, item, { event });
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {string} id @param {string} body @returns {Promise<boolean>} */
function updateComment(app, item, id, body) {
    return edit(app, item, { update: { id, body } });
}

/** @param {GhPanel.App} app @param {GhPanel.Item} item @param {string} id @returns {Promise<boolean>} */
function removeComment(app, item, id) {
    return edit(app, item, { remove: id });
}

/** Discards the draft review after a confirmation. @param {GhPanel.App} app @param {GhPanel.Item} item */
async function discard(app, item) {
    const current = Data.draft(app, item);
    if (current === undefined) {
        return false;
    }
    const ok = await app.ctx.GetService("Dialog").ConfirmAsync({
        title: app.t("pr.draft.discardTitle"),
        body: app.t("pr.draft.comments", { count: current.comments.length }),
        confirmLabel: app.t("pr.draft.discard"),
        destructive: true,
    });
    if (!ok) {
        return false;
    }
    const done = await State.run(app, keyOf(item), "review-discard", async () => {
        await app.rpc.call("reviewDiscard", { repo: item.repo, number: item.number, sessionID: current.sessionID }, { rank: 0 });
        app.store.invalidate(["reviewDrafts", item.repo, item.number]);
        return true;
    });
    return done === true;
}

/**
 * Submits the draft review, asking before a submission whose comments moved or whose head changed.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {string} [summary] what the user typed, saved first when it differs
 * @returns {Promise<boolean>}
 */
async function submit(app, item, summary) {
    const current = Data.draft(app, item);
    if (current === undefined) {
        return false;
    }
    const done = await State.run(app, keyOf(item), "review-submit", async () => {
        const Toast = app.ctx.GetService("Toast");
        const Dialog = app.ctx.GetService("Dialog");
        const toast = Toast.Show({ variant: "loading", title: app.t("pr.draft.submitting"), persistent: true });
        try {
            if (summary !== undefined && summary !== current.summary) {
                await app.rpc.call("reviewEdit", { repo: item.repo, number: item.number, sessionID: current.sessionID, summary }, { rank: 0 });
            }
            const ref = { repo: item.repo, number: item.number, sessionID: current.sessionID };
            let result = await app.rpc.call("reviewSubmit", { ...ref, force: false }, { rank: 0 });
            if (!result.submitted) {
                toast.Dismiss();
                const ok = await Dialog.ConfirmAsync({
                    title: app.t("pr.draft.driftTitle"),
                    body: result.message,
                    confirmLabel: app.t("pr.draft.submitAnyway"),
                });
                if (!ok) {
                    return false;
                }
                result = await app.rpc.call("reviewSubmit", { ...ref, force: true }, { rank: 0 });
            }
            app.store.invalidate(["reviewDrafts", item.repo, item.number]);
            app.store.invalidate(["item", item.repo, item.number]);
            Toast.Show({
                variant: "success",
                title: app.t("pr.draft.submitted"),
                description: result.message,
                ...(result.url ? { actions: [{ label: app.t("pr.openOnGitHub"), openUrl: result.url }] } : {}),
            });
            return true;
        } finally {
            toast.Dismiss();
        }
    });
    return done === true;
}

/**
 * Saves the summary field when the user leaves it, if the draft is still the same one.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {string} sessionID
 * @param {number} createdAt
 * @param {string} summary
 */
function saveIfChanged(app, item, sessionID, createdAt, summary) {
    const current = Data.draft(app, item);
    if (current === undefined || current.sessionID !== sessionID || current.createdAt !== createdAt || current.summary === summary) {
        return;
    }
    task.spawn(() => setSummary(app, item, summary).then(() => undefined));
}

/**
 * The draft review bar above a pull request's files: its verdict, summary, submit and discard.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ChangedFile[] | undefined} files
 * @returns {UiNode | null}
 */
function bar(app, item, files) {
    const current = Data.draft(app, item);
    if (current === undefined) {
        return null;
    }
    const reviews = Data.reviews(app, item).data;
    const mine = reviews !== undefined && reviews !== null && reviews.mine;
    const folds = Folds.of(app, `draft:${keyOf(item)}`);
    const id = `draft:${current.sessionID}:${current.createdAt}:summary`;
    const open = folds.flag(`${id}:open`);
    const editor = State.editor(app, id, current.summary);
    const known = summaries.get(id);
    if (known !== undefined && known !== current.summary && editor.Text() === known) {
        // The draft's summary changed elsewhere (the agent, another session) and the field still
        // holds the old text: follow it, instead of saving the old words over the new ones later.
        editor.SetText(current.summary);
    }
    if (editor.Text() === current.summary) {
        summaries.set(id, current.summary);
        cap(summaries, 80);
    }
    if (!watching.has(editor)) {
        watching.add(editor);
        editor.FocusChanged.Connect((focused) => {
            if (!focused) {
                saveIfChanged(app, item, current.sessionID, current.createdAt, editor.Text());
            }
        });
    }
    const busy = State.busyWith(app, keyOf(item));
    const movedCount = files === undefined ? 0 : Data.moved(files, current.comments).length;
    const drift = Data.headOf(item) !== current.sha;
    const save = () => {
        if (editor.Text() === current.summary) {
            return;
        }
        task.spawn(() => setSummary(app, item, editor.Text()).then(() => undefined));
    };
    const submitNow = () => task.spawn(() => submit(app, item, editor.Text()).then(() => undefined));

    const verdicts = EVENTS.map((event) => {
        const selected = current.event === event;
        const off = mine && event !== "COMMENT";
        return ui.box(
            {
                key: `draft-verdict-${event}`,
                role: "radio",
                label: app.t(`pr.draft.event.${event}`),
                help: off ? app.t("pr.draft.notOnOwn") : app.t(`pr.draft.event.${event}`),
                selected,
                disabled: off || busy !== undefined,
                px: 6,
                py: 2,
                radius: 5,
                fill: selected ? "surface-4" : "surface-2",
                hover: selected ? undefined : "surface-hover",
                opacity: off ? 0.45 : undefined,
                onPress: () => {
                    if (!selected && !off) {
                        task.spawn(() => setEvent(app, item, event).then(() => undefined));
                    }
                },
            },
            [ui.text(app.t(`pr.draft.event.${event}`), { size: 12, lineHeight: 18, color: selected ? "text-chrome" : "text-weak", noWrap: true })]
        );
    });

    const rows = [
        ui.row({ key: "draft-head", w: "full", gap: 6, align: "center" }, [
            Chip.chip({ key: "draft-pill", text: app.t(current.source === "agent" ? "pr.draft.agent" : "pr.draft.you"), icon: "edit", tone: "warning" }),
            ui.text(app.t("pr.draft.title"), { size: 12, weight: "semibold", lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true }),
            ui.text(app.t("pr.draft.comments", { count: current.comments.length }), BODY, { grow: 1, minW: 0 }),
            ui.row({ key: "draft-verdicts", role: "group", label: app.t("pr.draft.verdict"), gap: 2, align: "center" }, verdicts),
        ]),
    ];
    if (drift || movedCount > 0) {
        rows.push(
            ui.row({ key: "draft-drift", w: "full", gap: 4, align: "center", px: 2 }, [
                ui.icon("warning", { size: 12, color: "status-warning" }),
                ui.text(movedCount > 0 ? app.t("pr.draft.moved", { count: movedCount }) : app.t("pr.draft.drift"), {
                    size: 12,
                    lineHeight: 18,
                    color: "text-weak",
                    wrap: true,
                    grow: 1,
                    minW: 0,
                }),
            ])
        );
    }
    if (open) {
        rows.push(
            ui.field({
                key: "draft-summary-field",
                editor,
                multiline: true,
                h: 84,
                placeholder: app.t("pr.draft.summaryPlaceholder"),
                onSubmit: () => submitNow(),
            })
        );
    }
    rows.push(
        ui.row({ key: "draft-actions", w: "full", gap: 6, align: "center" }, [
            ui.box(
                {
                    key: "draft-summary-toggle",
                    role: "button",
                    label: app.t("pr.draft.summary"),
                    gap: 4,
                    align: "center",
                    grow: 1,
                    minW: 0,
                    py: 2,
                    px: 2,
                    radius: 5,
                    hover: "surface-hover",
                    onPress: () => {
                        if (open) {
                            save();
                        }
                        folds.setFlag(`${id}:open`, !open);
                    },
                },
                [
                    Folds.chevron(open),
                    ui.text(app.t("pr.draft.summary"), { size: 12, lineHeight: 18, color: "text-weak", noWrap: true }),
                    ...(open
                        ? []
                        : [
                              ui.text(Folds.firstLine(editor.Text()) || app.t("pr.draft.noSummary"), {
                                  size: 12,
                                  lineHeight: 18,
                                  color: "text-faint",
                                  noWrap: true,
                                  truncate: true,
                                  grow: 1,
                                  minW: 0,
                              }),
                          ]),
                ]
            ),
            ui.button({
                key: "draft-discard",
                text: app.t("pr.draft.discard"),
                size: "small",
                variant: "ghost",
                disabled: busy !== undefined,
                onPress: () => task.spawn(() => discard(app, item).then(() => undefined)),
            }),
            ui.button({
                key: "draft-submit",
                text: app.t("pr.draft.submit"),
                icon: "review",
                size: "small",
                variant: "contrast",
                loading: busy === "review-submit",
                disabled: busy !== undefined,
                onPress: () => submitNow(),
            }),
        ])
    );
    return ui.col({ key: "pr-draft-bar", w: "full", gap: 6, pad: 10, radius: 8, fill: "surface-1", border: "border-weak" }, rows);
}

/**
 * The draft review's summary at the end of the conversation, folded to a line until opened.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @returns {UiNode | null}
 */
function entry(app, item) {
    const current = Data.draft(app, item);
    if (current === undefined) {
        return null;
    }
    const folds = Folds.of(app, `draft-entry:${keyOf(item)}`);
    const id = `draft-entry:${current.sessionID}`;
    const folded = folds.folded(id, true);
    const head = [
        Folds.chevron(!folded),
        Chip.chip({ key: "draft-entry-pill", text: app.t(current.source === "agent" ? "pr.draft.agent" : "pr.draft.you"), icon: "edit", tone: "warning" }),
        ui.text(app.t("pr.draft.title"), { size: 12, weight: "semibold", lineHeight: 18, color: "text-chrome", noWrap: true }),
        ui.text(app.t(`pr.draft.event.${current.event}`), { size: 12, lineHeight: 18, color: "text-weak", noWrap: true }),
        ui.text("· " + app.t("pr.draft.comments", { count: current.comments.length }), { size: 12, lineHeight: 18, color: "text-faint", noWrap: true }),
    ];
    if (folded) {
        head.push(
            ui.text(Folds.firstLine(current.summary), {
                size: 12,
                lineHeight: 18,
                color: "text-faint",
                noWrap: true,
                truncate: true,
                grow: 1,
                minW: 0,
            })
        );
    }
    const children = [
        ui.row(
            {
                key: "draft-entry-head",
                role: "button",
                label: app.t("pr.draft.title"),
                w: "full",
                gap: 6,
                align: "center",
                onPress: () => folds.fold(id, !folded),
            },
            head
        ),
    ];
    if (!folded) {
        children.push(
            ui.col({ key: "draft-entry-body", w: "full", gap: 6, pt: 2 }, [
                ...(current.summary.trim() === ""
                    ? [ui.text(app.t("pr.draft.noSummary"), { size: 12, lineHeight: 18, color: "text-faint" })]
                    : [Folds.clamp(app, id, 8, current.summary, folds)]),
            ])
        );
    }
    return ui.col({ key: "pr-draft-entry", w: "full", gap: 4, pad: 10, radius: 8, fill: "surface-1", border: "border-weak" }, children);
}

/**
 * One draft comment under its file: its place, text, edit and delete. `orphan` marks a comment
 * whose line is no longer in the diff, which submitting moves into the summary.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.DraftComment} comment
 * @param {ReturnType<typeof Folds.of>} folds
 * @param {boolean} [orphan]
 */
function note(app, item, comment, folds, orphan) {
    const id = `draft-note:${comment.id}`;
    const editing = folds.flag(`${id}:edit`);
    const editor = State.editor(app, id, comment.body);
    const busy = State.busyWith(app, keyOf(item)) !== undefined;
    const place =
        comment.startLine !== null && comment.startLine !== comment.line
            ? app.t("pr.draft.lines", { from: comment.startLine, to: comment.line })
            : app.t("pr.draft.line", { line: comment.line });
    const meta = [place, comment.side === "LEFT" ? app.t("pr.draft.removedSide") : "", comment.edited ? app.t("pr.draft.edited") : ""]
        .filter((part) => part !== "")
        .join(" · ");
    const head = [
        Chip.chip({ key: "draft-note-pill", text: app.t(comment.source === "agent" ? "pr.draft.agent" : "pr.draft.you"), icon: "edit", tone: "warning" }),
        ui.text(meta, { size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 }),
    ];
    if (orphan) {
        head.push(Chip.chip({ key: "draft-note-orphan", text: app.t("pr.draft.orphan"), tone: "warning", help: app.t("pr.draft.orphanHint") }));
    }
    if (!editing) {
        head.push(
            ui.iconButton({
                key: "draft-note-edit",
                icon: "edit",
                label: app.t("pr.draft.edit"),
                size: "small",
                variant: "ghost-muted",
                disabled: busy,
                onPress: () => {
                    editor.SetText(comment.body);
                    folds.setFlag(`${id}:edit`, true);
                },
            }),
            ui.iconButton({
                key: "draft-note-delete",
                icon: "outline-trash",
                label: app.t("pr.draft.delete"),
                size: "small",
                variant: "ghost-muted",
                disabled: busy,
                onPress: () => task.spawn(() => removeComment(app, item, comment.id).then(() => undefined)),
            })
        );
    }
    const children = [ui.row({ key: "draft-note-head", w: "full", gap: 6, align: "center" }, head)];
    if (editing) {
        children.push(
            ui.field({ key: "draft-note-field", editor, multiline: true, h: 76, placeholder: app.t("pr.draft.edit") }),
            ui.row({ key: "draft-note-actions", w: "full", gap: 6, justify: "end" }, [
                ui.button({
                    key: "draft-note-cancel",
                    text: app.t("pr.cancel"),
                    size: "small",
                    variant: "ghost",
                    onPress: () => folds.setFlag(`${id}:edit`, false),
                }),
                ui.button({
                    key: "draft-note-save",
                    text: app.t("pr.draft.save"),
                    size: "small",
                    variant: "contrast",
                    loading: busy,
                    disabled: busy || editor.Text().trim() === "",
                    onPress: () => {
                        const body = editor.Text().trim();
                        if (body === "" || body === comment.body) {
                            folds.setFlag(`${id}:edit`, false);
                            return;
                        }
                        task.spawn(() => updateComment(app, item, comment.id, body).then((done) => {
                            if (done) {
                                folds.setFlag(`${id}:edit`, false);
                            }
                            return undefined;
                        }));
                    },
                }),
            ])
        );
    } else {
        children.push(ui.markdown({ key: "draft-note-body", source: comment.body }));
    }
    return ui.col(
        {
            key: `pr-draft-note-${comment.id}`,
            w: "full",
            gap: 4,
            pad: 8,
            radius: 6,
            fill: "surface-2",
            border: "border-weak",
        },
        children
    );
}

module.exports = { bar, entry, note, addComment, setSummary, setEvent, updateComment, removeComment, discard, submit, edit };
