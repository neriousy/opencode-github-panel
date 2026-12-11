// Workflow runs: the runs page over the tabs (nav.pages.runs, opened from the panel's menu) and
// a run's own tab (nav.itemTabs.run): its jobs that fold, their steps, the job's log, re-run and
// cancel, and what a job hands the agent. Port of src/run.tsx with RunRow/RunStatus from
// src/pr.tsx.

const ui = require("@opencode/ui");
const widgets = require("../widgets.js");
const { cap } = require("../limit.js");
const rows = require("./runs/rows.js");
const log = require("./runs/log.js");
const actions = require("./runs/actions.js");
const context = require("./runs/context.js");

const RUN_MS = 5000;
const RERUN_MS = 3000;
const LIST_MS = 8000;
const VISIBLE_MS = 4000;

/** The job picked in a run tab, by run. @type {Map<string, number>} */
const chosen = new Map();
/** Folded jobs and shown passed steps, by run and job. @type {Map<string, boolean>} */
const folds = new Map();
/** The branch/all choice of a repository's runs page. @type {Map<string, string>} */
const scopes = new Map();
/** Repositories the panel has read runs for, to refresh them when a fetch changes a remote. @type {Set<string>} */
const known = new Set();
/** A completed job's log, read once more after it ended. @type {Set<string>} */
const finalLogs = new Set();
/** Runs a tab is showing, and what it last saw. @type {Map<string, RunWatch>} */
const watching = new Map();
/** Runs pages a window is showing. @type {Map<string, ListWatch>} */
const pages = new Map();

/**
 * @typedef {Object} RunWatch
 * @property {boolean} active
 * @property {number} seen
 * @property {string} repo
 * @property {number} id
 * @property {string} runStatus
 * @property {number | null} jobId
 * @property {string} jobStatus
 * @property {string | null} jobCompleted
 * @property {number} polledAt
 * @property {number} logPolledAt
 */
/**
 * @typedef {Object} ListWatch
 * @property {boolean} active
 * @property {number} seen
 * @property {string} repo
 * @property {string | null} branch
 * @property {number} polledAt
 */

/** @param {GhPanel.App} app */
function register(app) {
    app.nav.pages.runs = (view, props) => runsPage(app, view, props);
    const Layout = app.ctx.GetService("Layout");
    let disposed = false;
    app.nav.itemTabs.run = (view, props, target) => runView(app, view, props, target);
    app.nav.labels.run = (view, props, target) => runLabel(app, props, target);
    app.nav.focusers.run = (instance, target, want) => applyFocus(app, target, want);

    app.rpc.on("run", (data, event) => {
        if (!fromThisServer(app, event) || data === null || typeof data !== "object" || typeof data.repo !== "string" || typeof data.id !== "number") {
            return;
        }
        app.store.invalidate(["gh", data.repo, "runs"]);
        app.store.invalidate(["gh", data.repo, "run", data.id]);
        // A re-run or cancel changes the status checks and the runs a pull request tab shows.
        app.store.invalidate(["gh", data.repo, "checks"]);
        app.store.invalidate(["prRuns", data.repo]);
    });
    app.rpc.on("changed", (data, event) => {
        if (!fromThisServer(app, event) || data === null || typeof data !== "object" || data.remote !== true) {
            return;
        }
        for (const repo of known) {
            app.store.invalidate(["gh", repo, "runs"]);
        }
    });

    app.ctx.Disposing.Connect(() => {
        disposed = true;
    });
    task.spawn(async () => {
        while (!disposed) {
            await task.wait(1);
            if (disposed) {
                return;
            }
            // Nothing polls while the panel is closed; its views read again when it opens.
            const sessionID = app.repo.sessionId();
            if (sessionID === undefined || !Layout.RegionOpen(sessionID)) {
                continue;
            }
            poll(app);
        }
    });
}

/**
 * @param {GhPanel.App} app
 * @param {ServerEvent | undefined} event
 */
function fromThisServer(app, event) {
    const server = app.rpc.server();
    return event === undefined || server === undefined || event.serverId === server;
}

/** @param {GhPanel.App} app @param {View} view @param {PanelProps} props */
function runsPage(app, view, props) {
    const repo = app.repo.slug();
    if (repo === undefined) {
        return widgets.empty(app.t("runs.noRepo"));
    }
    known.add(repo);
    cap(known, 200);
    const branch = app.repo.branch() ?? null;
    const scope = branch === null ? "all" : scopes.get(repo) === "all" ? "all" : "branch";
    const target = scope === "branch" ? branch : null;
    const key = ["gh", repo, "runs", target ?? ""];
    /** @type {GhPanel.QueryEntry<GhPanel.Run[]>} */
    const entry = app.store.query(key, (rank) => app.rpc.call("runs", { repo, branch: target, fresh: rank === 2 }, { rank }), {
        staleMs: 15_000,
    });
    watchList(props, repo, target);
    return ui.col({ key: "ghp-runs", w: "full", grow: 1, minH: 0 }, [
        toolbar(app, repo, branch, scope, entry),
        runsBody(app, repo, key, scope, entry),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string | null} branch
 * @param {string} scope
 * @param {GhPanel.QueryEntry<GhPanel.Run[]>} entry
 */
function toolbar(app, repo, branch, scope, entry) {
    const children = [
        ui.row({ key: "ghp-runs-scope", gap: 2, px: 2, py: 2, radius: 7, fill: "surface-2" }, [
            scopeButton(app, repo, "branch", branch ?? app.t("runs.branch"), scope === "branch", branch === null),
            scopeButton(app, repo, "all", app.t("runs.all"), scope === "all", false),
        ]),
        ui.spacer(),
    ];
    if (entry.loading) {
        children.push(ui.loader({ key: "ghp-runs-loading", size: 12 }));
    }
    children.push(
        ui.iconButton({
            key: "ghp-runs-refresh",
            icon: "refresh",
            label: app.t("action.refresh"),
            size: "small",
            variant: "ghost",
            onPress: () => app.store.invalidate(["gh", repo, "runs", scope === "branch" ? branch ?? "" : ""]),
        })
    );
    return ui.row({ key: "ghp-runs-toolbar", w: "full", gap: 6, align: "center", px: 8, py: 8 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {string} id
 * @param {string} text
 * @param {boolean} selected
 * @param {boolean} disabled
 */
function scopeButton(app, repo, id, text, selected, disabled) {
    return ui.box(
        {
            key: `ghp-runs-scope-${id}`,
            role: "button",
            label: text,
            selected,
            disabled,
            px: 10,
            h: 22,
            radius: 5,
            align: "center",
            justify: "center",
            fill: selected ? "bg-base" : undefined,
            shadow: selected ? "raised" : undefined,
            hover: selected || disabled ? undefined : "surface-hover",
            onPress: () => {
                scopes.set(repo, id);
                cap(scopes, 100);
                app.signals.changed.Fire();
            },
        },
        [ui.text(text, { size: 12, lineHeight: 16, color: selected ? "text-base" : "text-muted", noWrap: true, truncate: true, maxW: 200 })]
    );
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {any[]} key
 * @param {string} scope
 * @param {GhPanel.QueryEntry<GhPanel.Run[]>} entry
 */
function runsBody(app, repo, key, scope, entry) {
    if (entry.data === undefined) {
        if (entry.error !== undefined) {
            return errorState(app, "ghp-runs-error", entry.error, () => app.store.invalidate(key));
        }
        return widgets.loading(app.t("runs.loading"), "ghp-runs-loading-body");
    }
    const list = entry.data ?? [];
    if (list.length === 0) {
        return widgets.empty(app.t("runs.empty"));
    }
    return ui.col(
        { key: "ghp-runs-list", w: "full", grow: 1, minH: 0, scrollY: true, px: 6, pb: 8, gap: 1 },
        list.map((run) => rows.runRow(app, repo, run, scope === "all"))
    );
}

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {GhPanel.TabTarget} target
 */
function runView(app, view, props, target) {
    if (target.kind !== "run") {
        return null;
    }
    const repo = target.repo;
    const id = target.id;
    const instance = props.instance === undefined ? app.nav.tabId(target) : props.instance;
    const wanted = app.nav.focus(instance);
    if (wanted !== undefined && wanted.job !== undefined) {
        chooseJob(repo, id, wanted.job);
    }
    known.add(repo);
    cap(known, 200);
    /** @type {GhPanel.QueryEntry<GhPanel.RunDetails>} */
    const entry = app.store.query(["gh", repo, "run", id], (rank) => app.rpc.call("run", { repo, id }, { rank }), { staleMs: 10_000 });
    const details = entry.data;
    if (details === undefined) {
        watchRun(props, repo, id, undefined, undefined);
        if (entry.error !== undefined) {
            return errorState(app, `ghp-run-error-${id}`, entry.error, () => app.store.invalidate(["gh", repo, "run", id]));
        }
        return widgets.loading(app.t("runs.loadingRun"), `ghp-run-loading-${id}`);
    }
    const current = chosenJob(details, `${repo}#${id}`);
    /** @type {GhPanel.QueryEntry<string> | undefined} */
    let logEntry;
    if (current !== undefined) {
        logEntry = app.store.query(
            ["gh", repo, "job", current.id],
            (rank) => app.rpc.call("jobLog", { repo, job: current.id }, { rank }),
            { enabled: current.status !== "queued", staleMs: current.status === "completed" ? 86_400_000 : 5_000 }
        );
    }
    watchRun(props, repo, id, details, current);
    const children = [runHeader(app, repo, entry, details, current, logEntry), jobGroups(app, repo, details, current)];
    if (current !== undefined) {
        children.push(ui.divider({ key: "ghp-run-rule" }), logSection(app, repo, details, current, logEntry));
    }
    return ui.col({ key: `ghp-run-${repo}-${id}`, w: "full", h: "full", scrollY: true }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} key
 * @param {unknown} error
 * @param {() => void} retry
 */
function errorState(app, key, error, retry) {
    return ui.col({ key, w: "full", grow: 1, center: true, pad: 16 }, [widgets.errorBox(app, error, retry)]);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.QueryEntry<GhPanel.RunDetails>} entry
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job | undefined} current
 * @param {GhPanel.QueryEntry<string> | undefined} logEntry
 */
function runHeader(app, repo, entry, details, current, logEntry) {
    const run = details.run;
    const anchor = `ghp-run-more-${run.id}`;
    const busy = actions.busyOf(repo, run.id);
    const active = run.status !== "completed";
    const top = [
        widgets.runIcon(run.status, run.conclusion, 16),
        ui.text(`${repo} · ${run.workflow}`, { size: 11, lineHeight: 16, color: "text-faint", grow: 1, minW: 0, truncate: true, help: `${repo} · ${run.workflow}` }),
    ];
    if (entry.loading) {
        top.push(ui.loader({ size: 12 }));
    }
    top.push(
        ui.iconButton({
            key: anchor,
            icon: "outline-dots",
            label: app.t("runs.actions"),
            size: "small",
            variant: "ghost",
            menuTrigger: true,
            onPress: () => headerMenu(app, repo, details, current, logEntry),
        })
    );
    return ui.col({ key: "ghp-run-head", w: "full", gap: 6, px: 12, pt: 10, pb: 6 }, [
        ui.row({ key: "ghp-run-top", w: "full", gap: 6, align: "center" }, top),
        ui.text(run.title, { key: "ghp-run-title", size: 14, weight: "semibold", lineHeight: 20, wrap: true }),
        metaLine(app, run),
        actionsRow(app, repo, run, active, busy),
    ]);
}

/**
 * The run tab's own menu: open on GitHub, copy its log, read it again.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job | undefined} current
 * @param {GhPanel.QueryEntry<string> | undefined} logEntry
 */
async function headerMenu(app, repo, details, current, logEntry) {
    const Menu = app.ctx.GetService("Menu");
    const text = logEntry === undefined ? undefined : logEntry.data;
    /** @type {MenuEntry[]} */
    const items = [
        { id: "github", title: app.t("runs.openOnGitHub"), icon: "square-arrow-top-right" },
        { id: "copy", title: app.t("runs.copyLog"), icon: "copy", enabled: text !== undefined },
        { id: "refresh", title: app.t("action.refresh"), icon: "refresh" },
    ];
    const picked = await Menu.OpenAsync({ anchorKey: `ghp-run-more-${details.run.id}`, label: app.t("runs.actions"), align: "end", items });
    if (picked === "github") {
        app.ctx.GetService("System").OpenExternal(details.run.url);
    } else if (picked === "copy" && text !== undefined) {
        actions.copyLog(app, text);
    } else if (picked === "refresh") {
        actions.refresh(app, repo, details.run.id, current === undefined ? undefined : current.id);
    }
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.Run} run
 */
function metaLine(app, run) {
    /** @type {UiRichSegment[]} */
    const parts = [{ text: run.branch, mono: true }];
    const attempt = run.attempt > 1 ? ` · ${app.t("runs.attempt", { count: run.attempt })}` : "";
    parts.push({ text: ` · ${run.event} · ${run.sha.slice(0, 7)} · ${widgets.ago(app, run.created)}${attempt}` });
    const help = `${run.branch} · ${run.event} · ${run.sha.slice(0, 7)} · ${widgets.ago(app, run.created)}${attempt}`;
    return ui.rich(parts, { key: "ghp-run-meta", size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true, help });
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.Run} run
 * @param {boolean} active
 * @param {string | undefined} busy
 */
function actionsRow(app, repo, run, active, busy) {
    if (active) {
        return ui.row({ key: "ghp-run-actions", w: "full", gap: 6, align: "center" }, [
            ui.button({
                key: "ghp-run-cancel",
                text: app.t("runs.cancel"),
                icon: "stop",
                size: "small",
                variant: "neutral",
                loading: busy === "cancel",
                disabled: busy !== undefined,
                onPress: () => actions.perform(app, repo, run.id, "cancel"),
            }),
        ]);
    }
    return ui.row({ key: "ghp-run-actions", w: "full", gap: 6, align: "center" }, [
        ui.button({
            key: "ghp-run-failed",
            text: app.t("runs.rerunFailed"),
            icon: "refresh",
            size: "small",
            variant: "contrast",
            loading: busy === "failed",
            disabled: run.conclusion !== "failure" || busy !== undefined,
            onPress: () => actions.perform(app, repo, run.id, "failed"),
        }),
        ui.button({
            key: "ghp-run-all",
            text: app.t("runs.rerunAll"),
            icon: "outline-rotate-clockwise",
            size: "small",
            variant: "neutral",
            loading: busy === "all",
            disabled: busy !== undefined,
            onPress: () => actions.perform(app, repo, run.id, "all"),
        }),
    ]);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job | undefined} current
 */
function jobGroups(app, repo, details, current) {
    if (details.jobs.length === 0) {
        return null;
    }
    const runKey = `${repo}#${details.run.id}`;
    return ui.col(
        { key: "ghp-run-jobs", w: "full", px: 6, pb: 6 },
        details.jobs.map((job) => jobGroup(app, runKey, job, current, details.jobs.length))
    );
}

/**
 * @param {GhPanel.App} app
 * @param {string} runKey
 * @param {GhPanel.Job} job
 * @param {GhPanel.Job | undefined} current
 * @param {number} count
 */
function jobGroup(app, runKey, job, current, count) {
    const key = `${runKey}:job:${job.id}`;
    const open = !isFolded(key, job.status === "completed" && job.conclusion !== "failure");
    const selected = current !== undefined && current.id === job.id;
    const line = [
        ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        widgets.runIcon(job.status, job.conclusion, 14),
        ui.text(job.name, { size: 13, lineHeight: 18, grow: 1, minW: 0, truncate: true, weight: selected ? "semibold" : "regular" }),
    ];
    if (selected && count > 1) {
        line.push(ui.text(app.t("runs.log"), { size: 11, lineHeight: 16, color: "text-faint" }));
    }
    line.push(ui.text(rows.duration(app, job.started, job.completed), { size: 11, lineHeight: 16, color: "text-faint", tabular: true }));
    const children = [
        ui.row(
            {
                key: `ghp-job-${job.id}`,
                role: "button",
                label: job.name,
                selected,
                w: "full",
                h: 30,
                px: 8,
                gap: 8,
                align: "center",
                radius: 6,
                onPress: () => pickJob(app, runKey, job, current),
            },
            line
        ),
    ];
    if (open) {
        children.push(rows.steps(app, runKey, job));
    }
    return ui.col({ key: `ghp-job-group-${job.id}`, w: "full" }, children);
}

/** @param {string} key @param {boolean} fallback */
function isFolded(key, fallback) {
    const value = folds.get(key);
    return value === undefined ? fallback : value;
}

/**
 * @param {GhPanel.App} app
 * @param {string} runKey
 * @param {GhPanel.Job} job
 * @param {GhPanel.Job | undefined} current
 */
function pickJob(app, runKey, job, current) {
    const key = `${runKey}:job:${job.id}`;
    if (current !== undefined && current.id === job.id) {
        folds.set(key, !isFolded(key, job.status === "completed" && job.conclusion !== "failure"));
    } else {
        chosen.set(runKey, job.id);
        folds.set(key, false);
    }
    cap(chosen, 100);
    cap(folds, 500);
    app.signals.changed.Fire();
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job} current
 * @param {GhPanel.QueryEntry<string> | undefined} logEntry
 */
function logSection(app, repo, details, current, logEntry) {
    const key = `${repo}#${details.run.id}`;
    const text = logEntry === undefined ? undefined : logEntry.data;
    const children = [
        ui.row({ key: "ghp-log-head", w: "full", gap: 6, align: "center" }, [
            ui.text(`${app.t("runs.log")} · ${current.name}`, { size: 12, weight: "semibold", lineHeight: 18, color: "text-weak", grow: 1, minW: 0, truncate: true }),
            ui.iconButton({
                key: "ghp-run-agent",
                icon: "bubble-5",
                label: app.t("runs.askAgent"),
                size: "small",
                variant: "ghost",
                disabled: text === undefined,
                menuTrigger: true,
                onPress: () => agentMenu(app, repo, details, current, text),
            }),
        ]),
    ];
    if (text !== undefined) {
        const lines = Math.min(3000, text === "" ? 1 : text.split("\n").length);
        const height = Math.min(520, Math.max(120, lines * 16 + 40));
        children.push(log.logView(app, `${key}:${current.id}`, text, height));
    } else {
        const pending = current.status === "queued" ? app.t("runs.queued") : undefined;
        const error = logEntry === undefined ? undefined : logEntry.error;
        children.push(
            ui.col({ key: "ghp-log-pending", w: "full", px: 10, py: 10 }, [
                error !== undefined
                    ? ui.text(error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true })
                    : pending !== undefined
                      ? ui.text(pending, { size: 12, lineHeight: 18, color: "text-faint" })
                      : ui.loader({ size: 14 }),
            ])
        );
    }
    return ui.col({ key: "ghp-run-log", w: "full", px: 12, pt: 6, pb: 10, gap: 6 }, children);
}

/**
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.RunDetails} details
 * @param {GhPanel.Job} job
 * @param {string | undefined} text
 */
async function agentMenu(app, repo, details, job, text) {
    if (text === undefined) {
        return;
    }
    const Menu = app.ctx.GetService("Menu");
    const jobContext = context.jobContext(repo, details, job, text);
    /** @type {MenuEntry[]} */
    const items = [
        { id: "chat", title: app.t("runs.addToChat"), icon: "bubble-5" },
        { id: "fix", title: app.t("runs.fixFailure"), icon: "brain" },
        { kind: "separator" },
        { id: "session", title: app.t("runs.newSession"), icon: "new-session" },
    ];
    const picked = await Menu.OpenAsync({ anchorKey: "ghp-run-agent", label: app.t("runs.askAgent"), align: "end", items });
    if (picked === "chat") {
        context.attach(app, jobContext);
    } else if (picked === "fix") {
        context.attach(app, jobContext, app.t("runs.promptJob"));
    } else if (picked === "session") {
        await actions.fixSession(app, jobContext);
    }
}

/**
 * The tab label: the run's status and workflow, or CI until it loads.
 * @param {GhPanel.App} app
 * @param {PanelTabLabelProps} props
 * @param {GhPanel.TabTarget} target
 */
function runLabel(app, props, target) {
    if (target.kind !== "run") {
        return null;
    }
    known.add(target.repo);
    cap(known, 200);
    /** @type {GhPanel.QueryEntry<GhPanel.RunDetails>} */
    const entry = app.store.query(["gh", target.repo, "run", target.id], (rank) => app.rpc.call("run", { repo: target.repo, id: target.id }, { rank }), {
        staleMs: 10_000,
    });
    const details = entry.data;
    const run = details === undefined ? undefined : details.run;
    const color = props.active ? "text-chrome" : "text-muted";
    return ui.row({ gap: 6, align: "center", minW: 0 }, [
        widgets.runIcon(run === undefined ? "queued" : run.status, run === undefined ? "" : run.conclusion, 14),
        ui.text(run === undefined ? app.t("runs.workflowFallback") : run.workflow, { size: 13, lineHeight: 16, tracking: -0.04, noWrap: true, truncate: true, color, maxW: 160 }),
    ]);
}

/**
 * Selects a job of a run tab, opening it, as a check's job link asks.
 * @param {string} repo
 * @param {number} id
 * @param {number} job
 */
function chooseJob(repo, id, job) {
    const runKey = `${repo}#${id}`;
    chosen.set(runKey, job);
    folds.set(`${runKey}:job:${job}`, false);
    cap(chosen, 100);
    cap(folds, 500);
}

/**
 * @param {GhPanel.App} app
 * @param {GhPanel.TabTarget} target
 * @param {GhPanel.NavFocus} want
 */
function applyFocus(app, target, want) {
    if (target.kind !== "run" || want.job === undefined) {
        return;
    }
    chooseJob(target.repo, target.id, want.job);
    app.signals.changed.Fire();
}

/**
 * @param {GhPanel.RunDetails} details
 * @param {string} runKey
 * @returns {GhPanel.Job | undefined}
 */
function chosenJob(details, runKey) {
    const id = chosen.get(runKey);
    return details.jobs.find((job) => job.id === id) ?? details.jobs.find((job) => job.conclusion === "failure") ?? details.jobs[0];
}

/**
 * @param {PanelProps} props
 * @param {string} repo
 * @param {number} id
 * @param {GhPanel.RunDetails | undefined} details
 * @param {GhPanel.Job | undefined} job
 */
function watchRun(props, repo, id, details, job) {
    const key = `${repo}#${id}`;
    let watch = watching.get(key);
    if (watch === undefined) {
        watch = {
            active: false,
            seen: 0,
            repo,
            id,
            runStatus: "",
            jobId: null,
            jobStatus: "",
            jobCompleted: null,
            polledAt: 0,
            logPolledAt: 0,
        };
        watching.set(key, watch);
        cap(watching, 100);
    }
    watch.active = props.active;
    watch.seen = Date.now();
    watch.runStatus = details === undefined ? "" : details.run.status;
    watch.jobId = job === undefined ? null : job.id;
    watch.jobStatus = job === undefined ? "" : job.status;
    watch.jobCompleted = job === undefined ? null : job.completed;
}

/**
 * @param {PanelProps} props
 * @param {string} repo
 * @param {string | null} branch
 */
function watchList(props, repo, branch) {
    const key = `${repo}#${branch ?? ""}`;
    let watch = pages.get(key);
    if (watch === undefined) {
        watch = { active: false, seen: 0, repo, branch, polledAt: 0 };
        pages.set(key, watch);
        cap(pages, 100);
    }
    watch.active = props.active;
    watch.seen = Date.now();
}

/** @param {GhPanel.App} app */
function poll(app) {
    const now = Date.now();
    for (const watch of watching.values()) {
        if (!watch.active || now - watch.seen > VISIBLE_MS) {
            continue;
        }
        const rerun = now < actions.rerunAt(watch.repo, watch.id);
        const running = watch.runStatus !== "completed" || rerun;
        if (running && now - watch.polledAt >= (rerun ? RERUN_MS : RUN_MS)) {
            watch.polledAt = now;
            app.store.invalidate(["gh", watch.repo, "run", watch.id]);
        }
        if (watch.jobId === null) {
            continue;
        }
        const logKey = ["gh", watch.repo, "job", watch.jobId];
        if (watch.jobStatus === "completed") {
            const mark = `${watch.repo}#${watch.jobId}#${watch.jobCompleted ?? ""}`;
            if (!finalLogs.has(mark)) {
                finalLogs.add(mark);
                app.store.invalidate(logKey);
            }
        } else if (watch.jobStatus !== "queued" && now - watch.logPolledAt >= RUN_MS) {
            watch.logPolledAt = now;
            app.store.invalidate(logKey);
        }
    }
    for (const watch of pages.values()) {
        if (!watch.active || now - watch.seen > VISIBLE_MS) {
            continue;
        }
        const entry = app.store.get(["gh", watch.repo, "runs", watch.branch ?? ""]);
        const data = entry === undefined ? undefined : entry.data;
        if (Array.isArray(data) && data.some((run) => run.status !== "completed") && now - watch.polledAt >= LIST_MS) {
            watch.polledAt = now;
            app.store.invalidate(["gh", watch.repo, "runs", watch.branch ?? ""]);
        }
    }
    if (finalLogs.size > 1000) {
        finalLogs.clear();
    }
}

module.exports = { register };
