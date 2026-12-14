// Editing an item's metadata: labels, assignees, reviewers, milestone, title and body, and the
// draft flag, each through one of the plugin's dialogs.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");

/** @param {GhPanel.App} app */
function create(app) {
    const ctx = app.ctx;
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const pickFilter = ctx.CreateEditor("");
    // The filtered list follows what is typed.
    pickFilter.Changed.Connect(() => app.signals.changed.Fire());
    const titleField = ctx.CreateEditor("");
    const bodyField = ctx.CreateEditor("");

    /** @type {{ mode: string, options: { value: string, label?: GhPanel.Label }[], selected: string[], resolve: (value: string[] | null) => void } | null} */
    let picker = null;
    /** Grows with each open, so the picker's memo cannot show another item's options. */
    let pickGeneration = 0;
    /** @type {{ item: GhPanel.Item, saving: boolean, resolve: (value?: unknown) => void } | null} */
    let editor = null;

    function settlePick(value) {
        const current = picker;
        picker = null;
        Dialog.Close();
        if (current !== null) {
            current.resolve(value);
        }
    }

    function settleText() {
        const current = editor;
        editor = null;
        Dialog.Close();
        if (current !== null) {
            current.resolve();
        }
    }

    /**
     * The picker, with the currently chosen rows first so the state is visible without scrolling.
     * @param {string} mode
     * @param {{ value: string, label?: GhPanel.Label }[]} options
     * @param {string[]} selected
     * @returns {Promise<string[] | null>}
     */
    function openPicker(mode, options, selected) {
        return new Promise((resolve) => {
            pickGeneration += 1;
            picker = { mode, options, selected: selected.slice(), resolve };
            pickFilter.SetText("");
            Dialog.Open(`item-pick-${mode}`, { mode });
        });
    }

    const PICK_TITLES = {
        labels: "item.edit.labelsTitle",
        assignees: "item.edit.assigneesTitle",
        reviewers: "item.edit.reviewersTitle",
    };
    for (const mode of Object.keys(PICK_TITLES)) {
        ctx.AddDialog({
            id: `item-pick-${mode}`,
            title: app.t(PICK_TITLES[mode]),
            size: "tall",
            onDismiss() {
                settlePick(null);
            },
            render(view) {
                return picker === null ? null : pickView(view, mode);
            },
        });
    }

    /** @param {View} view @param {string} mode */
    function pickView(view, mode) {
        return view.Memo("item-pick", `${app.signals.changed.Version()}:${pickFilter.Version()}:${view.dark}:${pickGeneration}:${app.ctx.GetService("I18n").Locale().id}`, () => {
            const query = pickFilter.Text().trim().toLowerCase();
            const visible = picker === null
                ? []
                : picker.options
                      .filter((option) => query === "" || option.value.toLowerCase().includes(query))
                      .sort(
                          (left, right) =>
                              Number(picker.selected.includes(right.value)) - Number(picker.selected.includes(left.value)) ||
                              left.value.localeCompare(right.value)
                      )
                      .slice(0, 200);
            const rows = ui.virtualList({
                key: "item-pick-rows",
                w: "full",
                h: 320,
                count: visible.length,
                estimatedRowHeight: 28,
                version: `${mode}:${query}:${picker === null ? "" : picker.selected.join("|")}:${view.dark}:${pickGeneration}`,
                rowKey: (index) => visible[index].value,
                gap: 2,
                renderRow(index) {
                    const option = visible[index];
                    const chosen = picker !== null && picker.selected.includes(option.value);
                    const box = ui.box({ w: 14, h: 14, radius: 3, center: true, border: chosen ? "accent" : "border-base", fill: chosen ? "accent" : undefined }, chosen ? [ui.icon("check", { size: 10, color: "icon-on-accent" })] : []);
                    const label = option.label === undefined ? ui.text(option.value, { size: 13, lineHeight: 18 }) : widgets.labelPill(option.label);
                    return ui.row(
                        {
                            key: `item-pick-${option.value}`,
                            role: "button",
                            label: option.value,
                            w: "full",
                            gap: 8,
                            align: "center",
                            px: 8,
                            py: 4,
                            radius: 6,
                            hover: "surface-hover",
                            onPress: () => {
                                if (picker === null) {
                                    return;
                                }
                                picker.selected = chosen ? picker.selected.filter((value) => value !== option.value) : [...picker.selected, option.value];
                                app.signals.changed.Fire();
                            },
                        },
                        [box, label]
                    );
                },
            });
            return ui.col({ key: "item-pick-body", w: "full", h: "full", gap: 10 }, [
                ui.dialogHeader({ title: app.t(PICK_TITLES[mode]), closeLabel: app.t("item.cancel") }),
                ui.field({ key: "item-pick-filter", editor: pickFilter, label: app.t("item.edit.filter"), placeholder: app.t("item.edit.filter"), icon: "magnifying-glass", clearable: pickFilter.Text() !== "" }),
                visible.length === 0 ? ui.col({ key: "item-pick-none", w: "full", h: 320, center: true }, [ui.text(app.t("item.edit.nothing"), { size: 12, color: "text-faint" })]) : rows,
                ui.row({ key: "item-pick-foot", w: "full", gap: 8, justify: "end", shrink: false }, [
                    ui.button({
                        key: "item-pick-apply",
                        text: app.t("item.edit.apply"),
                        variant: "contrast",
                        onPress: () => {
                            if (picker !== null) {
                                settlePick(picker.selected.slice());
                            }
                        },
                    }),
                ]),
            ]);
        });
    }

    ctx.AddDialog({
        id: "item-text",
        title: app.t("item.edit.textTitle"),
        size: "large",
        onDismiss() {
            const current = editor;
            editor = null;
            if (current !== null) {
                current.resolve();
            }
        },
        render(view) {
            if (editor === null) {
                return null;
            }
            const number = editor.item.number;
            return view.Memo("item-text", `${app.signals.changed.Version()}:${titleField.Version()}:${bodyField.Version()}:${view.dark}:${editor === null ? "" : editor.item.number}:${app.ctx.GetService("I18n").Locale().id}`, () =>
                ui.col({ key: "item-text-body", w: "full", h: "full", gap: 10 }, [
                    ui.dialogHeader({ title: app.t("item.edit.dialogTitle", { number }), closeLabel: app.t("item.cancel") }),
                    ui.col({ key: "item-text-title", w: "full", gap: 4 }, [
                        ui.text(app.t("item.edit.title"), { size: 12, lineHeight: 16, color: "text-faint" }),
                        ui.field({ key: "item-text-title-field", editor: titleField, label: app.t("item.edit.title"), placeholder: app.t("item.edit.title") }),
                    ]),
                    ui.col({ key: "item-text-description", w: "full", gap: 4, grow: 1, minH: 0 }, [
                        ui.text(app.t("item.edit.body"), { size: 12, lineHeight: 16, color: "text-faint" }),
                        ui.field({ key: "item-text-body-field", editor: bodyField, multiline: true, mono: true, label: app.t("item.edit.body"), grow: 1, minH: 200 }),
                    ]),
                    ui.row({ key: "item-text-foot", w: "full", gap: 8, justify: "end", shrink: false }, [
                        ui.button({
                            key: "item-text-save",
                            text: app.t("item.edit.save"),
                            variant: "contrast",
                            loading: editor !== null && editor.saving,
                            disabled: editor !== null && editor.saving,
                            onPress: () => {
                                void saveText();
                            },
                        }),
                    ]),
                ])
            );
        },
    });

    async function saveText() {
        if (editor === null || editor.saving) {
            return;
        }
        const title = titleField.Text().trim();
        if (title === "") {
            Toast.Error(app.t("item.edit.emptyTitle"));
            return;
        }
        const current = editor;
        current.saving = true;
        app.signals.changed.Fire();
        const item = current.item;
        const body = bodyField.Text();
        const done = await widgets.attempt(app, () =>
            app.rpc.call("edit", { repo: item.repo, number: item.number, kind: item.kind, addLabels: [], removeLabels: [], addAssignees: [], removeAssignees: [], addReviewers: [], removeReviewers: [], title, body }, { rank: 0 })
        );
        current.saving = false;
        if (!done) {
            app.signals.changed.Fire();
            return;
        }
        Data.patch(app, item.repo, item.number, { title, body });
        Data.refresh(app, item.repo, item.number);
        settleText();
    }

    /** @param {GhPanel.Item} item @param {Object} patch @returns {Promise<boolean>} */
    function commit(item, patch) {
        const input = {
            repo: item.repo,
            number: item.number,
            kind: item.kind,
            addLabels: [],
            removeLabels: [],
            addAssignees: [],
            removeAssignees: [],
            addReviewers: [],
            removeReviewers: [],
            ...patch,
        };
        return widgets.attempt(app, async () => {
            await app.rpc.call("edit", input, { rank: 0 });
            Data.refresh(app, item.repo, item.number);
        });
    }

    /** @param {GhPanel.Item} item */
    async function labels(item) {
        const meta = await Data.meta(app, item.repo);
        if (meta === null) {
            return;
        }
        const before = item.labels.map((label) => label.name);
        // The repository's list stops at 200 labels; keep the item's own so they stay removable.
        const options = [...meta.labels, ...item.labels.filter((label) => !meta.labels.some((known) => known.name === label.name))].map((label) => ({ value: label.name, label }));
        const after = await openPicker("labels", options, before);
        if (after === null) {
            return;
        }
        const change = diff(before, after);
        if (change.add.length === 0 && change.remove.length === 0) {
            return;
        }
        await commit(item, { addLabels: change.add, removeLabels: change.remove });
    }

    /** @param {GhPanel.Item} item @param {"assignees" | "reviewers"} field */
    async function people(item, field) {
        const meta = await Data.meta(app, item.repo);
        if (meta === null) {
            return;
        }
        const before = field === "assignees" ? [...item.assignees] : [...(item.pr === null ? [] : item.pr.requested)];
        // GitHub refuses a review request to the pull request's author.
        const options = [...new Set([...before, ...meta.people])]
            .filter((value) => field === "assignees" || value !== item.author)
            .map((value) => ({ value }));
        const after = await openPicker(field, options, before);
        if (after === null) {
            return;
        }
        const change = diff(before, after);
        if (change.add.length === 0 && change.remove.length === 0) {
            return;
        }
        await commit(
            item,
            field === "assignees"
                ? { addAssignees: change.add, removeAssignees: change.remove }
                : { addReviewers: change.add, removeReviewers: change.remove }
        );
    }

    /** @param {GhPanel.Item} item */
    async function milestone(item) {
        const meta = await Data.meta(app, item.repo);
        if (meta === null) {
            return;
        }
        const current = item.milestone === null ? "" : item.milestone;
        const picked = await Dialog.SelectAsync({
            title: app.t("item.edit.milestoneTitle"),
            value: current,
            options: [{ value: "", label: app.t("item.edit.noMilestone") }, ...meta.milestones.map((title) => ({ value: title, label: title }))],
        });
        if (picked === null || picked === undefined || picked === current) {
            return;
        }
        await commit(item, { milestone: picked === "" ? null : picked });
    }

    /** @param {GhPanel.Item} item */
    function text(item) {
        return new Promise((resolve) => {
            editor = { item, saving: false, resolve };
            titleField.SetText(item.title);
            bodyField.SetText(item.body);
            Dialog.Open("item-text", { number: item.number });
        });
    }

    /** @param {GhPanel.Item} item */
    async function draft(item) {
        const done = await widgets.attempt(app, () => app.rpc.call("setDraft", { repo: item.repo, number: item.number, draft: !item.draft }, { rank: 0 }));
        if (!done) {
            return;
        }
        Data.patch(app, item.repo, item.number, { draft: !item.draft });
        Data.refresh(app, item.repo, item.number);
        app.store.invalidate(["branches"]);
    }

    return { labels, people, milestone, text, draft };
}

function diff(before, after) {
    return {
        add: after.filter((value) => !before.includes(value)),
        remove: before.filter((value) => !after.includes(value)),
    };
}

module.exports = { create };