// The box pinned under an item's conversation: the reply field and what to do with the item
// without leaving the tab (close with the comment, reopen, ready for review, start working).

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Actions = require("./actions.js");
const Model = require("./model.js");

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {ReturnType<typeof Model.create>} model
 */
function composer(app, view, model) {
    const item = model.item;
    const editor = model.state.editorFor(model.editorKey);
    const busy = model.state.busyWith(model.key);
    const comment = editor.Text().trim();
    const children = [];
    const banner = require("../agent.js").itemBanner(app, view, item.repo, item.number);
    if (banner !== null && banner !== undefined) {
        children.push(banner);
    }
    children.push(
        ui.field({
            key: "item-comment",
            editor,
            multiline: true,
            label: app.t("item.commentPlaceholder"),
            placeholder: app.t("item.commentPlaceholder"),
            minH: 54,
            maxH: 150,
            onSubmit: () => {
                task.spawn(() => send());
            },
        })
    );

    const bar = [];
    if (item.state === "OPEN") {
        if (Data.allowed(item, "close")) {
            bar.push(closeButton());
        }
    } else if (item.state === "CLOSED" && Data.allowed(item, "reopen")) {
        bar.push(
            ui.button({
                key: "item-reopen",
                text: comment === "" ? app.t("item.action.reopen") : app.t("item.close.reopenWithComment"),
                size: "small",
                variant: "ghost",
                disabled: busy !== undefined,
                onPress: view.Handler(async () => {
                    const typed = editor.Text();
                    const done = await Actions.reopen(app, model, typed.trim());
                    if (done === true && editor.Text() === typed) {
                        editor.SetText("");
                    }
                }),
            })
        );
    }
    bar.push(ui.spacer());
    if (item.kind === "issue" && item.state === "OPEN" && model.isLocal) {
        bar.push(
            ui.button({
                key: "item-start-work",
                text: app.t("item.action.startIssue"),
                icon: "branch-out",
                size: "small",
                variant: "neutral",
                disabled: busy !== undefined,
                onPress: () => Actions.startWork(app, model),
            })
        );
    }
    bar.push(
        ui.button({
            key: "item-send",
            text: app.t("item.comment"),
            size: "small",
            variant: "contrast",
            loading: busy === "comment",
            disabled: comment === "" || busy !== undefined,
            onPress: () => {
                task.spawn(() => send());
            },
        })
    );
    children.push(ui.row({ key: "item-composer-bar", w: "full", gap: 6, align: "center" }, bar));

    async function send() {
        const typed = editor.Text();
        const body = typed.trim();
        if (body === "" || model.state.busyWith(model.key) !== undefined) {
            return;
        }
        const done = await model.state.run(model.key, "comment", () =>
            widgets.attempt(app, () => app.rpc.call("comment", { repo: item.repo, number: item.number, kind: item.kind, body }, { rank: 0 }))
        );
        if (done === true) {
            if (editor.Text() === typed) {
                editor.SetText("");
            }
            Data.refresh(app, item.repo, item.number);
        }
    }

    function closeButton() {
        const text = comment === "" ? app.t(item.kind === "pr" ? "item.close.pr" : "item.close.issue") : app.t("item.close.withComment");
        return ui.button({
            key: "item-close",
            text,
            icon: "circle-x",
            size: "small",
            variant: "neutral",
            menuTrigger: true,
            disabled: busy !== undefined,
            onPress: view.Handler(async () => {
                const items =
                    item.kind === "pr"
                        ? [{ id: "close:pr", title: app.t("item.close.pr"), icon: "circle-x" }]
                        : [
                              { id: "close:completed", title: app.t("item.close.completed"), icon: "circle-check" },
                              { id: "close:not_planned", title: app.t("item.close.not_planned"), icon: "circle-x" },
                              { id: "close:duplicate", title: app.t("item.close.duplicate"), icon: "copy" },
                          ];
                const picked = await app.ctx.GetService("Menu").OpenAsync({ anchorKey: "item-close", side: "top", align: "start", items });
                if (picked === null || picked === undefined) {
                    return;
                }
                const typed = editor.Text();
                const reason = picked === "close:pr" ? undefined : picked.slice("close:".length);
                const done = await Actions.close(app, model, reason, typed.trim());
                if (done === true && editor.Text() === typed) {
                    editor.SetText("");
                }
            }),
        });
    }

    return ui.col({ key: "item-composer", w: "full", gap: 8, px: 12, pt: 8, pb: 10 }, children);
}

module.exports = { composer };