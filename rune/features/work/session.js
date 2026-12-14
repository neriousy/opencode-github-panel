// Agent sessions the work flows start: create a session on the routed server with the composer's
// model, send its first prompt at once, open it in a background tab with a toast to switch to it,
// or quote the same context into this session's chat (src/actions.tsx launch/attach/contextOf).

const itemContext = require("./context.js");
const format = require("../../format.js");
const git = require("./git.js");

/**
 * @typedef {{ label: string, subject: string, text: string }} Context
 * @typedef {{ title: string, prompt?: string, directory?: string, focus?: boolean, before?: (sessionID: string) => Promise<unknown> }} Launch
 * @typedef {{ id: string, sent: boolean }} Started
 */

/** A prompt with what it is about quoted after it, as a new session's first message. @param {string} prompt @param {Context} context */
function withContext(prompt, context) {
    return `${prompt}\n\n<context source="${context.subject.replaceAll('"', "'")}">\n${context.text}\n</context>`;
}

/** Why a server request failed, as its body says it. @param {ServerResponse} res */
function responseError(res) {
    const body = res.json;
    if (body !== null && typeof body === "object" && typeof body.message === "string" && body.message !== "") return body.message;
    return res.error || res.text || `HTTP ${res.status}`;
}

/**
 * Starts a session on the routed session's server in `directory`, with the composer's model. A
 * prompt is sent at once, so the agent works without the user opening the tab; `before` runs once
 * the session exists. The tab opens in the background with a toast to show it, unless `focus`.
 * When the server cannot create the session, the prompt opens as a draft to send instead.
 * @param {GhPanel.App} app @param {Launch} input @returns {Promise<Started | undefined>}
 */
async function launch(app, input) {
    const { ctx, t } = app;
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Tabs = ctx.GetService("Tabs");
    const Toast = ctx.GetService("Toast");
    const Composer = ctx.GetService("Composer");
    const Layout = ctx.GetService("Layout");
    const session = Sessions.Routed();
    if (!session) {
        Toast.Error(t("work.toast.noComposer"));
        return undefined;
    }
    const model = Composer.Model();
    const title = git.sessionTitle(input.title);
    /** @type {Record<string, any>} */
    const body = { title, location: { directory: input.directory === undefined ? session.directory : input.directory } };
    // The routed session's composer chooses the model; its agent is the one the user works with.
    if (model) {
        body.model = { id: model.modelId, providerID: model.providerId, ...(model.variant === undefined ? {} : { variant: model.variant }) };
    }
    if (session.agent !== undefined && session.agent !== null && session.agent !== "") body.agent = session.agent;
    /** @type {{ id?: string, error?: string }} */
    const created = await Server.RequestAsync("POST", "/api/session", body, { server: session.serverId }).then(
        (res) => (res.ok && res.json !== null && typeof res.json === "object" && res.json.data !== null && typeof res.json.data === "object" && typeof res.json.data.id === "string" ? { id: res.json.data.id } : { error: responseError(res) }),
        (error) => ({ error: format.message(error) })
    );
    const prompt = input.prompt;
    if (created.id === undefined) {
        if (prompt !== undefined) {
            Layout.OpenDraft({ serverKey: session.serverId, directory: body.location.directory, prompt });
        }
        Toast.Show({ variant: "error", title: t(prompt === undefined ? "work.launch.failed" : "work.launch.draft"), description: created.error, duration: 10 });
        return undefined;
    }
    const id = created.id;
    /** @type {string | undefined} */
    let failure;
    if (prompt !== undefined) {
        failure = await Promise.resolve(input.before === undefined ? undefined : input.before(id))
            .then(() => Server.RequestAsync("POST", `/api/session/${Server.EncodeUri(id)}/prompt`, { text: prompt }, { server: session.serverId }))
            .then(
                (res) => (res.ok ? undefined : responseError(res)),
                (error) => format.message(error)
            );
    }
    const tab = Tabs.Open({ server: session.serverId, sessionId: id, focus: input.focus === true });
    const open = input.focus === true ? [] : [{ label: t("work.launch.open"), run: () => (typeof tab === "string" ? Tabs.Focus(tab) : Tabs.Open({ server: session.serverId, sessionId: id, focus: true })) }];
    if (failure !== undefined) {
        Toast.Show({ variant: "error", title: t("work.launch.unsent", { title }), description: failure, duration: 15, actions: open });
    } else if (input.focus !== true) {
        Toast.Show({ variant: "success", title: t(prompt === undefined ? "work.launch.opened" : "work.launch.started", { title }), duration: 8, actions: open });
    }
    return { id, sent: prompt !== undefined && failure === undefined };
}

/**
 * Starts a new agent session in the routed session's folder with a first prompt, opened in a
 * background tab (or in `spec.directory`, such as a worktree the work flow just made).
 * @param {GhPanel.App} app @param {{ title: string, prompt: string, directory?: string }} spec
 */
async function startSession(app, spec) {
    const session = app.ctx.GetService("Sessions").Routed();
    if (!session) {
        app.ctx.GetService("Toast").Error(app.t("work.toast.noComposer"));
        return undefined;
    }
    return launch(app, { directory: spec.directory === undefined ? session.directory : spec.directory, title: spec.title, prompt: spec.prompt });
}

/**
 * Quotes text into the composer of the routed session, with a label and source when the caller has them.
 * @param {GhPanel.App} app
 * @param {string} text
 * @param {{ label?: string, source?: string }} [options]
 */
function addToChat(app, text, options) {
    return attach(app, { text }, undefined, options);
}

/**
 * Quotes context into this session's next prompt; with a prompt, fills an empty composer with it too.
 * The options carry Electron's label and source for a caller that only has raw text.
 * @param {GhPanel.App} app
 * @param {{ text: string, label?: string, subject?: string }} context
 * @param {string} [prompt]
 * @param {{ label?: string, source?: string }} [options]
 */
function attach(app, context, prompt, options) {
    const more = options === undefined ? {} : options;
    const Composer = app.ctx.GetService("Composer");
    const Toast = app.ctx.GetService("Toast");
    if (!Composer.Quotable()) {
        Toast.Error(app.t("work.toast.noComposer"));
        return false;
    }
    const label = more.label ?? context.label;
    const source = more.source ?? context.subject;
    Composer.AttachQuote({
        text: context.text,
        ...(label === undefined ? {} : { label }),
        ...(source === undefined ? {} : { source }),
    });
    if (prompt !== undefined && Composer.Text().trim() === "") {
        Composer.SetText(prompt);
    }
    Composer.Focus();
    Toast.Success(label === undefined ? app.t("work.toast.added") : app.t("work.toast.attached", { label }));
    return true;
}

/**
 * An issue or pull request with what the agent needs: comments, and for a pull request its reviews
 * and changed files. Reads through the server's RPC, as the item tab does.
 * @param {GhPanel.App} app @param {GhPanel.ItemRef} ref @returns {Promise<Context>}
 */
async function contextOf(app, ref) {
    const item = await app.rpc.call("item", { repo: ref.repo, number: ref.number, fresh: false });
    if (item.kind !== "pr") return itemContext.itemContext(item);
    const head = item.pr === null ? undefined : item.pr.sha;
    const [reviews, files] = await Promise.all([
        app.rpc.call("reviews", { repo: ref.repo, number: ref.number }, { rank: 2 }).catch(() => undefined),
        head === undefined || head === "" ? undefined : app.rpc.call("prFiles", { repo: ref.repo, number: ref.number, head }, { rank: 2 }).catch(() => undefined),
    ]);
    return itemContext.itemContext(item, { reviews, files });
}

/**
 * Shows a session in `directory`: an open tab's that is there already, else a new idle one.
 * @param {GhPanel.App} app @param {string} directory @param {string} title
 */
async function openDirectory(app, directory, title) {
    const { ctx } = app;
    const Sessions = ctx.GetService("Sessions");
    const Tabs = ctx.GetService("Tabs");
    const session = Sessions.Routed();
    if (!session) return;
    const tab = Tabs.List().find((entry) => entry.kind === "session" && entry.server === session.serverId && entry.directory === directory);
    if (tab !== undefined) {
        Tabs.Focus(tab.id);
        return;
    }
    await launch(app, { directory, title, focus: true });
}

module.exports = { withContext, responseError, launch, startSession, addToChat, attach, contextOf, openDirectory };
