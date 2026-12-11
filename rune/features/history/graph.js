// Lanes of a commit graph, ported from src/graph.ts: every commit in topological order gets a
// lane, and the edges that connect it to the children above it (in), the parents below (out), or
// that pass through the row. Pure data; the view draws it.

/**
 * @typedef {{ hash: string, parents: string[] }} GraphNode
 * @typedef {{ kind: "pass" | "in" | "out", from: number, to: number, color: number }} GraphEdge
 * @typedef {{ lane: number, color: number }} GraphLane
 * @typedef {{ col: number, color: number, edges: GraphEdge[], below: GraphLane[], width: number }} GraphRow
 */

/**
 * @param {GraphNode[]} nodes
 * @returns {GraphRow[]}
 */
function layout(nodes) {
    /** @type {(string | null)[]} */
    const lanes = [];
    /** @type {number[]} */
    const colors = [];
    const counter = { next: 0 };

    return nodes.map((node) => {
        const before = lanes.slice();
        const beforeColors = colors.slice();
        const found = lanes.indexOf(node.hash);
        const col = found === -1 ? free(lanes) : found;
        if (found === -1) {
            lanes[col] = node.hash;
            colors[col] = counter.next++;
        }
        const color = colors[col] === undefined ? 0 : colors[col];
        /** @type {GraphEdge[]} */
        const edges = [];

        before.forEach((hash, lane) => {
            if (hash === node.hash) {
                edges.push({ kind: "in", from: lane, to: col, color: laneColor(beforeColors, lane) });
            }
        });
        lanes.forEach((hash, lane) => {
            if (hash === node.hash) {
                lanes[lane] = null;
            }
        });

        node.parents.forEach((parent, index) => {
            const existing = lanes.indexOf(parent);
            // The first parent keeps this lane; a lane further right that waits for the same commit
            // bends into it, so the main line stays straight instead of drifting right after every
            // merge of a branch cut from an older commit.
            if (index === 0 && existing > col && lanes[col] === null) {
                edges.push({ kind: "pass", from: existing, to: col, color: laneColor(colors, existing) });
                edges.push({ kind: "out", from: col, to: col, color });
                lanes[existing] = null;
                lanes[col] = parent;
                return;
            }
            if (existing !== -1) {
                edges.push({ kind: "out", from: col, to: existing, color: index === 0 ? color : laneColor(colors, existing) });
                return;
            }
            const lane = index === 0 && lanes[col] === null ? col : free(lanes);
            lanes[lane] = parent;
            colors[lane] = index === 0 ? color : counter.next++;
            edges.push({ kind: "out", from: col, to: lane, color: laneColor(colors, lane) });
        });

        before.forEach((hash, lane) => {
            if (hash !== null && hash !== node.hash && lanes[lane] === hash) {
                edges.push({ kind: "pass", from: lane, to: lane, color: laneColor(beforeColors, lane) });
            }
        });

        while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
            lanes.pop();
            colors.pop();
        }

        return {
            col,
            color,
            edges,
            below: lanes.flatMap((hash, lane) => (hash === null ? [] : [{ lane, color: laneColor(colors, lane) }])),
            width: Math.max(before.length, lanes.length, col + 1),
        };
    });
}

/**
 * @param {(string | null)[]} lanes
 * @returns {number}
 */
function free(lanes) {
    const index = lanes.indexOf(null);
    if (index !== -1) {
        return index;
    }
    lanes.push(null);
    return lanes.length - 1;
}

/**
 * @param {number[]} colors
 * @param {number} lane
 * @returns {number}
 */
function laneColor(colors, lane) {
    return colors[lane] === undefined ? 0 : colors[lane];
}

module.exports = { layout };
