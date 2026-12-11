// Start working on an issue, create pull request, new issue, agent sessions (pre-review, work on it, CI job), triage dialog.

const ui = require("@opencode/ui");

/** @param {GhPanel.App} app */
function register(app) {}

/** Opens the Start working dialog for an issue. @param {GhPanel.App} app @param {GhPanel.Item | { repo: string, number: number, title: string }} issue */
async function startWork(app, issue) {}

/** Opens the Create pull request dialog for the current branch. @param {GhPanel.App} app */
async function createPullRequest(app) {}

/** Starts a new agent session in the routed session's folder with a first prompt, opened in a background tab. @param {GhPanel.App} app @param {{ title: string, prompt: string, directory?: string }} spec */
async function startSession(app, spec) {}

/** Quotes text into the composer of the routed session. @param {GhPanel.App} app @param {string} text */
function addToChat(app, text) {}

/** Opens the triage dialog. @param {GhPanel.App} app @param {{ kind: "pr" | "issue", repo: string, query: string | null, numbers: number[], total: number }} input */
async function openTriage(app, input) {}

module.exports = { register, startWork, createPullRequest, startSession, addToChat, openTriage };
