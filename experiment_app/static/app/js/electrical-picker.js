import {element} from './electrical-chart.js';
import {exampleCells} from './electrical-demo.js';

const $ = id => document.getElementById(id);
const levels = [
    ['project', '项目', 'folder2'],
    ['experiment', '实验', 'layers'],
    ['step', '步骤', 'diagram-3'],
];

function groupBy(rows, key) {
    const groups = new Map();
    for (const row of rows) {
        if (!groups.has(row[key])) groups.set(row[key], []);
        groups.get(row[key]).push(row);
    }
    return groups;
}

function barcodeLabel(cell) {
    const icon = element('i', null, 'bi bi-upc');
    icon.setAttribute('aria-hidden', 'true');
    return [icon, element('span', cell.barcode)];
}

function cellTitle(cell) {
    return [cell.barcode, cell.item, cell.step, cell.description, cell.order,
        cell.mass ? cell.mass + ' g' : '未登记质量'].filter(Boolean).join(' · ');
}

export function createPicker({selected, limit, requestCells, demo, onChange}) {
    const tree = $('cell-tree');
    const list = $('cell-list');
    const query = $('query');
    const more = $('more');
    const status = $('tree-status');
    const selectedList = $('selected-cells');
    let paths = [], matches = [], browsingOpen = null, browseScroll = 0;
    let version = 0, delay;

    let totals = {}, binding = 0;
    const notice = $('group-status');
    function groupStatus(text = '') {
        notice.hidden = !text;
        notice.textContent = text;
    }

    function syncChecks() {
        for (const input of tree.querySelectorAll('input[data-cell]')) {
            input.checked = selected.has(Number(input.dataset.cell));
            input.disabled = !input.checked && selected.size >= limit;
        }
        const counts = new Map();
        for (const cell of selected.values()) {
            for (const [field] of levels) {
                const key = field + cell[field + '_id'];
                counts.set(key, (counts.get(key) || 0) + 1);
            }
        }
        for (const input of tree.querySelectorAll('input[data-group]')) {
            const count = counts.get(input.dataset.group + input.value) || 0;
            const total = Number(input.dataset.total);
            input.checked = count === total;
            input.indeterminate = count > 0 && count < total;
            input.closest('summary').querySelector('.ee-total').textContent =
                input.indeterminate ? count + '/' + total : total;
        }
    }

    async function toggleGroup(input) {
        const field = input.dataset.group;
        const id = Number(input.value);
        const belongs = cell => cell[field + '_id'] === id;
        const current = binding;
        const requestedVersion = version;
        groupStatus();
        if (!input.checked) {
            for (const [key, cell] of selected) if (belongs(cell)) selected.delete(key);
        } else {
            const tooMany = '最多选择 ' + limit + ' 颗。请展开分组选取，已选电芯保持不变。';
            const outside = [...selected.values()].filter(cell => !belongs(cell)).length;
            if (outside + Number(input.dataset.total) > limit) {
                syncChecks();
                return groupStatus(tooMany);
            }
            groupStatus('正在选择整组电芯…');
            input.disabled = true;
            tree.inert = true;
            try {
                const page = demo() ? {cells: exampleCells.filter(belongs)} :
                    await requestCells(new URLSearchParams({group: field, group_id: id}));
                if (current !== binding || requestedVersion !== version || !input.isConnected) return;
                const additions = page.cells.filter(c => !selected.has(c.id));
                if (page.more || selected.size + additions.length > limit) return groupStatus(tooMany);
                if (!page.cells.length) return groupStatus('此分组没有可用电芯，请刷新目录。');
                for (const cell of additions) selected.set(cell.id, cell);
                groupStatus();
            } catch {
                if (current === binding) groupStatus('整组读取失败，已保留原选择，请重试。');
                return;
            } finally {
                input.disabled = false;
                if (requestedVersion === version) tree.inert = false;
                syncChecks();
            }
        }
        onChange();
    }

    function renderSelected(byCell) {
        syncChecks();
        $('selection-count').textContent = selected.size + ' 颗';
        $('clear').disabled = !selected.size;
        const previous = new Map([...selectedList.querySelectorAll('details')]
            .map(branch => [branch.dataset.key, branch.open]));
        const compact = selected.size > 24;
        if (compact !== selectedList.classList.contains('compact')) previous.clear();
        selectedList.classList.toggle('compact', compact);
        const scroll = selectedList.scrollTop;
        selectedList.replaceChildren();
        if (!selected.size) selectedList.append(element('div', '勾选上方条码开始绘图', 'ee-hint'));
        const rows = [...selected.values()].map(cell => ({...cell, count: 1, color: byCell.get(cell.id).color}));
        branches(selectedList, rows, 0, true, key => previous.get(key) ?? (!compact || key.startsWith('project')), selectedStep);
        selectedList.scrollTop = scroll;
        $('fold-selected').hidden = new Set(rows.map(row => row.step_id)).size < 2;
        updateFoldLabel();
    }

    function selectedStep(container, entries) {
        for (const cell of entries) {
            const row = element('div', null, 'ee-selected-cell');
            const dot = element('span', null, 'ee-dot');
            dot.style.background = cell.color;
            const locateButton = element('button', null, 'ee-locate');
            locateButton.title = '定位电芯 · ' + cellTitle(cell);
            locateButton.append(...barcodeLabel(cell));
            locateButton.onclick = () => {
                locate(cell);
                query.focus();
                query.select();
            };
            const remove = element('button', null, 'ee-link');
            remove.append(element('i', null, 'bi bi-x-lg'));
            remove.setAttribute('aria-label', '取消选择 ' + cell.barcode);
            remove.onclick = () => {
                const buttons = () => [...selectedList.querySelectorAll('.ee-link')].filter(b => b.offsetHeight);
                const index = buttons().indexOf(remove);
                selected.delete(cell.id);
                onChange();
                const next = buttons();
                (next[index] || next.at(-1) || selectedList.querySelector('summary') || query).focus();
            };
            row.append(dot, locateButton, remove);
            container.append(row);
        }
    }

    function updateFoldLabel() {
        $('fold-selected').textContent = selectedList.querySelector('.ee-project[open]') ? '全部收起' : '全部展开';
    }

    selectedList.addEventListener('toggle', updateFoldLabel, true);
    $('fold-selected').onclick = () => {
        const expand = !selectedList.querySelector('.ee-project[open]');
        selectedList.querySelectorAll('details').forEach(branch => { branch.open = expand; });
    };

    function addCells(container, cells) {
        for (const cell of cells) {
            const label = element('label', null, 'ee-cell');
            const input = element('input');
            input.type = 'checkbox';
            input.value = cell.barcode;
            input.dataset.cell = cell.id;
            input.onchange = () => {
                groupStatus();
                if (input.checked && !selected.has(cell.id) && selected.size >= limit) {
                    syncChecks();
                    return groupStatus('最多选择 ' + limit + ' 颗电芯，请先移除部分已选电芯。');
                }
                if (input.checked) selected.set(cell.id, cell);
                else selected.delete(cell.id);
                onChange();
            };
            label.title = cellTitle(cell);
            label.append(input, ...barcodeLabel(cell));
            container.append(label);
        }
        syncChecks();
    }

    async function loadStep(container, stepId, loaded = []) {
        const next = element('button', '正在加载…', 'ee-link');
        next.disabled = true;
        container.append(next);
        try {
            const after = loaded.at(-1)?.id || 0;
            const page = await requestCells(new URLSearchParams({step_id: stepId, after}));
            if (!container.isConnected) return;
            next.remove();
            addCells(container, page.cells);
            if (!page.more) return;
            next.textContent = '更多条码';
            loaded = loaded.concat(page.cells);
        } catch {
            next.textContent = '加载失败，点击重试';
        }
        next.disabled = false;
        next.onclick = () => {
            next.remove();
            loadStep(container, stepId, loaded);
        };
        container.append(next);
    }

    function openKeys() {
        return new Set([...tree.querySelectorAll('details[open]')].map(node => node.dataset.key));
    }

    function browseStep(container, entries, branch) {
        const path = entries[0];
        branch.ontoggle = () => {
            if (!branch.open || !branch.isConnected) return;
            branch.ontoggle = null;
            if (path.cells) addCells(container, path.cells);
            else loadStep(container, path.step_id);
        };
    }

    function branches(parent, rows, depth, first, isOpen, renderStep) {
        const [field, label, icon] = levels[depth];
        const groups = groupBy(rows, field + '_id');
        for (const [id, entries] of groups) {
            const path = entries[0];
            const branch = element('details', null, 'ee-' + field);
            branch.dataset.key = field + id;
            const header = element('summary');
            const code = path[field] || '未关联' + label;
            const text = element('span', code);
            const browse = renderStep === browseStep;
            const size = entries.reduce((total, row) => total + row.count, 0);
            const count = browse ? totals[field]?.[id] ?? size : size;
            header.title = label + ' · ' + code + ' · ' + count + ' 颗电芯';
            header.append(element('i', null, 'bi bi-chevron-right'));
            if (!browse || field === 'project' || id == null) {
                header.append(element('i', null, 'bi bi-' + icon));
            }
            if (browse && id != null) {
                const check = element('input');
                check.type = 'checkbox';
                check.value = id;
                check.dataset.group = field;
                check.dataset.total = count;
                check.title = '选择整个' + label + ' ' + code + ' 的 ' + count + ' 颗电芯（含未显示条码）';
                check.setAttribute('aria-label', check.title);
                check.onclick = event => event.stopPropagation();
                check.onchange = () => toggleGroup(check);
                header.append(check);
            }
            header.append(element('small', label), text, element('small', count, 'ee-total'));
            const children = element('div', null, 'ee-children');
            branch.append(header, children);
            parent.append(branch);
            if (field !== 'step') {
                branches(children, entries, depth + 1, first, isOpen, renderStep);
            } else {
                renderStep(children, entries, branch);
            }
            branch.open = isOpen(branch.dataset.key, first);
            first = false;
        }
    }

    function locate(cell) {
        query.value = cell.barcode;
        return search(false, cell.id);
    }

    async function search(append = false, exactId = null) {
        clearTimeout(delay);
        const current = ++version;
        groupStatus();
        if (!append) totals = {};
        const q = query.value.trim();
        const browse = !q;
        let open = append && browse ? openKeys() : null;
        let scroll = append ? list.scrollTop : 0;
        if (!browse && browsingOpen === null) {
            browsingOpen = openKeys();
            browseScroll = list.scrollTop;
        } else if (browse && browsingOpen !== null) {
            open = browsingOpen;
            scroll = browseScroll;
            browsingOpen = null;
        }
        more.hidden = true;
        tree.inert = true;
        status.textContent = '正在加载…';
        try {
            if (demo()) {
                for (const [field] of levels) {
                    totals[field] = Object.fromEntries([...groupBy(exampleCells, field + '_id')]
                        .map(([id, rows]) => [id, rows.length]));
                }
                matches = exampleCells.filter(c => exactId ? c.id === exactId :
                    [c.barcode, c.step, c.order, c.description, c.item].join(' ').toLowerCase().includes(q.toLowerCase()));
            } else {
                const params = new URLSearchParams(browse ? {tree: 1} : exactId ? {id: exactId} : {q});
                if (!browse) params.set('counts', '1');
                if (append) params.set('after', browse ? paths.at(-1).step_id : matches.at(-1).id);
                const page = await requestCells(params);
                if (current !== version) return;
                for (const [key, counts] of Object.entries(page.totals || {})) {
                    totals[key] = {...totals[key], ...counts};
                }
                if (browse) paths = append ? paths.concat(page.steps) : page.steps;
                else matches = append ? matches.concat(page.cells) : page.cells;
                more.hidden = !page.more;
            }
            if (demo() || !browse) {
                paths = [...groupBy(matches, 'step_id').values()].map(cells =>
                    ({...cells[0], count: cells.length, cells}));
            }
            const total = paths.reduce((sum, path) => sum + path.count, 0);
            status.textContent = (browse ? '项目目录' : '搜索结果') + ' · ' + total + (more.hidden ? '' : '+') + ' 颗';
            $('fold-tree').hidden = !total;
            tree.replaceChildren();
            const isOpen = (key, first) => open ? open.has(key) : first || Boolean(q);
            if (paths.length) branches(tree, paths, 0, true, isOpen, browseStep);
            else tree.append(element('div', browse ? '暂无可选电芯' : '未找到电芯，请更换关键词。', 'ee-hint'));
            syncChecks();
            list.scrollTop = scroll;
        } catch {
            if (current !== version) return;
            status.textContent = '加载失败';
            tree.replaceChildren(element('div', '请刷新页面或重新登录。', 'ee-hint'));
        } finally {
            if (current === version) tree.inert = false;
        }
    }

    $('clear').onclick = () => { ++binding; groupStatus(); selected.clear(); onChange(); };
    $('fold-tree').onclick = () => {
        tree.querySelectorAll('details').forEach(branch => { branch.open = false; });
    };
    more.onclick = () => search(true);
    query.oninput = () => {
        // Prevent selecting a stale barcode while the new query is debounced.
        tree.inert = true;
        ++version;
        more.hidden = true;
        clearTimeout(delay);
        delay = setTimeout(() => search(), 180);
    };
    return {
        renderSelected,
        cancelPending() { ++binding; groupStatus(); },
        revealProject(id) {
            if (query.value || !tree.querySelector('[data-key="project' + id + '"]')) return;
            for (const project of tree.querySelectorAll('.ee-project')) {
                project.open = project.dataset.key === 'project' + id;
            }
            list.scrollTop = 0;
        },
        bind(cells, notify) {
            ++binding;
            groupStatus();
            selected = cells;
            onChange = notify;
            syncChecks();
        },
        reset() {
            browsingOpen = null;
            paths = [];
            matches = [];
            query.value = '';
            tree.replaceChildren();
            return search();
        },
        locate,
    };
}
