// The inline diff under an expanded file in the Changes view: the server part's `diff` output,
// drawn as a diff-highlighted code block. `ui.diffView` needs a host DiffDocument, which this
// build does not display from an RPC patch, so this uses the same raw patch the Electron panel's
// Code view shows.

const ui = require("@opencode/ui");

const LIMIT = 200_000;
const MAX_LINES = 20;

/**
 * The diff box of one file, with the loading, error and empty states the Electron panel shows.
 * @param {GhPanel.App} app
 * @param {GhPanel.FileChange} file
 * @param {boolean} staged
 */
function block(app, file, staged) {
    const cwd = app.repo.cwd();
    // A content edit leaves the file's status alone, so an open diff refreshes on its own pace.
    const entry = app.store.query(
        ["changes", cwd, "diff", file.path, staged, file.untracked],
        (rank) => app.rpc.call("diff", { cwd, path: file.path, staged, untracked: file.untracked }, { rank }),
        { staleMs: 4_000 }
    );
    return ui.box({ key: `ghp-diff-${file.path}`, w: "full", pl: 16, pr: 8, pb: 6 }, [
        ui.frame(
            { key: `ghp-diff-frame-${file.path}`, w: "full", border: "border-weak", radius: 6, clip: true },
            content(entry)
        ),
    ]);
}

/**
 * @param {GhPanel.QueryEntry<any>} entry
 */
function content(entry) {
    if (entry.data === undefined) {
        if (entry.error !== undefined) {
            return [
                ui.box({ w: "full", pad: 8 }, [
                    ui.text(entry.error, { size: 12, lineHeight: 18, color: "text-faint", wrap: true }),
                ]),
            ];
        }
        return [ui.box({ w: "full", pad: 8 }, [ui.loader({ size: 12 })])];
    }
    const text = String(entry.data);
    const patch = text.length > LIMIT ? `${text.slice(0, LIMIT)}\n…` : text;
    if (patch.trim() === "") {
        return [ui.box({ w: "full", pad: 8 }, [ui.text("—", { size: 12, lineHeight: 18, color: "text-faint" })])];
    }
    return [ui.code({ key: "ghp-diff-code", w: "full", content: patch, language: "diff", maxLines: MAX_LINES })];
}

module.exports = { block };