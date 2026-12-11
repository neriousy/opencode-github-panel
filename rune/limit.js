// Keeps the per-item state features remember (editors, folds, scroll positions) from growing for
// as long as the window lives: the oldest entry goes once the collection is over its cap.

/**
 * Drops the oldest entries of a Map or Set until it holds at most `max`.
 * @param {{ size: number, keys(): IterableIterator<any>, delete(key: any): unknown }} collection
 * @param {number} max
 */
function cap(collection, max) {
    while (collection.size > max) {
        const oldest = collection.keys().next();
        if (oldest.done) {
            return;
        }
        collection.delete(oldest.value);
    }
}

module.exports = { cap };
