// The message of an error from an RPC call or a host service.

/** @param {unknown} error @returns {string} */
function message(error) {
    if (error instanceof Error) {
        return error.message;
    }
    if (error !== null && typeof error === "object" && "message" in error && typeof error.message === "string") {
        return error.message;
    }
    return String(error);
}

module.exports = { message };