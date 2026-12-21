// Run with node --test scripts/test_electrical_data.mjs (Node 22.7+).
import assert from 'node:assert/strict';
import test from 'node:test';
import echarts from '../experiment_app/static/vendor/echarts/echarts.min.js';
import {exampleCells, largeExampleBoard, metrics, simulatedRows, tables} from '../experiment_app/static/app/js/electrical-demo.js';
import {buildLegend, legendFields, legendLabel, descriptionLegend} from '../experiment_app/static/app/js/electrical-legend.js';
import {dragRange, nearestVertex, zoomRange} from '../experiment_app/static/app/js/electrical-navigation.js';
import {restoreBoard, setBoardCells, splitBoard} from '../experiment_app/static/app/js/electrical-board.js';

const cell = exampleCells[0];

test('a board owns one selection, independent of chart order and explorer selection', () => {
    const board = restoreBoard({charts: [{ids: [1, 2], mode: 'cycles'}, {ids: [2, 1], mode: 'dcir'}]});
    assert.deepEqual(board.ids, [1, 2]);
    const selected = new Map([[3, {}], [5, {}]]);
    setBoardCells(board, selected.keys());
    selected.clear();
    board.charts.reverse();
    assert.deepEqual(restoreBoard(JSON.parse(JSON.stringify(board))), {
        ids: [3, 5], charts: [{mode: 'dcir'}, {mode: 'cycles'}],
    });
    assert.deepEqual(restoreBoard({charts: []}).ids, []);
});

test('mixed legacy selections wait for an explicit choice before replacing any ids', () => {
    const legacy = {charts: [{ids: [1]}, {ids: [3]}]};
    const board = restoreBoard(structuredClone(legacy));
    assert.deepEqual(board, legacy);
    setBoardCells(board, [4, 6]);
    assert.deepEqual(board, {ids: [4, 6], charts: [{}, {}]});
});

test('legend groups share colors without merging cells and support older boards', () => {
    const cells = [cell, exampleCells[1], exampleCells[3], exampleCells[6]];
    const counts = {barcode: 4, experiment: 3, experiment_description: 3, step: 3,
        step_description: 2, project: 2, project_description: 2};
    assert.deepEqual(buildLegend(cells, {}).groups.map(g => g.label), cells.map(c => c.barcode));
    for (const legend of Object.keys(legendFields)) {
        const {groups, byCell} = buildLegend(cells, {legend});
        assert.equal(groups.length, counts[legend]);
        assert.equal(new Set(groups.map(g => g.color)).size, counts[legend]);
        assert.equal(byCell.size, cells.length);
    }
    const {byCell} = buildLegend(cells, {legend: 'project', colorsById: {1: '#138775'}});
    assert.equal(byCell.get(4).color, '#138775');
    assert.notEqual(byCell.get(7).color, '#138775');
    assert.equal(legendLabel({...cell, project_description: ' '}, 'project_description'), cell.project);
    assert.equal(legendLabel({...cell, step_description: null, description: ''}, 'step_description'), cell.step);
});

test('description legends keep one line per group and preserve distinct full names', () => {
    const prefix = '常温循环寿命验证与放电容量保持率\n长周期测试';
    for (const legend of ['project_description', 'experiment_description', 'step_description']) {
        const cells = [1, 2, 3].map(id => ({...cell, id, [legend]: prefix + (id === 3 ? '乙' : '甲')}));
        const {groups} = buildLegend(cells, {legend, colorsById: {3: '#123456'}});
        assert.deepEqual(groups.map(g => g.count), [2, 1]);
        assert.equal(groups[1].color, '#123456');
        const names = groups.map(g => g.label);
        let width = 240;
        const options = descriptionLegend(names, {getWidth: () => width}, echarts.format);
        assert.equal(options.orient, 'vertical');
        assert.deepEqual(options.data, [prefix + '甲', prefix + '乙']);
        assert.equal(options.formatter(names[0]), options.formatter(names[1]));
        assert.match(options.formatter(names[0]), /^[^\n]+…$/);
        width = 900;
        assert.equal(options.formatter(names[0]), names[0].replace('\n', ' '));
        assert.equal(legendLabel({...cell, [legend]: ' '}, legend), cell[legend.split('_')[0]]);
    }
});

test('long legend lists page vertically without adding more than four rows', () => {
    const names = Array.from({length: 8}, (_, i) => '实验组 ' + (i + 1));
    const chart = echarts.init(null, null, {renderer: 'svg', ssr: true, width: 360, height: 363});
    try {
        const legend = descriptionLegend(names, chart, echarts.format);
        assert.equal(legend.height, descriptionLegend(names.slice(0, 4), chart, echarts.format).height);
        chart.setOption({legend, animation: false, xAxis: {}, yAxis: {},
            series: names.map(name => ({name, type: 'line', data: [1, 2]}))});
        assert.match(chart.renderToSVGString(), />1\/3<\/text>/);
        chart.dispatchAction({type: 'legendScroll', scrollDataIndex: 3});
        assert.match(chart.renderToSVGString(), />2\/3<\/text>/);
        chart.dispatchAction({type: 'legendToggleSelect', name: names[4]});
        assert.deepEqual(chart.getModel().getCurrentSeriesIndices(), [0, 1, 2, 3, 5, 6, 7]);
    } finally {
        chart.dispose();
    }
});

test('each preview table declares its own plottable fields and defaults', () => {
    for (const [mode, schema] of Object.entries(tables)) {
        for (const field of [schema.x, schema.y, schema.right].filter(Boolean)) {
            assert.ok(schema.fields.includes(field));
        }
        const rows = simulatedRows(cell, {mode, ...schema});
        assert.ok(rows.length);
        for (const row of rows) {
            assert.deepEqual(Object.keys(row).sort(), [...schema.fields].sort());
            for (const key of schema.fields) assert.ok(metrics[key]);
        }
    }
});

test('raw timestamps stay consecutive across cycles and keep their origin after filtering', () => {
    const raw = simulatedRows(cell, {mode: 'points', start: 2, end: 3});
    assert.equal(tables.points.x, 'time');
    assert.equal(raw.length, 240);
    raw.forEach((row, i) => assert.equal(row.time, 7200 + i * 60));
    assert.equal(raw[120].cycle, 3);
    assert.equal(raw[120].stepTime, 0);
    assert.equal(tables.cycles.x, 'cycle');
    const cycles = simulatedRows(cell, {mode: 'cycles', start: 2, end: 3});
    assert.deepEqual(cycles.map(row => row.cycle), [2, 3]);
    assert.equal(cycles[0].discharge, raw[59].capacity);
});

test('CAP includes both phases and handles missing mass', () => {
    const config = {mode: 'cap'};
    const activation = simulatedRows(cell, {...config, filter: 'activation'});
    const capacity = simulatedRows(cell, {...config, filter: 'capacity'});
    assert.deepEqual(simulatedRows(cell, config), [...activation, ...capacity]);
    assert.deepEqual(capacity.map(r => r.sequence), [4, 5, 6]);
    assert.equal(simulatedRows({...cell, mass: null}, config)[0].specific, null);
});

test('DCIR selects the same pulse by SOC and by cycle', () => {
    const cfg = {mode: 'dcir'};
    const atCycle = simulatedRows(cell, {...cfg, testCycle: 80});
    assert.equal(atCycle.length, 9);
    assert.equal(simulatedRows(cell, cfg)[0].cycle, 300);
    const atSoc = simulatedRows(cell, {...cfg, filter: 'soc', soc: 70});
    assert.equal(atSoc.length, 300);
    assert.deepEqual(atSoc[79], atCycle.find(row => row.soc === 70));
    for (const row of atCycle) {
        assert.ok(Math.abs((row.before - row.after) * 1e6 / Math.abs(row.pulse) - row.resistance) < 1e-8);
    }
});


test('the large dashboard limits selection to 100 barcodes in 12 charts with four experiment groups', () => {
    const board = largeExampleBoard();
    assert.equal(board.charts.length, 12);
    const cells = exampleCells.filter(c => board.ids.includes(c.id));
    assert.equal(cells.length, 100);
    const {groups} = buildLegend(cells, {});
    assert.equal(new Set(groups.map(g => g.color)).size, 100);
    for (const cfg of board.charts) {
        const legend = buildLegend(cells, cfg);
        assert.deepEqual(legend.groups.map(g => g.count), [25, 25, 25, 25]);
        assert.equal(legend.byCell.size, 100);
        const subset = buildLegend(cells.slice(25), cfg);
        assert.deepEqual(subset.groups, legend.groups.slice(1));
        const [first] = simulatedRows(cells[0], cfg);
        assert.ok(cfg.x in first && cfg.y in first);
    }
});

test('splitting old boards preserves order, chart configuration and colors within the limit', () => {
    const ids = Array.from({length: 120}, (_, i) => i + 1);
    const original = {name: 'A'.repeat(80), ids, charts: [{title: '容量', colorsById: {1: '#123456', 120: '#654321'}}]};
    const parts = splitBoard(original, 100);
    assert.deepEqual(parts.map(b => b.ids.length), [100, 20]);
    assert.deepEqual(parts.flatMap(b => b.ids), original.ids);
    assert.ok(parts.every(b => b.name.length <= 80 && b.charts[0].title === '容量'));
    assert.deepEqual(parts[0].charts[0].colorsById, {1: '#123456'});
    assert.deepEqual(parts[1].charts[0].colorsById, {120: '#654321'});
    assert.equal(original.ids.length, 120);
    assert.deepEqual(splitBoard(parts[0], 100), [parts[0]]);
});

test('box zoom, reversed drags and panning respect the current window and its boundaries', () => {
    assert.deepEqual(dragRange([20, 80], .25, .75, false), [35, 65]);
    assert.deepEqual(dragRange([20, 80], .75, .25, false), [35, 65]);
    assert.deepEqual(dragRange([20, 80], .25, .5, true), [5, 65]);
    assert.deepEqual(dragRange([20, 80], .1, .9, true), [0, 60]);
    assert.deepEqual(dragRange([20, 80], .9, .1, true), [40, 100]);
});

test('wheel zoom keeps the hovered value fixed and stops at the full extent', () => {
    const range = zoomRange([10, 90], .25, .5);
    assert.deepEqual(range, [20, 60]);
    assert.deepEqual(zoomRange(range, .25, 2), [10, 90]);
    assert.deepEqual(zoomRange(range, .25, 4), [0, 100]);
});

test('line hover chooses the nearest real sample on a segment without crossing missing data', () => {
    const points = [0, 0, 30, 0, 30, 50, NaN, NaN, 90, 50];
    assert.deepEqual(nearestVertex(points, 10, 3, 6), {index: 0, distance: 9});
    assert.deepEqual(nearestVertex(points, 29, 41, 6), {index: 2, distance: 1});
    assert.deepEqual(nearestVertex(points, 90, 50, 6), {index: 4, distance: 0});
    assert.equal(nearestVertex(points, 60, 50, 6), null);
    assert.equal(nearestVertex(points, 10, 10, 6), null);
});
