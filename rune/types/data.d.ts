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

    /** A branch, tag or HEAD decoration on a commit (`log`). */
    interface Ref {
        name: string;
        kind: "head" | "local" | "remote" | "tag";
    }

    /** One commit of `log`, newest first. */
    interface Commit {
        hash: string;
        parents: string[];
        author: string;
        email: string;
        date: number;
        subject: string;
        refs: Ref[];
    }

    /** What the current branch has that no remote has yet (`outgoing`). */
    interface Outgoing {
        unpushed: Commit[];
        base: string | null;
        ahead: number;
    }

    /** A local or remote branch (`branches`). */
    interface Branch {
        name: string;
        remote: boolean;
        current: boolean;
        upstream: string | null;
        ahead: number;
        behind: number;
        gone: boolean;
        sha: string;
        date: number;
        subject: string;
        /** The folder of another worktree this local branch is checked out in. */
        worktree?: string;
    }

    /** One comment of a review thread. */
    interface ReviewThreadComment {
        id: string;
        author: string;
        body: string;
        created: string;
        hunk: string;
    }

    /** An inline review thread on a pull request. */
    interface ReviewThread {
        id: string;
        resolved: boolean;
        outdated: boolean;
        path: string;
        line: number | null;
        side: string;
        comments: ReviewThreadComment[];
    }

    /** A submitted review. */
    interface Review {
        id: string;
        author: string;
        state: string;
        body: string;
        submitted: string | null;
    }

    /** A pull request's reviews and inline review threads (`reviews`). */
    interface Reviews {
        reviews: Review[];
        threads: ReviewThread[];
        mine: boolean;
    }

    /** A changed file with its unified diff, when GitHub returns one (`prFiles`). */
    interface ChangedFile {
        path: string;
        previous: string | null;
        status: string;
        additions: number;
        deletions: number;
        patch: string | null;
    }

    /** One inline comment of a draft review. */
    interface DraftComment {
        id: string;
        path: string;
        line: number;
        side: "LEFT" | "RIGHT";
        startLine: number | null;
        body: string;
        source: "agent" | "user";
        edited: boolean;
    }

    /** A review kept by the server part until the user submits it (`reviewDrafts`). */
    interface DraftReview {
        sessionID: string;
        repo: string;
        number: number;
        sha: string;
        summary: string;
        event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
        note: string;
        source: "agent" | "user";
        comments: DraftComment[];
        createdAt: number;
        updatedAt: number;
    }

    type AgentKind = "comment" | "close" | "reopen" | "label" | "assign" | "uncomment" | "other";
    type AgentStatus = "proposed" | "approved" | "running" | "done" | "failed" | "skipped" | "undone";

    /** What an agent action does: the comment, the close reason, the labels or people to add and remove. */
    interface AgentPayload {
        body?: string;
        reason?: StateReason;
        duplicateOf?: number;
        add?: string[];
        remove?: string[];
        commentId?: number;
        /** The command line of a `gh` command the agent ran in the shell. */
        command?: string;
    }

    /** What running an action changed, for its undo. */
    interface AgentResult {
        commentId?: number;
        url?: string;
        reason?: StateReason;
        added?: string[];
        removed?: string[];
        noop?: boolean;
    }

    /** A GitHub write an agent proposed, ran or the user undid, per session (`agentActions`). */
    interface AgentAction {
        id: string;
        sessionID: string;
        batch: string;
        repo: string;
        number: number;
        item: "issue" | "pr" | null;
        title: string;
        kind: AgentKind;
        payload: AgentPayload;
        note: string;
        status: AgentStatus;
        error: string | null;
        result: AgentResult | null;
        source: "tool" | "shell" | "user";
        undoOf: string | null;
        undoneBy: string | null;
        edited?: boolean;
        original?: AgentPayload;
        round?: number;
        createdAt: number;
        updatedAt: number;
    }

    /** A triage run of a session, kept with its queue. */
    interface AgentTriage {
        repo: string;
        kind: "issue" | "pr";
        query: string | null;
        numbers: number[];
        rules: string;
        replies: SavedReply[];
        batch: number;
        total: number;
        round: number;
        reviewed: number[];
        checkedAt: number;
        createdAt: number;
    }

    /** One session's agent actions, whether its writes run without asking, and its triage run. */
    interface AgentQueue {
        auto: boolean;
        actions: AgentAction[];
        triage?: AgentTriage;
    }

    /** A comment text the user reuses, per repository. */
    interface SavedReply {
        name: string;
        body: string;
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