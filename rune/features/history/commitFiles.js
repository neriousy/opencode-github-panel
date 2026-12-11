// File status letters and colors shared by the commit details and the commit tab.

/**
 * A one-letter status: git's own letter for a local commit, a word for GitHub's names.
 * @param {string} status
 * @returns {string}
 */
function statusLetter(status) {
    if (status === "added") {
        return "A";
    }
    if (status === "removed") {
        return "D";
    }
    if (status === "renamed") {
        return "R";
    }
    if (status === "copied") {
        return "C";
    }
    return status.length === 1 ? status : "M";
}

/**
 * @param {string} status
 * @returns {Color}
 */
function statusColor(status) {
    const letter = statusLetter(status);
    if (letter === "M" || letter === "T") {
        return "status-warning";
    }
    if (letter === "A" || letter === "U" || letter === "?") {
        return "status-success";
    }
    if (letter === "D" || letter === "!") {
        return "status-danger";
    }
    if (letter === "R" || letter === "C") {
        return "status-info";
    }
    return "text-muted";
}

module.exports = { statusLetter, statusColor };
