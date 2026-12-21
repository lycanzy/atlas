// All gestures operate on the same percentage windows as the ECharts sliders.
const clamp = (n, max = 1) => Math.max(0, Math.min(n, max));

export function zoomRange([start, end], anchor, factor) {
    const span = end - start;
    const width = Math.min(100, Math.max(.01, span * factor));
    const left = clamp(start + anchor * (span - width), 100 - width);
    return [left, left + width];
}

export function dragRange([start, end], from, to, pan) {
    const span = end - start;
    if (pan) {
        const left = clamp(start + (from - to) * span, 100 - span);
        return [left, left + span];
    }
    return [start + Math.min(from, to) * span, start + Math.max(from, to) * span];
}

export function bindNavigation(chart, signal, reset, clearHover) {
    const root = chart.getZr().painter.getViewportRoot();
    const grid = () => chart.getModel().getComponent('grid').coordinateSystem.getRect();
    const position = (event, rect) => {
        const box = root.getBoundingClientRect();
        return {x: event.clientX - box.left - rect.x, y: event.clientY - box.top - rect.y};
    };
    const inside = ({x, y}, rect) => x >= 0 && x <= rect.width && y >= 0 && y <= rect.height;
    const ranges = () => chart.getModel().findComponents({mainType: 'dataZoom'}).map(zoom => ({
        id: zoom.id, range: zoom.getPercentRange(), horizontal: zoom.id === 'x',
    }));
    const initial = ranges();
    function update(axes, compute) {
        const batch = axes.map(axis => {
            const [start, end] = compute(axis);
            return {dataZoomId: axis.id, start, end};
        });
        if (batch.length) chart.dispatchAction({type: 'dataZoom', batch});
    }

    const box = document.createElement('div');
    box.className = 'ee-zoom-box';
    box.hidden = true;
    root.append(box);
    let drag, frame;
    const listen = (type, fn) => root.addEventListener(type, fn, {signal, capture: true, passive: false});
    function finish() {
        cancelAnimationFrame(frame);
        if (drag && root.hasPointerCapture(drag.pointer)) root.releasePointerCapture(drag.pointer);
        drag = null;
        box.hidden = true;
        root.classList.remove('ee-panning', 'ee-selecting');
    }
    signal.addEventListener('abort', () => { finish(); box.remove(); });
    listen('pointercancel', finish);
    listen('lostpointercapture', finish);
    listen('contextmenu', event => {
        const rect = grid();
        if (drag || inside(position(event, rect), rect)) event.preventDefault();
    });
    listen('pointerdown', event => {
        if (event.pointerType !== 'mouse' || drag || ![0, 2].includes(event.button)) return;
        const rect = grid();
        const start = position(event, rect);
        if (!inside(start, rect)) return;
        event.preventDefault();
        const pan = event.button === 2;
        root.setPointerCapture(event.pointerId);
        drag = {pointer: event.pointerId, start, rect, pan, axes: ranges(),
            x: pan || event.shiftKey || !event.altKey, y: pan || !event.shiftKey};
        root.classList.add(pan ? 'ee-panning' : 'ee-selecting');
        clearHover();
    });
    function move(event, commit) {
        if (!drag || event.pointerId !== drag.pointer) return;
        const {start, rect, pan, axes, x, y} = drag;
        const end = position(event, rect);
        const x2 = clamp(end.x, rect.width), y2 = clamp(end.y, rect.height);
        if (!pan && !commit) {
            box.hidden = false;
            Object.assign(box.style, {
                left: rect.x + (x ? Math.min(start.x, x2) : 0) + 'px',
                top: rect.y + (y ? Math.min(start.y, y2) : 0) + 'px',
                width: (x ? Math.abs(x2 - start.x) : rect.width) + 'px',
                height: (y ? Math.abs(y2 - start.y) : rect.height) + 'px',
            });
            return;
        }
        const apply = () => update(axes.filter(({horizontal}) => pan || (horizontal ? x : y)),
            ({range, horizontal}) => horizontal
                ? dragRange(range, start.x / rect.width, x2 / rect.width, pan)
                : dragRange(range, 1 - start.y / rect.height, 1 - y2 / rect.height, pan));
        if (commit) {
            finish();
            if (pan || ((!x || Math.abs(x2 - start.x) >= 5) && (!y || Math.abs(y2 - start.y) >= 5))) apply();
        } else {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(apply);
        }
    }
    listen('pointermove', event => move(event, false));
    listen('pointerup', event => move(event, true));
    listen('dblclick', event => {
        const rect = grid();
        if (event.button || !inside(position(event, rect), rect)) return;
        clearHover();
        if (reset) reset();
        else update(initial, axis => axis.range);
    });
    listen('wheel', event => {
        const rect = grid();
        const at = position(event, rect);
        if (drag || !event.deltaY || !inside(at, rect)) return;
        event.preventDefault();
        clearHover();
        const delta = event.deltaY * (event.deltaMode ? 32 : 1);
        const factor = Math.exp(Math.max(-.35, Math.min(.35, delta * .002)));
        update(ranges(), ({range, horizontal}) =>
            zoomRange(range, horizontal ? at.x / rect.width : 1 - at.y / rect.height, factor));
    });
}

// ECharts lays out the visible line vertices in canvas pixels after sampling.
// Measure distance to the segment, but report a real sample rather than interpolating.
export function nearestVertex(points, x, y, radius) {
    let index = -1, distance = radius * radius;
    for (let i = 0; i < points.length; i += 2) {
        const px = points[i], py = points[i + 1];
        const prevX = points[i - 2], prevY = points[i - 1];
        if ((px < x - radius && prevX < x - radius) || (px > x + radius && prevX > x + radius)) continue;
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        const connected = Number.isFinite(prevX) && Number.isFinite(prevY);
        const dx = connected ? prevX - px : 0, dy = connected ? prevY - py : 0;
        const len = dx * dx + dy * dy;
        const t = len ? clamp(((x - px) * dx + (y - py) * dy) / len) : 0;
        const d = (x - px - t * dx) ** 2 + (y - py - t * dy) ** 2;
        if (d < distance) {
            distance = d;
            index = i / 2 - (t > .5 ? 1 : 0);
        }
    }
    return index < 0 ? null : {index, distance};
}
