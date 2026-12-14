// Start working on an issue, creating a pull request or an issue, and triage with the agent: the
// dialogs and the palette commands of the GitHub workflows (src/actions.tsx createPr/createIssue/
// startIssue, src/triage.tsx openTriage). Agent sessions themselves live in ./work/session.js.

const issueDialog = require("./work/issue.js");
const git = require("./work/git.js");
const prDialog = require("./work/pr.js");
const session = require("./work/session.js");
const startDialog = require("./work/start.js");
const triageDialog = require("./work/triage.js");

/** @param {GhPanel.App} app */
function register(app) {
    const { ctx, t } = app;
    prDialog.register(app);
    issueDialog.register(app);
    startDialog.register(app);
    triageDialog.register(app);

    ctx.AddCommand({
        id: "work.create-pr",
        title: t("work.command.createPr"),
        group: t("command.group"),
        keywords: "github pull request pr create",
        requiresSession: true,
        async run() {
            await prDialog.open();
        },
    });

    ctx.AddCommand({
        id: "work.open-pr",
        title: t("work.command.openPr"),
        group: t("command.group"),
        keywords: "github pull request pr open browser current branch",
        requiresSession: true,
        async run() {
            await openPullRequest(app);
        },
    });

    ctx.AddCommand({
        id: "work.new-issue",
        title: t("work.command.newIssue"),
        group: t("command.group"),
        keywords: "github issue create new",
        requiresSession: true,
        async run() {
            newIssue(app);
        },
    });
}

/**
 * Opens the Start working dialog for an issue.
 * @param {GhPanel.App} app @param {GhPanel.Item | { repo?: string, number: number, title: string }} issue
 */
async function startWork(app, issue) {
    return startDialog.open(app, issue);
}

/** Opens the Create pull request dialog for the current branch. @param {GhPanel.App} app */
async function createPullRequest(app) {
    return prDialog.open(app);
}

/** Opens the New issue dialog. @param {GhPanel.App} app */
function newIssue(app) {
    issueDialog.open();
}

/**
 * Starts a new agent session in the routed session's folder with a first prompt, opened in a
 * background tab.
 * @param {GhPanel.App} app @param {{ title: string, prompt: string, directory?: string }} spec
 */
async function startSession(app, spec) {
    return session.startSession(app, spec);
}

/** Quotes text into the composer of the routed session. @param {GhPanel.App} app @param {string} text @param {{ label?: string, source?: string }} [options] */
function addToChat(app, text, options) {
    session.addToChat(app, text, options);
}

/**
 * Quotes a context into the composer, with Electron's label and source; options override them for
 * a caller that only has text.
 * @param {GhPanel.App} app
 * @param {{ text: string, label?: string, subject?: string }} context
 * @param {string} [prompt]
 * @param {{ label?: string, source?: string }} [options]
 */
function attach(app, context, prompt, options) {
    return session.attach(app, context, prompt, options);
}

/**
 * Opens the triage dialog for a search or for picked items.
 * @param {GhPanel.App} app @param {{ kind: "pr" | "issue", repo: string, query: string | null, numbers: number[], total: number }} input
 */
async function openTriage(app, input) {
    triageDialog.open(app, input);
}

/**
 * Opens the pull request whose head is the current branch, or offers to create one.
 * @param {GhPanel.App} app
 */
async function openPullRequest(app) {
    const { ctx, t } = app;
    const Toast = ctx.GetService("Toast");
    const sessionOf = ctx.GetService("Sessions").Routed();
    if (!sessionOf) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    const cwd = sessionOf.directory;
    const [overview, pulls] = await Promise.all([
        app.repo.overviewNow().catch(() => null),
        app.rpc.call("pulls", { cwd, fresh: false }, { rank: 1 }).catch(() => undefined),
    ]);
    const routed = ctx.GetService("Sessions").Routed();
    if (routed === null || routed === undefined || routed.serverId !== sessionOf.serverId) {
        return;
    }
    const pr = app.repo.pullFor(pulls, overview === null ? null : overview.branch, overview === null ? null : overview.head, overview === null ? null : overview.defaultBranch);
    if (pr !== undefined) {
        ctx.GetService("System").OpenExternal(pr.url);
        return;
    }
    if (overview === null || overview.branch === null) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    Toast.Show({
        title: t("work.toast.noPr", { branch: overview.branch }),
        actions: [{ label: t("work.action.createPr"), run: () => task.spawn(() => prDialog.open()) }],
    });
}

module.exports = { register, startWork, createPullRequest, newIssue, startSession, addToChat, attach, openTriage };
