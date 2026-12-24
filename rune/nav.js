// The panel's navigation. The main tab's body comes from `nav.views`, pages opened over the tabs
// from `nav.pages`, and an issue, pull request, CI run or commit tab from `nav.itemTabs`.
//
// Item tabs are Rune instance tabs of the `tabs` panel: it has a `list`, and `Layout.OpenPanel("tabs", {
// instance })` opens one tab per instance id, keyed `<plugin>:<instance>` in the session's strip.
// The ids match the Electron tabs (src/tabs.ts): `ref~owner~repo~123`, `run~owner~repo~7`,
// `commit~owner~repo~<sha>` (`~` appears in no GitHub owner or repo name).

const PANEL = "main";
const TABS_PANEL = "tabs";
const { cap } = require("./limit.js");

/**
 * @param {WindowContext} ctx
 * @param {GhPanel.Prefs} prefs
 * @param {GhPanel.Signals} signals
 * @returns {GhPanel.Nav}
 */
function create(ctx, prefs, signals) {
    const Layout = ctx.GetService("Layout");
    const Sessions = ctx.GetService("Sessions");
    /** @type {Map<string, GhPanel.ItemKind>} */
    const hints = new Map();
    /** Sections and jobs a tab was asked to show, by instance, until it reads them. @type {Map<string, GhPanel.NavFocus>} */
    const focuses = new Map();
    /** @type {string | undefined} */
    let page;

    function session() {
        const routed = Sessions.Routed();
        return routed === undefined ? null : routed;
    }

    function open() {
        const current = session();
        if (current !== null) {
            Layout.OpenPanel(PANEL, { sessionId: current.id, mode: "select" });
        }
        signals.nav.Fire();
    }

    /**
     * @param {GhPanel.TabTarget} target
     * @returns {string}
     */
    function tabId(target) {
        const repo = target.repo.replace("/", "~");
        if (target.kind === "item") {
            return `ref~${repo}~${target.number}`;
        }
        if (target.kind === "run") {
            return `run~${repo}~${target.id}`;
        }
        return `commit~${repo}~${target.sha}`;
    }

    /**
     * @param {string} instance
     * @returns {GhPanel.TabTarget | undefined}
     */
    function parseTab(instance) {
        const match = /^(ref|run|commit)~([^~]+)~([^~]+)~([^~]+)$/.exec(instance);
        if (match === null) {
            return undefined;
        }
        const repo = `${match[2]}/${match[3]}`;
        const value = match[4];
        if (match[1] === "ref" && /^\d+$/.test(value)) {
            return { kind: "item", repo, number: Number(value) };
        }
        if (match[1] === "run" && /^\d+$/.test(value)) {
            return { kind: "run", repo, id: Number(value) };
        }
        if (match[1] === "commit" && /^[0-9a-f]{7,40}$/.test(value)) {
            return { kind: "commit", repo, sha: value };
        }
        return undefined;
    }

    /**
     * Remembers a section or job the tab should show when it renders (or is focused).
     * @param {string} instance
     * @param {GhPanel.NavFocus} want
     */
    function request(instance, want) {
        focuses.set(instance, { ...(focuses.get(instance) ?? {}), ...want });
        cap(focuses, 200);
    }

    /** @param {GhPanel.TabTarget} target */
    function openTab(target) {
        const current = session();
        // Keep the main tab's open page (activity, inbox, runs): instance tabs live beside it.
        if (current !== null) {
            Layout.OpenPanel(TABS_PANEL, { sessionId: current.id, instance: tabId(target), mode: "select" });
        }
        signals.nav.Fire();
    }

    /** @type {GhPanel.Nav} */
    const nav = {
        views: {},
        pages: {},
        itemTabs: {},
        labels: {},
        panelId: PANEL,
        view() {
            return prefs.get().view;
        },
        page() {
            return page;
        },
        show(view) {
            page = undefined;
            prefs.set({ view });
            open();
        },
        showPage(name) {
            page = name;
            open();
        },
        closePage() {
            page = undefined;
            signals.nav.Fire();
        },
        openItem(item) {
            /** @type {GhPanel.TabTarget} */
            const target = { kind: "item", repo: item.repo, number: item.number };
            const instance = tabId(target);
            if (item.kind !== undefined) {
                hints.set(instance, item.kind);
                cap(hints, 200);
            }
            if (item.section !== undefined) {
                request(instance, { section: item.section });
            }
            openTab(target);
        },
        openRun(run) {
            const target = /** @type {GhPanel.TabTarget} */ ({ kind: "run", repo: run.repo, id: run.id });
            if (run.job !== undefined) {
                request(tabId(target), { job: run.job });
            }
            openTab(target);
        },
        openCommit(commit) {
            openTab({ kind: "commit", repo: commit.repo, sha: commit.sha });
        },
        openActivity() {
            nav.showPage("activity");
        },
        openBoard() {
            nav.showPage("board");
        },
        openInbox() {
            nav.showPage("inbox");
        },
        openRuns() {
            nav.showPage("runs");
        },
        openMain() {
            page = undefined;
            const current = session();
            if (current !== null) {
                Layout.OpenPanel(PANEL, { sessionId: current.id, mode: "select" });
            }
            signals.nav.Fire();
        },
        toggleMain() {
            page = undefined;
            Layout.TogglePanel(PANEL);
            signals.nav.Fire();
        },
        hint(instance) {
            return hints.get(instance);
        },
        focus(instance) {
            const want = focuses.get(instance);
            if (want === undefined) {
                return undefined;
            }
            focuses.delete(instance);
            return want;
        },
        focusers: {},
        tabId,
        parseTab,
    };
    return nav;
}

module.exports = { create, PANEL };