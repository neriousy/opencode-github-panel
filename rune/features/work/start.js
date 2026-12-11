// Start working on an issue: a branch named after it, in a worktree of its own or this checkout,
// then the agent with the issue as context, in a new session or this chat (src/actions.tsx
// StartWork and startIssue/beginWork/startInWorktree/startWork).

const ui = require("@opencode/ui");
const format = require("../../format.js");
const git = require("./git.js");
const form = require("./form.js");
const sessions = require("./session.js");

/** @type {GhPanel.App | null} */
let app = null;
/** @type {GhPanel.FireSignal | null} */
let changed = null;
/** @type {Editor | null} */
let branchEditor = null;
/** @type {Set<string>} */
const starting = new Set();

/**
 * @typedef {{ label: string, subject: string, text: string }} Context
 * @typedef {{ issue: { number: number, title: string, repo: string }, cwd: string, overview: GhPanel.Overview, locals: GhPanel.Branch[], project: { id: string, canonical: string } | undefined, name: string }} StartData
 * @typedef {{ place: "worktree" | "here", base: "default" | "current", changes: "carry" | "stash", agent: "session" | "chat" | "none", busy: boolean }} StartChoices
 * @typedef {{ data: StartData, choices: StartChoices }} StartState
 * @typedef {{ name: string, base: "default" | "current", where: "worktree" | "here", stash: boolean, agent: "session" | "chat" | "none" }} StartInput
 */

/** @type {StartState | null} */
let state = null;

/** @param {GhPanel.App} host */
function register(host) {
    app = host;
    changed = host.ctx.CreateSignal();
    branchEditor = host.ctx.CreateEditor();
    host.ctx.AddDialog({
        id: "start-work",
        title: host.t("work.start.submit"),
        size: "tall",
        render: (view) => view.Memo("work-start", version(), () => draw()),
        onDismiss: () => {
            state = null;
        },
    });
}

function version() {
    return `${changed === null ? 0 : changed.Version()}:${branchEditor === null ? 0 : branchEditor.Version()}:${app === null ? 0 : app.ctx.GetService("I18n").Locale().id}`;
}

/**
 * Opens the Start working dialog for an issue.
 * @param {GhPanel.App} host @param {GhPanel.Item | { repo?: string, number: number, title: string }} issue
 */
async function open(host, issue) {
    if (app === null || branchEditor === null) return;
    const { ctx, t } = host;
    const Toast = ctx.GetService("Toast");
    const session = ctx.GetService("Sessions").Routed();
    if (!session) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    const cwd = host.repo.cwd() === "" ? session.directory : host.repo.cwd();
    let overview;
    try {
        overview = await host.repo.overviewNow();
    } catch (error) {
        Toast.Error(t("toast.error"), format.message(error));
        return;
    }
    if (overview === null) return;
    const local = git.repoOf(overview);
    const repo = issue.repo ?? local;
    // A branch is made in this checkout, so work on an issue of another repository would land
    // in the wrong one; open that repository's session instead.
    if (repo === undefined || (issue.repo !== undefined && (local === undefined || local.toLowerCase() !== issue.repo.toLowerCase()))) {
        Toast.Error(t(issue.repo === undefined ? "work.toast.noRepo" : "work.toast.otherRepo"));
        return;
    }
    const [branches, project] = await Promise.all([
        host.rpc.call("branches", { cwd }, { rank: 1 }).catch(() => []),
        projectOf(cwd),
    ]);
    // Reading the repository can outlast a switch to another server; a branch must not be made
    // there from this folder's data.
    const routed = ctx.GetService("Sessions").Routed();
    if (routed === null || routed === undefined || routed.serverId !== session.serverId) {
        Toast.Error(t("work.toast.noRepo"));
        return;
    }
    const locals = branches.filter((branch) => !branch.remote);
    const existing = [overview.branch ?? "", ...locals.map((branch) => branch.name)].find(
        (name) => name !== "" && git.linkedIssue(host, repo, name) === issue.number
    );
    state = {
        data: { issue: { number: issue.number, title: issue.title, repo }, cwd, overview, locals, project, name: existing ?? git.issueBranchName(issue.number, issue.title) },
        choices: { place: project === undefined ? "here" : "worktree", base: "default", changes: "carry", agent: "session", busy: false },
    };
    branchEditor.SetText(state.data.name);
    ctx.GetService("Dialog").Open("start-work");
    changed?.Fire();
    branchEditor.Focus();
}

/** The project worktrees are made for; a server that cannot tell offers this checkout only. @param {string} cwd */
async function projectOf(cwd) {
    if (app === null) return undefined;
    const Server = app.ctx.GetService("Server");
    const session = app.ctx.GetService("Sessions").Routed();
    if (!session) return undefined;
    const path = `/api/location?location%5Bdirectory%5D=${Server.EncodeUri(cwd)}`;
    const res = await Server.RequestAsync("GET", path, undefined, { server: session.serverId }).catch(() => undefined);
    if (res === undefined || !res.ok || res.json === null || typeof res.json !== "object") return undefined;
    const info = res.json;
    if (info.project === null || typeof info.project !== "object") return undefined;
    return { id: info.project.id, canonical: info.project.canonical };
}

/** @param {StartState} s */
function nameOf(s) {
    return branchEditor === null ? "" : branchEditor.Text().trim().replace(/\s+/g, "-");
}

/** @param {StartState} s */
function isCurrent(s) {
    return nameOf(s) === s.data.overview.branch;
}

/** @param {StartState} s @returns {GhPanel.Branch | undefined} */
function localBranch(s) {
    const name = nameOf(s);
    return isCurrent(s) ? undefined : s.data.locals.find((branch) => branch.name === name);
}

/** @param {StartState} s @returns {string | undefined} */
function elsewhere(s) {
    const local = localBranch(s);
    return local === undefined ? undefined : local.worktree;
}

/** @param {StartState} s @returns {"worktree" | "here"} */
function whereOf(s) {
    if (elsewhere(s) !== undefined) return "worktree";
    if (isCurrent(s) || s.data.project === undefined) return "here";
    return s.choices.place;
}

/** @param {StartState} s @returns {"session" | "chat" | "none"} */
function agentOf(s) {
    return whereOf(s) === "worktree" && s.choices.agent === "chat" ? "session" : s.choices.agent;
}

/** @param {StartState} s @returns {string | undefined} */
function remoteBase(s) {
    const base = s.data.overview.defaultBranch;
    if (base === null) return undefined;
    const remote = s.data.overview.remote;
    return remote === null ? base : `${remote.name}/${base}`;
}

/** @param {StartState} s */
function dirtyCount(s) {
    return s.data.overview.files.length;
}

function draw() {
    if (app === null || branchEditor === null || state === null) return null;
    const { t } = app;
    const s = state;
    const local = localBranch(s);
    const other = elsewhere(s);
    const note = isCurrent(s)
        ? t("work.start.current")
        : local === undefined
          ? undefined
          : other !== undefined
            ? t("work.start.elsewhere", { name: nameOf(s), folder: git.folderOf(other) })
            : t("work.start.existing", { name: nameOf(s) });
    const children = [
        form.field(
            t("work.start.branch"),
            ui.field({ key: "start-branch", editor: branchEditor, w: "full", size: "large", dir: "ltr", onSubmit: () => task.spawn(submit) }),
            note
        ),
    ];
    if (s.data.project !== undefined && !isCurrent(s) && other === undefined) {
        children.push(
            form.choice(t("work.start.where"), s.choices.place, [
                { value: "worktree", label: t("work.start.where.worktree") },
                { value: "here", label: t("work.start.where.here") },
            ], (place) => {
                s.choices.place = place;
                changed?.Fire();
            }, s.choices.place === "worktree" ? t("work.start.where.worktreeNote") : undefined)
        );
    }
    if (!isCurrent(s) && local === undefined && remoteBase(s) !== undefined) {
        children.push(
            form.choice(t("work.start.base"), s.choices.base, [
                { value: "default", label: t("work.start.base.default", { base: remoteBase(s) }) },
                { value: "current", label: t("work.start.base.current", { branch: s.data.overview.branch ?? "HEAD" }) },
            ], (base) => {
                s.choices.base = base;
                changed?.Fire();
            })
        );
    }
    if (whereOf(s) === "here" && !isCurrent(s) && dirtyCount(s) > 0) {
        children.push(
            form.choice(t("work.start.changes", { count: dirtyCount(s) }), s.choices.changes, [
                { value: "carry", label: t("work.start.changes.carry") },
                { value: "stash", label: t("work.start.changes.stash") },
            ], (changes) => {
                s.choices.changes = changes;
                changed?.Fire();
            })
        );
    }
    if (whereOf(s) === "worktree") {
        children.push(
            form.choice(t("work.start.agent"), agentOf(s), [
                { value: "session", label: t("work.start.agent.worktree") },
                { value: "none", label: t(other === undefined ? "work.start.agent.createWorktree" : "work.start.agent.openWorktree") },
            ], (agent) => {
                s.choices.agent = agent;
                changed?.Fire();
            })
        );
    } else {
        children.push(
            form.choice(t("work.start.agent"), agentOf(s), [
                { value: "session", label: t("work.start.agent.session") },
                { value: "chat", label: t("work.start.agent.chat") },
                { value: "none", label: t("work.start.agent.none") },
            ], (agent) => {
                s.choices.agent = agent;
                changed?.Fire();
            })
        );
    }
    return ui.col({ key: "work-start", w: "full" }, [
        ui.dialogHeader({ key: "header", title: t("work.start.title", { number: String(s.data.issue.number) }), description: s.data.issue.title }),
        form.body(children),
        form.footer([
            ui.button({
                key: "start",
                text: t("work.start.submit"),
                icon: "branch-out",
                variant: "contrast",
                loading: s.choices.busy,
                disabled: nameOf(s) === "" || s.choices.busy,
                onPress: () => task.spawn(submit),
            }),
        ]),
    ]);
}

function submit() {
    if (app === null || state === null || state.choices.busy) return;
    const s = state;
    const name = nameOf(s);
    if (name === "") return;
    const where = whereOf(s);
    /** @type {StartInput} */
    const input = {
        name,
        base: remoteBase(s) === undefined ? "current" : s.choices.base,
        where,
        stash: where === "here" && !isCurrent(s) && dirtyCount(s) > 0 && s.choices.changes === "stash",
        agent: agentOf(s),
    };
    s.choices.busy = true;
    changed?.Fire();
    app.ctx.GetService("Dialog").Close();
    // The dialog closes at once; the branch, worktree and session follow in the background, shown in a toast.
    task.spawn(() => begin(s.data, input));
}

/**
 * Starts work on the issue and reports it in a toast that stays until it settles.
 * @param {StartData} data @param {StartInput} input
 */
async function begin(data, input) {
    if (app === null) return;
    const { t } = app;
    const Toast = app.ctx.GetService("Toast");
    const key = `${data.issue.repo}#${data.issue.number}`;
    if (starting.has(key)) return;
    starting.add(key);
    const toast = Toast.Show({
        variant: "loading",
        persistent: true,
        title: t("work.start.running", { number: String(data.issue.number) }),
        description: t(`work.start.running.${input.where === "worktree" ? "worktree" : "here"}${input.agent === "none" ? "" : "Agent"}`, { name: input.name }),
    });
    try {
        if (input.where === "worktree") await startInWorktree(data, input);
        else await startHere(data, input);
    } catch (error) {
        Toast.Error(t("toast.error"), format.message(error));
    }
    toast.Dismiss();
    starting.delete(key);
}

/** @param {StartData} data @param {StartInput} input */
async function startInWorktree(data, input) {
    if (app === null) return false;
    const { t } = app;
    const local = data.locals.find((branch) => branch.name === input.name);
    const directory =
        local?.worktree ??
        (data.project === undefined ? undefined : await addWorktree(data, input.name, local === undefined ? input.base : null));
    if (directory === null) return true;
    if (directory === undefined) return false;
    git.linkIssue(app, data.issue.repo, input.name, data.issue.number);
    const title = t("work.sessionTitle.issue", { number: String(data.issue.number), title: data.issue.title });
    if (input.agent === "none") {
        await sessions.launch(app, { directory, title });
        return true;
    }
    const context = await readContext(data);
    // Without the context the instruction still goes out: it tells the agent to read the issue itself.
    const instruction = t("work.start.prompt", { number: String(data.issue.number), title: data.issue.title });
    await sessions.launch(app, { directory, title, prompt: context === undefined ? instruction : sessions.withContext(instruction, context) });
    return true;
}

/**
 * A new worktree with the branch checked out: an existing branch (base null), or a new one from the
 * latest default branch or the current one. Resolves to its folder; undefined when it could not be
 * made, null when it was made but the branch was not.
 * @param {StartData} data @param {string} name @param {StartInput["base"] | null} base
 * @returns {Promise<string | null | undefined>}
 */
async function addWorktree(data, name, base) {
    if (app === null || data.project === undefined) return undefined;
    const { ctx, t } = app;
    const Toast = ctx.GetService("Toast");
    const Server = ctx.GetService("Server");
    const session = ctx.GetService("Sessions").Routed();
    if (!session) return undefined;
    const start = base === null ? name : base === "current" ? data.overview.branch ?? data.overview.head : await freshBase(data);
    const toast = Toast.Show({ variant: "loading", title: t("work.start.worktree.creating"), persistent: true });
    /** @type {{ directory?: string } | undefined} */
    let created;
    try {
        const res = await Server.RequestAsync(
            "POST",
            "/api/worktree",
            { projectID: data.project.id, from: data.project.canonical, name: name.replace(/[^\w.-]+/g, "-"), ...(start === null ? {} : { branch: start }) },
            { server: session.serverId }
        );
        if (!res.ok) throw new Error(sessions.responseError(res));
        created = res.json;
    } catch (error) {
        toast.Dismiss();
        Toast.Error(t("toast.error"), format.message(error));
        return undefined;
    }
    toast.Dismiss();
    if (created === undefined || created === null || typeof created.directory !== "string") return undefined;
    const directory = created.directory;
    try {
        if (base === null) await app.rpc.call("checkout", { cwd: directory, ref: name, track: null }, { rank: 0, directory });
        else await app.rpc.call("createBranch", { cwd: directory, name, start: null, checkout: true }, { rank: 0, directory });
        return directory;
    } catch (error) {
        Toast.Show({
            variant: "error",
            title: t("work.start.worktree.branchFailed", { name }),
            description: `${t("work.start.worktree.kept", { directory })}\n${format.message(error)}`,
            duration: 20,
            actions: [{ label: t("work.launch.open"), run: () => task.spawn(() => sessions.openDirectory(app, directory, name)) }],
        });
        return null;
    }
}

/** Switches this checkout to the branch, or makes it, then runs the agent. @param {StartData} data @param {StartInput} input */
async function startHere(data, input) {
    if (app === null) return false;
    const { t } = app;
    const Toast = app.ctx.GetService("Toast");
    if (input.name !== data.overview.branch) {
        if (input.stash && !(await stash(data.cwd))) return false;
        const exists = data.locals.some((branch) => branch.name === input.name);
        const start = exists || input.base === "current" ? null : await freshBase(data);
        const switched = await progress(
            t(exists ? "work.start.switchBranch" : "work.start.newBranch"),
            () => (exists
                ? app.rpc.call("checkout", { cwd: data.cwd, ref: input.name, track: null }, { rank: 0 })
                : app.rpc.call("createBranch", { cwd: data.cwd, name: input.name, start, checkout: true }, { rank: 0 })),
            t(exists ? "work.toast.switched" : "work.toast.branchCreated", { name: input.name })
        );
        if (switched === undefined) {
            if (input.stash) Toast.Show({ title: t("work.start.stashKept"), duration: 8 });
            return false;
        }
    }
    git.linkIssue(app, data.issue.repo, input.name, data.issue.number);
    if (input.agent === "none") return true;
    const context = await readContext(data);
    const prompt = t("work.start.prompt", { number: String(data.issue.number), title: data.issue.title });
    const title = t("work.sessionTitle.issue", { number: String(data.issue.number), title: data.issue.title });
    if (input.agent === "session") {
        await sessions.launch(app, { directory: data.cwd, title, prompt: context === undefined ? prompt : sessions.withContext(prompt, context) });
    } else if (context !== undefined) {
        sessions.attach(app, context, prompt);
    }
    return true;
}

/** The default branch as the remote has it now: fetched first, so a new branch does not start from a stale copy. @param {StartData} data */
async function freshBase(data) {
    if (app === null) return data.overview.defaultBranch;
    const base = data.overview.defaultBranch;
    const remote = data.overview.remote;
    if (base === null || remote === null) return base;
    const Toast = app.ctx.GetService("Toast");
    const toast = Toast.Show({ variant: "loading", title: app.t("work.start.fetching", { remote: remote.name }), persistent: true });
    try {
        await app.rpc.call("fetch", { cwd: data.cwd }, { rank: 0 });
    } catch {
        // A fetch that fails falls back to the base as the checkout has it.
    }
    toast.Dismiss();
    const branches = await app.rpc.call("branches", { cwd: data.cwd }, { rank: 1 }).catch(() => []);
    return branches.some((branch) => branch.remote && branch.name === `${remote.name}/${base}`) ? `${remote.name}/${base}` : base;
}

/** @param {StartData} data @returns {Promise<Context | undefined>} */
async function readContext(data) {
    if (app === null) return undefined;
    const Toast = app.ctx.GetService("Toast");
    try {
        return await sessions.contextOf(app, { repo: data.issue.repo, number: data.issue.number });
    } catch (error) {
        Toast.Error(app.t("toast.error"), format.message(error));
        return undefined;
    }
}

/** @param {string} cwd */
async function stash(cwd) {
    if (app === null) return false;
    const Toast = app.ctx.GetService("Toast");
    const toast = Toast.Show({ variant: "loading", title: app.t("work.start.stash"), persistent: true });
    try {
        await app.rpc.call("stash", { cwd }, { rank: 0 });
        toast.Dismiss();
        return true;
    } catch (error) {
        toast.Dismiss();
        Toast.Error(app.t("toast.error"), format.message(error));
        return false;
    }
}

/**
 * Runs a write behind a loading toast and reports its outcome.
 * @param {string} title @param {() => Promise<any>} work @param {string} [success]
 * @returns {Promise<any | undefined>}
 */
async function progress(title, work, success) {
    if (app === null) return undefined;
    const Toast = app.ctx.GetService("Toast");
    const toast = Toast.Show({ variant: "loading", title, persistent: true });
    try {
        const result = await work();
        toast.Dismiss();
        if (success !== undefined) Toast.Success(success);
        return result;
    } catch (error) {
        toast.Dismiss();
        Toast.Error(app.t("toast.error"), format.message(error));
        return undefined;
    }
}

module.exports = { register, open };
