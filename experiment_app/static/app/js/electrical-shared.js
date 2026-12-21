import {exampleCells, tables} from './electrical-demo.js';
import {element, empty, draw, disposePlot} from './electrical-chart.js';
import {downloadCsv} from './electrical-csv.js';

const $ = id => document.getElementById(id);
const cards = $('cards');
let observer, lastData, pending;

function clearBoard() {
    observer?.disconnect();
    cards.querySelectorAll('.ee-plot').forEach(disposePlot);
    cards.replaceChildren();
    $('live-info').hidden = true;
    lastData = null;
}

function display(board) {
    clearBoard();
    const source = board.source === 'demo' ? exampleCells : board.cells;
    const byId = new Map(source.map(cell => [cell.id, cell]));
    const cells = board.ids.map(id => byId.get(id));
    $('live-title').textContent = board.name;
    document.title = board.name + ' · Atlas';
    $('live-info').hidden = false;
    $('live-size').textContent = cells.length + ' 颗电芯 · ' + board.charts.length + ' 张图';
    if (!cells.length || !board.charts.length) {
        empty(cards, '看板暂无数据', '等待分享者选择电芯或添加图表。');
        return;
    }
    const renders = new Map();
    observer = new IntersectionObserver(entries => {
        for (const {target, isIntersecting} of entries) {
            if (!isIntersecting || !target.isConnected || !renders.has(target)) continue;
            observer.unobserve(target);
            renders.get(target)();
            renders.delete(target);
        }
    }, {rootMargin: '280px 0px'});
    for (const cfg of board.charts) {
        const panel = element('article', null, 'ee-card' + (cfg.wide ? ' ee-wide' : ''));
        const header = element('header', null, 'ee-line ee-toolbar');
        const title = element('div', null, 'ee-line');
        title.append(element('span', tables[cfg.mode].name, 'ee-table-name'), element('h3', cfg.title));
        const download = element('button');
        download.append(element('i', null, 'bi bi-download'), ' CSV');
        download.setAttribute('aria-label', '下载 ' + cfg.title + ' CSV');
        download.disabled = true;
        download.onclick = () => downloadCsv(cells, cfg);
        header.append(title, download);
        const node = element('div', null, 'ee-plot');
        const note = element('div', null, 'ee-note');
        panel.append(header, node, note);
        cards.append(panel);
        renders.set(node, () => {
            draw(node, note, cells, cfg);
            download.disabled = !node.querySelector('canvas,table');
        });
        observer.observe(node);
    }
}

function unavailable() {
    clearBoard();
    document.title = '实时看板 · Atlas';
    $('live-title').textContent = '无法打开看板';
    $('live-status').textContent = '';
    empty(cards, '快照不可用或链接无效', '请向分享者索取最新链接。');
}

async function refresh() {
    if (pending) return;
    const key = location.hash.slice(1);
    if (!/^[1-9][0-9]{0,18}\.[A-Za-z0-9_-]{43}$/.test(key)) return unavailable();
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    $('refresh').disabled = true;
    try {
        const response = await fetch(location.pathname, {
            headers: {'X-Atlas-Share': key}, cache: 'no-store', credentials: 'omit', signal: controller.signal,
        });
        if (response.status === 404) {
            return unavailable();
        }
        if (!response.ok) throw Error();
        const data = await response.text();
        if (pending !== controller) return;
        if (data !== lastData) {
            display(JSON.parse(data));
            lastData = data;
        }
        $('live-status').textContent = '已同步 · ' + new Date().toLocaleTimeString('zh-CN');
    } catch {
        if (pending === controller) {
            $('live-status').textContent = '同步失败，请点击刷新重试';
            if (!lastData) $('live-title').textContent = '暂时无法连接看板';
        }
    } finally {
        clearTimeout(timeout);
        if (pending === controller) {
            pending = null;
            $('refresh').disabled = false;
        }
    }
}

$('refresh').onclick = refresh;
window.addEventListener('hashchange', () => location.reload());
refresh();
