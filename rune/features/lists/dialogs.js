// The lists' modal dialogs: picking a label, person or milestone to filter by, closing items
// with a reason and an optional comment, commenting on several, and adding or removing labels and
// assignees (src/search.tsx Picker, src/triage.tsx CloseDialog, CommentDialog, NamesDialog).

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const replies = require("./replies.js");

const FIELD_LABEL = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", noWrap: true });
const FAINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint" });
const FAINT_TEXT = Object.freeze({ size: 12, lineHeight: 18, color: "text-faint" });
const PICK_ROW = Object.freeze({ w: "full", h: 28, px: 8, gap: 8, radius: 4, direction: "row", align: "center", hover: "surface-hover", hoverTransition: "instant" });
const NAME_ROW = Object.freeze({ ...PICK_ROW, gap: 8 });

/**
 * @typedef {Object} PickOption
 * @property {string} value
 * @property {GhPanel.Label} [label]
 */

/**
 * @typedef {Object} DialogState
 * @property {ScriptSignal} signal
 * @property {Editor} pickerFilter
 * @property {Editor} namesFilter
 * @property {Editor} closeBody
 * @property {Editor} duplicate
 * @property {Editor} commentBody
 * @property {{ title: string, options: PickOption[], custom: boolean, active: number, onPick: (value: string) => void } | undefined} picker
 * @property {{ kind: "issue" | "pr", repo: string, what: string, reason: "completed" | "not_planned" | "duplicate", busy: boolean, onSubmit: (write: { kind: string, reason?: string, duplicateOf?: number, body?: string }) => Promise<boolean> } | undefined} close
 * @property {{ repo: string, what: string, busy: boolean, onSubmit: (body: string) => Promise<boolean> } | undefined} comment
 * @property {{ kind: "label" | "assign", title: string, options: PickOption[], mode: "add" | "remove", picked: string[], active: number, busy: boolean, onSubmit: (mode: "add" | "remove", names: string[]) => Promise<boolean> } | undefined} names
 */

/** @type {WeakMap<GhPanel.App, DialogState>} */
const states = new WeakMap();

/** Asks the window to redraw; dialog renders follow `signals.changed`. */
function redraw(app, state) {
    state.signal.Fire();
    app.signals.changed.Fire();
}

/** @param {GhPanel.App} app @returns {DialogState} */
function stateOf(app) {
    let state = states.get(app);
    if (state === undefined) {
        state = {
            signal: app.ctx.CreateSignal(),
            pickerFilter: app.ctx.CreateEditor(""),
            namesFilter: app.ctx.CreateEditor(""),
            closeBody: app.ctx.CreateEditor(""),
            duplicate: app.ctx.CreateEditor(""),
            commentBody: app.ctx.CreateEditor(""),
            picker: undefined,
            close: undefined,
            comment: undefined,
            names: undefined,
        };
        const current = state;
        for (const editor of [current.pickerFilter, current.namesFilter, current.closeBody, current.duplicate, current.commentBody]) {
            editor.Changed.Connect(() => {
                if (current.names !== undefined && editor === current.namesFilter) {
                    current.names.active = 0;
                }
                current.signal.Fire();
            });
        }
        current.pickerFilter.KeyPressed.Connect((key) => {
            const data = current.picker;
            if (data === undefined) {
                return;
            }
            const count = filterOptions(current.pickerFilter.Text(), data.options, data.custom).length;
            if (count === 0) {
                return;
            }
            data.active = (data.active + (key === "ArrowDown" ? 1 : count - 1)) % count;
            current.signal.Fire();
        });
        current.namesFilter.KeyPressed.Connect((key) => {
            const data = current.names;
            if (data === undefined) {
                return;
            }
            const count = filterOptions(current.namesFilter.Text(), data.options, data.kind === "assign").length;
            if (count === 0) {
                return;
            }
            data.active = (data.active + (key === "ArrowDown" ? 1 : count - 1)) % count;
            current.signal.Fire();
        });
        states.set(app, current);
    }
    return state;
}

/** @param {GhPanel.App} app */
function register(app) {
    const state = stateOf(app);
    app.ctx.AddDialog({ id: "lists-picker", size: "normal", render: () => picker(app, state) });
    app.ctx.AddDialog({ id: "lists-close", size: "normal", render: (view) => closeDialog(app, view, state) });
    app.ctx.AddDialog({ id: "lists-comment", size: "normal", render: (view) => commentDialog(app, view, state) });
    app.ctx.AddDialog({ id: "lists-names", size: "large", render: (view) => namesDialog(app, view, state) });
}

/* The filter picker. */

/**
 * Opens the searchable picker of a repository's labels, people or milestones.
 * @param {GhPanel.App} app
 * @param {{ title: string, options: PickOption[], custom: boolean, onPick: (value: string) => void }} spec
 */
function openPicker(app, spec) {
    const state = stateOf(app);
    state.picker = { title: spec.title, options: spec.options, custom: spec.custom, active: 0, onPick: spec.onPick };
    state.pickerFilter.SetText("");
    app.ctx.GetService("Dialog").Open("lists-picker");
}

/** @param {string} needle @param {PickOption[]} options @param {boolean} custom @returns {PickOption[]} */
function filterOptions(needle, options, custom) {
    const typed = needle.trim();
    const lower = typed.toLowerCase();
    const matches = options.filter((option) => option.value.toLowerCase().includes(lower)).slice(0, 200);
    const exact = options.some((option) => option.value.toLowerCase() === lower);
    return custom && typed !== "" && !exact ? [...matches, { value: typed }] : matches;
}

/** @param {GhPanel.App} app @param {DialogState} state */
function pickerVisible(app, state) {
    if (state.picker === undefined) {
        return [];
    }
    return filterOptions(state.pickerFilter.Text(), state.picker.options, state.picker.custom);
}

/** @param {GhPanel.App} app @param {DialogState} state @param {number} index */
function choosePick(app, state, index) {
    const picker = state.picker;
    if (picker === undefined) {
        return;
    }
    const option = filterOptions(state.pickerFilter.Text(), picker.options, picker.custom)[index];
    if (option === undefined) {
        return;
    }
    picker.onPick(option.value);
    app.ctx.GetService("Dialog").Close();
}

/** @param {GhPanel.App} app @param {DialogState} state */
function picker(app, state) {
    const data = state.picker;
    if (data === undefined) {
        return null;
    }
    const visible = pickerVisible(app, state);
    return ui.col({ key: "lists-picker", w: "full", gap: 8 }, [
        ui.dialogHeader({ title: data.title, wrapTitle: false }),
        ui.field({
            key: "lists-picker-filter",
            editor: state.pickerFilter,
            placeholder: app.t("lists.filterField"),
            label: app.t("lists.filterField"),
            icon: "magnifying-glass",
            clearable: state.pickerFilter.Text() !== "",
            w: "full",
            keys: ["ArrowDown", "ArrowUp"],
            onSubmit: () => choosePick(app, state, data.active),
        }),
        ui.listbox({ key: "lists-picker-list", w: "full", h: 220, scrollY: true, pad: 2, label: data.title }, visible.map((option, index) => pickRow(app, state, option, index, data.active === index))),
        visible.length === 0 ? ui.text(app.t("lists.filterNothing"), FAINT, { px: 8, py: 4 }) : null,
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {DialogState} state
 * @param {PickOption} option
 * @param {number} index
 * @param {boolean} active
 */
function pickRow(app, state, option, index, active) {
    const custom = state.picker !== undefined && !state.picker.options.some((entry) => entry.value === option.value);
    const text = custom ? app.t("lists.pick.use", { value: option.value }) : option.value;
    return ui.option(
        {
            key: `lists-pick-${index}`,
            ...PICK_ROW,
            selected: active,
            fill: active ? "surface-hover" : undefined,
            onPress: () => choosePick(app, state, index),
            onHover: (event) => {
                if (event.entered && state.picker !== undefined) {
                    state.picker.active = index;
                    redraw(app, state);
                }
            },
        },
        [option.label === undefined ? ui.text(text, { size: 13, lineHeight: 18, noWrap: true, truncate: true }) : labelPill(option.label)]
    );
}

/** @param {GhPanel.Label} label */
function labelPill(label) {
    return widgets.labelPill(label);
}

/* Close, comment and names. */

/**
 * @param {GhPanel.App} app
 * @param {{ kind: "issue" | "pr", repo: string, what: string, onSubmit: (write: { kind: string, reason?: string, duplicateOf?: number, body?: string }) => Promise<boolean> }} spec
 */
function openClose(app, spec) {
    const state = stateOf(app);
    state.close = { kind: spec.kind, repo: spec.repo, what: spec.what, reason: "completed", busy: false, onSubmit: spec.onSubmit };
    state.closeBody.SetText("");
    state.duplicate.SetText("");
    app.ctx.GetService("Dialog").Open("lists-close");
}

/**
 * @param {GhPanel.App} app
 * @param {{ repo: string, what: string, onSubmit: (body: string) => Promise<boolean> }} spec
 */
function openComment(app, spec) {
    const state = stateOf(app);
    state.comment = { repo: spec.repo, what: spec.what, busy: false, onSubmit: spec.onSubmit };
    state.commentBody.SetText("");
    app.ctx.GetService("Dialog").Open("lists-comment");
}

/**
 * @param {GhPanel.App} app
 * @param {{ kind: "label" | "assign", title: string, options: PickOption[], onSubmit: (mode: "add" | "remove", names: string[]) => Promise<boolean> }} spec
 */
function openNames(app, spec) {
    const state = stateOf(app);
    state.names = {
        kind: spec.kind,
        title: spec.title,
        options: spec.options,
        mode: "add",
        picked: [],
        active: 0,
        busy: false,
        onSubmit: spec.onSubmit,
    };
    state.namesFilter.SetText("");
    app.ctx.GetService("Dialog").Open("lists-names");
}

/** @param {DialogState} state */
function closeReady(state) {
    const data = state.close;
    if (data === undefined || data.busy) {
        return false;
    }
    if (data.kind === "pr" || data.reason !== "duplicate") {
        return true;
    }
    return duplicateNumber(state) !== undefined;
}

/** @param {DialogState} state */
function duplicateNumber(state) {
    const match = /^#?(\d+)$/.exec(state.duplicate.Text().trim());
    const number = match === null ? 0 : Number(match[1]);
    return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** @param {GhPanel.App} app @param {DialogState} state */
async function submitClose(app, state) {
    const data = state.close;
    if (data === undefined || !closeReady(state)) {
        return;
    }
    const duplicate = data.reason === "duplicate" ? duplicateNumber(state) : undefined;
    const body = state.closeBody.Text().trim();
    state.close = { ...data, busy: true };
    redraw(app, state);
    const done = await data.onSubmit({
        kind: "close",
        ...(data.kind === "issue" ? { reason: data.reason } : {}),
        ...(data.kind === "issue" && duplicate !== undefined ? { duplicateOf: duplicate } : {}),
        ...(body !== "" ? { body } : {}),
    });
    const current = state.close;
    if (current !== undefined) {
        state.close = { ...current, busy: false };
    }
    if (done) {
        app.ctx.GetService("Dialog").Close();
    }
    redraw(app, state);
}

/** @param {GhPanel.App} app @param {View} view @param {DialogState} state */
function closeDialog(app, view, state) {
    const data = state.close;
    if (data === undefined) {
        return null;
    }
    const children = [ui.dialogHeader({ title: app.t("lists.bulk.closeTitle", { what: data.what }), wrapTitle: false })];
    if (data.kind === "issue") {
        children.push(ui.text(app.t("lists.reason"), FIELD_LABEL));
        children.push(
            ui.row({ w: "full", gap: 2, pad: 2, radius: 7, fill: "surface-2" }, [
                choice(app, "lists-close-completed", app.t("activity.reason.completed"), data.reason === "completed", () => setReason(app, state, "completed")),
                choice(app, "lists-close-not-planned", app.t("activity.reason.not_planned"), data.reason === "not_planned", () => setReason(app, state, "not_planned")),
                choice(app, "lists-close-duplicate", app.t("activity.reason.duplicate"), data.reason === "duplicate", () => setReason(app, state, "duplicate")),
            ])
        );
        if (data.reason === "duplicate") {
            children.push(
                ui.field({
                    key: "lists-close-duplicate",
                    editor: state.duplicate,
                    placeholder: "#123",
                    label: app.t("lists.duplicateOf"),
                })
            );
        }
    }
    children.push(
        replies.commentField(app, data.repo, {
            key: "lists-close-body",
            label: app.t("lists.bulk.closeComment"),
            editor: state.closeBody,
            rows: 6,
        })
    );
    children.push(
        footer([
            ui.button({
                key: "lists-close-submit",
                text: app.t("lists.bulk.closeSubmit"),
                icon: "circle-x",
                variant: "contrast",
                loading: data.busy,
                disabled: !closeReady(state),
                onPress: () => void submitClose(app, state),
            }),
        ])
    );
    return ui.col({ key: "lists-close", w: "full", gap: 10 }, children);
}

/** @param {GhPanel.App} app @param {DialogState} state @param {"completed" | "not_planned" | "duplicate"} reason */
function setReason(app, state, reason) {
    if (state.close === undefined) {
        return;
    }
    state.close = { ...state.close, reason };
    redraw(app, state);
}

/** @param {GhPanel.App} app @param {DialogState} state */
async function submitComment(app, state) {
    const data = state.comment;
    if (data === undefined || data.busy) {
        return;
    }
    const body = state.commentBody.Text();
    if (body.trim() === "") {
        return;
    }
    state.comment = { ...data, busy: true };
    redraw(app, state);
    const done = await data.onSubmit(body);
    if (state.comment !== undefined) {
        state.comment = { ...state.comment, busy: false };
    }
    if (done) {
        app.ctx.GetService("Dialog").Close();
    }
    redraw(app, state);
}

/** @param {GhPanel.App} app @param {View} view @param {DialogState} state */
function commentDialog(app, view, state) {
    const data = state.comment;
    if (data === undefined) {
        return null;
    }
    const body = state.commentBody.Text().trim() !== "";
    return ui.col({ key: "lists-comment", w: "full", gap: 10 }, [
        ui.dialogHeader({ title: app.t("lists.bulk.commentTitle", { what: data.what }), wrapTitle: false }),
        replies.commentField(app, data.repo, {
            key: "lists-comment-body",
            label: app.t("activity.dialog.body"),
            editor: state.commentBody,
            rows: 10,
        }),
        footer([
            ui.button({
                key: "lists-comment-submit",
                text: app.t("lists.bulk.commentSubmit"),
                icon: "speech-bubble",
                variant: "contrast",
                loading: data.busy,
                disabled: !body,
                onPress: () => void submitComment(app, state),
            }),
        ]),
    ]);
}

/** @param {GhPanel.App} app @param {View} view @param {DialogState} state */
function namesDialog(app, view, state) {
    const data = state.names;
    if (data === undefined) {
        return null;
    }
    const visible = filterOptions(state.namesFilter.Text(), data.options, data.kind === "assign").map((option) =>
        data.kind === "assign" && option.label === undefined && option.value.startsWith("@") && option.value !== "@me"
            ? { value: option.value.slice(1) }
            : option
    );
    const rows = visible.map((option, index) => nameRow(app, state, option, index, data.active === index));
    const button = app.t(`lists.names.${data.kind}.${data.mode}`, { count: data.picked.length });
    return ui.col({ key: "lists-names", w: "full", h: "full", minH: 0, gap: 10 }, [
        ui.dialogHeader({ title: data.title, wrapTitle: false }),
        ui.row({ w: "full", gap: 2, pad: 2, radius: 7, fill: "surface-2" }, [
            choice(app, "lists-names-add", app.t("lists.names.add"), data.mode === "add", () => setMode(app, state, "add")),
            choice(app, "lists-names-remove", app.t("lists.names.remove"), data.mode === "remove", () => setMode(app, state, "remove")),
        ]),
        ui.field({
            key: "lists-names-filter",
            editor: state.namesFilter,
            placeholder: app.t("lists.filterField"),
            label: app.t("lists.filterField"),
            icon: "magnifying-glass",
            clearable: state.namesFilter.Text() !== "",
            w: "full",
            keys: ["ArrowDown", "ArrowUp"],
            onSubmit: () => toggleName(app, state, data.active),
        }),
        ui.listbox({ key: "lists-names-list", w: "full", grow: 1, minH: 0, scrollY: true, pad: 2, label: data.title }, rows),
        visible.length === 0 ? ui.text(app.t("lists.filterNothing"), FAINT_TEXT, { px: 8, py: 4 }) : null,
        footer([
            ui.text(data.picked.join(", "), FAINT, { grow: 1, minW: 0, truncate: true }),
            ui.button({
                key: "lists-names-submit",
                text: button,
                icon: "check",
                variant: "contrast",
                loading: data.busy,
                disabled: data.picked.length === 0,
                onPress: () => void submitNames(app, state),
            }),
        ]),
    ]);
}

/** @param {GhPanel.App} app @param {DialogState} state @param {"add" | "remove"} mode */
function setMode(app, state, mode) {
    if (state.names === undefined) {
        return;
    }
    state.names = { ...state.names, mode };
    redraw(app, state);
}

/** @param {GhPanel.App} app @param {DialogState} state @param {number} index */
function toggleName(app, state, index) {
    const data = state.names;
    if (data === undefined) {
        return;
    }
    const typed = state.namesFilter.Text();
    const option = filterOptions(typed, data.options, data.kind === "assign").map((entry) =>
        data.kind === "assign" && entry.label === undefined && entry.value.startsWith("@") && entry.value !== "@me" ? { value: entry.value.slice(1) } : entry
    )[index];
    if (option === undefined) {
        return;
    }
    const picked = data.picked.includes(option.value) ? data.picked.filter((item) => item !== option.value) : [...data.picked, option.value];
    state.names = { ...data, picked };
    redraw(app, state);
}

/** @param {GhPanel.App} app @param {DialogState} state */
async function submitNames(app, state) {
    const data = state.names;
    if (data === undefined || data.busy || data.picked.length === 0) {
        return;
    }
    state.names = { ...data, busy: true };
    redraw(app, state);
    const done = await data.onSubmit(data.mode, [...data.picked]);
    if (state.names !== undefined) {
        state.names = { ...state.names, busy: false };
    }
    if (done) {
        app.ctx.GetService("Dialog").Close();
    }
    redraw(app, state);
}

/**
 * @param {GhPanel.App} app
 * @param {DialogState} state
 * @param {PickOption} option
 * @param {number} index
 * @param {boolean} active
 */
function nameRow(app, state, option, index, active) {
    const picked = state.names !== undefined && state.names.picked.includes(option.value);
    return ui.option(
        {
            key: `lists-name-${index}`,
            ...NAME_ROW,
            selected: picked,
            fill: active ? "surface-hover" : undefined,
            label: option.value,
            onPress: () => toggleName(app, state, index),
            onHover: (event) => {
                if (event.entered && state.names !== undefined) {
                    state.names.active = index;
                    redraw(app, state);
                }
            },
        },
        [
            ui.box({ key: `lists-name-check-${index}`, w: 14, h: 14, radius: 3, center: true, border: picked ? "accent" : "border-base", borderWidth: 1.5, fill: picked ? "accent" : undefined }, [
                picked ? ui.icon("check-small", { size: 12, color: "text-on-accent" }) : null,
            ]),
            option.label === undefined ? ui.text(option.value, { size: 13, lineHeight: 18, noWrap: true, truncate: true }) : labelPill(option.label),
        ]
    );
}

/** @param {GhPanel.App} app @param {string} key @param {string} text @param {boolean} selected @param {() => void} onPress */
function choice(app, key, text, selected, onPress) {
    return ui.box(
        {
            key,
            role: "button",
            label: text,
            selected,
            px: 10,
            h: 24,
            radius: 5,
            center: true,
            fill: selected ? "bg-base" : undefined,
            shadow: selected ? "raised" : undefined,
            hover: selected ? undefined : "surface-hover",
            onPress,
        },
        [ui.text(text, { size: 12, lineHeight: 16, color: selected ? "text-base" : "text-muted", noWrap: true })]
    );
}

/** @param {any[]} children */
function footer(children) {
    return ui.row({ w: "full", gap: 8, align: "center", justify: "end", pt: 4 }, children);
}

module.exports = { register, openPicker, openClose, openComment, openNames, filterOptions };
