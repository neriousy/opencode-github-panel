// Qualifier suggestions for the search field (src/search.tsx): the keys of GitHub search syntax
// and, after a key, the repository's labels, people, milestones and the fixed values.

const query = require("./query.js");

/** @typedef {{ kind: "pr" | "issue", focused: boolean, suggesting: boolean, text: string, caret: number }} ListState */
/** @typedef {{ labels: GhPanel.Label[], people: string[], milestones: string[] }} RepoMeta */

const KEY_HINTS = {
    is: "lists.key.is",
    label: "lists.key.label",
    author: "lists.key.author",
    assignee: "lists.key.assignee",
    milestone: "lists.key.milestone",
    review: "lists.key.review",
    draft: "lists.key.draft",
    sort: "lists.key.sort",
    no: "lists.key.no",
};

/**
 * @param {GhPanel.App} app
 * @param {ListState} state
 * @param {RepoMeta | undefined} meta
 */
function suggestionsOf(app, state, meta) {
    if (!state.focused || !state.suggesting) {
        return [];
    }
    const token = query.tokenAt(state.text, state.caret);
    if (token === undefined) {
        return [];
    }
    if (token.key === undefined) {
        const word = token.value.toLowerCase();
        if (word === "") {
            return [];
        }
        return Object.keys(KEY_HINTS)
            .filter((key) => (state.kind === "pr" || (key !== "review" && key !== "draft")) && key.startsWith(word))
            .map((key) => ({ insert: `${token.negated}${key}:`, complete: false, text: `${key}:`, hint: app.t(KEY_HINTS[key]) }));
    }
    const key = token.key;
    const needle = token.value.toLowerCase();
    return valuesOf(app, state.kind, key, meta)
        .filter((option) => option.value.toLowerCase().includes(needle))
        .sort((a, b) => Number(b.value.toLowerCase().startsWith(needle)) - Number(a.value.toLowerCase().startsWith(needle)))
        .slice(0, 50)
        .map((option) => ({
            insert: `${token.negated}${key}:${query.formatValue(option.value)} `,
            complete: true,
            text: option.value,
            hint: option.hint,
            label: option.label,
        }));
}

/**
 * @param {GhPanel.App} app
 * @param {"pr" | "issue"} kind
 * @param {string} key
 * @param {RepoMeta | undefined} meta
 * @returns {{ value: string, label?: GhPanel.Label, hint?: string }[]}
 */
function valuesOf(app, kind, key, meta) {
    if (key === "is") {
        return (kind === "pr" ? ["open", "closed", "merged", "unmerged", "draft"] : ["open", "closed"]).map((value) => ({ value }));
    }
    if (key === "label") {
        return (meta === undefined ? [] : meta.labels).map((label) => ({ value: label.name, label }));
    }
    if (key === "author" || key === "assignee") {
        return ["@me", ...(meta === undefined ? [] : meta.people)].map((value) => ({ value, hint: value === "@me" ? app.t("lists.me") : undefined }));
    }
    if (key === "milestone") {
        return (meta === undefined ? [] : meta.milestones).map((value) => ({ value }));
    }
    if (key === "review") {
        return query.REVIEWS.map((value) => ({ value, hint: app.t(`lists.reviewOption.${value}`) }));
    }
    if (key === "draft") {
        return ["true", "false"].map((value) => ({ value }));
    }
    if (key === "sort") {
        return query.SORTS.map((item) => ({ value: item.id, hint: app.t(item.key) }));
    }
    if (key === "no") {
        return ["label", "assignee", "milestone"].map((value) => ({ value }));
    }
    return [];
}


module.exports = { suggestionsOf };
