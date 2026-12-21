import {localBoards, sameCells, setBoardCells, splitBoard} from './electrical-board.js';
import {buildLegend, legendFields, legendLabel} from './electrical-legend.js';
import {createPicker} from './electrical-picker.js';
import {exampleCells, largeExampleBoard, metrics, tables, socLevels} from './electrical-demo.js';
import {element, empty, disposePlot, draw} from './electrical-chart.js';
import {downloadCsv} from './electrical-csv.js';

const $ = id => document.getElementById(id);
const api = $('explorer').dataset;
const boardGestures = $('gestures').cloneNode(true);
boardGestures.removeAttribute('id');
$('cards').before(boardGestures);
const initialCell = new URLSearchParams(location.search).get('cell');
const limit = Number(api.limit);
const chartLimit = Number(api.charts);
const selected = new Map();
let context = 0, editing = null;
let boards = [], active = 0, boardVersion = 0;
const boardCells = new Map();
const pickerBody = $('picker-panel').querySelector('.ee-picker-body');
const demo = () => $('source').value === 'demo';
const storageKey = () => 'atlas.electrical.v1.' + api.user + '.' + $('source').value;
const errorText = '读取失败，请刷新页面或重新登录。';

function message(text = '', error = false) {
    $('feedback').hidden = !text;
    $('feedback').textContent = text;
    $('feedback').classList.toggle('error', error);
}

function options(select, items) {
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
}

async function requestCells(params) {
    const response = await fetch(api.cells + '?' + params, {cache: 'no-store'});
    if (!response.ok || response.redirected) throw Error(errorText);
    return response.json();
}

async function resolveCells(ids) {
    if (!ids.length) return [];
    if (ids.length > limit) throw Error('单次最多加载 ' + limit + ' 颗电芯。');
    const params = new URLSearchParams(ids.map(id => ['id', id]));
    const cells = demo() ? exampleCells : (await requestCells(params)).cells;
    const byId = new Map(cells.map(cell => [cell.id, cell]));
    return ids.map(id => byId.get(id)).filter(Boolean);
}

const picker = createPicker({selected, limit, requestCells, demo, onChange: renderSelection});

const axisNames = ['x', 'y', 'right'];
function resetBounds(keys = axisNames) {
    for (const key of keys) $(key + 'Min').value = $(key + 'Max').value = '';
}

let mode = 'cycles';
let customColors = new Map();
options($('mode'), Object.entries(tables).map(([id, schema]) => [id, schema.name]));
options($('legend-by'), Object.entries(legendFields));
options($('soc'), socLevels.map(value => [value, value + '%']));

function axisOptions(id) {
    mode = id;
    const schema = tables[mode];
    resetBounds();
    $('mode').value = mode;
    $('table-hint').textContent = schema.hint;
    const fields = schema.fields.map(key => [key, metrics[key]]);
    const numeric = fields.filter(([key]) => key !== 'stage');
    options($('x'), fields);
    options($('y'), numeric);
    options($('right'), [['', '不显示'], ...numeric]);
    $('x').value = schema.x;
    $('x-type').value = 'auto';
    $('x-order').value = 'original';
    $('y').value = schema.y;
    $('right').value = schema.right || '';
    $('cycle-range').hidden = !['points', 'cycles'].includes(mode);
    $('start').value = schema.start ?? '';
    $('end').value = schema.end ?? '';
    $('cap-filter').hidden = mode !== 'cap';
    $('cap-phase').value = tables.cap.filter;
    $('dcir-filter').hidden = mode !== 'dcir';
    $('dcir-fixed').value = tables.dcir.filter;
    $('test-cycle').value = '';
    $('soc').value = '50';
}

function config() {
    const {x, y, right, kind} = Object.fromEntries(
        ['x','y','right','kind'].map(key => [key, $(key).value]));
    const bounds = {};
    for (const key of axisNames) {
        if ((key === 'x' && (x === 'stage' || $('x-type').value === 'category')) || (key === 'right' && !right)) continue;
        bounds[key] = {
            min: $(key + 'Min').value === '' ? null : $(key + 'Min').valueAsNumber,
            max: $(key + 'Max').value === '' ? null : $(key + 'Max').valueAsNumber,
        };
    }
    const legend = $('legend-by').value;
    const overrides = customColors.get(legend);
    const colorsById = {};
    if (overrides) {
        for (const cell of selected.values()) {
            const color = overrides.get(legendLabel(cell, legend));
            if (color) colorsById[cell.id] = color;
        }
    }
    const cfg = {
        legend, colorsById, bounds, mode, x, y, right, kind, xType: $('x-type').value, xOrder: $('x-order').value, wide: editing?.wide || false,
        title: [y, right].filter(Boolean).map(key => metrics[key].split(' (')[0]).join(' / '),
    };
    if (mode === 'cap') cfg.filter = $('cap-phase').value;
    else if (mode === 'dcir') {
        cfg.filter = $('dcir-fixed').value;
        if (cfg.filter === 'soc') cfg.soc = Number($('soc').value);
        else cfg.testCycle = $('test-cycle').value === '' ? null : $('test-cycle').valueAsNumber;
    } else {
        cfg.start = $('start').value === '' ? null : $('start').valueAsNumber;
        cfg.end = $('end').value === '' ? null : $('end').valueAsNumber;
    }
    return cfg;
}

function syncWindow(key, min, max) {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return;
    $(key + 'Min').value = min;
    $(key + 'Max').value = max;
}

function plot() {
    if ($('exploration').hidden) return;
    const cfg = config();
    $('x-order').disabled = !((cfg.xType === 'auto' && cfg.x === 'stage') || cfg.xType === 'category');
    $('xMin').disabled = $('xMax').disabled = !$('x-order').disabled;
    $('test-cycle').hidden = cfg.filter === 'soc';
    $('soc').hidden = cfg.filter !== 'soc';
    $('bounds').hidden = cfg.kind === 'latest';
    $('rightMin').disabled = $('rightMax').disabled = !cfg.right;
    const cells = [...selected.values()];
    const node = $('plot');
    $('plot-title').textContent = cfg.title;
    if (!editing) updateTab($('explore-charts').querySelector('[aria-pressed=true]'), drafts[draftIndex], cfg, selected.size);
    $('gestures').hidden = true;
    $('plot-note').textContent = '';
    $('pin').disabled = $('download').disabled = $('reset').disabled = true;
    let problem;
    if (!cells.length) problem = ['选择电芯开始绘图', '请在左侧勾选电芯条码，最多可选 ' + limit + ' 颗。'];
    else if (cfg.kind !== 'latest' && Object.values(cfg.bounds).some(({min, max}) =>
        Number.isNaN(min) || Number.isNaN(max) || (min != null && max != null && min >= max)))
        problem = ['请检查坐标轴范围', '下限必须小于上限。清空输入可恢复自动范围。'];
    else if (!$('start').checkValidity() || !$('end').checkValidity() || (cfg.start || 1) > (cfg.end || 300))
        problem = ['请检查圈次范围', '请输入 1–300 的整数，起始圈次不能大于结束圈次。'];
    else if (mode === 'dcir' && cfg.filter !== 'soc' && !$('test-cycle').checkValidity())
        problem = ['测试圈次无效', '输入 1–300 的整数，或留空以使用最新圈。'];
    else if (cfg.y === cfg.right) problem = ['左右轴指标相同', '请选择不同指标或关闭右轴。'];
    if (problem) {
        disposePlot(node);
        empty(node, ...problem);
        return;
    }
    if (draw(node, $('plot-note'), cells, cfg, syncWindow, resetZoom) === false) return;
    const chart = echarts.getInstanceByDom(node);
    $('pin').disabled = !chart && cfg.kind !== 'latest';
    $('gestures').hidden = !chart;
    $('download').disabled = !cells.length;
    $('reset').disabled = !chart;
}

function showPalette(open) {
    $('palette').hidden = !open;
    $('toggle-colors').setAttribute('aria-expanded', open);
}

$('toggle-colors').onclick = () => showPalette($('palette').hidden);
$('reset-colors').onclick = () => {
    customColors.delete($('legend-by').value);
    renderSelection();
};

function renderSelection(rebuildPalette = true) {
    const cfg = config();
    const {groups, byCell} = buildLegend([...selected.values()], cfg);
    if (editing) {
        $('fixed-list').replaceChildren(...[...selected.values()].map(cell => {
            const row = element('div');
            const dot = element('span', null, 'ee-dot');
            dot.style.background = byCell.get(cell.id).color;
            row.append(dot, cell.barcode);
            return row;
        }));
    } else {
        picker.renderSelected(byCell);
        renderTabs();
    }
    $('toggle-colors').disabled = !groups.length;
    if (!groups.length) showPalette(false);
    $('color-preview').replaceChildren(...groups.slice(0, 4).map(group => {
        const dot = element('span');
        dot.style.background = group.color;
        return dot;
    }));
    if (rebuildPalette) {
        $('color-list').classList.toggle('ee-descriptions', cfg.legend.endsWith('_description'));
        $('color-list').replaceChildren(...groups.map(group => {
            const label = element('label');
            label.title = group.label;
            const input = element('input');
            input.type = 'color';
            input.value = group.color;
            input.setAttribute('aria-label', '调整颜色 ' + group.label);
            label.append(input, element('span', group.label));
            if (cfg.legend !== 'barcode') label.append(element('small', group.count + ' 颗'));
            return label;
        }));
    } else {
        // Keep the native color picker open while previewing its changes.
        groups.forEach((group, i) => { $('color-list').children[i].firstChild.value = group.color; });
    }
    plot();
}

// Explorations are independent drafts for this page, never linked to a board's cell selection.
let drafts = [], draftIndex = 0, draftNumber = 1;
function saveDraft() {
    drafts[draftIndex] = {number: drafts[draftIndex]?.number ?? draftNumber++,
        cfg: config(), cells: [...selected.values()], colors: structuredClone(customColors)};
}

function updateTab(button, draft, cfg, count) {
    button.textContent = '图 ' + draft.number + ' · ' + tables[cfg.mode].name + ' · ' + count + ' 颗';
    button.title = cfg.title;
}

function renderTabs() {
    $('explore-charts').replaceChildren(...drafts.map((draft, i) => {
        const current = i === draftIndex;
        const tab = element('div', null, 'ee-chart-tab' + (current ? ' active' : ''));
        const open = element('button');
        open.setAttribute('aria-pressed', current);
        updateTab(open, draft, draft.cfg, draft.cells.length);
        open.onclick = () => {
            if (current) return;
            saveDraft();
            showDraft(i);
        };
        tab.append(open);
        if (drafts.length > 1) {
            const close = element('button', null, 'ee-close');
            close.setAttribute('aria-label', '关闭图 ' + draft.number);
            close.append(element('i', null, 'bi bi-x-lg'));
            close.onclick = () => {
                saveDraft();
                drafts.splice(i, 1);
                showDraft(i < draftIndex ? draftIndex - 1 : Math.min(draftIndex, drafts.length - 1));
            };
            tab.append(close);
        }
        return tab;
    }));
    const tabs = $('explore-charts');
    const tab = tabs.children[draftIndex];
    const left = tab.offsetLeft - tabs.offsetLeft;
    if (left < tabs.scrollLeft || left + tab.offsetWidth > tabs.clientWidth + tabs.scrollLeft) tabs.scrollLeft = left;
}

function showDraft(index) {
    picker.cancelPending();
    draftIndex = index;
    const draft = drafts[index];
    loadChart(draft.cfg, draft.cells, draft.colors);
}

$('new-exploration').onclick = () => {
    saveDraft();
    drafts.push({...drafts[draftIndex], number: draftNumber++, cells: [], colors: new Map()});
    showDraft(drafts.length - 1);
    setPickerFolded(false);
    picker.reset();
    $('query').focus();
};

function setEditing(value) {
    editing = value;
    $('picker-panel').hidden = $('explore-tools').hidden = Boolean(value);
    $('fixed-cells').hidden = $('cancel-edit').hidden = !value;
    const existing = value?.index != null;
    $('edit-title').hidden = !existing;
    $('plot-title').hidden = existing;
    $('edited-name').value = value?.title || '';
    $('pin').replaceChildren(element('i', null, existing ? 'bi bi-floppy' : 'bi bi-plus-lg'),
        existing ? ' 保存修改' : value ? ' 添加到当前看板' : ' 添加到看板');
    if (value) $('fixed-info').textContent = '「' + boards[active].name + '」所有图表共用这组电芯。可在看板中统一更换。';
}

let chartObserver;
function clearCards() {
    chartObserver?.disconnect();
    ++boardVersion;
    $('cards').querySelectorAll('.ee-plot').forEach(disposePlot);
    boardGestures.hidden = true;
    $('cards').replaceChildren();
}

function switchView(board, editor = null) {
    if (!$('exploration').hidden && !editing) saveDraft();
    message();
    $('explore-tab').setAttribute('aria-pressed', !board && !editor);
    $('board-tab').setAttribute('aria-pressed', board || Boolean(editor));
    $('exploration').hidden = board;
    $('dashboard').hidden = !board;
    setEditing(editor);
    if (board) {
        disposePlot($('plot'));
        renderBoard();
    } else {
        clearCards();
        pickerBody.inert = false;
        picker.bind(selected, renderSelection);
        if (editor) loadChart(editor, [...boardCells.values()]);
        else showDraft(draftIndex);
    }
}

function starterBoard() {
    const base = {mode: 'cycles', kind: 'line', x: 'cycle', right: '', start: null, end: null, wide: false};
    return {
        name: '循环性能监控', ids: [1, 2, 3], charts: [
            {...base, title: '容量保持率', y: 'retention'},
            {...base, title: '直流内阻 · 50% SOC', mode: 'dcir', filter: 'soc', soc: 50, y: 'resistance'},
            {...base, title: '电压与电流 · 第 1 圈', mode: 'points', x: 'time', y: 'voltage', right: 'current', start: 1, end: 1},
            {...base, title: '活化与容量测试', mode: 'cap', x: 'stage', filter: 'all', y: 'discharge'},
        ],
    };
}

// Keep exploration drafts separate when the shared picker changes data source.
const sourceDrafts = new Map();
let previousSource;
async function changeSource(id) {
    if (previousSource) {
        if (!$('exploration').hidden) saveDraft();
        sourceDrafts.set(previousSource, {drafts, draftIndex, draftNumber, active});
    }
    previousSource = $('source').value;
    const saved = sourceDrafts.get(previousSource);
    const version = ++context;
    $('scope').textContent = demo() ? '示例电芯与曲线均为模拟数据，独立于 Atlas 实验记录。'
        : '仅从 Atlas 读取电芯信息。所有曲线和指标均为模拟值。';
    selected.clear();
    customColors.clear();
    $('legend-by').value = 'barcode';
    setEditing(null);
    message();
    drafts = saved?.drafts ?? [];
    draftIndex = saved?.draftIndex ?? 0;
    draftNumber = saved?.draftNumber ?? 1;
    revision = null;
    boards = [];
    $('import-boards').hidden = true;
    try {
        const data = await accountRequest();
        boards = revision || !demo() ? data.boards : [starterBoard(), largeExampleBoard(limit)];
    } catch (error) {
        message(error.message, true);
    }
    if (revision != null) {
        try {
            importing = localBoards(storageKey(), revision ? boards : []);
            $('import-boards').hidden = !importing.length;
            const split = importing.some(board => board.ids.length > limit);
            $('import-boards').textContent = split ? '导入并拆分超限看板' : '导入本机看板（' + importing.length + '）';
        } catch { /* Missing or unreadable legacy storage must not block account dashboards. */ }
    }
    active = boards[saved?.active] ? saved.active : 0;
    if (!drafts.length) {
        if (demo()) exampleCells.slice(0, 3).forEach(cell => selected.set(cell.id, cell));
        saveDraft();
    }
    if ($('dashboard').hidden) showDraft(draftIndex);
    else renderBoard();
    await picker.reset();
    if (id && version === context) {
        try {
            const [cell] = await resolveCells([id]);
            if (version !== context || editing || draftIndex !== 0 || $('exploration').hidden) return;
            if (cell) {
                if (selected.size >= limit && !selected.has(id)) return;
                selected.set(id, cell);
                renderSelection();
                await picker.locate(cell);
            } else message('电芯不存在或无访问权限。', true);
        } catch { message(errorText, true); }
    }
}

$('source').onchange = () => {
    setPickerFolded(false);
    changeSource();
};
$('controls').onsubmit = event => event.preventDefault();
function resetZoom() {
    resetBounds();
    plot();
}
$('auto-scale').onclick = $('reset').onclick = resetZoom;
function setPickerFolded(folded) {
    $('workspace').classList.toggle('folded', folded);
    $('collapse-picker').textContent = folded ? '展开' : '收起';
    $('collapse-picker').setAttribute('aria-expanded', !folded);
}
$('collapse-picker').onclick = () => setPickerFolded(!$('workspace').classList.contains('folded'));
$('controls').oninput = event => {
    if (event.target === $('mode')) axisOptions($('mode').value);
    if (event.target === $('legend-by')) return renderSelection();
    if (event.target.type === 'color') {
        const field = $('legend-by').value;
        if (!customColors.has(field)) customColors.set(field, new Map());
        customColors.get(field).set(event.target.parentElement.title, event.target.value);
        return renderSelection(false);
    }
    if (axisNames.includes(event.target.id)) resetBounds([event.target.id]);
    if (mode === 'dcir') {
        if (event.target === $('dcir-fixed') && ['soc', 'cycle'].includes($('x').value)) {
            $('x').value = $('dcir-fixed').value === 'soc' ? 'cycle' : 'soc';
            resetBounds(['x']);
        }
        if (event.target === $('x') && ['soc', 'cycle'].includes($('x').value)) {
            $('dcir-fixed').value = $('x').value === 'cycle' ? 'soc' : 'latest';
        }
    }
    plot();
};
$('download').onclick = () => downloadCsv([...selected.values()], config());
$('explore-tab').onclick = () => switchView(false);
$('board-tab').onclick = () => switchView(true);
$('add').onclick = () => switchView(false, {mode: 'cycles', kind: 'line', x: 'cycle', y: 'discharge'});
$('cancel-edit').onclick = () => switchView(true);

let revision = null, importing = [], saving = false;
function syncStatus(text, state = '') {
    $('sync').textContent = text;
    $('account-status').dataset.state = state;
    $('account-status').querySelector('i').className = 'bi bi-' +
        ({saved: 'cloud-check', error: 'cloud-slash', busy: 'arrow-repeat'}[state] || 'cloud');
}

async function accountRequest(next) {
    const writing = next !== undefined;
    saving = true;
    syncStatus(writing ? '正在保存到 Atlas 账号…' : '正在读取账号看板…', 'busy');
    const controls = [$('workspace'), $('explorer').querySelector('nav'), $('edit-form'), $('import-boards')];
    controls.forEach(node => { node.inert = true; });
    try {
        const response = await fetch(api.boards + '?source=' + $('source').value, {
            cache: 'no-store',
            ...(writing ? {
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'X-CSRFToken': api.csrf},
                body: JSON.stringify({revision, boards: next}),
            } : {}),
        });
        if (response.redirected) throw Error('登录已过期，请重新登录后再试。');
        const data = await response.json();
        if (!response.ok) throw Error(data.error || errorText);
        revision = data.revision;
        syncStatus(writing ? '看板已保存到 Atlas 账号' : (revision ? '已载入账号看板' : '看板将保存到 Atlas 账号'), 'saved');
        return data;
    } catch (error) {
        syncStatus(writing ? '看板未保存' : '看板读取失败', 'error');
        if (error instanceof TypeError || error instanceof SyntaxError) throw Error('账号同步失败，请检查网络和登录状态后重试。');
        throw error;
    } finally {
        saving = false;
        controls.forEach(node => { node.inert = false; });
    }
}

$('editor').oncancel = event => { if (saving) event.preventDefault(); };
async function commit(next, index = active) {
    if (revision == null) throw Error('尚未载入账号看板，请刷新页面后再试。');
    await accountRequest(next);
    boards = next;
    active = index;
}

$('import-boards').onclick = async () => {
    const existing = revision ? boards : [];
    const incoming = importing.flatMap(board => splitBoard(board, limit));
    const count = incoming.length;
    try { await commit([...existing, ...incoming], existing.length); }
    catch (error) { message(error.message, true); return; }
    try { localStorage.setItem(storageKey() + '.imported', '1'); } catch { /* Storage may be disabled. */ }
    $('import-boards').hidden = true;
    switchView(true);
    message('已导入 ' + count + ' 个本机看板，原有账号看板已保留。');
};

async function saveEditedChart() {
    const title = $('edited-name').value.trim();
    if (!title) {
        $('edited-name').focus();
        message('请输入图表名称。', true);
        return;
    }
    const next = structuredClone(boards);
    next[active].charts[editing.index] = {...config(), title};
    try { await commit(next); }
    catch (error) { message(error.message, true); return; }
    switchView(true);
    message('已将「' + title + '」的修改保存到看板「' + boards[active].name + '」。');
}

async function modify(change) {
    const next = structuredClone(boards);
    change(next[active].charts);
    try {
        await commit(next);
        renderBoard();
    } catch (error) { message(error.message, true); }
}

function openEditor(action, index) {
    const form = $('edit-form');
    const adding = action === 'pin' && !editing;
    const removing = action === 'remove' || action === 'delete';
    const heading = {pin: '添加到看板', remove: '移除图表',
        delete: '删除看板', rename: '重命名看板', create: '新建看板'}[action];
    $('editor-heading').textContent = heading;
    $('confirm').textContent = removing ? '确认' + heading : '保存';
    $('confirm-text').textContent = removing ? '确认' + heading + '「' +
        (action === 'remove' ? boards[active].charts[index].title : boards[active].name) + '」？此操作无法撤销。' : '';
    const error = form.querySelector('[role=alert]');
    error.textContent = '';
    const field = (key, show) => {
        $(key).parentElement.hidden = !show;
        $(key).required = show;
        $(key).disabled = !show;
    };
    field('chart-name', action === 'pin');
    $('chart-name').value = editing?.title || config().title;
    field('target', adding);
    options($('target'), [...boards.map((b, i) => [i, b.name]), ['new', '＋ 新建看板']]);
    $('target').value = boards.length ? active : 'new';
    $('board-name').value = action === 'rename' ? boards[active].name : '';
    $('target').onchange = () => {
        field('board-name', ['create', 'rename'].includes(action) || (adding && $('target').value === 'new'));
        const target = boards[$('target').value];
        $('pin-info').textContent = '';
        $('confirm').disabled = false;
        if (!adding) return;
        if (target?.ids?.length > limit) {
            $('pin-info').textContent = '此看板超过 ' + limit + ' 颗电芯，请先在「我的看板」中拆分。';
            $('confirm').disabled = true;
        } else if (target && !target.ids) {
            $('pin-info').textContent = '请先到此看板统一选择电芯，再添加图表。';
            $('confirm').disabled = true;
        } else if (!target?.ids.length) {
            $('pin-info').textContent = '当前所选的 ' + selected.size + ' 颗电芯将用于看板中的所有图表。';
        } else if (!sameCells(target.ids, [...selected.keys()])) {
            $('pin-info').textContent = '选芯不同。新图将使用目标看板的 ' + target.ids.length +
                ' 颗电芯。如要保留当前选芯，请新建看板。';
        } else $('pin-info').textContent = '新图将与看板中的其他图表共用这组电芯。';
    };
    $('target').onchange();
    form.onsubmit = async event => {
        event.preventDefault();
        const next = structuredClone(boards);
        let pos = active;
        const name = $('board-name').value.trim();
        const title = $('chart-name').value.trim();
        if ((!$('board-name').disabled && !name) || (action === 'pin' && !title)) {
            error.textContent = '名称不能为空。';
            return;
        }
        if (action === 'delete') {
            next.splice(pos, 1);
            pos = Math.max(0, pos - 1);
        } else if (action === 'remove') next[pos].charts.splice(index, 1);
        else if (action === 'rename') next[pos].name = name;
        else {
            if (action === 'create' || (adding && $('target').value === 'new')) {
                const ids = action === 'create' && !next.length ? [...boardCells.keys()] : [];
                pos = next.push({name, ids, charts: []}) - 1;
            } else if (adding) pos = Number($('target').value);
            if (action === 'pin') {
                const charts = next[pos].charts;
                if (!next[pos].ids) return;
                if (!next[pos].ids.length) setBoardCells(next[pos], selected.keys());
                if (editing?.index == null && charts.length >= chartLimit) {
                    error.textContent = '每个看板最多 ' + chartLimit + ' 张图，请新建看板。';
                    return;
                }
                const cfg = config();
                for (const id of Object.keys(cfg.colorsById)) {
                    if (!next[pos].ids.includes(Number(id))) delete cfg.colorsById[id];
                }
                charts[editing?.index ?? charts.length] = {...cfg, title};
            }
        }
        try { await commit(next, pos); }
        catch (e) { error.textContent = e.message; return; }
        $('editor').close();
        switchView(true);
    };
    $('editor').showModal();
}

function loadChart(cfg, cells, colors) {
    selected.clear();
    cells.forEach(c => selected.set(c.id, c));
    axisOptions(cfg.mode);
    const field = cfg.legend || 'barcode';
    $('legend-by').value = field;
    $('x-type').value = cfg.xType || 'auto';
    $('x-order').value = cfg.xOrder || 'original';
    customColors = colors ? structuredClone(colors) : new Map();
    const overrides = new Map();
    for (const cell of cells) {
        const color = cfg.colorsById?.[cell.id];
        if (color) overrides.set(legendLabel(cell, field), color);
    }
    if (!colors) customColors.set(field, overrides);
    if (cfg.mode === 'cap') $('cap-phase').value = cfg.filter;
    if (cfg.mode === 'dcir') {
        $('dcir-fixed').value = cfg.filter;
        $('soc').value = cfg.soc ?? 50;
        $('test-cycle').value = cfg.testCycle ?? '';
    }
    for (const key of ['x','y','right','start','end','kind']) $(key).value = cfg[key] ?? '';
    for (const [key, bounds] of Object.entries(cfg.bounds || {})) {
        $(key + 'Min').value = bounds.min ?? '';
        $(key + 'Max').value = bounds.max ?? '';
    }
    renderSelection();
}

function move(from, to) {
    if (from === to) return;
    modify(charts => charts.splice(to, 0, charts.splice(from, 1)[0]));
}

let dragIndex = null;
function card(cfg, i) {
    const panel = element('article', null, 'ee-card' + (cfg.wide ? ' ee-wide' : ''));
    const header = element('header', null, 'ee-line ee-toolbar');
    const title = element('div', null, 'ee-line');
    const grip = element('i', null, 'bi bi-grip-vertical ee-grip');
    grip.title = '拖动调整顺序';
    grip.draggable = true;
    grip.ondragstart = event => {
        dragIndex = i;
        event.dataTransfer.setData('text/plain', String(i));
    };
    grip.ondragend = () => { dragIndex = null; };
    panel.ondragover = event => {
        if (dragIndex === null) return;
        event.preventDefault();
        panel.classList.add('drag-over');
    };
    panel.ondragleave = () => panel.classList.remove('drag-over');
    panel.ondrop = event => {
        event.preventDefault();
        panel.classList.remove('drag-over');
        if (dragIndex !== null) move(dragIndex, i);
        dragIndex = null;
    };
    title.append(grip, element('span', tables[cfg.mode].name, 'ee-table-name'), element('h3', cfg.title));
    const tools = element('div', null, 'ee-line');
    function action(label, icon, fn, disabled = false) {
        const button = element('button');
        button.title = label;
        button.setAttribute('aria-label', label);
        button.append(element('i', null, 'bi bi-' + icon));
        button.onclick = fn;
        button.disabled = disabled;
        tools.append(button);
        return button;
    }
    const edit = action('编辑图表', 'pencil', null, true);
    edit.classList.add('ee-edit-chart');
    edit.append(' 编辑');
    action(cfg.wide ? '半宽' : '全宽', cfg.wide ? 'arrows-collapse-vertical' : 'arrows-expand-vertical',
        () => modify(charts => { charts[i].wide = !cfg.wide; }));
    action('前移', 'arrow-up', () => move(i, i - 1), i === 0);
    action('后移', 'arrow-down', () => move(i, i + 1), i === boards[active].charts.length - 1);
    action('移除图表', 'trash', () => openEditor('remove', i));
    header.append(title, tools);
    const node = element('div', null, 'ee-plot');
    const note = element('div', null, 'ee-note');
    panel.append(header, node, note);
    $('cards').append(panel);
    return {node, note, edit};
}

function showBoardSelection() {
    const cells = [...boardCells.values()];
    picker.renderSelected(buildLegend(cells, {}).byCell);
}

async function changeBoardSelection() {
    message();
    if (boards[active]) {
        const next = structuredClone(boards);
        setBoardCells(next[active], boardCells.keys());
        try { await commit(next); }
        catch (error) {
            message(error.message, true);
            renderBoard();
            return;
        }
    }
    const scroll = window.scrollY;
    clearCards();
    drawBoard();
    if (scroll && boardCells.size) window.scrollTo({top: scroll, behavior: 'instant'});
}

function shareControls() {
    const board = boards[active];
    $('share-board').hidden = !board;
    $('share-board').disabled = !board?.charts.length || !board.ids?.length ||
        board.ids.length > limit || boardCells.size !== board.ids.length;
}

$('share-board').onclick = () => {
    $('share-name').textContent = boards[active].name;
    $('share-local').hidden = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
    $('share-url').hidden = $('share-open').hidden = true;
    $('share-url').value = '';
    $('share-open').removeAttribute('href');
    $('share-copy').textContent = '生成并复制链接';
    $('share-status').textContent = '';
    $('share-dialog').showModal();
};
$('share-url').onclick = () => $('share-url').select();
async function createSnapshot() {
    const dialog = $('share-dialog');
    dialog.inert = true;
    $('share-status').textContent = '';
    try {
        if (!$('share-url').value) {
            if (revision === 0) await commit(boards);
            const response = await fetch(api.share, {
                method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': api.csrf},
                body: JSON.stringify({source: $('source').value, revision, index: active, action: 'enable'}),
            });
            if (response.redirected) throw Error('请重新登录。');
            const result = await response.json();
            if (!response.ok) throw Error(result.error || errorText);
            $('share-url').value = new URL(api.viewer + '#' + result.shareKey, location.origin).href;
            $('share-open').href = $('share-url').value;
            $('share-url').hidden = $('share-open').hidden = false;
            $('share-copy').textContent = '再次复制此链接';
        }
        try {
            await navigator.clipboard.writeText($('share-url').value);
            $('share-status').textContent = '链接已复制。';
        } catch {
            dialog.inert = false;
            $('share-url').select();
            $('share-status').textContent = '快照已生成，请手动复制上方链接。';
        }
    } catch (error) {
        $('share-status').textContent = error.message;
    } finally {
        dialog.inert = false;
    }
}
$('share-dialog').oncancel = event => { if ($('share-dialog').inert) event.preventDefault(); };
$('share-copy').onclick = createSnapshot;

async function renderBoard() {
    clearCards();
    const version = boardVersion;
    const current = boards[active];
    options($('board'), boards.map((board, i) => [i, board.name]));
    $('board').value = active;
    for (const key of ['board','rename','delete-board','board-scope','add']) $(key).hidden = !current;
    $('add').disabled = true;
    boardCells.clear();
    shareControls();
    picker.bind(boardCells, changeBoardSelection);
    const oversized = current?.ids?.length > limit;
    $('rename').disabled = oversized;
    pickerBody.inert = oversized;
    if (oversized) {
        showBoardSelection();
        $('board-size').textContent = ' · 已暂停';
        const count = Math.ceil(current.ids.length / limit);
        const box = empty($('cards'), '此看板有 ' + current.ids.length + ' 颗电芯，已暂停加载',
            '每个看板最多监控 ' + limit + ' 颗。拆分后将按原顺序分配电芯，并保留每张图的设置。');
        const split = element('button', '拆分为 ' + count + ' 个看板', 'ee-primary');
        split.onclick = async () => {
            const next = boards.slice();
            next.splice(active, 1, ...splitBoard(current, limit));
            try { await commit(next); }
            catch (error) { message(error.message, true); return; }
            message('已拆分并保存全部 ' + current.ids.length + ' 颗电芯。');
            renderBoard();
        };
        box.append(split);
        return;
    }
    if (current?.ids?.length) {
        pickerBody.inert = true;
        showBoardSelection();
        try {
            const cells = await resolveCells(current.ids);
            if (version !== boardVersion) return;
            cells.forEach(cell => boardCells.set(cell.id, cell));
            if (cells.length > 24) picker.revealProject(cells[0].project_id);
        } catch {
            if (version !== boardVersion) return;
            const box = empty($('cards'), errorText);
            const retry = element('button', '重新加载', 'ee-primary');
            retry.onclick = renderBoard;
            box.append(retry);
            return;
        }
        pickerBody.inert = false;
    }
    drawBoard();
}

function drawBoard() {
    const current = boards[active];
    shareControls();
    const cells = [...boardCells.values()];
    $('board-size').textContent = current ? ' · ' + cells.length + ' 颗 / ' + current.charts.length + ' 张图' : '';
    showBoardSelection();
    $('add').disabled = true;
    if (!current) {
        const box = empty($('cards'), '创建你的第一个看板', cells.length
            ? '新看板将使用已选的 ' + cells.length + ' 颗电芯。' : '可以先勾选电芯，再创建看板。');
        const create = element('button', '新建看板', 'ee-primary');
        create.onclick = () => openEditor('create');
        box.append(create);
        return;
    }
    const ids = current.ids;
    if (!ids?.length || cells.length !== ids.length) {
        const reason = !ids ? '旧看板中的图表选芯不同，请为所有图表选择同一组电芯。'
            : ids.length ? '部分电芯已删除或无访问权限，请重新选择看板电芯。'
                : '勾选电芯条码后，所有图表会同步更新。';
        empty($('cards'), '请先选择看板电芯', reason);
        return;
    }
    $('add').disabled = false;
    if (!current.charts.length) {
        const box = empty($('cards'), '看板中还没有图表', '添加图表后可分别设置数据表、坐标轴和图例。');
        const add = element('button', '添加第一张图表', 'ee-primary');
        add.onclick = $('add').onclick;
        box.append(add);
        return;
    }
    boardGestures.hidden = !current.charts.some(cfg => cfg.kind !== 'latest');
    // Render nearby rows first so scrolling and selection remain responsive on large boards.
    const lazy = current.charts.length > 5 || cells.length > 40;
    const version = boardVersion;
    const pending = new Map();
    if (lazy) {
        chartObserver = new IntersectionObserver(entries => {
            if (version !== boardVersion) return;
            for (const {target, isIntersecting} of entries) {
                if (!isIntersecting || !pending.has(target)) continue;
                chartObserver.unobserve(target);
                const render = pending.get(target);
                pending.delete(target);
                render();
            }
        }, {rootMargin: '280px 0px'});
    }
    current.charts.forEach((cfg, i) => {
        const {node, note, edit} = card(cfg, i);
        edit.disabled = false;
        edit.onclick = () => switchView(false, {...cfg, index: i});
        const render = () => draw(node, note, cells, cfg);
        if (lazy) {
            node.append(element('div', '正在绘图…', 'ee-empty'));
            pending.set(node, render);
            chartObserver.observe(node);
        } else render();
    });
}

$('board').onchange = () => { active = Number($('board').value); renderBoard(); };
$('pin').onclick = () => editing?.index != null ? saveEditedChart() : openEditor('pin');
$('new-board').onclick = () => openEditor('create');
$('rename').onclick = () => openEditor('rename');
$('delete-board').onclick = () => openEditor('delete');
$('editor').querySelector('[data-cancel]').onclick = () => $('editor').close();
axisOptions(mode);
$('source').value = initialCell ? 'atlas' : api.initialSource;
changeSource(Number(initialCell));
