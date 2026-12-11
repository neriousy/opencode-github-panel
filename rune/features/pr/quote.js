// Quoting a file, thread or pull request into the routed session's composer, as "Add to chat" does.

/**
 * Quotes `context` into the composer; with `prompt`, fills an empty composer with it too.
 * @param {GhPanel.App} app
 * @param {{ label: string, subject: string, text: string }} context
 * @param {string} [prompt]
 * @returns {boolean} whether the composer took it
 */
function quote(app, context, prompt) {
    return require("../work.js").attach(app, context, prompt);
}

module.exports = { quote };
