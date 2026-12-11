// The lists' header (src/search.tsx): the scope menu with the result count, the search field
// with qualifier, label, person and milestone suggestions, the sort, filter and more menus, and
// the applied filters as removable chips.

const ui = require("@opencode/ui");
const query = require("./query.js");

/** @typedef {{ labels: GhPanel.Label[], people: string[], milestones: string[] }} RepoMeta */

const CHIP_TEXT = Object.freeze({ size: 12, lineHeight: 18, noWrap: true });
const SUGGEST_HINT = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, maxW: 150 });
const SUGGEST_TEXT = Object.freeze({ size: 13, lineHeight: 18, noWrap: true, truncate: true, grow: 1, minW: 0 });
const SEPARATOR = /** @type {MenuEntry} */ ({ kind: "separator" });
function menuGroup(title) {
    /** @type {MenuEntry} */
    const entry = { kind: "group", title };
    return entry;
}

/**
 * @typedef {Object} Chip
 * @property {string} key
 * @property {string} value
 * @property {boolean} negated
 * @property {number} start
 * @property {number} end
 */

/**
 * @typedef {Object} ListState
 * @property {string|undefined} repo
 * @property {string} text
 * @property {string} search
 * @property {number|undefined} total
 * @property {boolean} loaded
 * @property {boolean} loading
 * @property {boolean} refreshing
 * @property {boolean} suggesting
 * @property {boolean} focused
 * @property {number} highlight
 */

/**
 * @typedef {Object} HeaderContext
 * @property {Editor} editor
 * @property {{ id: string, query: string, saved?: any }} base
 * @property {string} sort
 * @property {RepoMeta | undefined} meta
 * @property {{ insert: string, complete: boolean, text: string, hint?: string, label?: GhPanel.Label }[]} suggestions
 * @property {() => void} touch
 * @property {(value: string) => void} submit
 * @property {(suggestion: { insert: string, complete: boolean }) => void} accept
 * @property {(id: string) => void} chooseBase
 * @property {(id: string) => void} setSort
 * @property {(key: string, value: string, multiple: boolean) => void} addFilter
 * @property {(chip: Chip) => void} removeFilter
 * @property {(field: "label" | "author" | "assignee" | "milestone") => void} openPicker
 * @property {() => void} refresh
 * @property {() => void} save
 * @property {(entry: any) => void} rename
 * @property {(entry: any) => void} remove
 * @property {() => void} clear
 * @property {() => void} triage
 * @property {() => void} manageReplies
 * @property {boolean} compact
 * @property {(value: boolean) => void} setCompact
 */

/**
 * The toolbar row: scope, search, sort, filter and more.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function header(app, view, kind, st, ctx) {
    const children = [scope(app, kind, st, ctx), searchBox(app, kind, st, ctx)];
    if (st.loading && st.loaded) {
        children.push(ui.loader({ key: `lists-${kind}-refreshing`, size: 12 }));
    }
    children.push(sortButton(app, kind, ctx));
    children.push(filterButton(app, kind, st, ctx));
    children.push(moreButton(app, view, kind, st, ctx));
    return ui.row({ key: `lists-${kind}-toolbar`, w: "full", gap: 2, align: "center", px: 8, py: 6 }, children);
}

/**
 * The scope button: "Open · 1,455", opening the presets and saved searches.
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function scope(app, kind, st, ctx) {
    const name = ctx.base.saved === undefined ? query.presetName(app, kind, ctx.base.id) : ctx.base.saved.name;
    const label = st.total === undefined ? name : `${name} · ${app.ctx.GetService("I18n").Number(st.total)}`;
    return ui.row(
        {
            key: `lists-${kind}-scope`,
            role: "button",
            label,
            help: label,
            h: 24,
            px: 6,
            gap: 4,
            radius: 4,
            align: "center",
            shrink: true,
            minW: 0,
            maxW: 180,
            hover: "surface-hover",
            hoverTransition: "instant",
            menuTrigger: true,
            onPress: async () => {
                const Menu = app.ctx.GetService("Menu");
                const saved = query.savedFor(app, st.repo ?? "", kind);
                /** @type {MenuEntry[]} */
                const items = [
                    ...query.PRESETS[kind].map((item) => ({
                        id: `preset:${item.id}`,
                        title: query.presetName(app, kind, item.id),
                        checked: ctx.base.id === item.id,
                    })),
                    ...(saved.length > 0
                        ? [
                              menuGroup(app.t("lists.presets")),
                              ...saved.map((entry) => ({
                                  id: `saved:${entry.id}`,
                                  title: entry.name,
                                  checked: ctx.base.id === `saved:${entry.id}`,
                              })),
                          ]
                        : []),
                ];
                const picked = await Menu.OpenAsync({ anchorKey: `lists-${kind}-scope`, items });
                if (picked === null || picked === undefined) {
                    return;
                }
                ctx.chooseBase(picked.startsWith("saved:") ? picked : picked.slice("preset:".length));
            },
        },
        [
            ui.text(label, { size: 12, weight: "medium", lineHeight: 16, color: "text-base", noWrap: true, truncate: true, shrink: true, minW: 0 }),
            ui.icon("chevron-down", { size: 10, color: "icon-weak" }),
        ]
    );
}

/**
 * The search field and its suggestion list under it.
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function searchBox(app, kind, st, ctx) {
    const children = [
        ui.field({
            key: `lists-${kind}-search-field`,
            editor: ctx.editor,
            placeholder: app.t("lists.placeholder"),
            label: app.t("lists.placeholder"),
            icon: "magnifying-glass",
            clearable: st.text !== "",
            size: "small",
            w: "full",
            keys: ["ArrowDown", "ArrowUp", "Escape"],
            onSubmit: (event) => ctx.submit(event.text === undefined ? ctx.editor.Text() : event.text),
        }),
    ];
    const suggestions = suggestionList(app, kind, st, ctx);
    if (suggestions !== null) {
        children.push(suggestions);
    }
    return ui.box({ key: `lists-${kind}-search`, grow: 1, minW: 0, h: 28 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function suggestionList(app, kind, st, ctx) {
    if (!st.focused || !st.suggesting || ctx.suggestions.length === 0) {
        return null;
    }
    const rows = ctx.suggestions.map((suggestion, index) => suggestionRow(app, kind, st, ctx, suggestion, index));
    return ui.col(
        {
            key: `lists-${kind}-suggest`,
            role: "list",
            label: app.t("lists.suggestions"),
            pin: { left: 0, right: 0, top: 32 },
            raise: true,
            fill: "bg-base",
            shadow: "floating",
            radius: 8,
            pad: 4,
            gap: 1,
            maxH: 264,
            scrollY: true,
        },
        rows
    );
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 * @param {{ insert: string, complete: boolean, text: string, hint?: string, label?: GhPanel.Label }} suggestion
 * @param {number} index
 */
function suggestionRow(app, kind, st, ctx, suggestion, index) {
    const active = st.highlight === index;
    const children = [];
    if (suggestion.label !== undefined) {
        children.push(swatch(suggestion.label));
    }
    children.push(ui.text(suggestion.text, SUGGEST_TEXT));
    if (suggestion.hint !== undefined) {
        children.push(ui.text(suggestion.hint, SUGGEST_HINT));
    }
    return ui.row(
        {
            key: `lists-${kind}-suggest-${index}`,
            w: "full",
            h: 28,
            px: 8,
            gap: 8,
            radius: 4,
            align: "center",
            fill: active ? "surface-hover" : undefined,
            onPress: () => ctx.accept(suggestion),
            onHover: (event) => {
                if (event.entered && st.highlight !== index) {
                    st.highlight = index;
                    ctx.touch();
                }
            },
        },
        children
    );
}

/** @param {GhPanel.Label} label */
function swatch(label) {
    const color = /^[0-9a-fA-F]{6}$/.test(label.color) ? ui.hex(`#${label.color}`) : "icon-weak";
    return ui.box({ key: `lists-swatch-${label.name}`, w: 10, h: 10, radius: 5, fill: color, shrink: true });
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {HeaderContext} ctx
 */
function sortButton(app, kind, ctx) {
    const label = `${app.t("lists.sort")}: ${query.sortLabel(app, ctx.sort)}`;
    return ui.iconButton({
        key: `lists-${kind}-sort`,
        icon: "selector",
        label,
        help: label,
        size: "small",
        variant: "ghost",
        menuTrigger: true,
        onPress: async () => {
            const Menu = app.ctx.GetService("Menu");
            /** @type {MenuEntry[]} */
            const items = query.SORTS.map((item) => ({
                id: `sort:${item.id}`,
                title: app.t(item.key),
                checked: item.id === ctx.sort,
            }));
            const picked = await Menu.OpenAsync({ anchorKey: `lists-${kind}-sort`, items, align: "end" });
            if (picked !== null && picked !== undefined) {
                ctx.setSort(picked.slice("sort:".length));
            }
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function filterButton(app, kind, st, ctx) {
    return ui.iconButton({
        key: `lists-${kind}-filter`,
        icon: "outline-sliders",
        label: app.t("lists.filter"),
        size: "small",
        variant: "ghost",
        menuTrigger: true,
        onPress: async () => {
            const Menu = app.ctx.GetService("Menu");
            /** @type {MenuEntry[]} */
            const items = [
                { id: "pick:label", title: app.t("lists.filter.label"), icon: "edit" },
                { id: "pick:author", title: app.t("lists.filter.author"), icon: "edit" },
                { id: "pick:assignee", title: app.t("lists.filter.assignee"), icon: "edit" },
                { id: "pick:milestone", title: app.t("lists.filter.milestone"), icon: "edit" },
                ...(kind === "pr"
                    ? [
                          menuGroup(app.t("lists.filter.review")),
                          ...query.REVIEWS.map((value) => ({ id: `review:${value}`, title: app.t(`lists.reviewOption.${value}`) })),
                          menuGroup(app.t("lists.filter.draft")),
                          { id: "draft:true", title: app.t("lists.draft.true") },
                          { id: "draft:false", title: app.t("lists.draft.false") },
                      ]
                    : []),
                menuGroup(app.t("lists.filter.missing")),
                ...["label", "assignee", "milestone"].map((value) => ({ id: `no:${value}`, title: app.t(`lists.no.${value}`) })),
            ];
            const picked = await Menu.OpenAsync({ anchorKey: `lists-${kind}-filter`, items, align: "end" });
            if (picked === null || picked === undefined) {
                return;
            }
            if (picked.startsWith("pick:")) {
                const field = picked.slice("pick:".length);
                if (field === "label" || field === "author" || field === "assignee" || field === "milestone") {
                    ctx.openPicker(field);
                }
                return;
            }
            if (picked.startsWith("review:")) {
                ctx.addFilter("review", picked.slice("review:".length), false);
                return;
            }
            if (picked.startsWith("draft:")) {
                ctx.addFilter("draft", picked.slice("draft:".length), false);
                return;
            }
            ctx.addFilter("no", picked.slice("no:".length), true);
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {"pr" | "issue"} kind
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function moreButton(app, view, kind, st, ctx) {
    return ui.iconButton({
        key: `lists-${kind}-more`,
        icon: "outline-dots",
        label: app.t("action.more"),
        size: "small",
        variant: "ghost",
        menuTrigger: true,
        onPress: async () => {
            const Menu = app.ctx.GetService("Menu");
            const entry = ctx.base.saved;
            const canSave = st.repo !== undefined && query.savable(app, kind, st.repo, ctx.base.query, st.search);
            /** @type {MenuEntry[]} */
            const items = [
                { id: "refresh", title: app.t("action.refresh"), icon: "refresh" },
                { id: "new-issue", title: app.t("action.newIssue"), icon: "plus", enabled: st.repo !== undefined },
                SEPARATOR,
                ...(canSave ? [{ id: "save", title: app.t("lists.save.action"), icon: "plus" }] : []),
                ...(entry === undefined
                    ? []
                    : [
                          { id: "rename", title: app.t("lists.rename.action", { name: entry.name }), icon: "edit" },
                          { id: "delete", title: app.t("lists.delete.action", { name: entry.name }), icon: "trash" },
                      ]),
                ...(st.search !== "" ? [{ id: "clear", title: app.t("lists.clear"), icon: "xmark-small" }] : []),
                SEPARATOR,
                { id: "triage", title: app.t("lists.triage"), icon: "brain", enabled: st.repo !== undefined && (st.total ?? 0) > 0 },
                { id: "replies", title: app.t("lists.replies.manage"), icon: "speech-bubble", enabled: st.repo !== undefined },
                menuGroup(app.t("lists.density")),
                { id: "comfortable", title: app.t("lists.comfortable"), checked: !ctx.compact },
                { id: "compact", title: app.t("lists.compact"), checked: ctx.compact },
            ];
            const picked = await Menu.OpenAsync({ anchorKey: `lists-${kind}-more`, items, align: "end" });
            if (picked === null || picked === undefined) {
                return;
            }
            if (picked === "refresh") ctx.refresh();
            else if (picked === "new-issue") require("../work.js").newIssue(app);
            else if (picked === "save") ctx.save();
            else if (picked === "rename") ctx.rename(entry);
            else if (picked === "delete") ctx.remove(entry);
            else if (picked === "clear") ctx.clear();
            else if (picked === "triage") ctx.triage();
            else if (picked === "replies") ctx.manageReplies();
            else if (picked === "comfortable") ctx.setCompact(false);
            else if (picked === "compact") ctx.setCompact(true);
        },
    });
}

/**
 * The applied filters as removable chips.
 * @param {GhPanel.App} app
 * @param {ListState} st
 * @param {HeaderContext} ctx
 */
function chips(app, st, ctx) {
    const list = query.chipsOf(st.search);
    if (list.length === 0) {
        return null;
    }
    return ui.row({ key: "lists-chips", w: "full", wrap: true, gap: 4, px: 8, pb: 6 }, list.map((chip, index) => chipView(app, st, ctx, chip, index)));
}

/**
 * @param {GhPanel.App} app
 * @param {ListState} st
 * @param {HeaderContext} ctx
 * @param {Chip} chip
 * @param {number} index
 */
function chipView(app, st, ctx, chip, index) {
    const known = chip.key === "label" && ctx.meta !== undefined ? ctx.meta.labels.find((label) => label.name === chip.value) : undefined;
    const children = [];
    if (known !== undefined) {
        children.push(swatch(known));
    }
    children.push(
        ui.text(`${chip.negated ? "-" : ""}${chip.key}:`, CHIP_TEXT, { color: chip.negated ? "status-danger" : "text-faint", shrink: true }),
        ui.text(chip.value, CHIP_TEXT, { truncate: true, maxW: 160 })
    );
    children.push(
        ui.box(
            {
                key: `lists-chip-remove-${index}`,
                w: 18,
                h: 18,
                radius: 9,
                center: true,
                role: "button",
                label: app.t("lists.removeFilter", { filter: `${chip.key}:${chip.value}` }),
                hover: "surface-hover",
                onPress: () => ctx.removeFilter(chip),
            },
            [ui.icon("xmark-small", { size: 12, color: "icon-weak" })]
        )
    );
    return ui.row(
        {
            key: `lists-chip-${index}`,
            h: 22,
            pl: 8,
            pr: 2,
            gap: 4,
            radius: 11,
            align: "center",
            shrink: true,
            fill: "surface-2",
        },
        children
    );
}

module.exports = { header, chips };
