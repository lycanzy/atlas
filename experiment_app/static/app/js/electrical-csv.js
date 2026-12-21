import {metrics, simulatedRows} from './electrical-demo.js';

const quote = value => {
    const prefix = typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" : '';
    return '"' + prefix + String(value ?? '').replaceAll('"', '""') + '"';
};

export function downloadCsv(cells, config) {
    const blob = new Blob([chartCsv(cells, config)], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'Atlas-' + config.mode + '-' + config.y + '.csv';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function chartCsv(cells, config) {
    const columns = [config.x, config.y, config.right].filter(Boolean);
    const header = ['电芯 Barcode', 'Project ID', 'Experiment ID', 'Step ID', ...columns.map(key => metrics[key])];
    const lines = [header.map(quote).join(',')];
    for (const cell of cells) {
        const prefix = [cell.barcode, cell.project, cell.experiment, cell.step];
        const rows = simulatedRows(cell, config);
        const visible = config.kind === 'latest' ? rows.slice(-1) : rows;
        for (const row of visible) lines.push([...prefix, ...columns.map(key => row[key])].map(quote).join(','));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
