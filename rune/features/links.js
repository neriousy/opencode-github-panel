// GitHub links in the session timeline and the repository commands with no view of their own.
// A github.com issue, pull request, commit or Actions run link opens its tab in this panel
// (src/refs.tsx); a message menu reaches the references it names, including bare `#123` text the
// host's Markdown does not link. Rune exposes no text selection or hover events for its own
// timeline, so the mention highlight, hover card and per-click modifier check have no equivalent.

const widgets = require("../widgets.js");
const parse = require("./links/parse.js");

module.exports = { register };

/** @param {GhPanel.App} app */
function register(app) {
    links(app);
    menus(app);
    commands(app);
}

/** @param {GhPanel.App} app */
function links(app) {
    app.ctx.AddLinkHandler({
        id: "github",
        priority: 10,
        match(link) {
            return parse.parseGitHubLink(link.href) !== undefined;
        },
        open(link) {
            const target = parse.parseGitHubLink(link.href);
            if (target !== undefined) {
                openTarget(app, target);
            }
        },
    });
}

/**
 * Opens a GitHub link in the panel: an issue or pull request tab, a run tab or a commit tab.
 * @param {GhPanel.App} app
 * @param {import("./links/parse.js").GitHubLink} target
 */
function openTarget(app, target) {
    if (target.kind === "item") {
        app.nav.openItem({ repo: target.repo, number: target.number, kind: target.type, section: target.files ? "files" : undefined });
        return;
    }
    if (target.kind === "run") {
        app.nav.openRun({ repo: target.repo, id: target.id, job: target.job });
        return;
    }
    app.nav.openCommit({ repo: target.repo, sha: target.sha });
}

/** @param {GhPanel.App} app */
function menus(app) {
    app.ctx.AddMenuItem({
        menu: "session.message",
        id: "open-link",
        title: app.t("links.menu.open"),
        icon: "info",
        order: 61,
        when(messageId, context) {
            return messageLinks(app, context).length === 1;
        },
        run(messageId, context) {
            const links = messageLinks(app, context);
            if (links.length === 1) {
                openTarget(app, links[0]);
            }
        },
    });

    app.ctx.AddMenuItem({
        menu: "session.message",
        id: "copy-links",
        title: app.t("links.menu.copy"),
        icon: "outline-copy",
        order: 62,
        when(messageId, context) {
            return messageLinks(app, context).length > 0;
        },
        run(messageId, context) {
            const links = messageLinks(app, context);
            if (links.length === 0) {
                return;
            }
            app.ctx.GetService("System").CopyText(links.map(parse.referenceOf).join("\n"));
            app.ctx.GetService("Toast").Success(app.t("links.toast.copied"));
        },
    });
}

/**
 * The GitHub links a message names. A bare `#123` resolves against the message session's
 * repository, which only the routed session's overview answers for.
 * @param {GhPanel.App} app
 * @param {MessageMenuContext | undefined} context
 * @returns {import("./links/parse.js").GitHubLink[]}
 */
function messageLinks(app, context) {
    if (context === undefined) {
        return [];
    }
    const repo = context.sessionId === app.repo.sessionId() ? app.repo.slug() : undefined;
    return parse.references(context.text, repo);
}

/** @param {GhPanel.App} app */
function commands(app) {
    gitCommand(app, {
        id: "cmd.fetch",
        title: "links.command.fetch",
        keywords: "git fetch remote",
        method: "fetch",
        input: {},
        done: "links.toast.fetched",
    });
    gitCommand(app, {
        id: "cmd.pull",
        title: "links.command.pull",
        keywords: "git pull",
        method: "pull",
        input: {},
        done: "links.toast.pulled",
    });
    gitCommand(app, {
        id: "cmd.push",
        title: "links.command.push",
        keywords: "git push publish",
        method: "push",
        input: { force: false },
        done: "links.toast.pushed",
    });
    app.ctx.AddCommand({
        id: "cmd.commit",
        title: app.t("links.command.commit"),
        group: app.t("command.group"),
        keywords: "git commit message stage",
        requiresSession: true,
        async run() {
            await commit(app);
        },
    });
}

/**
 * A palette command that runs one git write and reports it.
 * @param {GhPanel.App} app
 * @param {{ id: string, title: string, keywords: string, method: string, input: Record<string, any>, done: string }} spec
 */
function gitCommand(app, spec) {
    app.ctx.AddCommand({
        id: spec.id,
        title: app.t(spec.title),
        group: app.t("command.group"),
        keywords: spec.keywords,
        requiresSession: true,
        async run() {
            const cwd = app.repo.directory();
            if (cwd === "") {
                app.ctx.GetService("Toast").Error(app.t("links.toast.noRepo"));
                return;
            }
            await widgets.attempt(app, () => app.rpc.call(spec.method, { cwd, ...spec.input }, { rank: 0 }), app.t(spec.done));
        },
    });
}

/**
 * Asks for a message and commits with it, everything when nothing is staged, as src/window.tsx did.
 * @param {GhPanel.App} app
 */
async function commit(app) {
    const Dialog = app.ctx.GetService("Dialog");
    const Toast = app.ctx.GetService("Toast");
    const message = await Dialog.PromptAsync({
        title: app.t("links.dialog.commit"),
        placeholder: app.t("links.dialog.message"),
        confirmLabel: app.t("links.dialog.confirm"),
    });
    if (message === null || message === undefined || message.trim() === "") {
        return;
    }
    // Without the status, "nothing staged" cannot be told apart from "unknown", which would commit every change.
    /** @type {GhPanel.Overview | null | undefined} */
    let overview;
    const loaded = await widgets.attempt(app, async () => {
        overview = await app.repo.overviewNow();
    });
    if (!loaded || overview === undefined) {
        return;
    }
    if (overview === null) {
        Toast.Error(app.t("links.toast.noRepo"));
        return;
    }
    const staged = overview.files.some((file) => !file.untracked && !file.conflicted && file.index !== ".");
    await widgets.attempt(
        app,
        () => app.rpc.call("commit", { cwd: overview.root, message: message.trim(), amend: false, all: !staged }, { rank: 0 }),
        app.t("links.toast.committed")
    );
}
