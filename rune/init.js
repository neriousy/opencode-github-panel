// The window half of the Git & GitHub panel. It builds the shared `app` object (RPC, query cache,
// repository context, navigation, preferences, signals) and lets each feature module register its
// contributions. Feature code lives in ./features; see README.md.

const plugin = require("@opencode/plugin");
const Features = require("./features/index.js");
const Nav = require("./nav.js");
const Prefs = require("./prefs.js");
const Repo = require("./repo.js");
const Rpc = require("./rpc.js");
const Store = require("./store.js");

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const signals = {
        changed: ctx.CreateSignal(),
        nav: ctx.CreateSignal(),
    };
    const store = Store.create(signals);
    const rpc = Rpc.createRpc(ctx);
    const prefs = Prefs.create(ctx, signals);
    const nav = Nav.create(ctx, prefs, signals);
    const repo = Repo.create(ctx, rpc, store, signals);

    /** @type {GhPanel.App} */
    const app = {
        ctx,
        services: ctx.services,
        rpc,
        store,
        repo,
        prefs,
        nav,
        t: (key, params) => I18n.T(key, params),
        signals,
        refresh: () => signals.changed.Fire(),
    };

    for (const feature of Features) {
        feature.register(app);
    }
});