// The top of an item tab: its title and number, the state and who opened it, its labels and
// people, the work started on an issue, the More menu, and the hover card of a linked pull request.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Model = require("./model.js");
const Actions = require("./actions.js");

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {ReturnType<typeof Model.create>} model
 * @param {() => void} conversation
 */
function header(app, view, model, conversation) {
    const item = model.item;
    const meta = [];
    if (item.pr !== null) {
        meta.push({ text: "· " }, { text: item.author, weight: "semibold" }, { text: ` ${app.t("item.wantsToMerge")} ` });
        meta.push({ text: item.pr.head, mono: true }, { text: " → " }, { text: item.pr.base, mono: true });
        meta.push({ text: ` · ${widgets.ago(app, item.created)}` });
        if (item.pr.cross) {
            meta.push({ text: ` · ${app.t("item.fork")}` });
        }
        if (item.state === "OPEN" && item.pr.review !== null) {
            meta.push({ text: ` · ${reviewLabel(app, item.pr.review)}`, color: reviewColor(item.pr.review) });
        }
    } else {
        meta.push({ text: "· " }, { text: item.author, weight: "semibold" }, { text: ` ${app.t("item.openedAt", { ago: widgets.ago(app, item.created) })}` });
    }
    const unresolved = model.reviews === undefined || model.reviews === null ? 0 : model.reviews.threads.filter((thread) => !thread.resolved).length;
    if (item.pr !== null && item.state === "OPEN" && unresolved > 0) {
        meta.push({ text: " · " });
    }
    const pills = [];
    for (const label of item.labels) {
        pills.push(widgets.labelPill(label));
    }
    for (const login of item.assignees) {
        pills.push(pill(`@${login}`));
    }
    if (item.milestone !== null) {
        pills.push(pill(`◇ ${item.milestone}`));
    }
    if (item.pr !== null && item.pr.requested.length > 0) {
        pills.push(pill(`${app.t("item.reviewers")}: ${item.pr.requested.join(", ")}`));
    }

    const children = [
        ui.row({ key: "item-top", w: "full", gap: 6, align: "start" }, [
            ui.text(item.title, { key: "item-title", size: 15, weight: "semibold", lineHeight: 22, wrap: true, grow: 1, minW: 0 }),
            ui.text(model.isLocal ? `#${item.number}` : `${item.repo}#${item.number}`, {
                key: "item-number",
                size: 13,
                weight: "medium",
                lineHeight: 22,
                tabular: true,
                noWrap: true,
                color: "text-faint",
                pt: 1,
            }),
            model.loading ? ui.loader({ key: "item-loading", size: 14 }) : null,
            ui.iconButton({
                key: editKey(model),
                icon: "edit",
                label: app.t("item.edit.menu"),
                size: "small",
                variant: "ghost",
                menuTrigger: true,
                onPress: view.Handler(async () => openEdit(app, model)),
            }),
            ui.iconButton({
                key: moreKey(model),
                icon: "outline-dots",
                label: app.t("action.more"),
                size: "small",
                variant: "ghost",
                menuTrigger: true,
                onPress: view.Handler(async () => openMore(app, model)),
            }),
        ]),
        ui.row({ key: "item-meta", w: "full", gap: 6, align: "center", wrap: true }, [
            widgets.stateChip(app, item),
            ui.rich(meta, { key: "item-meta-text", size: 12, lineHeight: 18, color: "text-weak", wrap: true }),
            item.pr !== null && item.state === "OPEN" && unresolved > 0
                ? ui.box(
                      {
                          key: "item-unresolved",
                          role: "button",
                          label: app.t("item.unresolved", { count: unresolved }),
                          px: 4,
                          py: 1,
                          radius: 4,
                          hover: "surface-hover",
                          onPress: conversation,
                      },
                      [ui.text(app.t("item.unresolved", { count: unresolved }), { size: 12, lineHeight: 18, color: "text-interactive", noWrap: true })]
                  )
                : null,
        ]),
    ];
    const actions = require("../pr.js").headerActions(app, item);
    if (Array.isArray(actions) && actions.length > 0) {
        children.push(ui.row({ key: "item-actions", w: "full", gap: 6, align: "center", wrap: true }, actions));
    }
    if (pills.length > 0) {
        children.push(ui.row({ key: "item-pills", w: "full", gap: 6, align: "center", wrap: true }, pills));
    }
    if (item.kind === "issue") {
        const linked = linkedWork(app, model);
        if (linked !== null) {
            children.push(linked);
        }
    }
    return ui.col({ key: "item-header", w: "full", gap: 6, px: 12, pt: 10, pb: 8 }, children);
}

/** @param {string} text */
function pill(text) {
    return ui.row({ key: `pill-${text}`, px: 6, py: 1, radius: 999, border: "border-weak" }, [
        ui.text(text, { size: 11, lineHeight: 16, color: "text-weak", noWrap: true, truncate: true, maxW: 220 }),
    ]);
}

function reviewLabel(app, review) {
    if (review === "APPROVED") return app.t("item.pull.approved");
    if (review === "CHANGES_REQUESTED") return app.t("item.pull.changes");
    if (review === "REVIEW_REQUIRED") return app.t("item.pull.required");
    return review.toLowerCase().replace(/_/g, " ");
}

function reviewColor(review) {
    if (review === "APPROVED") return "status-success";
    if (review === "CHANGES_REQUESTED") return "status-danger";
    return "status-warning";
}

const moreKey = (model) => `item-more-${model.instance}`;
const editKey = (model) => `item-edit-${model.instance}`;

/** The item's edit menu: title and description, labels, people, milestone and the draft flag. */
async function openEdit(app, model) {
    const item = model.item;
    const busy = model.state.busyWith(model.key) !== undefined;
    /** @type {MenuEntry[]} */
    const items = [
        { id: "edit-text", title: app.t("item.edit.textMenu"), icon: "edit" },
        { id: "edit-labels", title: app.t("item.edit.labels"), icon: "bullet-list" },
        { id: "edit-assignees", title: app.t("item.edit.assignees"), icon: "status" },
    ];
    if (item.kind === "pr") {
        items.push({ id: "edit-reviewers", title: app.t("item.edit.reviewers"), icon: "review" });
    }
    items.push({ id: "edit-milestone", title: app.t("item.edit.milestone"), icon: "flask" });
    if (item.kind === "pr" && item.state === "OPEN") {
        items.push({ id: "edit-draft", title: item.draft ? app.t("item.edit.ready") : app.t("item.edit.toDraft"), icon: "check", enabled: !busy });
    }
    const picked = await app.ctx.GetService("Menu").OpenAsync({ anchorKey: editKey(model), side: "bottom", align: "end", minWidth: 200, items });
    if (picked === null || picked === undefined) {
        return;
    }
    if (picked === "edit-text") return model.edit.text(item);
    if (picked === "edit-labels") return model.edit.labels(item);
    if (picked === "edit-assignees") return model.edit.people(item, "assignees");
    if (picked === "edit-reviewers") return model.edit.people(item, "reviewers");
    if (picked === "edit-milestone") return model.edit.milestone(item);
    if (picked === "edit-draft") return Actions.draft(app, model);
}

/** The item's more menu: the agent, GitHub, folding, and closing or reopening. */
async function openMore(app, model) {
    const item = model.item;
    /** @type {MenuEntry[]} */
    const items = [
        ...require("../agent.js").menuItems(app, { repo: item.repo, number: item.number }, item.kind),
        { kind: "separator" },
        { id: "open-github", title: app.t("item.action.openOnGitHub"), icon: "square-arrow-top-right" },
        { id: "copy-link", title: app.t("item.action.copyLink"), icon: "link" },
        { id: "refresh", title: app.t("action.refresh"), icon: "refresh" },
        { kind: "separator" },
        { id: "fold", title: app.t("item.foldPref"), icon: "sliders", checked: model.folds.smart() },
    ];
    if (item.state === "CLOSED" && Data.allowed(item, "reopen")) {
        items.push({ kind: "separator" }, { id: "reopen", title: app.t("item.action.reopen"), icon: "outline-undo" });
    }
    const picked = await app.ctx.GetService("Menu").OpenAsync({ anchorKey: moreKey(model), side: "bottom", align: "end", minWidth: 200, items });
    if (picked === null || picked === undefined) {
        return;
    }
    if (picked.startsWith("agent:")) return require("../agent.js").pick(app, { repo: item.repo, number: item.number }, picked);
    if (picked === "open-github") return Actions.openOnGitHub(app, model);
    if (picked === "copy-link") return Actions.copyLink(app, model);
    if (picked === "refresh") return Data.refresh(app, item.repo, item.number);
    if (picked === "fold") {
        app.prefs.update((draft) => {
            draft.foldItems = !model.folds.smart();
        });
        return;
    }
    if (picked === "reopen") return Actions.reopen(app, model, undefined);
}

/**
 * The work on an issue in one row: local branches started for it or named after it, and the pull
 * requests that close it.
 * @param {GhPanel.App} app
 * @param {ReturnType<typeof Model.create>} model
 */
function linkedWork(app, model) {
    const item = model.item;
    if (!model.isLocal) {
        return null;
    }
    const cwd = model.overview === null || model.overview === undefined ? app.repo.directory() : model.overview.root;
    const branches = Data.branches(app, cwd, true).data;
    const own = branches === undefined || branches === null ? [] : branches.filter((branch) => !branch.remote && Data.linkedIssue(app, model.repo, branch.name) === item.number);
    const names = own.map((branch) => branch.name);
    const pulls = Data.branchPulls(app, cwd, names, true).data;
    const opened = names.flatMap((name) => {
        const pr = app.repo.pullFor(pulls, name, undefined, model.overview === null || model.overview === undefined ? undefined : model.overview.defaultBranch);
        const ref = pr === undefined ? undefined : Data.parseItemUrl(pr.url);
        return ref === undefined ? [] : [ref];
    });
    const refs = [...(item.links === undefined ? [] : item.links), ...opened].filter(
        (ref, index, all) => all.findIndex((other) => other.repo === ref.repo && other.number === ref.number) === index
    );
    if (names.length === 0 && refs.length === 0) {
        return null;
    }
    const children = [ui.text(app.t("item.linked.label"), { size: 12, lineHeight: 18, color: "text-faint" })];
    for (const branch of own) {
        children.push(branchChip(app, model, cwd, branch));
    }
    for (const ref of refs) {
        children.push(linkedPull(app, ref));
    }
    return ui.row({ key: "item-linked", w: "full", gap: 6, align: "center", wrap: true }, children);
}

function branchChip(app, model, cwd, branch) {
    const current = model.overview !== null && model.overview !== undefined && model.overview.branch === branch.name;
    const tail = current
        ? ui.text(app.t("item.linked.current"), { size: 11, lineHeight: 16, color: "text-faint" })
        : branch.worktree !== undefined
          ? ui.box(
                {
                    key: `item-branch-worktree-${branch.name}`,
                    role: "button",
                    label: app.t("item.linked.worktreeTitle", { directory: branch.worktree }),
                    help: app.t("item.linked.worktreeTitle", { directory: branch.worktree }),
                    px: 4,
                    py: 1,
                    radius: 4,
                    hover: "surface-hover",
                    onPress: () => {
                        // The session already open in that worktree, or an idle one there.
                        task.spawn(() => require("../work/session.js").openDirectory(app, branch.worktree, branch.name));
                    },
                },
                [ui.text(app.t("item.linked.worktree"), { size: 11, lineHeight: 16, color: "text-interactive" })]
            )
          : ui.box(
                {
                    key: `item-branch-switch-${branch.name}`,
                    role: "button",
                    label: app.t("item.linked.switch"),
                    px: 4,
                    py: 1,
                    radius: 4,
                    hover: "surface-hover",
                    disabled: model.state.busyWith(model.key) !== undefined,
                    onPress: () => {
                        task.spawn(() => Actions.switchBranch(app, model, cwd, branch.name));
                    },
                },
                [ui.text(app.t("item.linked.switch"), { size: 11, lineHeight: 16, color: "text-interactive" })]
            );
    return ui.row({ key: `item-branch-${branch.name}`, gap: 5, align: "center", px: 6, py: 2, radius: 6, border: "border-weak", help: app.t("item.linked.branch") }, [
        ui.icon("branch", { size: 12, color: "icon-weak" }),
        ui.text(branch.name, { size: 12, lineHeight: 16, mono: true, noWrap: true, truncate: true, maxW: 150 }),
        tail,
    ]);
}

/**
 * A pull request linked to an issue: its state and checks in a chip, its card on hover.
 * @param {GhPanel.App} app
 * @param {GhPanel.ItemRef} ref
 */
function linkedPull(app, ref) {
    const entry = Data.item(app, ref.repo, ref.number);
    const item = entry.data;
    const draft = item !== undefined && item !== null && item.draft && item.state === "OPEN";
    const state = item === undefined || item === null ? "OPEN" : item.state;
    const openChecks =
        item === undefined || item === null || item.pr === null || item.state !== "OPEN"
            ? []
            : item.pr.checks.filter((check) => check.state !== "skipped");
    // No dot without a check to report, as the Electron panel draws it: an empty list is not a pass.
    const checks = openChecks.length === 0 ? undefined : checksState(openChecks);
    const label = app.t(draft ? "state.draft" : `state.${state.toLowerCase()}`);
    const trigger = ui.row(
        {
            key: `item-linked-pr-${ref.repo}#${ref.number}`,
            role: "button",
            label: `#${ref.number} ${label}`,
            gap: 4,
            align: "center",
            px: 6,
            py: 2,
            radius: 6,
            border: "border-weak",
            hover: "surface-hover",
            onPress: (event) => {
                if (event.mod === true && item !== undefined && item !== null) {
                    app.ctx.GetService("System").OpenExternal(item.url);
                    return;
                }
                app.nav.openItem({ repo: ref.repo, number: ref.number, kind: "pr" });
            },
        },
        [
            widgets.stateIcon({ kind: "pr", state, draft }, 14),
            ui.text(`#${ref.number}`, { size: 12, lineHeight: 16, tabular: true, noWrap: true }),
            ui.text(label, { size: 11, lineHeight: 16, color: "text-faint", noWrap: true }),
            checks === undefined ? null : checkDot(app, checks),
        ]
    );
    return ui.tooltip({ key: `item-linked-tip-${ref.repo}#${ref.number}`, side: "bottom", align: "start" }, [trigger, itemCard(app, ref)]);
}

/** The state a check list adds up to: "failure", "pending" or "success". @param {GhPanel.Check[]} checks */
function checksState(checks) {
    if (checks.some((check) => check.state === "failure")) return "failure";
    if (checks.some((check) => check.state === "pending")) return "pending";
    return "success";
}

/** "3 passed, 1 failed" for a list of checks. */
function checksTitle(app, checks) {
    const count = (state) => checks.filter((check) => check.state === state).length;
    const parts = [];
    if (count("success") > 0) parts.push(app.t(`item.checks.passed.${count("success") === 1 ? "one" : "other"}`, { count: count("success") }));
    if (count("failure") > 0) parts.push(app.t("item.checks.failure", { done: count("failure"), count: checks.length }));
    if (count("pending") > 0) parts.push(app.t("item.checks.pending", { done: count("pending"), count: checks.length }));
    return parts.join(", ");
}

function checkDot(app, state) {
    const fill = state === "failure" ? "status-danger" : state === "pending" ? "status-warning" : "status-success";
    return ui.box({ key: `item-check-${state}`, w: 7, h: 7, radius: 4, fill, help: app.t(`item.checks.state.${state}`) });
}

/** The card shown while the pointer rests on a linked pull request. */
function itemCard(app, ref) {
    const entry = Data.item(app, ref.repo, ref.number);
    const item = entry.data;
    if (item === undefined || item === null) {
        return ui.col({ key: `item-card-${ref.repo}#${ref.number}`, gap: 4, pad: 10, w: 300 }, [
            ui.text(`${ref.repo}#${ref.number}`, { size: 12, lineHeight: 18, color: "text-faint", noWrap: true }),
            entry.error === undefined ? ui.loader({ size: 14 }) : ui.text(entry.error, { size: 11, lineHeight: 16, color: "status-danger", wrap: true }),
        ]);
    }
    const children = [
        ui.row({ key: "item-card-head", w: "full", gap: 6, align: "center" }, [
            widgets.stateChip(app, item),
            ui.text(`${item.repo}#${item.number}`, { size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, grow: 1, minW: 0 }),
        ]),
        ui.text(item.title, { key: "item-card-title", size: 13, weight: "semibold", lineHeight: 18, wrap: true, maxLines: 3 }),
        ui.rich(
            [
                { text: item.author, weight: "semibold" },
                { text: ` ${app.t("item.openedAt", { ago: widgets.ago(app, item.created) })} · ${app.t("item.comments", { count: item.comments.length })}` },
            ],
            { key: "item-card-meta", size: 11, lineHeight: 16, color: "text-weak", wrap: true }
        ),
    ];
    if (item.pr !== null) {
        const stats = [
            ui.text(item.pr.head, { size: 11, lineHeight: 16, mono: true, noWrap: true, truncate: true, maxW: 140 }),
            ui.text(`+${item.pr.additions}`, { size: 11, lineHeight: 16, color: "status-success", tabular: true }),
            ui.text(`−${item.pr.deletions}`, { size: 11, lineHeight: 16, color: "status-danger", tabular: true }),
        ];
        if (item.pr.checks.length > 0) {
            stats.push(ui.text(checksTitle(app, item.pr.checks), { size: 11, lineHeight: 16, color: "text-faint", noWrap: true }));
        }
        children.push(ui.row({ key: "item-card-stats", w: "full", gap: 6, align: "center", wrap: true }, stats));
    }
    if (item.labels.length > 0) {
        children.push(ui.row({ key: "item-card-labels", w: "full", gap: 4, align: "center", wrap: true }, item.labels.slice(0, 5).map((label) => widgets.labelPill(label))));
    }
    const excerpt = excerptOf(item.body);
    if (excerpt !== "") {
        children.push(ui.text(excerpt, { key: "item-card-excerpt", size: 11, lineHeight: 16, color: "text-weak", wrap: true, maxLines: 4 }));
    }
    children.push(ui.text(app.t("item.hint"), { key: "item-card-hint", size: 10, lineHeight: 14, color: "text-faint", wrap: true }));
    return ui.col({ key: `item-card-${ref.repo}#${ref.number}`, w: 300, gap: 6, pad: 10 }, children);
}

function excerptOf(body) {
    const text = body
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/[#*_`>]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    return text.length > 220 ? `${text.slice(0, 220)}…` : text;
}

module.exports = { header, checksState, checksTitle };