// Pull request review threads: where each one is, its hunk and comments, a reply box, resolve,
// and the agent actions on the comment.

const ui = require("@opencode/ui");
const Chip = require("./chip.js");
const Data = require("./data.js");
const Draft = require("./draft.js");
const Folds = require("./folds.js");
const Quote = require("./quote.js");
const State = require("./state.js");
const widgets = require("../../widgets.js");

const SMALL = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true });
const AUTHOR = Object.freeze({ size: 12, weight: "semibold", lineHeight: 18, color: "text-chrome", noWrap: true, truncate: true });

/** @param {GhPanel.Item} item */
function keyOf(item) {
    return `${item.repo}#${item.number}`;
}

/**
 * Sends a reply to `thread`.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ReviewThread} thread
 * @param {string} body
 * @param {() => void} done
 */
function reply(app, item, thread, body, done) {
    task.spawn(async () => {
        const sent = await State.run(app, keyOf(item), "thread-reply", async () => {
            await app.rpc.call("replyThread", { repo: item.repo, number: item.number, thread: thread.id, body }, { rank: 0 });
            app.store.invalidate(["item", item.repo, item.number]);
            return true;
        });
        if (sent === true) {
            done();
        }
    });
}

/**
 * Resolves or unresolves `thread`.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ReviewThread} thread
 */
function resolve(app, item, thread) {
    task.spawn(async () => {
        await State.run(app, keyOf(item), "thread-resolve", async () => {
            await app.rpc.call(
                "resolveThread",
                { repo: item.repo, number: item.number, thread: thread.id, resolved: !thread.resolved },
                { rank: 0 }
            );
            app.store.invalidate(["item", item.repo, item.number]);
            return true;
        });
    });
}

/**
 * The lines of a thread's hunk around the comment: old number, new number and the text.
 * @param {string} hunk
 */
function hunkRows(hunk) {
    const rows = [];
    let oldLine = 0;
    let newLine = 0;
    for (const line of hunk.replace(/\r\n/g, "\n").split("\n")) {
        const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        if (header !== null) {
            oldLine = Number(header[1]);
            newLine = Number(header[2]);
            continue;
        }
        if (line.startsWith("+")) {
            rows.push({ old: null, next: newLine, sign: "+", text: line.slice(1) });
            newLine += 1;
        } else if (line.startsWith("-")) {
            rows.push({ old: oldLine, next: null, sign: "-", text: line.slice(1) });
            oldLine += 1;
        } else if (line.startsWith(" ")) {
            rows.push({ old: oldLine, next: newLine, sign: " ", text: line.slice(1) });
            oldLine += 1;
            newLine += 1;
        }
    }
    return rows.slice(-4);
}

function agentMenu(app, item, thread) {
    const Menu = app.ctx.GetService("Menu");
    return task.spawn(async () => {
        const picked = await Menu.OpenAsync({
            anchorKey: `thread-agent-${thread.id}`,
            label: app.t("pr.askAgent"),
            items: [
                { id: "chat", title: app.t("pr.addToChat"), icon: "bubble-5" },
                { id: "address", title: app.t("pr.threadAsk"), icon: "brain" },
            ],
        });
        if (picked === null || picked === undefined) {
            return;
        }
        const context = Data.threadContext(item, thread);
        Quote.quote(app, context, picked === "address" ? app.t("pr.threadPrompt") : undefined);
    });
}

/**
 * One review thread: its place, hunk, comments, reply box and resolve.
 * @param {GhPanel.App} app
 * @param {GhPanel.Item} item
 * @param {GhPanel.ReviewThread} thread
 * @param {ReturnType<typeof Folds.of>} folds
 * @returns {UiNode}
 */
function threadView(app, item, thread, folds) {
    const id = `thread:${thread.id}`;
    const draft = folds.text(id);
    const replying = folds.flag(`${id}:reply`);
    const folded = folds.folded(id, thread.resolved || thread.outdated, replying && draft.trim() !== "");
    const busy = State.busyWith(app, keyOf(item));
    const first = thread.comments[0];
    const replies = thread.comments.slice(1);
    const short = folds.smart() && replies.length > 3 && !folds.flag(`${id}:replies`);
    const shown = short ? replies.slice(-2) : replies;

    const head = [
        Folds.chevron(!folded),
        ui.text(thread.path + (thread.line === null ? "" : `:${thread.line}`), {
            size: 12,
            lineHeight: 18,
            mono: true,
            color: "text-weak",
            noWrap: true,
            truncate: true,
            grow: 1,
            minW: 0,
        }),
    ];
    if (folded && first !== undefined) {
        head.push(
            ui.text(first.author, AUTHOR),
            ui.text(Folds.firstLine(first.body), { size: 12, lineHeight: 18, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 })
        );
    }
    if (thread.outdated) {
        head.push(Chip.chip({ key: "thread-outdated", text: app.t("pr.outdated") }));
    }
    if (thread.resolved) {
        head.push(Chip.chip({ key: "thread-resolved", text: app.t("pr.resolved"), tone: "success" }));
    }
    if (!folded || thread.comments.length > 1) {
        head.push(ui.text(app.t("pr.comments", { count: thread.comments.length }), SMALL));
    }

    const children = [
        ui.row(
            {
                key: "thread-head",
                role: "button",
                label: `${thread.path}${thread.line === null ? "" : `:${thread.line}`}`,
                w: "full",
                gap: 6,
                align: "center",
                onPress: () => folds.fold(id, !folded),
            },
            head
        ),
    ];

    if (!folded) {
        const body = [];
        const rows = first === undefined ? [] : hunkRows(first.hunk);
        if (rows.length > 0) {
            body.push(
                ui.col(
                    {
                        key: "thread-hunk",
                        w: "full",
                        gap: 0,
                        radius: 5,
                        fill: "bg-weak",
                        border: "border-weak",
                        clip: true,
                    },
                    rows.map((row, index) =>
                        ui.row({ key: `thread-hunk-${index}`, w: "full", gap: 6, px: 6, align: "center" }, [
                            ui.text(row.old === null ? "" : String(row.old), { size: 11, lineHeight: 16, mono: true, color: "text-faint", w: 30, textAlign: "end", tabular: true, noWrap: true }),
                            ui.text(row.next === null ? "" : String(row.next), { size: 11, lineHeight: 16, mono: true, color: "text-faint", w: 30, textAlign: "end", tabular: true, noWrap: true }),
                            ui.text(row.sign, {
                                size: 11,
                                lineHeight: 16,
                                mono: true,
                                color: row.sign === "+" ? "status-success" : row.sign === "-" ? "status-danger" : "text-weaker",
                                noWrap: true,
                            }),
                            ui.text(row.text, { size: 11, lineHeight: 16, mono: true, color: "text-weak", noWrap: true, truncate: true, grow: 1, minW: 0 }),
                        ])
                    )
                )
            );
        }
        if (first !== undefined) {
            body.push(comment(app, first, folds));
        }
        if (short) {
            body.push(
                ui.box(
                    {
                        key: "thread-more",
                        role: "button",
                        label: app.t("pr.moreReplies", { count: replies.length - shown.length }),
                        w: "full",
                        py: 2,
                        hover: "surface-hover",
                        onPress: () => folds.setFlag(`${id}:replies`, true),
                    },
                    [ui.text(app.t("pr.moreReplies", { count: replies.length - shown.length }), { size: 12, lineHeight: 18, color: "text-interactive" })]
                )
            );
        }
        for (const replyComment of shown) {
            body.push(comment(app, replyComment, folds));
        }

        if (replying) {
            const editor = State.editor(app, `${id}:reply`, draft);
            body.push(
                ui.field({
                    key: "thread-reply-field",
                    editor,
                    multiline: true,
                    h: 68,
                    placeholder: app.t("pr.replyPlaceholder"),
                    onSubmit: () => {
                        const text = editor.Text().trim();
                        if (text !== "") {
                            reply(app, item, thread, text, () => {
                                folds.setText(id, "");
                                folds.setFlag(`${id}:reply`, false);
                                State.forgetEditor(app, `${id}:reply`);
                            });
                        }
                    },
                }),
                ui.row({ key: "thread-reply-actions", w: "full", gap: 6, justify: "end" }, [
                    ui.button({
                        key: "thread-reply-cancel",
                        text: app.t("pr.cancel"),
                        size: "small",
                        variant: "ghost",
                        onPress: () => folds.setFlag(`${id}:reply`, false),
                    }),
                    ui.button({
                        key: "thread-reply-send",
                        text: app.t("pr.reply"),
                        size: "small",
                        variant: "contrast",
                        loading: busy === "thread-reply",
                        disabled: busy !== undefined || editor.Text().trim() === "",
                        onPress: () => {
                            const text = editor.Text().trim();
                            if (text !== "") {
                                reply(app, item, thread, text, () => {
                                    folds.setText(id, "");
                                    folds.setFlag(`${id}:reply`, false);
                                    State.forgetEditor(app, `${id}:reply`);
                                });
                            }
                        },
                    }),
                ])
            );
        } else {
            body.push(
                ui.row({ key: "thread-foot", w: "full", gap: 6, align: "center" }, [
                    ui.box(
                        {
                            key: "thread-reply-stub",
                            role: "button",
                            label: app.t("pr.reply"),
                            grow: 1,
                            minW: 0,
                            px: 8,
                            py: 4,
                            radius: 6,
                            fill: "surface-2",
                            hover: "surface-hover",
                            onPress: () => folds.setFlag(`${id}:reply`, true),
                        },
                        [
                            ui.text(draft.trim() === "" ? app.t("pr.reply") : draft, {
                                size: 12,
                                lineHeight: 18,
                                color: draft.trim() === "" ? "text-faint" : "text-weak",
                                noWrap: true,
                                truncate: true,
                            }),
                        ]
                    ),
                    ui.button({
                        key: "thread-resolve",
                        text: app.t(thread.resolved ? "pr.unresolve" : "pr.resolve"),
                        size: "small",
                        variant: "ghost",
                        loading: busy === "thread-resolve",
                        disabled: busy !== undefined,
                        onPress: () => resolve(app, item, thread),
                    }),
                    ui.iconButton({
                        key: `thread-agent-${thread.id}`,
                        icon: "bubble-5",
                        label: app.t("pr.askAgent"),
                        size: "small",
                        variant: "ghost-muted",
                        menuTrigger: true,
                        onPress: (event) => agentMenu(app, item, thread),
                    }),
                ])
            );
        }
        children.push(ui.col({ key: "thread-body", w: "full", gap: 8, pt: 2 }, body));
    }

    return ui.col({ key: `pr-thread-${thread.id}`, w: "full", gap: 4, pad: 8, radius: 6, fill: "surface-1", border: "border-weak" }, children);
}

/**
 * One comment of a thread: its author, when, and its text.
 * @param {GhPanel.App} app
 * @param {GhPanel.ReviewThread["comments"][number]} comment
 * @param {ReturnType<typeof Folds.of>} folds
 */
function comment(app, comment, folds) {
    return ui.col({ key: `thread-comment-${comment.id}`, w: "full", gap: 2 }, [
        ui.row({ key: "thread-comment-head", gap: 6, align: "center" }, [
            ui.text(comment.author, AUTHOR, { grow: 1, minW: 0 }),
            ui.text(widgets.ago(app, comment.created), SMALL),
        ]),
        Folds.clamp(app, `thread-comment:${comment.id}`, 8, comment.body, folds),
    ]);
}

/**
 * The review threads of a pull request, in the order they started, then its draft review's
 * summary. The item tab appends these to the conversation.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {GhPanel.Item} item
 * @param {ReturnType<typeof Folds.of>} [shared] the item tab's folds, so Fold all folds threads too
 * @returns {UiNode[]}
 */
function extras(app, view, item, shared) {
    const entry = Data.reviews(app, item);
    const folds = shared === undefined ? Folds.of(app, `threads:${keyOf(item)}`) : shared;
    const nodes = [];
    const threads = entry.data === undefined || entry.data === null ? [] : [...entry.data.threads];
    threads.sort((a, b) => (a.comments[0] === undefined ? "" : a.comments[0].created).localeCompare(b.comments[0] === undefined ? "" : b.comments[0].created));
    for (const thread of threads) {
        nodes.push(
            view.Memo(
                `ghp-thread-${thread.id}`,
                `${State.version(app)}:${entry.version}:${folds.version()}:${app.ctx.GetService("I18n").Locale().id}`,
                () => threadView(app, item, thread, folds)
            )
        );
    }
    const draft = view.Memo(
        `ghp-draft-entry-${item.repo}-${item.number}`,
        `${State.version(app)}:${Data.drafts(app, item).version}:${app.ctx.GetService("I18n").Locale().id}`,
        () => Draft.entry(app, item)
    );
    if (draft !== null) {
        nodes.push(draft);
    }
    return nodes;
}

module.exports = { threadView, extras };
