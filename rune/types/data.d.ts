// Hand-written shapes of the server part's RPC data (../src/schemas.ts), only what this
// half reads. Keep in sync with the schemas; the server validates inputs and outputs.

declare namespace GhPanel {
    interface FileChange {
        path: string;
        origPath: string | null;
        /** Porcelain v2 index status: M, A, D, R, C, T, U or "." for unchanged. */
        index: string;
        /** Porcelain v2 work tree status, with "?" for untracked files. */
        worktree: string;
        conflicted: boolean;
        untracked: boolean;
    }

    interface Remote {
        name: string;
        owner: string;
        repo: string;
        /** https://github.com/<owner>/<repo> */
        web: string;
    }

    interface Overview {
        root: string;
        name: string;
        branch: string | null;
        head: string | null;
        upstream: string | null;
        ahead: number;
        behind: number;
        remote: Remote | null;
        defaultBranch: string | null;
        operation: "merge" | "rebase" | "am" | "cherry-pick" | "revert" | null;
        stashes: number;
        files: FileChange[];
    }

    interface Label {
        name: string;
        color: string;
    }

    /** What the signed-in user may do with an item, as GitHub answers it. */
    interface Can {
        close: boolean;
        reopen: boolean;
        merge: boolean;
    }

    interface PullRequest {
        number: number;
        title: string;
        state: "OPEN" | "CLOSED" | "MERGED";
        draft: boolean;
        url: string;
        head: string;
        /** The head branch lives in a fork. */
        cross: boolean;
        base: string;
        author: string;
        review: string | null;
        checks: "success" | "failure" | "pending" | "none";
        updated: string;
        sha?: string;
        can?: Can;
    }

    interface Pulls {
        /** Why pull requests could not be read: gh missing, not signed in, or not a GitHub repository. */
        error: string | null;
        items: PullRequest[];
    }

    type ItemState = "OPEN" | "CLOSED" | "MERGED";
    type ItemKind = "issue" | "pr";
    type StateReason = "completed" | "not_planned" | "duplicate";

    interface ItemRef {
        repo: string;
        number: number;
    }

    interface Check {
        name: string;
        state: "success" | "failure" | "pending" | "skipped";
        url: string | null;
    }

    interface Comment {
        author: string;
        body: string;
        created: string;
    }

    interface ItemPull {
        head: string;
        sha: string;
        requested: string[];
        base: string;
        cross: boolean;
        additions: number;
        deletions: number;
        files: number;
        review: string | null;
        mergeable: string;
        checks: Check[];
    }

    interface Item {
        kind: ItemKind;
        repo: string;
        number: number;
        title: string;
        state: ItemState;
        reason?: StateReason;
        draft: boolean;
        url: string;
        author: string;
        body: string;
        labels: Label[];
        assignees: string[];
        milestone: string | null;
        created: string;
        updated: string;
        comments: Comment[];
        pr: ItemPull | null;
        links?: ItemRef[];
        can?: Can;
    }

    interface SearchItem {
        kind: ItemKind;
        repo: string;
        number: number;
        title: string;
        state: ItemState;
        reason?: StateReason;
        draft: boolean;
        url: string;
        author: string;
        labels: Label[];
        comments: number;
        created: string;
        updated: string;
        head: string | null;
        base: string | null;
        review: string | null;
        checks: "success" | "failure" | "pending" | "none";
        can?: Can;
    }

    interface SearchPage {
        total: number;
        items: SearchItem[];
        cursor: string | null;
    }

    interface Run {
        id: number;
        title: string;
        workflow: string;
        status: string;
        conclusion: string;
        branch: string;
        event: string;
        sha: string;
        created: string;
        url: string;
        attempt: number;
    }

    interface Step {
        number: number;
        name: string;
        status: string;
        conclusion: string;
    }

    interface Job {
        id: number;
        name: string;
        status: string;
        conclusion: string;
        started: string | null;
        completed: string | null;
        steps: Step[];
    }

    interface RunDetails {
        run: Run;
        jobs: Job[];
    }

    interface InboxEntry {
        /** The notification thread, for marking it read; null for entries that come from a search. */
        thread: string | null;
        repo: string;
        number: number | null;
        kind: "issue" | "pr" | "other";
        title: string;
        reason: string;
        updated: string;
        unread: boolean;
        url: string;
    }

    interface Inbox {
        error: string | null;
        notifications: InboxEntry[];
        reviews: InboxEntry[];
        assigned: InboxEntry[];
        authored: InboxEntry[];
    }

    interface PullChecks {
        number: number;
        checks: "success" | "failure" | "pending" | "none";
    }

    /** The server part's events, by name (rpc.github-panel.<name>). */
    interface ChangedEvent {
        cwd: string;
        remote?: boolean;
        /** Only the pull requests the panel lists changed. */
        pulls?: boolean;
    }

    interface ItemEvent {
        repo: string;
        number: number;
        state?: ItemState;
        reason?: StateReason;
    }

    interface RunEvent {
        repo: string;
        id: number;
    }

    interface AgentEvent {
        sessionID: string;
    }
}