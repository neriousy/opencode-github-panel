// Palette and slash commands of the skeleton: toggle the panel (/git), open an issue or pull
// request from a number or URL, open the repository on GitHub, and toggle the header chip.

const format = require("../format.js");

module.exports = { register };

/** @param {GhPanel.App} app */
function register(app) {
    const { ctx, t, nav, prefs } = app;

    ctx.AddCommand({
        id: "open",
        title: t("command.open"),
        group: t("command.group"),
        keywords: "git github graph branches pull request commit",
        bind: "mod+shift+g",
        slash: { name: "git", arguments: true },
        requiresSession: true,
        run(input) {
            const text = input === undefined ? "" : input.trim();
            if (text !== "") {
                // `/git #123` opens it; `/git` alone toggles the panel.
                task.spawn(() => openItem(app, text));
                return;
            }
            nav.toggleMain();
        },
    });

    ctx.AddCommand({
        id: "open-item",
        title: t("command.openItem"),
        group: t("command.group"),
        keywords: "github issue pull request pr open number url",
        requiresSession: true,
        run() {
            task.spawn(() => openItem(app, undefined));
            return null;
        },
    });

    ctx.AddCommand({
        id: "open-repo",
        title: t("command.openRepo"),
        group: t("command.group"),
        keywords: "github repository browser open remote",
        requiresSession: true,
        async run() {
            const System = ctx.GetService("System");
            const overview = await repoOverview(app);
            const remote = overview === null ? null : overview.remote;
            if (remote === null) {
                ctx.GetService("Toast").Error(t("toast.noRepo"));
                return;
            }
            System.OpenExternal(remote.web);
        },
    });

    ctx.AddCommand({
        id: "header-chip",
        title: t("command.headerChip"),
        group: t("command.group"),
        keywords: "branch chip header show hide session",
        run() {
            prefs.update((draft) => {
                draft.headerChip = !draft.headerChip;
            });
        },
    });
}

/**
 * @param {GhPanel.App} app
 * @param {string | undefined} initial
 */
async function openItem(app, initial) {
    const Dialog = app.ctx.GetService("Dialog");
    const Toast = app.ctx.GetService("Toast");
    const input =
        initial === undefined
            ? await Dialog.PromptAsync({
                  title: app.t("command.openItem"),
                  body: app.t("dialog.openItem"),
                  placeholder: app.t("dialog.openItemPlaceholder"),
                  confirmLabel: app.t("dialog.open"),
              })
            : initial;
    if (input === null || input === undefined) {
        return;
    }
    const text = input.trim();
    const direct = parse(text, undefined);
    if (direct !== undefined) {
        app.nav.openItem(direct);
        return;
    }
    // A bare number needs this repository, which costs a read only for that form.
    const bare = /^#?\d+$/.test(text);
    const repo = bare ? await repoName(app) : undefined;
    const parsed = repo === undefined ? undefined : parse(text, repo);
    if (parsed === undefined) {
        Toast.Error(app.t(bare ? "toast.noRepo" : "toast.invalidItem"));
        return;
    }
    app.nav.openItem(parsed);
}

/**
 * Reads what the user typed: a GitHub issue or pull request URL, `owner/repo#123`, `#123` or
 * `123` (the last two in this repository).
 * @param {string} text
 * @param {string | undefined} repo
 * @returns {{ repo: string, number: number } | undefined}
 */
function parse(text, repo) {
    const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)\/(?:issues|pull)\/(\d+)(?:[?#/].*)?$/i.exec(text);
    if (url !== null) {
        return { repo: `${url[1]}/${url[2]}`, number: Number(url[3]) };
    }
    const named = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(text);
    if (named !== null) {
        return { repo: named[1], number: Number(named[2]) };
    }
    const bare = /^#?(\d+)$/.exec(text);
    if (bare !== null && repo !== undefined) {
        return { repo, number: Number(bare[1]) };
    }
    return undefined;
}

/** @param {GhPanel.App} app @returns {Promise<GhPanel.Overview | null>} */
async function repoOverview(app) {
    const current = app.repo.overview();
    if (current !== undefined) {
        return current;
    }
    try {
        return await app.repo.overviewNow();
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
        return null;
    }
}

/** @param {GhPanel.App} app @returns {Promise<string | undefined>} */
async function repoName(app) {
    const overview = await repoOverview(app);
    if (overview === null || overview.remote === null) {
        return undefined;
    }
    return `${overview.remote.owner}/${overview.remote.repo}`;
}