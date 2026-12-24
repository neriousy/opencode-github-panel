// Hand-written types for this plugin's own modules. Ambient (no import/export), attached to the
// same GhPanel namespace as the RPC data shapes.

declare namespace GhPanel {
    /** What `register(app)` of a feature module receives. */
    interface App {
        ctx: WindowContext;
        /** Lazy host services: destructure what a feature needs (`const { Layout } = app.services`). */
        services: WindowServices;
        rpc: RpcClient;
        store: QueryStore;
        repo: Repo;
        prefs: Prefs;
        nav: Nav;
        /** The plugin's messages in the interface language. */
        t: (key: string, params?: Record<string, any>) => string;
        /** Signals that ask the host to redraw: bump one after changing what a render reads. */
        signals: Signals;
        /** Asks for a redraw, as `signals.changed.Fire()`: the short form features call. */
        refresh(): void;
    }

    /** A signal this plugin fires, narrowed to what the modules use. */
    interface FireSignal {
        Fire(): void;
        Version(): number;
        /** Runs `listener` on every fire; the returned connection disconnects it. */
        Connect(listener: () => void): Connection;
    }

    interface Signals {
        /** Repository, query or preference data changed. */
        changed: FireSignal;
        /** The selected view, page or open tab changed. */
        nav: FireSignal;
    }

    type RpcRank = 0 | 1 | 2;

    interface RpcCallOptions {
        /** 0 writes, 1 reads the user waits for (default), 2 background refreshes. */
        rank?: RpcRank;
        /** A server key other than the routed session's. */
        server?: string;
        /** A folder other than the routed session's. */
        directory?: string;
    }

    interface RpcError extends Error {
        /** The server's error tag: "rpc.unavailable", "rpc.method_not_found", ... */
        type?: string;
    }

    interface RpcClient {
        /** Calls `github-panel.<method>` on the routed session's server and folder. */
        call(method: string, input?: any, options?: RpcCallOptions): Promise<any>;
        /** Subscribes to `rpc.github-panel.<name>` on every connected server; returns a disconnect. */
        on(name: string, listener: (data: any, event?: ServerEvent) => void): () => void;
        directory(): string;
        server(): string | undefined;
    }

    interface RpcWaiter {
        rank: RpcRank;
        start: () => void;
    }

    interface RpcPool {
        running: number;
        background: number;
        waiting: RpcWaiter[];
    }

    type QueryFetcher<T> = (rank: RpcRank) => Promise<T>;

    interface QueryOptions {
        /** How long an answer counts as fresh. Defaults to 30 seconds. */
        staleMs?: number;
        /** Forces a rank; otherwise the first read is 1 and a refresh of loaded data is 2. */
        rank?: RpcRank;
        /** False keeps the query from fetching (a view with nothing to ask yet). */
        enabled?: boolean;
    }

    interface QueryResult<T> {
        data: T | undefined;
        /** True once a fetch answered (with data, or null). */
        loaded: boolean;
        error: string | undefined;
        loading: boolean;
        version: number;
    }

    interface QueryEntry<T = any> extends QueryResult<T> {
        key: any[];
        id: string;
        /** Grows on every invalidation or optimistic write, so an in-flight answer can be dropped. */
        revision: number;
        staleAt: number;
        inflight: boolean;
        fetcher: QueryFetcher<T>;
        options: QueryOptions;
    }

    interface QueryStore {
        /**
         * The cached answer for `key`, starting a fetch when it is missing or stale. Safe in a
         * render: it returns synchronously and asks for a redraw when the answer lands. `fetcher`
         * receives the rank to use (2 for a refresh of data already loaded).
         */
        query<T>(key: any, fetcher: QueryFetcher<T>, options?: QueryOptions): QueryEntry<T>;
        /** Marks every query whose key starts with `prefix` stale and asks for a redraw. */
        invalidate(prefix: any): void;
        /** Writes an optimistic answer, as a write returns. */
        setData<T>(key: any, data: T): void;
        get<T>(key: any): QueryEntry<T> | undefined;
        /** Forgets every answer, as a change of server does: paths alone do not identify a checkout. */
        clear(): void;
        version(): number;
    }

    interface Prefs {
        get(): PrefsValue;
        /** Merges a patch into the stored preferences. */
        set(patch: Partial<PrefsValue>): void;
        update(fn: (draft: PrefsValue) => void): void;
        version(): number;
    }

    interface PrefsValue {
        /** The tab the main panel shows: changes, graph (History), pulls or issues. */
        view: string;
        graphScope?: "current" | "local" | "all";
        pullFilter: "open" | "all";
        issueState?: "open" | "closed" | "all";
        issueMine?: boolean;
        /** Whether the session header shows the branch chip. */
        headerChip: boolean;
        /** The preset each list opens with: a preset id such as "open", "mine" or "review". */
        prPreset?: string;
        issuePreset?: string;
        /** Searches the user saved as presets, per repository and list. */
        savedSearches?: SavedSearch[];
        /** When each list was last looked at, by `repo:kind`, in epoch milliseconds. */
        seen?: Record<string, number>;
        /** The sort of each list, by kind ("pr" or "issue"): a GitHub `sort:` value such as `created-desc`. */
        listSort?: Record<string, string>;
        /** One-line rows in the pull request and issue lists. */
        compactRows?: boolean;
        /** Show the split preview pane in Agent activity. */
        activityPreview?: boolean;
        /** Long comments, bot comments and resolved threads start folded in item tabs. */
        foldItems?: boolean;
        /** Comment texts the user reuses, per repository. */
        savedReplies?: SavedReplyValue[];
        /** The triage rules last used, by repository. */
        triageRules?: Record<string, string>;
        /** The issue each branch was started for, by `repo:branch`. */
        issueBranches?: Record<string, number>;
        /** New pull requests start as drafts. */
        prDraft?: boolean;
        [key: string]: any;
    }

    interface SavedSearch {
        id: string;
        repo: string;
        kind: "pr" | "issue";
        name: string;
        query: string;
    }

    interface SavedReplyValue extends SavedReply {
        id: string;
        repo: string;
    }

    type TabTarget =
        | { kind: "item"; repo: string; number: number }
        | { kind: "run"; repo: string; id: number }
        | { kind: "commit"; repo: string; sha: string };

    type ViewRenderer = (view: View, props: PanelProps) => UiNode | null | undefined;
    type TabRenderer = (view: View, props: PanelProps, target: TabTarget) => UiNode | null | undefined;
    type TabLabelRenderer = (view: View, props: PanelTabLabelProps, target: TabTarget) => UiNode | null | undefined;

    interface Nav {
        /** Main-tab bodies by view name; a feature adds its own (`nav.views.changes = ...`). */
        views: Record<string, ViewRenderer>;
        /** Bodies for pages opened over the tabs (inbox, runs, activity, board). */
        pages: Record<string, ViewRenderer>;
        /** Item-tab bodies by target kind: "item", "run" or "commit". */
        itemTabs: Record<string, TabRenderer>;
        /** Optional tab labels by target kind, instead of the default glyph and text. */
        labels: Record<string, TabLabelRenderer>;
        view(): string;
        page(): string | undefined;
        /** Shows a main-panel tab (Changes, History, Pull requests, Issues) and opens the panel. */
        show(view: string): void;
        /** Opens a page over the tabs (inbox, runs, activity, board). */
        showPage(page: string): void;
        closePage(): void;
        /**
         * Opens an issue or pull request in a tab of its own, on `section` when one is asked
         * for (a check chip opens Checks, a `/files` link opens Files).
         */
        openItem(item: { repo: string; number: number; kind?: ItemKind; section?: ItemSection }): void;
        /** Opens a workflow run's tab, on `job` when one is asked for. */
        openRun(run: { repo: string; id: number; job?: number }): void;
        openCommit(commit: { repo: string; sha: string }): void;
        openActivity(): void;
        openBoard(): void;
        openInbox(): void;
        openRuns(): void;
        /** Opens (or selects) the main Git panel tab. */
        openMain(): void;
        toggleMain(): void;
        /** The item kind an `openItem` call passed, before the item loads. */
        hint(instance: string): ItemKind | undefined;
        tabId(target: TabTarget): string;
        parseTab(instance: string): TabTarget | undefined;
        /** This panel's id: `main`. */
        panelId: string;
        /**
         * The section or job a call asked the tab to show, consumed by the first render (or
         * focus) that reads it.
         */
        focus(instance: string): NavFocus | undefined;
        /** Applies a focus request when the host reports that a tab was selected. */
        focusers: Record<string, (instance: string, target: TabTarget, want: NavFocus) => void>;
    }

    type ItemSection = "conversation" | "files" | "checks";

    interface NavFocus {
        section?: ItemSection;
        job?: number;
    }

    interface ProjectRef {
        id: string;
        /** The root checkout's folder. */
        root: string;
    }

    interface Repo {
        sessionId(): string | undefined;
        /** The routed session's folder. */
        directory(): string;
        /** The repository root, once the overview knows it. */
        cwd(): string;
        overview(): Overview | null | undefined;
        loading(): boolean;
        error(): string | undefined;
        remote(): Remote | null | undefined;
        /** "owner/repo" of the GitHub remote, when there is one. */
        slug(): string | undefined;
        branch(): string | null | undefined;
        upstream(): string | null | undefined;
        ahead(): number | undefined;
        behind(): number | undefined;
        defaultBranch(): string | null | undefined;
        files(): FileChange[] | undefined;
        fileCount(): number | undefined;
        operation(): Overview["operation"] | undefined;
        /** The open pull request whose head is the current branch, when one is known. */
        pull(): PullRequest | undefined;
        pulls(): Pulls | undefined;
        /** Reads the overview now (for a command that needs the repository). */
        overviewNow(): Promise<Overview | null>;
        /**
         * The pull request a branch stands for: its open one, else its last finished one while
         * the branch still points at that pull request's head. The default branch never shows one.
         */
        pullFor(pulls: Pulls | undefined, branch: string | null | undefined, tip?: string | null, defaultBranch?: string | null): PullRequest | undefined;
        /**
         * The project this session's folder belongs to, read from its server, when the folder is
         * a linked worktree of another checkout: `{ id, root }` (the project id and the root
         * checkout). Undefined in the root checkout or without a server answer.
         */
        project(): Promise<ProjectRef | undefined>;
        /** The linked worktree read by `project()`, once known; cheap enough for a render. */
        worktree(): ProjectRef | undefined;
        refresh(): void;
        invalidatePulls(): void;
    }
}