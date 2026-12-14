// Small capsules for the pull request's facts: draft source, comment counts, thread state.

const ui = require("@opencode/ui");

/**
 * @param {{ key?: string, text: string, icon?: string, tone?: "success" | "warning" | "danger", help?: string }} spec
 * @returns {UiNode}
 */
function chip(spec) {
    const color = spec.tone === "success" ? "status-success" : spec.tone === "warning" ? "status-warning" : spec.tone === "danger" ? "status-danger" : "text-weak";
    const children = [];
    if (spec.icon !== undefined) {
        children.push(ui.icon(spec.icon, { size: 11, color }));
    }
    children.push(ui.text(spec.text, { size: 11, lineHeight: 16, color, noWrap: true }));
    return ui.row({
        key: spec.key === undefined ? "pr-chip" : spec.key,
        gap: 4,
        align: "center",
        px: 6,
        py: 1,
        radius: 999,
        fill: "surface-2",
        ...(spec.help === undefined ? {} : { help: spec.help }),
    }, children);
}

module.exports = { chip };
