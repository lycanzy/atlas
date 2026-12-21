"""Account dashboards and the read-only Atlas cell picker."""
import json
import math
import re
import secrets

from django.contrib.auth.decorators import login_required
from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .models import Cell, ElectricalBoardSet, ElectricalBoardSnapshot, ExperimentStep
from .views import get_experiments_for_user

MAX_CELLS = 100
MAX_CHARTS = 20
MAX_COLOR_OVERRIDES = 500  # Older charts can retain colors for previously selected ids.
DEMO_CELLS = 138
GROUP_FIELDS = {
    'project': 'step__experiment__project_id',
    'experiment': 'step__experiment_id',
    'step': 'step_id',
}


def visible_cells(user):
    cells = Cell.objects.all()
    if user.is_staff or user.is_superuser:
        return cells
    return cells.filter(step__experiment__project__in=get_experiments_for_user(user))


@login_required
@require_GET
def explorer(request):
    source = (ElectricalBoardSet.objects.filter(user=request.user).exclude(boards=[])
              .order_by('-updated_at').values_list('source', flat=True).first())
    return render(request, 'experiment_flow/electrical.html', {
        'initial_source': source or 'demo', 'max_cells': MAX_CELLS, 'max_charts': MAX_CHARTS,
    })


def valid_id(value):
    return type(value) is int and 0 < value <= 2**63 - 1


def selected_ids(request):
    ids = list(map(int, request.GET.getlist('id')))
    if len(ids) > MAX_CELLS or not all(map(valid_id, ids)) or len(ids) != len(set(ids)):
        raise ValueError
    return ids


def step_path(step, *, include_descriptions=False):
    experiment = step.experiment
    project = experiment.project if experiment else None
    path = {
        'project_id': project.pk if project else None,
        'project': project.exp_name if project else '',
        'experiment_id': step.experiment_id,
        'experiment': str(experiment) if experiment else '',
        'step_id': step.pk, 'step': step.full_step,
        'description': (step.step_description or '')[:180],
    }
    if include_descriptions:
        # Keep full grouping values separate from the short tree preview.
        path.update(
            project_description=(project.exp_description or '') if project else '',
            experiment_description=(experiment.experiment_description or '') if experiment else '',
            step_description=step.step_description or '',
        )
    return path


def group_counts(visible, paths):
    """Count entire authorized branches, including rows outside the current search or page."""
    result = {}
    for key, field in GROUP_FIELDS.items():
        ids = {path[key + '_id'] for path in paths} - {None}
        counts = (visible.filter(**{field + '__in': ids}).order_by()
                  .values(field).annotate(total=Count('pk')))
        result[key] = {row[field]: row['total'] for row in counts}
    return result


@login_required
@require_GET
def cell_list(request):
    params = request.GET
    try:
        ids = selected_ids(request)
        group = params.get('group')
        if group is not None:
            group_id = int(params.get('group_id', ''))
            if group not in GROUP_FIELDS or not valid_id(group_id):
                raise ValueError
        after = int(params.get('after', 0))
        step_id = int(params['step_id']) if 'step_id' in params else None
        if (after and not valid_id(after)) or (step_id is not None and not valid_id(step_id)):
            raise ValueError
    except ValueError:
        return JsonResponse({'error': '电芯、步骤或分页参数无效。'}, status=400)
    visible = cells = visible_cells(request.user)
    if params.get('tree') == '1':
        # Browse paths without materializing every barcode in large tests.
        steps = (ExperimentStep.objects.filter(pk__gt=after, pk__in=cells.values('step_id'))
                 .select_related('experiment__project').annotate(total=Count('cells')).order_by('pk'))
        page = list(steps[:101])
        paths = [{**step_path(step), 'count': step.total} for step in page[:100]]
        return JsonResponse({'more': len(page) > 100, 'steps': paths, 'totals': group_counts(visible, paths)})
    if group is not None:
        # Check the size using only ids before fetching any descriptions or cell metadata.
        branch = cells.filter(**{GROUP_FIELDS[group]: group_id})
        ids = list(branch.order_by('pk').values_list('pk', flat=True)[:MAX_CELLS + 1])
        if len(ids) > MAX_CELLS:
            return JsonResponse({'more': True, 'cells': []})
        cells = cells.filter(pk__in=ids)
    elif ids:
        cells = cells.filter(pk__in=ids)
    else:
        cells = cells.filter(pk__gt=after)
        if step_id is not None:
            cells = cells.filter(step_id=step_id)
        if query := params.get('q', '').strip():
            cells = cells.filter(
                Q(barcode__icontains=query) | Q(test_order_number__icontains=query)
                | Q(step__full_step__icontains=query) | Q(step__step_description__icontains=query)
                | Q(step__experiment__full_experiment_code__icontains=query)
                | Q(step__experiment__project__exp_name__icontains=query)
                | Q(test_item__name__icontains=query)
            )
        if params.get('project'):
            cells = cells.filter(step__experiment__project__exp_name=params['project'])
        if params.get('item'):
            cells = cells.filter(test_item__name=params['item'])
    size = MAX_CELLS if ids or group else 30
    page = list(cells.select_related('step__experiment__project', 'test_item').order_by('pk')[:size + 1])
    rows = [{
        **step_path(c.step, include_descriptions=True),
        'id': c.pk, 'barcode': c.barcode, 'order': c.test_order_number,
        'item': c.test_item.name if c.test_item else '', 'mass': c.active_material_mass_g,
    } for c in page[:size]]
    result = {'more': len(page) > size, 'cells': rows}
    if params.get('counts') == '1':
        result['totals'] = group_counts(visible, rows)
    return JsonResponse(result)


# Accept plotting settings only. Curves and Atlas descriptions are never part of a saved board.
TABLE_FIELDS = {
    'points': 'time cycle step stepTime voltage current power capacity charge temperature'.split(),
    'cycles': 'cycle discharge charge retention efficiency specific temperature resistance'.split(),
    'cap': 'stage sequence rate charge discharge specific efficiency temperature'.split(),
    'dcir': 'soc cycle resistance pulse before after drop duration temperature'.split(),
}
CHART_KEYS = set('title mode kind x y right wide legend colorsById bounds start end filter soc testCycle xType xOrder'.split())
LEGENDS = ('barcode', 'project', 'project_description', 'experiment', 'experiment_description', 'step', 'step_description')


def valid_name(name):
    return isinstance(name, str) and bool(name.strip()) and len(name) <= 80


def valid_chart(chart):
    if not isinstance(chart, dict) or chart.keys() - CHART_KEYS or not valid_name(chart.get('title')):
        return False
    mode = chart.get('mode')
    fields = TABLE_FIELDS.get(mode, []) if isinstance(mode, str) else []
    right = chart.get('right', '')
    if (chart.get('x') not in fields or chart.get('y') not in fields or chart['y'] == 'stage'
            or right not in ['', *fields] or right in ('stage', chart['y'])
            or chart.get('legend', 'barcode') not in LEGENDS
            or chart.get('kind') not in ('line', 'bar', 'scatter', 'latest')
            or chart.get('xType', 'auto') not in ('auto', 'value', 'category')
            or chart.get('xOrder', 'original') not in ('original', 'asc', 'desc')
            or not isinstance(chart.get('wide', False), bool)):
        return False
    for key in ('start', 'end', 'testCycle'):
        value = chart.get(key)
        if value is not None and (not valid_id(value) or value > 300):
            return False
    if (chart.get('start') or 1) > (chart.get('end') or 300):
        return False
    if chart.get('filter') not in (None, 'all', 'activation', 'capacity', 'latest', 'soc'):
        return False
    if 'soc' in chart and chart['soc'] not in range(10, 100, 10):
        return False
    bounds = chart.get('bounds', {})
    if not isinstance(bounds, dict) or bounds.keys() - {'x', 'y', 'right'}:
        return False
    for axis in bounds.values():
        if not isinstance(axis, dict) or axis.keys() - {'min', 'max'}:
            return False
        if any(v is not None and (type(v) not in (int, float) or not math.isfinite(v)) for v in axis.values()):
            return False
    colors = chart.get('colorsById', {})
    return isinstance(colors, dict) and len(colors) <= MAX_COLOR_OVERRIDES and all(
        re.fullmatch(r'[1-9][0-9]{0,18}', key) and isinstance(color, str) and re.fullmatch(r'#[0-9a-fA-F]{6}', color)
        for key, color in colors.items()
    )


class BoardLimitExceeded(ValueError):
    pass


def board_cell_ids(boards, previous=()):
    if not isinstance(boards, list):
        raise ValueError
    # Each write replaces the entire collection. Preserve untouched legacy boards
    # so they do not block edits to other boards, but never accept new oversized ones.
    oversized = [board for board in previous if len(board['ids']) > MAX_CELLS]
    result = set()
    for board in boards:
        if not isinstance(board, dict) or board.keys() != {'name', 'ids', 'charts'} or not valid_name(board['name']):
            raise ValueError
        ids, charts = board['ids'], board['charts']
        if isinstance(ids, list) and len(ids) > MAX_CELLS:
            if board not in oversized:
                raise BoardLimitExceeded
            oversized.remove(board)
            continue
        if (not isinstance(ids, list) or not all(map(valid_id, ids))
                or len(set(ids)) != len(ids) or not isinstance(charts, list)
                or len(charts) > MAX_CHARTS or not all(map(valid_chart, charts))):
            raise ValueError
        result.update(ids)
    return result


@login_required
@never_cache
@require_http_methods(['GET', 'POST'])
def board_set(request):
    source = request.GET.get('source')
    if source not in ('demo', 'atlas'):
        return JsonResponse({'error': '请选择电芯来源。'}, status=400)
    collection = ElectricalBoardSet.objects.filter(user=request.user, source=source)
    current = collection.first()
    revision = current.revision if current else 0
    if request.method == 'GET':
        return JsonResponse({'revision': revision, 'boards': current.boards if current else []})

    if request.content_type != 'application/json' or len(request.body) > 1024 * 1024:
        return JsonResponse({'error': '请检查看板格式及大小。'}, status=400)
    try:
        data = json.loads(request.body)
        if not isinstance(data, dict) or data.keys() != {'revision', 'boards'} or type(data['revision']) is not int:
            raise ValueError
        boards = data['boards']
        previous = current.boards if current else []
        ids = board_cell_ids(boards, previous)
        if source == 'demo' and any(pk > DEMO_CELLS for pk in ids):
            raise ValueError
    except BoardLimitExceeded:
        return JsonResponse({'error': f'每个看板最多监控 {MAX_CELLS} 颗电芯，请减少选芯或拆分看板。'}, status=400)
    except (ValueError, OverflowError, RecursionError):
        return JsonResponse({'error': '看板配置无效，请检查图表和电芯选择。'}, status=400)

    conflict = JsonResponse({'error': '其他窗口已更新看板。请刷新页面后重新编辑。'}, status=409)
    if data['revision'] != revision:
        return conflict
    if source == 'atlas':
        # A revoked cell may remain in an untouched board. Its metadata still requires a fresh authorized read.
        added = list(ids - {pk for board in previous for pk in board['ids']})
        if added:
            visible = visible_cells(request.user)
            for start in range(0, len(added), MAX_CELLS):
                batch = added[start:start + MAX_CELLS]
                if visible.filter(pk__in=batch).count() != len(batch):
                    return JsonResponse({'error': '部分电芯已删除或无访问权限，请重新选择。'}, status=403)

    # Compare and update in a single SQL statement so stale browser sessions cannot overwrite newer saves.
    if current:
        if not collection.filter(revision=revision).update(boards=boards, revision=revision + 1, updated_at=timezone.now()):
            return conflict
    else:
        try:
            with transaction.atomic():
                ElectricalBoardSet.objects.create(user=request.user, source=source, boards=boards)
        except IntegrityError:
            return conflict
    return JsonResponse({'revision': revision + 1})


@login_required
@never_cache
@require_http_methods(['POST'])
def manage_share(request):
    try:
        data = json.loads(request.body)
        if (not isinstance(data, dict) or data.get('source') not in ('atlas', 'demo')
                or data.get('action') != 'enable' or type(data.get('index')) is not int
                or type(data.get('revision')) is not int):
            raise ValueError
    except (ValueError, RecursionError):
        return JsonResponse({'error': '分享参数无效。'}, status=400)
    conflict = JsonResponse({'error': '看板已更新，请刷新后重试。'}, status=409)
    collection = ElectricalBoardSet.objects.filter(user=request.user, source=data['source'], revision=data['revision'])
    current = collection.first()
    if not current or not 0 <= data['index'] < len(current.boards):
        return conflict
    board = current.boards[data['index']]
    ids = board['ids']
    if not 0 < len(ids) <= MAX_CELLS or not board['charts']:
        return JsonResponse({'error': '请先选择电芯并添加图表。'}, status=400)
    if current.source == 'atlas' and visible_cells(request.user).filter(pk__in=ids).count() != len(ids):
        return JsonResponse({'error': '部分电芯已不可用，请重新选择。'}, status=403)
    snapshot = ElectricalBoardSnapshot.objects.create(
        user=request.user, source=current.source, config=board,
        token=f'{current.pk}.{secrets.token_urlsafe(32)}',
    )
    return JsonResponse({'revision': current.revision, 'shareKey': snapshot.token})


@never_cache
@require_GET
def shared_dashboard(request):
    # The URL fragment stays out of access logs and Referer headers. Only
    # the viewer sends it back, on reads of this single dashboard.
    key = request.headers.get('X-Atlas-Share')
    if key is None:
        return render(request, 'experiment_flow/electrical_shared.html')
    unavailable = JsonResponse({'error': '快照不可用或链接无效。'}, status=404)
    if not re.fullmatch(r'[1-9][0-9]{0,18}\.[A-Za-z0-9_-]{43}', key):
        return unavailable
    current = ElectricalBoardSnapshot.objects.select_related('user').filter(token=key, user__is_active=True).first()
    if not current:
        return unavailable
    board = current.config
    if len(board['ids']) > MAX_CELLS:
        return unavailable
    ids = board['ids']
    charts = []
    for chart in board['charts']:
        colors = chart.get('colorsById', {})
        charts.append({**chart, 'colorsById': {str(i): colors[str(i)] for i in ids if str(i) in colors}})
    cells = []
    if current.source == 'atlas':
        # Recheck the owner's access on every read and expose only fields
        # needed for the selected charts, never the rest of the cell catalog.
        selected = visible_cells(current.user).filter(pk__in=ids).select_related(
            'step__experiment__project', 'test_item').in_bulk()
        if len(selected) != len(ids):
            return unavailable
        fields = {'project', 'experiment', 'step'} | {c.get('legend') for c in charts}
        for i in ids:
            cell = selected[i]
            path = step_path(cell.step, include_descriptions=True)
            cells.append({
                **{k: v for k, v in path.items() if k in fields},
                'id': i, 'barcode': cell.barcode, 'mass': cell.active_material_mass_g,
                'item': '高温循环' if cell.test_item and cell.test_item.name == '高温循环' else '',
            })
    return JsonResponse({'name': board['name'], 'source': current.source, 'ids': ids,
                         'charts': charts, 'cells': cells})
