// Quoting a file, thread or pull request into the routed session's composer, as "Add to chat" does.

/**
 * Quotes `context` into the composer; with `prompt`, fills an empty composer with it too.
 * @param {GhPanel.App} app
 * @param {{ label: string, subject: string, text: string }} context
 * @param {string} [prompt]
 * @returns {boolean} whether the composer took it
 */
function quote(app, context, prompt) {
    const Composer = app.ctx.GetService("Composer");
    const Toast = app.ctx.GetService("Toast");
    if (!Composer.Quotable()) {
        Toast.Error(app.t("pr.noComposer"));
        return false;
    }
    Composer.AttachQuote({ text: context.text, label: context.label, source: context.subject });
    if (prompt !== undefined && prompt !== "" && Composer.Text().trim() === "") {
        Composer.SetText(prompt);
    }
    Composer.Focus();
    Toast.Success(app.t("pr.attached", { label: context.label }));
    return true;
}

module.exports = { quote };
