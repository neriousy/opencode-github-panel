// A run row in the runs page and a job's steps in its run tab, as the Electron panel's RunRow,
// RunStatus and Steps (src/pr.tsx, src/run.tsx).

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const actions = require("./actions.js");
const { cap } = require("../../limit.js");

const TITLE = Object.freeze({ size: 13, weight: "medium", lineHeight: 18, noWrap: true, truncate: true, shrink: true, minW: 0 });
const SUB = Object.freeze({ size: 13, lineHeight: 18, noWrap: true, truncate: true, shrink: true, minW: 0 });
const META = Object.freeze({ size: 11, lineHeight: 16, color: "text-faint", noWrap: true, truncate: true });
const STEP = Object.freeze({ size: 12, lineHeight: 16, grow: 1, minW: 0, truncate: true });

/** A job's passed steps fold behind one row until asked for. @type {Map<string, boolean>} */
const passed = new Map();

/**
 * One workflow run: its status, workflow and title, then its event, branch, commit and age.
 * @param {GhPanel.App} app
 * @param {string} repo
 * @param {GhPanel.Run} run
 * @param {boolean} showBranch
 */
function runRow(app, repo, run, showBranch) {
    const anchor = `ghp-run-menu-${run.id}`;
    const open = () => app.nav.openRun({ repo, id: run.id });
    const attempt = run.attempt > 1 ? ` · ${app.t("runs.attempt", { count: run.attempt })}` : "";
    const subject = `${showBranch && run.branch !== "" ? `${run.branch} · ` : ""}${run.event} · ${run.sha.slice(0, 7)} · ${widgets.ago(app, run.created)}${attempt}`;
    return ui.row(
        {
            key: `ghp-run-${run.id}`,
            w: "full",
            gap: 8,
            align: "center",
            pl: 10,
            pr: 4,
            py: 5,
            radius: 8,
            hover: "surface-hover",
        },
        [
            ui.row(
                {
                    key: `ghp-run-open-${run.id}`,
                    role: "button",
                    label: `${run.workflow} · ${run.title}`,
                    help: run.title,
                    grow: 1,
                    minW: 0,
                    gap: 9,
                    align: "center",
                    onPress: open,
                },
                [
                    widgets.runIcon(run.status, run.conclusion, 16),
                    ui.col({ grow: 1, minW: 0, gap: 1 }, [
                        ui.row({ gap: 6, align: "center", minW: 0 }, [
                            ui.text(run.workflow, TITLE),
                            ui.text(run.title, SUB, { color: "text-faint", grow: 1 }),
                        ]),
                        ui.text(subject, META),
                    ]),
                ]
            ),
            ui.iconButton({
                key: anchor,
                icon: "outline-dots",
                label: app.t("action.more"),
                size: "small",
                variant: "ghost",
                menuTrigger: true,
                onPress: () => actions.menu(app, repo, run, anchor),
            }),
        ]
    );
}

/**
 * A job's steps: when some failed, the steps that passed fold behind one row.
 * @param {GhPanel.App} app
 * @param {string} runKey
 * @param {GhPanel.Job} job
 */
function steps(app, runKey, job) {
    const key = `${runKey}:steps:${job.id}`;
    const someFailed = job.steps.some((step) => step.conclusion === "failure");
    const showAll = !someFailed || passed.get(key) === true;
    const isPassed = (step) => step.status === "completed" && step.conclusion !== "failure";
    const hidden = someFailed && !showAll ? job.steps.filter(isPassed).length : 0;
    const children = job.steps
        .filter((step) => showAll || !isPassed(step))
        .map((step) => {
            const failed = step.conclusion === "failure";
            return ui.row({ key: `ghp-step-${job.id}-${step.number}`, w: "full", h: 22, gap: 8, align: "center", pl: 22, pr: 10 }, [
                widgets.runIcon(step.status, step.conclusion, 12),
                ui.text(step.name, STEP, { color: failed ? "status-danger" : "text-weak", weight: failed ? "semibold" : "regular" }),
            ]);
        });
    if (hidden > 0) {
        children.push(
            ui.row({ key: `ghp-steps-more-row-${job.id}`, w: "full", pl: 22, py: 1 }, [
                ui.button({
                    key: `ghp-steps-more-${job.id}`,
                    text: app.t("runs.showPassed", { count: hidden }),
                    size: "small",
                    variant: "ghost",
                    onPress: () => {
                        passed.set(key, true);
                        cap(passed, 300);
                        app.signals.changed.Fire();
                    },
                }),
            ])
        );
    }
    if (someFailed && showAll) {
        children.push(
            ui.row({ key: `ghp-steps-hide-row-${job.id}`, w: "full", pl: 22, py: 1 }, [
                ui.button({
                    key: `ghp-steps-hide-${job.id}`,
                    text: app.t("runs.hidePassed"),
                    size: "small",
                    variant: "ghost",
                    onPress: () => {
                        passed.set(key, false);
                        app.signals.changed.Fire();
                    },
                }),
            ])
        );
    }
    return ui.col({ key: `ghp-steps-${job.id}`, w: "full", gap: 1, pt: 2, pb: 4 }, children);
}

/**
 * How long a job ran, or has run so far.
 * @param {GhPanel.App} app
 * @param {string | null} started
 * @param {string | null} completed
 */
function duration(app, started, completed) {
    if (started === null || started === "") {
        return "";
    }
    const from = Date.parse(started);
    const to = completed === null ? Date.now() : Date.parse(completed);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
        return "";
    }
    const seconds = Math.max(0, Math.round((to - from) / 1000));
    if (seconds < 60) {
        return app.t("runs.duration.seconds", { seconds });
    }
    return app.t("runs.duration.minutes", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

module.exports = { runRow, steps, duration };
