// Pure helpers of the pull request and issue lists (src/search.tsx): the presets and sorts,
// GitHub search qualifiers and their editing, the results' ages and what changed since the last
// visit. No host calls here beyond formatting, so it stays easy to read and test.

const PRESETS = Object.freeze({
    pr: Object.freeze([
        Object.freeze({ id: "open", query: "is:open" }),
        Object.freeze({ id: "mine", query: "is:open author:@me" }),
        Object.freeze({ id: "review", query: "is:open review-requested:@me" }),
        Object.freeze({ id: "draft", query: "is:open draft:true" }),
        Object.freeze({ id: "merged", query: "is:merged" }),
        Object.freeze({ id: "closed", query: "is:closed is:unmerged" }),
    ]),
    issue: Object.freeze([
        Object.freeze({ id: "open", query: "is:open" }),
        Object.freeze({ id: "assigned", query: "is:open assignee:@me" }),
        Object.freeze({ id: "created", query: "is:open author:@me" }),
        Object.freeze({ id: "mentioned", query: "is:open mentions:@me" }),
        Object.freeze({ id: "closed", query: "is:closed" }),
    ]),
});

const SORTS = Object.freeze([
    Object.freeze({ id: "created-desc", key: "lists.sort.newest" }),
    Object.freeze({ id: "created-asc", key: "lists.sort.oldest" }),
    Object.freeze({ id: "updated-desc", key: "lists.sort.updated" }),
    Object.freeze({ id: "updated-asc", key: "lists.sort.leastUpdated" }),
    Object.freeze({ id: "comments-desc", key: "lists.sort.comments" }),
    Object.freeze({ id: "reactions-desc", key: "lists.sort.reactions" }),
    Object.freeze({ id: "interactions-desc", key: "lists.sort.interactions" }),
]);

const REVIEWS = Object.freeze(["approved", "changes_requested", "required", "none"]);
const DEFAULT_SORT = "created-desc";
const ROW = Object.freeze({ compact: 32, comfortable: 48 });

/** Qualifiers listed as removable chips; `sort:` shows in the sort menu instead. */
const CHIP_KEYS = new Set([
    "is", "label", "author", "assignee", "milestone", "review", "draft", "no", "mentions",
    "involves", "commenter", "review-requested", "reviewed-by", "base", "head", "created",
    "updated", "closed", "merged", "comments", "reactions", "linked", "in", "state", "type", "reason",
]);

/**
 * @typedef {Object} Qualifier
 * @property {string} key
 * @property {string} value
 * @property {boolean} negated
 * @property {number} start
 * @property {number} end
 */

/** @param {string} text @returns {Qualifier[]} */
function qualifiers(text) {
    /** @type {Qualifier[]} */
    const found = [];
    const pattern = /(^|\s)(-?)([a-z-]+):(?:"([^"]*)"?|(\S+))/gi;
    let match = pattern.exec(text);
    while (match !== null) {
        found.push({
            key: (match[3] || "").toLowerCase(),
            value: match[4] === undefined ? match[5] || "" : match[4],
            negated: match[2] === "-",
            start: match.index + (match[1] || "").length,
            end: match.index + match[0].length,
        });
        match = pattern.exec(text);
    }
    return found;
}

/** The search without some of its qualifiers; removed from the end first so earlier positions stay valid. */
function strip(text, remove) {
    const kept = remove.reduceRight((rest, item) => rest.slice(0, item.start) + rest.slice(item.end), text);
    return kept.replace(/\s+/g, " ").trim();
}

/** A value as GitHub search syntax writes it: quoted when it has a space or a quote. */
function formatValue(value) {
    return /[\s"]/.test(value) ? `"${value.replaceAll('"', "")}"` : value;
}

/** A qualifier the user is still typing: a key without a value, or an open quote. */
function incomplete(text) {
    return /(^|\s)-?[a-z-]+:$/i.test(text.trimEnd()) || (text.match(/"/g)?.length ?? 0) % 2 === 1;
}

/**
 * The word under the caret: a qualifier's key and partial value, or a bare word that may become a key.
 * @param {string} text
 * @param {number} caret
 * @returns {{ start: number, end: number, negated: string, key: string | undefined, value: string } | undefined}
 */
function tokenAt(text, caret) {
    const before = text.slice(0, caret);
    const quoted = /(^|\s)(-?)([a-z-]+):"([^"]*)$/i.exec(before);
    const match = quoted === null ? /(^|\s)(-?)(?:([a-z-]+):)?([^\s"]*)$/i.exec(before) : quoted;
    if (match === null) {
        return undefined;
    }
    const tail = (quoted === null ? /^\S*/ : /^[^"]*"?/).exec(text.slice(caret));
    return {
        start: match.index + (match[1] || "").length,
        end: caret + (tail === null ? 0 : tail[0].length),
        negated: match[2] || "",
        key: match[3] === undefined ? undefined : match[3].toLowerCase(),
        value: match[4] || "",
    };
}

/** The character index of a UTF-8 byte offset in `text`, as the editor reports selections. */
function charIndex(text, bytes) {
    let offset = 0;
    let index = 0;
    for (const character of text) {
        if (offset >= bytes) {
            return index;
        }
        const point = character.codePointAt(0) ?? 0;
        offset += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
        index += character.length;
    }
    return index;
}

/** The UTF-8 byte offset of a character index in `text`, for an editor selection. */
function byteIndex(text, chars) {
    let offset = 0;
    let index = 0;
    for (const character of text) {
        if (index >= chars) {
            break;
        }
        const point = character.codePointAt(0) ?? 0;
        offset += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
        index += character.length;
    }
    return offset;
}

/** "now", "3m", "2h", "5d", "3mo", "2y": the short age the rows show. */
function shortAgo(when) {
    const at = typeof when === "number" ? when : Date.parse(when);
    if (!Number.isFinite(at)) {
        return "";
    }
    const seconds = Math.max(0, Date.now() - at) / 1000;
    if (seconds < 60) return "now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
    if (seconds < 86_400 * 30) return `${Math.floor(seconds / 86_400)}d`;
    if (seconds < 86_400 * 365) return `${Math.floor(seconds / (86_400 * 30))}mo`;
    return `${Math.floor(seconds / (86_400 * 365))}y`;
}

/** What a row changed since the last visit: opened since, updated since, or nothing. */
function freshness(since, item) {
    if (since === undefined) {
        return undefined;
    }
    if (Date.parse(item.created) > since) {
        return "new";
    }
    if (Date.parse(item.updated) > since) {
        return "updated";
    }
    return undefined;
}

/** A shift-click's range added to or taken from the selection. */
function toggleRange(selected, numbers, index, anchor, range) {
    const number = numbers[index];
    if (number === undefined) {
        return new Set(selected);
    }
    const on = !selected.has(number);
    const from = range && anchor !== undefined ? Math.min(anchor, index) : index;
    const to = range && anchor !== undefined ? Math.max(anchor, index) : index;
    const span = numbers.slice(from, to + 1);
    return on ? new Set([...selected, ...span]) : new Set([...selected].filter((item) => !span.includes(item)));
}

/** Issues or pull requests as a compact Markdown list for the agent: number, state, title, labels and author. */
function itemList(repo, kind, items) {
    return [
        `${items.length} ${kind === "pr" ? "pull requests" : "issues"} in ${repo}:`,
        "",
        ...items.map(
            (item) =>
                `- #${item.number} (${item.state.toLowerCase()}) ${item.title}${item.labels.length > 0 ? ` [${item.labels.map((label) => label.name).join(", ")}]` : ""} · @${item.author}`
        ),
    ].join("\n");
}

/** @param {GhPanel.App} app @param {string} kind @param {number} count */
function noun(app, kind, count) {
    return app.t(`lists.noun.${kind}`, { count });
}

/** The saved searches of one repository and kind. */
function savedFor(app, repo, kind) {
    const saved = app.prefs.get().savedSearches;
    return Array.isArray(saved) ? saved.filter((entry) => entry.repo === repo && entry.kind === kind) : [];
}

/** Which preset or saved search the list starts from; the stored one, else the first preset. */
function baseOf(app, kind, repo) {
    const saved = savedFor(app, repo, kind);
    const stored = kind === "pr" ? app.prefs.get().prPreset : app.prefs.get().issuePreset;
    const entry = saved.find((item) => `saved:${item.id}` === stored);
    if (entry !== undefined) {
        return { id: `saved:${entry.id}`, query: entry.query, saved: entry };
    }
    const preset = PRESETS[kind].find((item) => item.id === stored) ?? PRESETS[kind][0];
    return { id: preset.id, query: preset.query };
}

/** @param {GhPanel.App} app @param {string} kind @param {string} id */
function presetName(app, kind, id) {
    return app.t(`lists.preset.${kind}.${id}`);
}

/** The stored sort of one list, as the menu chose it. */
function storedSortOf(app, kind) {
    const stored = app.prefs.get().listSort;
    return stored !== undefined && typeof stored[kind] === "string" ? stored[kind] : DEFAULT_SORT;
}

/** The sort the list uses: one typed into the search wins over the stored one. */
function sortIdOf(app, kind, search) {
    const typed = qualifiers(search).filter((item) => item.key === "sort" && !item.negated);
    const last = typed[typed.length - 1];
    if (last !== undefined) {
        return last.value;
    }
    return storedSortOf(app, kind);
}

/** @param {GhPanel.App} app @param {string} id */
function sortLabel(app, id) {
    const known = SORTS.find((item) => item.id === id);
    return known === undefined ? app.t("lists.sort.custom") : app.t(known.key);
}

/** @param {string} sort */
function timeField(sort) {
    return sort.startsWith("updated") ? "updated" : "created";
}

/** The GitHub search the list asks for. */
function composeQuery(base, search, storedSort) {
    const typedSort = qualifiers(search).some((item) => item.key === "sort" && !item.negated);
    return `${base} ${search}${typedSort ? "" : ` sort:${storedSort}`}`.replace(/\s+/g, " ").trim();
}

/** The applied search without its sort, as a saved search keeps it. */
function savedQuery(base, search) {
    const text = `${base} ${search}`;
    return strip(text, qualifiers(text).filter((item) => item.key === "sort"));
}

/** @param {string} value */
function normalize(value) {
    return value.replace(/\s+/g, " ").trim();
}

/** Whether the current filters are worth saving under a name of their own. */
function savable(app, kind, repo, base, search) {
    const current = normalize(savedQuery(base, search));
    if (current === normalize(base)) {
        return false;
    }
    return ![...PRESETS[kind], ...savedFor(app, repo, kind)].some((item) => normalize(item.query) === current);
}

/** The filters shown as removable chips. @param {string} search */
function chipsOf(search) {
    return qualifiers(search).filter((item) => CHIP_KEYS.has(item.key));
}

module.exports = {
    PRESETS,
    SORTS,
    REVIEWS,
    DEFAULT_SORT,
    ROW,
    qualifiers,
    strip,
    formatValue,
    incomplete,
    tokenAt,
    charIndex,
    byteIndex,
    shortAgo,
    freshness,
    toggleRange,
    itemList,
    noun,
    savedFor,
    baseOf,
    presetName,
    sortIdOf,
    storedSortOf,
    sortLabel,
    timeField,
    composeQuery,
    savedQuery,
    normalize,
    savable,
    chipsOf,
};
