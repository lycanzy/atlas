// Older boards kept ids on each chart. Only migrate automatically when all sets agree.
export function sameCells(a, b) {
    return a.length === b.length && a.every(id => b.includes(id));
}

export function setBoardCells(board, ids) {
    board.ids = [...ids];
    for (const chart of board.charts) delete chart.ids;
}

export function splitBoard(board, limit) {
    if (board.ids.length <= limit) return [board];
    const count = Math.ceil(board.ids.length / limit);
    return Array.from({length: count}, (_, index) => {
        const part = structuredClone(board);
        const suffix = ' (' + (index + 1) + '/' + count + ')';
        part.name = board.name.slice(0, 80 - suffix.length) + suffix;
        setBoardCells(part, board.ids.slice(index * limit, (index + 1) * limit));
        const selected = new Set(part.ids);
        for (const chart of part.charts) {
            for (const id of Object.keys(chart.colorsById || {})) {
                if (!selected.has(Number(id))) delete chart.colorsById[id];
            }
        }
        return part;
    });
}

export function restoreBoard(board) {
    if (Array.isArray(board.ids)) return board;
    const ids = board.charts[0]?.ids || [];
    if (board.charts.every(chart => sameCells(ids, chart.ids))) setBoardCells(board, ids);
    return board;
}

// Import only on request. Keep the original local copy until the user clears their browser.
export function localBoards(key, existing) {
    if (localStorage.getItem(key + '.imported')) return [];
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return saved.map(restoreBoard).map(board => {
        if (!board.ids) setBoardCells(board, []);
        return board;
    }).filter(board => !existing.some(item => JSON.stringify(item) === JSON.stringify(board)));
}
