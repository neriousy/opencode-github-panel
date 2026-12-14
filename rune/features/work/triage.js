// Triage with agent: the rules for a repository, which saved replies the agent may use, and the
// batch size; Start opens a new session that works through the items and proposes changes
// (src/triage.tsx TriageDialog and startTriage).

const ui = require("@opencode/ui");
const format = require("../../format.js");
const form = require("./form.js");
const prompt = require("./triage-prompt.js");
const sessions = require("./session.js");

/** @type {GhPanel.App | null} */
let app = null;
/** @type {GhPanel.FireSignal | null} */
let changed = null;
/** @type {Editor | null} */
let rulesEditor = null;
/** @type {Editor | null} */
let batchEditor = null;

/**
 * @typedef {{ kind: "pr" | "issue", repo: string, query: string | null, numbers: number[], total: number }} TriageInput
 * @typedef {{ input: TriageInput, directory: string, excluded: Set<string>, busy: boolean }} TriageState
 * @typedef {{ repo: string, kind: "issue" | "pr", query: string | null, numbers: number[], rules: string, replies: { name: string, body: string }[], batch: number, total: number }} TriageStart
 */

/** @type {TriageState | null} */
let state = null;

/** @param {GhPanel.App} host */
function register(host) {
    app = host;
    changed = host.ctx.CreateSignal();
    rulesEditor = host.ctx.CreateEditor();
    batchEditor = host.ctx.CreateEditor();
    host.ctx.AddDialog({
        id: "triage",
        title: host.t("work.triage.dialog.title"),
        size: "large",
        render: (view) => view.Memo("work-triage", version(), () => draw()),
        onDismiss: () => {
            state = null;
        },
    });
}

function version() {
    const editors = `${rulesEditor === null ? 0 : rulesEditor.Version()}:${batchEditor === null ? 0 : batchEditor.Version()}`;
    return `${changed === null ? 0 : changed.Version()}:${editors}:${app === null ? 0 : app.prefs.version()}:${app === null ? 0 : app.ctx.GetService("I18n").Locale().id}`;
}

/** @param {GhPanel.App} host @param {TriageInput} input */
function open(host, input) {
    if (rulesEditor === null || batchEditor === null) return;
    app = host;
    state = { input, directory: host.repo.directory(), excluded: new Set(), busy: false };
    const saved = host.prefs.get().triageRules;
    rulesEditor.SetText(saved === undefined ? "" : saved[input.repo] ?? "");
    batchEditor.SetText(String(prompt.BATCH));
    host.ctx.GetService("Dialog").Open("triage");
    changed?.Fire();
    rulesEditor.Focus();
}

/** Saved replies of a repository, in the user's order. @param {string} repo */
function repliesOf(repo) {
    if (app === null) return [];
    const saved = app.prefs.get().savedReplies;
    return Array.isArray(saved) ? saved.filter((reply) => reply.repo === repo) : [];
}

/** The first line of a reply, as its description. @param {string} body */
function firstLine(body) {
    return body.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";
}

/** @param {TriageState} s */
function batchSize(s) {
    if (batchEditor === null) return prompt.BATCH;
    const value = Math.floor(Number(batchEditor.Text()));
    if (!Number.isFinite(value) || value < 1) return prompt.BATCH;
    return Math.min(prompt.MAX_BATCH, value);
}

/** @param {TriageState} s */
function chosen(s) {
    return repliesOf(s.input.repo).filter((reply) => !s.excluded.has(reply.id));
}

/** @param {TriageState} s */
function nounOf(s) {
    if (app === null) return "";
    return app.t(`work.triage.noun.${s.input.kind}`, { count: s.input.total });
}

/** @param {TriageInput} input */
function numbersText(input) {
    const shown = input.numbers.slice(0, 30).map((number) => `#${number}`).join(", ");
    return input.numbers.length > 30 ? `${shown} …` : shown;
}

function draw() {
    if (app === null || rulesEditor === null || batchEditor === null || state === null) return null;
    const { t } = app;
    const s = state;
    const replies = repliesOf(s.input.repo);
    const chosenCount = chosen(s).length;
    const batch = batchSize(s);
    const source = s.input.query === null ? numbersText(s.input) : s.input.query;
    const replyRows = replies.map((reply) =>
        ui.checkbox({
            key: `reply-${reply.id}`,
            text: reply.name,
            description: firstLine(reply.body),
            checked: !s.excluded.has(reply.id),
            onChange: (event) => {
                if (event.checked === true) s.excluded.delete(reply.id);
                else s.excluded.add(reply.id);
                changed?.Fire();
            },
        })
    );
    const replySection = [
        ui.row({ w: "full", align: "center", justify: "between" }, [
            form.label(t("work.triage.dialog.replies")),
            ui.row({ gap: 8, align: "center" }, [
                ui.text(String(chosenCount), form.LABEL),
                ui.button({
                    key: "manage-replies",
                    text: t("lists.replies.manage"),
                    icon: "speech-bubble",
                    size: "small",
                    variant: "ghost",
                    onPress: () => {
                        // The reply manager replaces this dialog; the rules typed so far are kept.
                        app.prefs.update((draft) => {
                            draft.triageRules = { ...(draft.triageRules ?? {}), [s.input.repo]: rulesEditor.Text() };
                        });
                        require("../lists.js").manageReplies(app, s.input.repo);
                    },
                }),
            ]),
        ]),
        replies.length === 0 ? form.hint(t("work.triage.dialog.noReplies")) : ui.col({ w: "full", gap: 8 }, replyRows),
    ];
    return ui.col({ key: "work-triage", w: "full", h: "full" }, [
        ui.dialogHeader({ key: "header", title: t("work.triage.dialog.title"), description: t("work.triage.dialog.description") }),
        form.fill([
            form.field(t("work.triage.dialog.source"), form.value(source), t("work.triage.dialog.sourceHint", { repo: s.input.repo, what: nounOf(s) })),
            form.field(
                t("work.triage.dialog.rules"),
                ui.field({ key: "triage-rules", editor: rulesEditor, w: "full", multiline: true, h: 140, placeholder: t("work.triage.dialog.rulesPlaceholder") })
            ),
            ui.col({ w: "full", gap: 8 }, replySection),
            ui.col({ w: "full", gap: 6 }, [
                form.label(t("work.triage.dialog.batch")),
                ui.row({ w: "full", gap: 10, align: "center" }, [
                    ui.field({ key: "triage-batch", editor: batchEditor, w: 88, size: "large", dir: "ltr" }),
                    form.hint(t("work.triage.dialog.batchHint", { count: batch })),
                ]),
            ]),
        ]),
        form.footer([
            ui.button({
                key: "start",
                text: t("work.triage.dialog.start", { what: nounOf(s) }),
                icon: "brain",
                variant: "contrast",
                loading: s.busy,
                disabled: s.input.total === 0 || s.busy,
                onPress: () => task.spawn(start),
            }),
        ]),
    ]);
}

function start() {
    if (app === null || rulesEditor === null || batchEditor === null || state === null || state.busy) return;
    const s = state;
    if (s.input.total === 0) return;
    const rules = rulesEditor.Text();
    const input = s.input;
    app.prefs.update((draft) => {
        draft.triageRules = { ...(draft.triageRules ?? {}), [input.repo]: rules };
    });
    /** @type {TriageStart} */
    const triage = {
        repo: input.repo,
        kind: input.kind,
        query: input.query,
        numbers: input.numbers.slice(),
        rules,
        replies: chosen(s).map((reply) => ({ name: reply.name, body: reply.body })),
        batch: batchSize(s),
        total: input.total,
    };
    s.busy = true;
    changed?.Fire();
    app.ctx.GetService("Dialog").Close();
    // Start opens a new session in the folder the dialog was opened for and registers the run
    // before the prompt goes out.
    const directory = s.directory;
    state = null;
    task.spawn(() => begin(triage, directory));
}

/**
 * @param {TriageStart} triage
 * @param {string} directory the folder the dialog was opened in
 */
async function begin(triage, directory) {
    if (app === null) return;
    const what = triage.query === null ? app.t(`work.triage.noun.${triage.kind}`, { count: triage.total }) : triage.query;
    const title = app.t("work.triage.sessionTitle", { what });
    try {
        const started = await sessions.launch(app, {
            directory,
            title,
            prompt: prompt.triagePrompt(triage),
            focus: true,
            // The run belongs to the new session's checkout; a dialog left open across a
            // session switch must still register it where the agent's tools will look.
            before: (sessionID) => app.rpc.call("agentTriage", { sessionID, triage }, { rank: 0, directory }),
        });
        if (started !== undefined && started.sent) showActivity(started.id);
    } catch (error) {
        app.ctx.GetService("Toast").Error(app.t("toast.error"), format.message(error));
    }
}

/** Opens the activity page once the new session is routed. @param {string} sessionID */
function showActivity(sessionID) {
    if (app === null) return;
    const Sessions = app.ctx.GetService("Sessions");
    let done = false;
    /** @type {Connection | null} */
    let connection = null;
    /** @type {TaskHandle | null} */
    let timer = null;
    const finish = () => {
        if (done) return;
        done = true;
        if (connection !== null) connection.Disconnect();
        if (timer !== null) task.cancel(timer);
    };
    const check = () => {
        const routed = Sessions.Routed();
        if (!routed || routed.id !== sessionID) return;
        finish();
        if (app !== null) app.nav.openActivity();
    };
    connection = Sessions.RoutedChanged.Connect(() => check());
    timer = task.delay(15, finish);
    check();
}

module.exports = { register, open };
