// The first prompt of a triage session: what to go through, the user's rules and saved replies,
// and how to work through them in batches (src/plan.ts triagePrompt). The prompt is English, like
// the one the Electron GUI builds.

const MAX_BATCH = 100;
const BATCH = 20;

/**
 * @typedef {{ repo: string, kind: "issue" | "pr", query: string | null, numbers: number[], total: number, rules: string, replies: { name: string, body: string }[], batch: number }} TriageStart
 */

/** @param {TriageStart} input */
function triagePrompt(input) {
    const noun = input.kind === "pr" ? "pull requests" : "issues";
    const what = input.query
        ? [
              `The ${input.total} ${noun} matching this search, in this order:`,
              "",
              "```",
              input.query,
              "```",
              "",
              `First list them all: call the github_panel \`search\` tool with repo "${input.repo}", exactly this query and limit 100, and follow its cursor to the last page. Work through that fixed list; don't search again between batches, since items the user closes drop out of the results and would shift the pages.`,
          ]
        : [`These ${input.numbers.length} ${noun}: ${input.numbers.map((number) => `#${number}`).join(", ")}.`];
    const replies =
        input.replies.length > 0
            ? [
                  "",
                  "## Saved replies",
                  "",
                  "Use these replies, word for word, where the rules call for them (fill in only what a reply leaves for you to fill in):",
                  ...input.replies.flatMap((reply) => ["", `### ${reply.name}`, "", reply.body.trim()]),
              ]
            : [];
    return [
        `Triage ${noun} in ${input.repo} with me, using the github_panel tools. I review every change you propose in the GitHub panel.`,
        "",
        "## What to go through",
        "",
        ...what,
        "",
        "## My rules",
        "",
        input.rules.trim() || "(No rules given: propose only what is clearly right, such as labels that fit and duplicates.)",
        ...replies,
        "",
        "## How to work",
        "",
        `- Work in batches of ${input.batch} items. Read each item's search line, and call \`view\` when the title and labels are not enough to decide.`,
        "- Only propose. Use the github_panel \`comment\`, \`close\`, \`reopen\`, \`label\` and \`assign\` tools: each queues proposals that I approve, edit or skip. Never write to GitHub any other way: no gh in the shell, no API calls.",
        "- Give every proposal a short \`note\` saying why; I see it next to the action.",
        "- Put identical actions in one tool call: all the numbers that get the same close reason and reply, or the same labels, go together.",
        "- When no rule applies or you are not sure, leave the item alone and mention it in the batch summary instead of guessing.",
        `- After each batch, call the \`actions\` tool with \`wait: true\` and \`reviewed\` set to every number you looked at in the batch, including the ones you left alone. It returns once I have decided, with what I approved, skipped and edited. If it returns while proposals still wait, call it again the same way. Don't stop to ask me between batches.`,
        "- Learn from my skips and edits before the next batch: follow how I changed your proposals, and don't propose what I skipped again.",
        "- When every item is done, stop and summarize: what I approved, what I skipped, and the items you left alone with the reason for each.",
    ].join("\n");
}

module.exports = { triagePrompt, MAX_BATCH, BATCH };
