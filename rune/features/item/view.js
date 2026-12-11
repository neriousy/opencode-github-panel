// The issue and pull request tab: the header, the Conversation / Files / Checks sections of a pull
// request, the conversation of an issue, and the composer pinned under it.

const ui = require("@opencode/ui");
const widgets = require("../../widgets.js");
const Data = require("./data.js");
const Model = require("./model.js");
const State = require("./state.js");
const Edit = require("./edit.js");
const Folds = require("./folds.js");
const Header = require("./header.js");
const Conversation = require("./conversation.js");
const Composer = require("./composer.js");

/** The section each open tab shows, by instance: Conversation, Files or Checks. */
const sections = new Map();
const { cap } = require("../../limit.js");

const TAB_TEXT = Object.freeze({ size: 12, lineHeight: 18, noWrap: true, truncate: true });

/**
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelProps} props
 * @param {{ kind: "item", repo: string, number: number }} target
 * @param {ReturnType<typeof State.create>} state
 * @param {ReturnType<typeof Edit.create>} edit
 * @param {ReturnType<typeof Folds.create>} foldStore
 */
function tab(app, view, props, target, state, edit, foldStore) {
    const instance = props.instance === undefined ? app.nav.tabId(target) : props.instance;
    // A link or chip may have asked for a section; the first render after it shows that one.
    const wanted = app.nav.focus(instance);
    if (wanted !== undefined && wanted.section !== undefined) {
        sections.set(instance, wanted.section);
        cap(sections, 64);
    }
    const model = Model.create(app, target, instance, state, edit, foldStore);
    if (model.item === undefined || model.item === null) {
        return placeholder(app, model);
    }
    const item = model.item;
    const section = item.kind === "pr" ? sections.get(instance) ?? "conversation" : "conversation";
    const locale = app.ctx.GetService("I18n").Locale().id;
    const children = [
        view.Memo(`item-header-${instance}`, `${model.entry.version}:${model.reviewsEntry.version}:${app.signals.changed.Version()}:${model.isLocal}:${locale}:${view.dark}`, () =>
            Header.header(app, view, model, () => showSection(app, instance, "conversation"))
        ),
        ui.divider({ key: "item-header-rule", color: "border-weak" }),
    ];
    if (item.kind === "pr") {
        children.push(sectionTabs(app, view, model, section, (next) => showSection(app, instance, next)));
    } else {
        children.push(issueBar(app, model));
    }
    if (item.kind === "pr" && section === "files") {
        children.push(ui.col({ key: "item-files", w: "full", grow: 1, minH: 0 }, [require("../pr.js").files(app, view, item, model.folds)]));
    } else if (item.kind === "pr" && section === "checks") {
        children.push(ui.col({ key: "item-checks", w: "full", grow: 1, minH: 0 }, [require("../pr.js").checks(app, view, item)]));
    } else {
        children.push(Conversation.conversation(app, view, model));
    }
    if (item.kind === "issue" || section === "conversation") {
        children.push(ui.divider({ key: "item-composer-rule", color: "border-weak" }));
        children.push(Composer.composer(app, view, model));
    }
    return ui.col({ key: `item-${instance}`, w: "full", h: "full", fill: "bg-base" }, children);
}

function showSection(app, instance, section) {
    sections.set(instance, section);
    cap(sections, 64);
    app.signals.changed.Fire();
}

/**
 * Shows the section a link or chip asked for when the host reports the tab selected.
 * @param {GhPanel.App} app
 * @param {string} instance
 * @param {GhPanel.NavFocus} want
 */
function applyFocus(app, instance, want) {
    if (want.section === undefined || sections.get(instance) === want.section) {
        return;
    }
    sections.set(instance, want.section);
    cap(sections, 64);
    app.signals.changed.Fire();
}

/**
 * @param {GhPanel.App} app
 * @param {ReturnType<typeof Model.create>} model
 */
function placeholder(app, model) {
    const kind = app.nav.hint(model.instance) ?? "pr";
    const icon = kind === "issue" ? "comment" : "github";
    const head = ui.row({ key: "item-placeholder-head", w: "full", gap: 6, align: "center", px: 12, pt: 10 }, [
        ui.icon(icon, { size: 14, color: "text-faint" }),
        ui.text(`#${model.number}`, { size: 15, weight: "semibold", lineHeight: 22, tabular: true }),
        ui.spacer(),
        ui.loader({ size: 14 }),
    ]);
    if (model.error !== undefined) {
        return ui.col({ key: `item-${model.instance}`, w: "full", h: "full", fill: "bg-base" }, [head, widgets.errorBox(app, model.error, () => Data.refresh(app, model.repo, model.number))]);
    }
    return ui.col({ key: `item-${model.instance}`, w: "full", h: "full", fill: "bg-base" }, [head, widgets.loading(app.t("item.loading"))]);
}

/** The Conversation / Files / Checks tabs of a pull request. */
function sectionTabs(app, view, model, section, onPick) {
    const item = model.item;
    const pr = item.pr;
    const written = Conversation.writtenCount(item, model.reviews);
    const buttons = [];
    for (const id of ["conversation", "files", "checks"]) {
        const selected = section === id;
        const children = [ui.text(app.t(`item.section.${id}`), TAB_TEXT, { color: selected ? "text-chrome" : "text-muted" })];
        if (id === "conversation" && written > 0) {
            children.push(ui.text(String(written), { size: 11, lineHeight: 16, color: "text-faint", tabular: true }));
        }
        if (id === "files" && pr !== null) {
            children.push(
                ui.text(`+${pr.additions}`, { size: 11, lineHeight: 16, color: "status-success", tabular: true, help: app.t("item.files", { count: pr.files }) }),
                ui.text(`−${pr.deletions}`, { size: 11, lineHeight: 16, color: "status-danger", tabular: true })
            );
        }
        if (id === "checks" && pr !== null && pr.checks.length > 0) {
            const state = Header.checksState(pr.checks);
            children.push(
                ui.box({ w: 7, h: 7, radius: 4, fill: state === "failure" ? "status-danger" : state === "pending" ? "status-warning" : "status-success" }),
                ui.text(String(pr.checks.length), { size: 11, lineHeight: 16, color: "text-faint", tabular: true, help: Header.checksTitle(app, pr.checks) })
            );
        }
        buttons.push(
            ui.box(
                {
                    key: `item-tab-${id}`,
                    role: "tab",
                    label: app.t(`item.section.${id}`),
                    selected,
                    px: 8,
                    py: 4,
                    radius: 6,
                    hover: selected ? undefined : "surface-hover",
                    onPress: () => onPick(id),
                },
                [ui.row({ gap: 5, align: "center", minW: 0 }, children)]
            )
        );
    }
    const row = [ui.row({ key: "item-section-tabs", gap: 2, align: "center" }, buttons), ui.spacer()];
    if (section === "conversation") {
        row.push(
            ui.iconButton({
                key: "item-fold-all",
                icon: model.folds.all() === true ? "expand" : "collapse",
                label: app.t(model.folds.all() === true ? "item.unfoldAll" : "item.foldAll"),
                size: "small",
                variant: "ghost",
                onPress: () => model.folds.foldAll(model.folds.all() !== true),
            })
        );
    }
    return ui.row({ key: "item-section-bar", w: "full", gap: 6, align: "center", px: 10, py: 4 }, row);
}

/** The count, unresolved threads and Fold all above an issue's conversation. */
function issueBar(app, model) {
    const unresolved = model.reviews === undefined || model.reviews === null ? 0 : model.reviews.threads.filter((thread) => !thread.resolved).length;
    const written = Conversation.writtenCount(model.item, model.reviews);
    const children = [
        ui.text(app.t("item.comments", { count: written }), { size: 12, lineHeight: 18, color: "text-faint", noWrap: true }),
    ];
    if (unresolved > 0) {
        children.push(ui.text(` · ${app.t("item.unresolved", { count: unresolved })}`, { size: 12, lineHeight: 18, color: "text-faint", noWrap: true }));
    }
    children.push(ui.spacer());
    children.push(
        ui.button({
            key: "item-fold-all",
            text: app.t(model.folds.all() === true ? "item.unfoldAll" : "item.foldAll"),
            icon: model.folds.all() === true ? "expand" : "collapse",
            size: "small",
            variant: "ghost-muted",
            onPress: () => model.folds.foldAll(model.folds.all() !== true),
        })
    );
    return ui.row({ key: "item-issue-bar", w: "full", gap: 6, align: "center", px: 12, py: 4 }, children);
}

/**
 * The tab strip label: the state icon, #number and the title once it is loaded.
 * @param {GhPanel.App} app
 * @param {View} view
 * @param {PanelTabLabelProps} props
 * @param {{ kind: "item", repo: string, number: number }} target
 */
function label(app, view, props, target) {
    const tab = props.instance === undefined ? app.nav.tabId(target) : props.instance;
    const locale = app.ctx.GetService("I18n").Locale().id;
    return view.Memo(`item-label-${tab}`, `${app.store.version()}:${app.signals.changed.Version()}:${app.signals.nav.Version()}:${locale}:${props.active}:${view.dark}`, () => {
        const entry = Data.item(app, target.repo, target.number);
        const item = entry.data;
        const hint = app.nav.hint(tab);
        const color = props.active ? "text-chrome" : "text-muted";
        const icon = item === undefined || item === null
            ? ui.icon(hint === "issue" ? "comment" : "github", { size: 14, color })
            : widgets.stateIcon(item, 14);
        const children = [icon, ui.text(`#${target.number}`, { size: 13, lineHeight: 16, tracking: -0.04, tabular: true, noWrap: true, color })];
        if (item !== undefined && item !== null) {
            children.push(ui.text(item.title, { size: 13, lineHeight: 16, tracking: -0.04, noWrap: true, truncate: true, color, grow: 1, minW: 0, maxW: 140 }));
        }
        return ui.row({ key: `item-label-${target.number}`, gap: 6, align: "center", shrink: true, minW: 0 }, children);
    });
}

module.exports = { tab, label, applyFocus };
