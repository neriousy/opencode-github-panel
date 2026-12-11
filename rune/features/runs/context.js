// What a job hands the agent: its steps and the part of the log around the first error, as the
// Electron panel's jobContext does (src/context.ts), and how it reaches the composer or a new
// session.

const LIMIT = 24_000;
const LINE = 500;

/**
 * A failed (or any) job: its steps and the part of the log around the first error.
 * @typedef {{ label: string, subject: string, text: string }} JobContext
 * @param {string} repo
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job} job
 * @param {string} log
 * @returns {JobContext}
 */
function jobContext(repo, details, job, log) {
    const lines = log.split("\n");
    const first = lines.findIndex((line) => line.startsWith("##[error]"));
    const start = first === -1 ? Math.max(0, lines.length - 150) : Math.max(0, first - 100);
    const steps = job.steps.map((step) => `- ${step.conclusion || step.status}: ${step.name}`);
    return {
        label: job.name,
        subject: `the GitHub Actions job "${job.name}" of workflow "${details.run.workflow}" in ${repo} (${details.run.url})`,
        text: clip(
            [
                `# ${details.run.workflow} / ${job.name}: ${job.conclusion || job.status}`,
                "",
                `- Run: ${details.run.title} (${details.run.url})`,
                `- Branch: ${details.run.branch} at ${details.run.sha.slice(0, 7)}, triggered by ${details.run.event}`,
                "",
                "## Steps",
                ...steps,
                "",
                `## Log${start > 0 ? ` (from line ${start + 1})` : ""}`,
                "",
                ...lines.slice(start, start + 200).map((line) => (line.length > LINE ? `${line.slice(0, LINE)}…` : line)),
            ].join("\n")
        ),
    };
}

/**
 * A prompt with what it is about quoted after it, as a new session's first message.
 * @param {string} prompt
 * @param {JobContext} context
 */
function withContext(prompt, context) {
    return `${prompt}\n\n<context source="${context.subject.replaceAll('"', "'")}">\n${context.text}\n</context>`;
}

/** A session title on one line of at most 80 characters. @param {string} text */
function sessionTitle(text) {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/**
 * Quotes the job into the routed session's next prompt; with a prompt, fills an empty composer
 * with it too. Shows the same toasts as the Electron panel's attach.
 * @param {GhPanel.App} app
 * @param {JobContext} context
 * @param {string} [prompt]
 */
function attach(app, context, prompt) {
    const Composer = app.ctx.GetService("Composer");
    const Toast = app.ctx.GetService("Toast");
    if (!Composer.Quotable()) {
        Toast.Error(app.t("runs.noComposer"));
        return false;
    }
    Composer.AttachQuote({ text: context.text, label: context.label, source: context.subject, focus: true });
    if (prompt !== undefined && Composer.Text().trim() === "") {
        Composer.SetText(prompt);
    }
    Composer.Focus();
    Toast.Success(app.t("runs.attached", { label: context.label }));
    return true;
}

/** Text cut to a size, saying how much was left out. @param {string} text @param {number} [limit] */
function clip(text, limit = LIMIT) {
    return text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} more characters omitted)` : text;
}

module.exports = { jobContext, withContext, sessionTitle, attach };
