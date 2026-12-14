// A commit row's lanes, drawn with boxes: Rune has no canvas or SVG node, so a vertical lane is
// a 2-point line, a dot is a rounded box, and a lane that bends between columns is a short
// staircase of line segments following the cubic the Electron panel drew.

const ui = require("@opencode/ui");

/** @typedef {{ col: number, color: number, edges: { kind: "pass" | "in" | "out", from: number, to: number, color: number }[], below: { lane: number, color: number }[], width: number }} GraphRow */

const LANE = 14;
const ROW = 28;
const PAD = 6;
const MAX_LANES = 12;
const LINE = 2;
// Electron's eight lane colors, by the identity tokens the app already has.
/** @type {Color[]} */
const COLORS = ["avatar-blue", "avatar-purple", "avatar-pink", "avatar-orange", "avatar-green", "avatar-cyan", "avatar-yellow", "avatar-red"];

/**
 * @param {number} color
 * @returns {Color}
 */
function laneColor(color) {
    return COLORS[((color % COLORS.length) + COLORS.length) % COLORS.length];
}

/** The width of a graph column showing `lanes` lanes. @param {number} lanes */
function width(lanes) {
    return lanes * LANE + PAD * 2;
}

/**
 * The graph column of one commit row, with its node.
 * @param {GraphRow} row
 * @param {number} lanes
 * @param {"commit" | "merge" | "head" | "worktree"} kind
 * @param {string} key
 * @returns {any}
 */
function cell(row, lanes, kind, key) {
    const children = edges(row, lanes, key);
    if (row.col < Math.min(lanes, MAX_LANES)) {
        const x = center(row.col);
        const color = laneColor(row.color);
        if (kind === "worktree") {
            children.push(halo(x, 11, key));
            children.push(ui.box({ key: `${key}-ring`, w: 9, h: 9, radius: 999, border: color, borderWidth: 1.5, pin: pin(x, ROW / 2, 9, 9) }));
        } else if (kind === "head") {
            children.push(halo(x, 13, key));
            children.push(ui.box({ key: `${key}-ring`, w: 11, h: 11, radius: 999, border: color, borderWidth: 2, pin: pin(x, ROW / 2, 11, 11) }));
            children.push(ui.box({ key: `${key}-dot`, w: 5, h: 5, radius: 999, fill: color, pin: pin(x, ROW / 2, 5, 5) }));
        } else if (kind === "merge") {
            children.push(halo(x, 9, key));
            children.push(ui.box({ key: `${key}-dot`, w: 6, h: 6, radius: 999, fill: color, pin: pin(x, ROW / 2, 6, 6) }));
        } else {
            children.push(halo(x, 12, key));
            children.push(ui.box({ key: `${key}-dot`, w: 9, h: 9, radius: 999, fill: color, pin: pin(x, ROW / 2, 9, 9) }));
        }
    }
    return ui.box({ key, w: width(lanes), h: ROW, shrink: false, minW: width(lanes), clip: true }, children);
}

/**
 * Lanes that continue through an expanded commit's details, in a column beside them.
 * @param {GraphRow} row
 * @param {number} lanes
 * @param {string} key
 * @returns {any}
 */
function below(row, lanes, key) {
    const children = [];
    const limit = Math.min(lanes, MAX_LANES);
    for (const item of row.below) {
        if (item.lane >= limit) {
            continue;
        }
        children.push(
            ui.box({
                key: `${key}-${item.lane}`,
                w: LINE,
                h: "full",
                fill: laneColor(item.color),
                pin: { left: Math.round(center(item.lane) - LINE / 2), top: 0 },
            })
        );
    }
    return ui.box({ key, w: width(lanes), h: "full", shrink: false, minW: width(lanes), clip: true }, children);
}

/**
 * The line segments of a row's edges.
 * @param {GraphRow} row
 * @param {number} lanes
 * @param {string} key
 * @returns {any[]}
 */
function edges(row, lanes, key) {
    const children = [];
    const limit = Math.min(lanes, MAX_LANES);
    let index = 0;
    for (const edge of row.edges) {
        if (edge.from >= limit && edge.to >= limit) {
            continue;
        }
        // A lane past the drawn width continues to the column's right edge, where the cell clips it.
        const x1 = edge.from >= limit ? width(limit) - 1 : center(edge.from);
        const x2 = edge.to >= limit ? width(limit) - 1 : center(edge.to);
        const [top, bottom] = edge.kind === "pass" ? [0, ROW] : edge.kind === "in" ? [0, ROW / 2] : [ROW / 2, ROW];
        const color = laneColor(edge.color);
        if (x1 === x2) {
            children.push(segment(`${key}-line-${index++}`, x1, top, bottom - top, color));
            continue;
        }
        // Enough segments to read as the cubic curve at the row's short height.
        const count = Math.max(4, Math.round((bottom - top) / 3));
        for (let step = 0; step < count; step++) {
            const t = (step + 0.5) / count;
            const x = x1 + (x2 - x1) * t * t * (3 - 2 * t);
            const y = top + (bottom - top) * t;
            const height = (bottom - top) / count + 1;
            children.push(segment(`${key}-line-${index++}`, x, y - height / 2, height, color));
        }
    }
    return children;
}

/**
 * @param {string} key
 * @param {number} x
 * @param {number} top
 * @param {number} height
 * @param {Color} color
 */
function segment(key, x, top, height, color) {
    return ui.box({
        key,
        w: LINE,
        h: Math.max(2, Math.round(height)),
        fill: color,
        pin: { left: Math.round(x - LINE / 2), top: Math.round(top) },
    });
}

/**
 * @param {number} x
 * @param {number} size
 * @param {string} key
 */
function halo(x, size, key) {
    return ui.box({ key: `${key}-halo`, w: size, h: size, radius: 999, fill: "bg-base", pin: pin(x, ROW / 2, size, size) });
}

/**
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @returns {UiPin}
 */
function pin(x, y, w, h) {
    return { left: Math.round(x - w / 2), top: Math.round(y - h / 2) };
}

/** The x of a lane's centerline. @param {number} lane */
function center(lane) {
    return lane * LANE + LANE / 2 + PAD;
}

module.exports = { MAX_LANES, width, laneColor, cell, below };
