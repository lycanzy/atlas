export const legendFields = {
    barcode: '电芯 Barcode',
    experiment: '实验编号',
    experiment_description: '实验描述',
    step: '步骤编号',
    step_description: '步骤描述',
    project: '项目编号',
    project_description: '项目描述',
};

const colors = ['#2f66d0','#138775','#dc7822','#8349bf','#b73f61','#247a9c',
    '#677f25','#a84c2c','#5645ad','#c25195','#446567','#b08a00'];

export function legendLabel(cell, field = 'barcode') {
    const value = cell[field] ?? (field === 'step_description' ? cell.description : '');
    return value?.trim() || cell[field.replace('_description', '')]?.trim() || cell.barcode;
}

// Each distinct description gets its own row. With more than four groups
// the fourth row holds the scroll controls. Keep full names for toggling.
export function descriptionLegend(names, chart, format) {
    const lineHeight = 14, gap = 4;
    return {
        type: 'scroll', orient: 'vertical', align: 'left', left: 21, top: 10, padding: 0,
        data: names, itemWidth: 21, itemHeight: 9, itemGap: gap,
        textStyle: {color: '#435269', lineHeight},
        height: Math.min(names.length, 4) * (lineHeight + gap),
        pageIconSize: lineHeight, pageButtonGap: gap,
        formatter(name) {
            // Leave space for both margins, the series marker and its gap.
            const width = Math.max(1, chart.getWidth() - 2 * 21 - 26);
            return format.truncateText(name.replace(/\s+/g, ' '), width, '12px sans-serif', '…');
        },
    };
}

function palette(index) {
    if (index < colors.length) return colors[index];
    // Space adjacent curves around the hue wheel, returning hex for native color inputs.
    const angle = index * 2.39996323;
    return '#' + [0, 2, 4].map(offset =>
        Math.round(120 + 88 * Math.cos(angle + offset)).toString(16).padStart(2, '0')).join('');
}

// Persist overrides by cell id without copying Atlas descriptions into the dashboard.
export function buildLegend(cells, {legend = 'barcode', colorsById = {}}) {
    const groups = new Map();
    const byCell = new Map();
    for (const cell of cells) {
        const label = legendLabel(cell, legend);
        if (!groups.has(label)) groups.set(label, {label, count: 0, color: null});
        const group = groups.get(label);
        group.count++;
        const color = colorsById[cell.id];
        if (/^#[0-9a-f]{6}$/i.test(color)) group.color = color;
        byCell.set(cell.id, group);
    }
    const taken = new Set([...groups.values()].map(group => group.color));
    // Use a stable starting color for a named group when other experiments are deselected.
    let next = 0;
    for (const [i, group] of [...groups.values()].entries()) {
        if (group.color) continue;
        const index = legend === 'barcode' ? i : [...group.label].reduce(
            (hash, letter) => (hash * 31 + letter.codePointAt(0)) % colors.length, 0);
        group.color = palette(index);
        while (taken.has(group.color)) group.color = palette(next++);
        taken.add(group.color);
    }
    return {groups: [...groups.values()], byCell};
}
