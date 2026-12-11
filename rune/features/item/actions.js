// What a reader can do to an item: close it with a reason and a comment, reopen it, toggle its
// draft state, quote it into the chat, start work on it, and open or copy its address.

const widgets = require("../../widgets.js");
const Data = require("./data.js");

/** Closes an issue or pull request, posting the comment typed in the box. Resolves to whether it worked. */
function close(app, model, reason, comment) {
    return model.state.run(model.key, "state", async () => {
        const item = model.item;
        const dialog = app.ctx.GetService("Dialog");
        const toast = app.ctx.GetService("Toast");
        let duplicateOf;
        if (reason === "duplicate") {
            const input = await dialog.PromptAsync({
                title: app.t("item.close.duplicatePrompt", { number: item.number }),
                placeholder: "#123",
                confirmLabel: app.t("item.close.duplicate"),
            });
            const typed = input === null || input === undefined ? "" : input.trim();
            if (typed === "") {
                return false;
            }
            const match = /^#?(\d+)$/.exec(typed);
            const original = match === null ? 0 : Number(match[1]);
            if (!Number.isSafeInteger(original) || original <= 0 || original === item.number) {
                toast.Error(app.t("item.close.badDuplicate"));
                return false;
            }
            duplicateOf = original;
        }
        const why = item.kind === "issue" ? reason ?? "completed" : undefined;
        const done = await widgets.attempt(
            app,
            () =>
                app.rpc.call(
                    "setState",
                    { repo: item.repo, number: item.number, kind: item.kind, open: false, reason: why, duplicateOf, comment: comment === undefined || comment === "" ? undefined : comment },
                    { rank: 0 }
                ),
            app.t(`item.toast.closed.${item.kind === "pr" ? "pr" : why}`, { number: item.number })
        );
        if (!done) {
            return false;
        }
        Data.patch(app, item.repo, item.number, { state: "CLOSED", reason: why });
        Data.refresh(app, item.repo, item.number);
        return true;
    });
}

/** Reopens an item, posting the comment typed in the box. Resolves to whether it worked. */
function reopen(app, model, comment) {
    return model.state.run(model.key, "state", async () => {
        const item = model.item;
        const done = await widgets.attempt(
            app,
            () =>
                app.rpc.call(
                    "setState",
                    { repo: item.repo, number: item.number, kind: item.kind, open: true, comment: comment === undefined || comment === "" ? undefined : comment },
                    { rank: 0 }
                ),
            app.t("item.toast.reopened", { number: item.number })
        );
        if (!done) {
            return false;
        }
        Data.patch(app, item.repo, item.number, { state: "OPEN" });
        Data.refresh(app, item.repo, item.number);
        return true;
    });
}

/** Marks a draft pull request ready for review, or the other way around. */
function draft(app, model) {
    return model.state.run(model.key, "draft", () => model.edit.draft(model.item));
}

/** Quotes the item into the routed session's composer. */
function addToChat(app, model) {
    require("../work.js").attach(app, Data.itemContext(model.item));
}

/** Opens the Start working dialog for the issue. */
function startWork(app, model) {
    require("../work.js").startWork(app, model.item);
}

function openOnGitHub(app, model) {
    app.ctx.GetService("System").OpenExternal(model.item.url);
}

function copyLink(app, model) {
    app.ctx.GetService("System").CopyText(model.item.url);
    app.ctx.GetService("Toast").Success(app.t("item.copied"));
}

/** Switches the checkout to a branch started for the issue. */
function switchBranch(app, model, cwd, name) {
    return model.state.run(model.key, "checkout", async () => {
        await widgets.attempt(
            app,
            async () => {
                await app.rpc.call("checkout", { cwd, ref: name, track: null }, { rank: 0 });
                app.repo.refresh();
            },
            app.t("item.toast.switched", { name })
        );
    });
}

module.exports = { close, reopen, draft, addToChat, startWork, openOnGitHub, copyLink, switchBranch };