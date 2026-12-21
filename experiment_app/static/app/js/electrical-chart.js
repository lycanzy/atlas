import {bindNavigation, nearestVertex} from './electrical-navigation.js';
import {metrics, simulatedRows} from './electrical-demo.js';
import {buildLegend, legendFields, descriptionLegend} from './electrical-legend.js';

const format = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 5});
const number = value => Number.isFinite(value) ? format.format(value) : '—';

export function element(tag, text, style) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (style) node.className = style;
    return node;
}

export function empty(target, title, text = '') {
    const box = element('div', null, 'ee-empty');
    box.append(element('i', null, 'bi bi-graph-up'), element('strong', title), element('span', text));
    target.replaceChildren(box);
    return box;
}

const display = value => typeof value === 'string' ? value : number(value);

function latestTable(target, cells, rows, config, byCell) {
    const context = config.mode === 'cap' ? ['stage'] : config.mode === 'dcir' ? ['cycle', 'soc'] : ['cycle'];
    const columns = [...new Set([...context, config.x, config.y, config.right].filter(Boolean))];
    const table = element('table');
    const head = table.createTHead().insertRow();
    const grouped = config.legend && config.legend !== 'barcode';
    const labels = ['电芯条码', ...(grouped ? [legendFields[config.legend]] : []), ...columns.map(key => metrics[key])];
    labels.forEach(label => head.append(element('th', label)));
    const body = table.createTBody();
    cells.forEach((cell, i) => {
        const tr = body.insertRow();
        const dot = element('span', null, 'ee-dot');
        const group = byCell.get(cell.id);
        dot.style.background = group.color;
        tr.insertCell().append(dot, cell.barcode);
        if (grouped) tr.insertCell().textContent = group.label;
        columns.forEach(key => {
            tr.insertCell().textContent = display(rows[i].at(-1)?.[key]);
        });
    });
    target.replaceChildren(table);
}

const interactions = new WeakMap();

function chartLegend(chart, names, descriptions) {
    if (descriptions) {
        const legend = descriptionLegend(names, chart, echarts.format);
        legend.tooltip = {show: true, formatter: ({name}) => element('div', name, 'ee-legend-description')};
        return legend;
    }
    return {
        type: 'scroll', top: 10, left: 16, right: 16, itemGap: 20,
        data: names, textStyle: {color: '#435269'}, itemWidth: 21, itemHeight: 9,
        formatter(name) {
            const text = name.replace(/\s+/g, ' ');
            return text.length > 28 ? text.slice(0, 25) + '…' : text;
        },
    };
}

const tooltipFormat = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
function tooltipValue(key, value) {
    if (!Number.isFinite(value) || ['cycle', 'step', 'sequence'].includes(key)) return display(value);
    return tooltipFormat.format(value);
}

function tooltipMetric(key, value) {
    const [label, unit] = metrics[key].split(' (');
    const suffix = unit?.slice(0, -1) || '';
    return label + ' ' + tooltipValue(key, value) + (suffix && suffix !== '%' ? ' ' : '') + suffix;
}

function cellDetails(cell, series, config, value) {
    const card = element('div', null, 'ee-cell-detail');
    const heading = element('strong', cell.barcode);
    const dot = element('span', null, 'ee-dot');
    dot.style.background = series.color;
    heading.prepend(dot);
    if (config.right) heading.append(element('span', series.yAxisIndex ? '右轴' : '左轴'));
    const yKey = series.yAxisIndex ? config.right : config.y;
    const values = element('div', tooltipMetric(config.x, value[0]));
    values.append(element('span', tooltipMetric(yKey, value[1])));
    const step = cell.step || cell.experiment || cell.project;
    card.append(heading, values, element('div', step));
    return card;
}

function bindLineDetails(chart, signal, details) {
    const root = chart.getZr().painter.getViewportRoot();
    const tip = element('div', null, 'ee-line-tip');
    tip.hidden = true;
    root.append(tip);
    let active = null, sample = null;
    function focus(next) {
        if (active === next) return;
        if (active != null) chart.dispatchAction({type: 'downplay', seriesIndex: active});
        active = next;
        sample = null;
        if (active != null) chart.dispatchAction({type: 'highlight', seriesIndex: active});
        tip.hidden = active == null;
        chart.getDom().classList.toggle('ee-focused', !tip.hidden);
    }
    const clear = () => focus(null);
    signal.addEventListener('abort', () => { clear(); tip.remove(); });
    root.addEventListener('pointerleave', clear, {signal});
    root.addEventListener('pointermove', event => {
        if (event.buttons || event.pointerType !== 'mouse') return;
        const area = root.getBoundingClientRect();
        const x = event.clientX - area.left, y = event.clientY - area.top;
        if (!chart.containPixel({gridIndex: 0}, [x, y])) return clear();
        let radius = 6, hit = null, index;
        chart.getModel().eachSeries(model => {
            const data = model.getData();
            const points = data.getLayout('points');
            if (!points) return;
            const nearest = nearestVertex(points, x, y, radius);
            if (nearest) {
                hit = model.seriesIndex;
                radius = Math.sqrt(nearest.distance);
                index = data.getRawIndex(nearest.index);
            }
        });
        focus(hit);
        if (hit == null) return;
        if (sample !== index) {
            tip.replaceChildren(details(hit, index));
            sample = index;
        }
        const width = tip.offsetWidth, height = tip.offsetHeight;
        tip.style.left = Math.max(0, x + width + 18 < area.width ? x + 16 : x - width - 16) + 'px';
        const top = y < area.height / 2 ? y + 12 : y - height - 12;
        tip.style.top = Math.max(0, Math.min(area.height - height - 4, top)) + 'px';
    }, {signal});
    return clear;
}

const resize = new ResizeObserver(entries => {
    for (const {target} of entries) {
        if (target.clientWidth) echarts.getInstanceByDom(target)?.resize();
    }
});

export function disposePlot(node) {
    interactions.get(node)?.abort();
    interactions.delete(node);
    resize.unobserve(node);
    node.style.removeProperty('--ee-legend-extra');
    echarts.getInstanceByDom(node)?.dispose();
    node.replaceChildren();
}

// Manual limits set the visible window. Keep the full data extent available
// to the handles even when a typed limit falls inside that extent.
function axisWindow(bounds, includeZero = false) {
    const {min, max} = bounds ?? {};
    // The first render chooses rounded ticks. Use those same edges for subsequent
    // zoom percentages so a box maps to the pixels the user actually selected.
    let edges;
    const axis = {min: () => edges?.[0], max: () => edges?.[1]};
    const range = {};
    if (min != null) {
        axis.min = extent => Math.min(min, includeZero ? Math.min(0, extent.min) : extent.min);
        range.startValue = min;
    }
    if (max != null) {
        axis.max = extent => Math.max(max, includeZero ? Math.max(0, extent.max) : extent.max);
        range.endValue = max;
    }
    return {axis, range, setEdges(values) { edges = values; }};
}

const sliderStyle = {
    type: 'slider', filterMode: 'none', brushSelect: false, showDetail: false,
    borderColor: '#d8dee4', fillerColor: 'rgba(47,102,208,.12)',
    handleStyle: {borderColor: '#2f66d0'},
};

function bindZoom(chart, onZoom, categories) {
    chart.off('datazoom');
    if (!onZoom) return;
    chart.on('datazoom', event => {
        for (const change of event.batch || [event]) {
            const key = change.dataZoomId;
            if (!key || (key === 'x' && categories)) continue;
            // Use the rendered scale, including automatic tick rounding at either end.
            const component = chart.getModel().getComponent(key === 'x' ? 'xAxis' : 'yAxis', key === 'right' ? 1 : 0);
            onZoom(key, ...component.axis.scale.getExtent());
        }
    });
}

export function draw(node, note, cells, config, onZoom = null, reset = null) {
    note.textContent = '';
    if (config.mode === 'points' && ((config.end || 300) - (config.start || 1) + 1) * cells.length > 500) {
        disposePlot(node);
        empty(node, '原始采样点过多', '请缩小圈次范围或减少选中的电芯。');
        return false;
    }
    const rows = cells.map(cell => simulatedRows(cell, config));
    if (!rows[0]?.length) {
        disposePlot(node);
        empty(node, '所选范围内没有数据', '请调整圈次范围。');
        return;
    }
    const {byCell} = buildLegend(cells, config);
    if (config.kind === 'latest') {
        disposePlot(node);
        latestTable(node, cells, rows, config, byCell);
        return;
    }
    const keys = [config.y, config.right].filter(Boolean);
    const series = [];
    const seriesCells = [];
    const missing = [];
    const dual = keys.length > 1;
    const dense = cells.length > 24;
    const categorical = config.xType === 'category' || (config.xType !== 'value' && config.x === 'stage');
    const values = rows.flatMap(group => group.map(row => row[config.x])).filter(value => value != null);
    const categories = categorical ? [...new Set(values.map(String))] : null;
    if (categories && config.xOrder !== 'original') {
        categories.sort((a, b) => a.localeCompare(b, 'zh-CN', {numeric: true}) * (config.xOrder === 'desc' ? -1 : 1));
    }
    cells.forEach((cell, i) => {
        const group = byCell.get(cell.id);
        keys.forEach((key, axis) => {
            const name = cell.barcode + (dual ? (axis ? ' · 右' : ' · 左') : '');
            const data = rows[i].map(row => [categorical ? String(row[config.x]) : row[config.x], row[key]]);
            if (!data.some(([x, y]) => x != null && y != null)) {
                missing.push(name);
                return;
            }
            // ECharts toggles series by name. Keep each barcode and axis independently addressable.
            seriesCells.push(cell);
            series.push({
                id: cell.id + '-' + axis, name: group.label, type: config.kind, data, yAxisIndex: axis, encode: {x: 0, y: 1},
                silent: config.kind === 'line', color: group.color, showSymbol: !dense && data.length <= 24, symbol: axis ? 'diamond' : 'circle',
                symbolSize: dense || data.length > 500 ? 3 : 5, barMaxWidth: 28,
                itemStyle: {opacity: dense ? .55 : axis ? .65 : 1},
                lineStyle: {width: dense ? 1.2 : 2, opacity: dense ? .36 : 1, type: axis ? 'dashed' : 'solid'},
                emphasis: {focus: 'series', lineStyle: {opacity: 1, width: 2.5}}, sampling: config.kind === 'line' ? 'lttb' : undefined,
            });
        });
    });
    if (missing.length) note.textContent = '缺少有效数据，已略过 ' +
        (missing.length > 5 ? missing.length + ' 条曲线。' : missing.join('、'));
    if (!series.length) {
        disposePlot(node);
        empty(node, '所选指标缺少数据', '计算放电克容量需要登记活性物质量。');
        return;
    }
    if (dual && config.kind === 'line') note.textContent += ' 实线为左轴，虚线为右轴。';
    let chart = echarts.getInstanceByDom(node);
    if (!chart) {
        node.replaceChildren();
        chart = echarts.init(node);
        resize.observe(node);
    }
    const axisStyle = {
        type: 'value', scale: true, axisPointer: {triggerEmphasis: false}, nameTextStyle: {color: '#526174', fontSize: 12},
        axisLabel: {color: '#5f6b7a', hideOverlap: true},
        axisLine: {show: true, onZero: false, lineStyle: {color: '#ccd5df'}},
        splitLine: {lineStyle: {color: '#e7ebef', type: 'dashed'}},
    };
    const horizontal = categories ? {} : axisWindow(config.bounds?.x);
    const vertical = keys.map((_, i) => {
        const name = i ? 'right' : 'y';
        return axisWindow(config.bounds?.[name], config.kind === 'bar');
    });
    interactions.get(node)?.abort();
    const controls = new AbortController();
    interactions.set(node, controls);
    const details = (i, index) => cellDetails(seriesCells[i], series[i], config, series[i].data[index]);
    const names = [...new Set(series.map(s => s.name))];
    const legend = chartLegend(chart, names, config.legend?.endsWith('_description'));
    const extra = Math.max(0, (legend.height || 0) - 36);
    const gridTop = 78 + extra;
    node.style.setProperty('--ee-legend-extra', extra + 'px');
    chart.setOption({
        animation: false, backgroundColor: '#fff', series,
        grid: {top: gridTop, bottom: 85, left: 34, right: dual ? 34 : 32, containLabel: true},
        legend,
        xAxis: {...axisStyle, ...horizontal.axis, name: metrics[config.x], nameLocation: 'middle', nameGap: 30,
            minInterval: ['cycle', 'step', 'sequence'].includes(config.x) ? 1 : 0, splitLine: {show: false},
            ...(categories ? {type: 'category', data: categories, boundaryGap: true} : {})},
        yAxis: keys.map((key, i) => ({...axisStyle, ...vertical[i].axis, name: metrics[key], nameGap: 14,
            nameTextStyle: {...axisStyle.nameTextStyle, align: i ? 'right' : 'left'},
            scale: config.kind !== 'bar', splitLine: i ? {show: false} : axisStyle.splitLine})),
        tooltip: {
            trigger: config.kind === 'line' ? 'axis' : 'item', renderMode: 'html', confine: true,
            className: 'ee-chart-tip', transitionDuration: 0, hideDelay: 0,
            axisPointer: {type: 'cross'}, formatter(params) {
                if (!Array.isArray(params)) return details(params.seriesIndex, params.dataIndex);
                const summary = element('div', tooltipMetric(config.x, params[0].value[0]));
                function add(p, prefix = '') {
                    const i = p.seriesIndex;
                    const axis = dual ? (series[i].yAxisIndex ? ' · 右' : ' · 左') : '';
                    const row = element('div');
                    const dot = element('span', null, 'ee-dot');
                    dot.style.background = series[i].color;
                    const key = keys[series[i].yAxisIndex];
                    row.append(prefix, dot, seriesCells[i].barcode + axis + '  ' + tooltipValue(key, p.value[1]));
                    summary.append(row);
                }
                if (params.length <= 10) params.forEach(p => add(p));
                else keys.forEach((key, axis) => {
                    const valid = params.filter(p => series[p.seriesIndex].yAxisIndex === axis && Number.isFinite(p.value[1]))
                        .sort((a, b) => a.value[1] - b.value[1]);
                    if (!valid.length) return;
                    summary.append(element('div', metrics[key] + ' · ' + valid.length + ' 颗'));
                    add(valid.at(-1), '最高 ');
                    add(valid[0], '最低 ');
                });
                return summary;
            },
        },
        dataZoom: [
            {...sliderStyle, ...horizontal.range, id: 'x', xAxisIndex: 0, height: 19, bottom: 22},
            ...vertical.map(({range}, i) => ({
                ...sliderStyle, ...range, id: i ? 'right' : 'y', yAxisIndex: i,
                orient: 'vertical', width: 17, top: gridTop, bottom: 104,
                ...(i ? {right: 6} : {left: 6}), showDataShadow: false,
            })),
        ],
        graphic: {type: 'text', right: 16, bottom: 4, silent: true,
            style: {text: 'Atlas · 模拟数据', fill: '#64748b', fontSize: 12}},
    }, {notMerge: true});
    const model = chart.getModel();
    horizontal.setEdges?.(model.getComponent('xAxis').axis.scale.getExtent());
    vertical.forEach((window, i) => window.setEdges(model.getComponent('yAxis', i).axis.scale.getExtent()));
    bindZoom(chart, onZoom, categories);
    const clear = config.kind === 'line' ? bindLineDetails(chart, controls.signal, details) : () => {};
    bindNavigation(chart, controls.signal, reset, () => {
        clear();
        chart.dispatchAction({type: 'updateAxisPointer', currTrigger: 'leave'});
        chart.dispatchAction({type: 'hideTip'});
    });
}
