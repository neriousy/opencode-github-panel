// A commit message's lines, kept line by line: a text node collapses newlines, and the blank line
// between a subject and a trailer (Co-authored-by, say) is part of how the message reads.

const ui = require("@opencode/ui");

/**
 * A column of a message's lines, as muted 12-point text.
 * @param {string} text
 * @param {string} key
 * @param {number} [count] how many leading lines to show
 * @returns {any}
 */
function block(text, key, count) {
    const lines = text.split("\n");
    const shown = count === undefined ? lines : lines.slice(0, count);
    return ui.col(
        { key, w: "full", gap: 0 },
        shown.map((line, index) =>
            line === ""
                ? ui.box({ key: `${key}-${index}`, w: "full", h: 9 })
                : ui.text(line, {
                      key: `${key}-${index}`,
                      size: 12,
                      lineHeight: 18,
                      wrap: true,
                      color: "text-muted",
                      selectable: true,
                  })
        )
    );
}

module.exports = { block };
