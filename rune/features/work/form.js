// The small pieces every work dialog is built from: a labeled field, a group of choices, a
// hint line and the footer with its buttons. Rune's segmented control only takes icons, so a
// choice is a group of radio rows where Electron used a text segmented control.

const ui = require("@opencode/ui");

const LABEL = Object.freeze({ size: 12, weight: "medium", lineHeight: 16, color: "text-weak" });
const HINT = Object.freeze({ size: 12, lineHeight: 18, color: "text-weaker", wrap: true });

/** @param {string} text */
function label(text) {
    return ui.text(text, LABEL);
}

/**
 * A label above a control, with an optional hint under it.
 * @param {string} text @param {UiNode} control @param {string} [hint]
 */
function field(text, control, hint) {
    const children = [label(text), control];
    if (hint !== undefined) children.push(ui.text(hint, HINT));
    return ui.col({ w: "full", gap: 6 }, children);
}

/**
 * A labeled group of radio rows; picking one calls `onChange` with its value. An optional note
 * explains the choice under its rows, where Electron put a hint.
 * @template {string} T
 * @param {string} text @param {T} value @param {{ value: T, label: string }[]} options @param {(value: T) => void} onChange @param {string} [note]
 */
function choice(text, value, options, onChange, note) {
    const rows = options.map((option) =>
        ui.radio({
            key: `choice-${option.value}`,
            text: option.label,
            lineHeight: 18,
            checked: value === option.value,
            onChange: () => onChange(option.value),
        })
    );
    const children = [label(text), ui.col({ w: "full", gap: 2 }, rows)];
    if (note !== undefined) children.push(ui.text(note, HINT));
    return ui.col({ w: "full", gap: 6 }, children);
}

/** A muted line under a field. @param {string} text */
function hint(text) {
    return ui.text(text, HINT);
}

/** The dialog's footer: buttons at its end. @param {UiNode[]} children */
function footer(children) {
    return ui.row({ key: "work-footer", w: "full", px: 16, py: 12, gap: 8, justify: "end", align: "center" }, children);
}

/** The dialog's body: padded, and scrolling when the frame cannot grow. @param {UiNode[]} children */
function body(children) {
    return ui.col({ key: "work-body", w: "full", px: 16, pt: 8, pb: 4, gap: 16, shrink: true, minH: 0, scrollY: true }, children);
}

/** A form body in a fixed-size dialog (large): it takes the room the footer leaves. @param {UiNode[]} children */
function fill(children) {
    return ui.col({ key: "work-body", w: "full", grow: 1, shrink: true, minH: 0, px: 16, pt: 8, pb: 4, gap: 16, scrollY: true }, children);
}

/** A read-only value on a quiet surface, such as a search query. @param {string} text */
function value(text) {
    return ui.row({ key: "work-value", w: "full", px: 8, py: 6, radius: 6, fill: "surface-2", align: "center" }, [
        ui.text(text, { size: 12, lineHeight: 18, mono: true, wrap: true, selectable: true, color: "text-chrome", grow: 1, minW: 0 }),
    ]);
}

module.exports = { label, field, choice, hint, footer, body, fill, value, LABEL, HINT };
