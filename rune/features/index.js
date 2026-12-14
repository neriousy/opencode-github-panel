// The feature modules, in registration order. Each exports `register(app)`; see ../PORTING.md.

module.exports = [
    require("./panel.js"),
    require("./commands.js"),
    require("./header.js"),
    require("./changes.js"),
    require("./history.js"),
    require("./branches.js"),
    require("./lists.js"),
    require("./item.js"),
    require("./pr.js"),
    require("./runs.js"),
    require("./inbox.js"),
    require("./agent.js"),
    require("./work.js"),
    require("./links.js"),
];
