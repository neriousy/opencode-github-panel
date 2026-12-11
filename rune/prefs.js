// The stored preferences from src/definition.ts, in one `prefs` object as Store.Value keeps it.

/** @type {GhPanel.PrefsValue} */
const DEFAULTS = {
    view: "changes",
    graphScope: "local",
    pullFilter: "open",
    issueState: "open",
    issueMine: false,
    headerChip: true,
    compactRows: false,
    foldItems: false,
};

/**
 * @param {WindowContext} ctx
 * @param {GhPanel.Signals} signals
 * @returns {GhPanel.Prefs}
 */
function create(ctx, signals) {
    const Store = ctx.GetService("Store");
    const value = Store.Value("prefs", DEFAULTS);
    value.Changed.Connect(() => signals.changed.Fire());

    /** @param {any} stored */
    function normalize(stored) {
        return stored !== null && typeof stored === "object" ? { ...DEFAULTS, ...stored } : { ...DEFAULTS };
    }

    return {
        get() {
            return normalize(value.Get());
        },
        set(patch) {
            value.Set({ ...normalize(value.Get()), ...patch });
        },
        update(fn) {
            const draft = normalize(value.Get());
            fn(draft);
            value.Set(draft);
        },
        version() {
            return value.Version();
        },
    };
}

module.exports = { create, DEFAULTS };