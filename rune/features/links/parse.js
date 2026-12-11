// Reads GitHub links and references: the github.com URLs the timeline renders as links, and the
// `#123` / `owner/repo#123` mentions the Electron panel turned into issue and pull request links.
// Ported from findRefs, parseGitHubLink and parseItemUrl in src/git.ts.

const URL = /https?:\/\/(?:www\.)?github\.com\/[^\s)\]>"'`]+/g;
// A URL's trailing sentence punctuation is not part of it.
const TRAILING = /[.,;:!?]+$/;
const PATH = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(.+)$/;
const ITEM = /^(?:issues|pull)\/(\d+)(\/files)?/;
const PULL = /^pull\//;
const COMMIT = /^(?:pull\/\d+\/commits|commit)\/([0-9a-f]{7,40})/;
const RUN = /^actions\/runs\/(\d+)(?:\/(?:job|jobs)\/(\d+))?/;
// `#123` or `owner/repo#123`, not inside a word, a path or an HTML entity such as `&#123;`.
const REF = /(?:([\w.-]+\/[\w.-]+))?#(\d{1,7})\b/g;
const BEFORE = /[\w/#&.-]/;

/**
 * An issue or pull request. `type` is the kind its URL states; a bare reference leaves it open,
 * because GitHub numbers issues and pull requests together.
 * @typedef {Object} ItemLink
 * @property {"item"} kind
 * @property {string} repo
 * @property {number} number
 * @property {GhPanel.ItemKind | undefined} type
 * @property {boolean} files
 */

/**
 * @typedef {Object} CommitLink
 * @property {"commit"} kind
 * @property {string} repo
 * @property {string} sha
 */

/**
 * @typedef {Object} RunLink
 * @property {"run"} kind
 * @property {string} repo
 * @property {number} id
 * @property {number | undefined} job
 */

/** @typedef {ItemLink | CommitLink | RunLink} GitHubLink */

/**
 * What a github.com link points at that the panel can show itself.
 * @param {string} href
 * @returns {GitHubLink | undefined}
 */
function parseGitHubLink(href) {
    const match = PATH.exec(href.trim());
    if (match === null) {
        return undefined;
    }
    const repo = `${match[1]}/${match[2]}`;
    const rest = match[3].split(/[?#]/)[0];
    const commit = COMMIT.exec(rest);
    if (commit !== null) {
        return { kind: "commit", repo, sha: commit[1] };
    }
    const run = RUN.exec(rest);
    if (run !== null) {
        return { kind: "run", repo, id: Number(run[1]), job: run[2] === undefined ? undefined : Number(run[2]) };
    }
    const item = ITEM.exec(rest);
    if (item !== null) {
        return {
            kind: "item",
            repo,
            number: Number(item[1]),
            type: PULL.test(rest) ? "pr" : "issue",
            files: item[2] !== undefined,
        };
    }
    return undefined;
}

/**
 * The GitHub links in a piece of text, in the order they appear and without duplicates. A bare
 * `#123` resolves against `repo`; without one it is left out.
 * @param {string} text
 * @param {string | undefined} repo the repository the text belongs to
 * @returns {GitHubLink[]}
 */
function references(text, repo) {
    /** @type {{ index: number, link: GitHubLink }[]} */
    const found = [];
    for (const match of text.matchAll(URL)) {
        const link = parseGitHubLink(match[0].replace(TRAILING, ""));
        if (link !== undefined) {
            found.push({ index: match.index === undefined ? 0 : match.index, link });
        }
    }
    for (const match of text.matchAll(REF)) {
        const index = match.index === undefined ? 0 : match.index;
        if (index > 0 && BEFORE.test(text.charAt(index - 1))) {
            continue;
        }
        const name = match[1] === undefined ? repo : match[1];
        if (name === undefined) {
            continue;
        }
        found.push({ index, link: { kind: "item", repo: name, number: Number(match[2]), type: undefined, files: false } });
    }
    found.sort((a, b) => a.index - b.index);
    /** @type {Map<string, number>} */
    const seen = new Map();
    /** @type {GitHubLink[]} */
    const links = [];
    for (const item of found) {
        const key = referenceOf(item.link);
        const at = seen.get(key);
        if (at === undefined) {
            seen.set(key, links.length);
            links.push(item.link);
            continue;
        }
        // A URL knows the kind its text only guesses, so it replaces a bare reference to the same target.
        const known = links[at];
        if (known.kind === "item" && item.link.kind === "item" && known.type === undefined && item.link.type !== undefined) {
            links[at] = item.link;
        }
    }
    return links;
}

/**
 * A link written the way a person names it: `owner/repo#123` for an issue or pull request, the
 * URL otherwise.
 * @param {GitHubLink} link
 * @returns {string}
 */
function referenceOf(link) {
    if (link.kind === "item") {
        return `${link.repo}#${link.number}`;
    }
    if (link.kind === "commit") {
        return `https://github.com/${link.repo}/commit/${link.sha}`;
    }
    return `https://github.com/${link.repo}/actions/runs/${link.id}`;
}

module.exports = { parseGitHubLink, references, referenceOf };
