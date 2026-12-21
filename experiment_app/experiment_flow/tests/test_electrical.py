from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse

from experiment_flow.models import (
    Cell, CellTestItem, ElectricalBoardSet, Experiment, ExperimentStep, Project, ResearchGroup, UserProfile,
)


class ElectricalTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user('analyst')
        cls.profile = UserProfile.objects.create(user=cls.user)
        cls.groups = []
        cls.cells = []
        for code in ('AAA', 'BBB'):
            team = ResearchGroup.objects.create(group_name=code, team_code=code)
            project = Project.create_for_team(team=team, owner=cls.user, exp_description=f'项目 {code}')
            experiment = Experiment.objects.create(
                experiment_code='AA', project=project, experiment_description=f'实验 {code}',
            )
            step = ExperimentStep.objects.create(
                experiment=experiment, step_name='AS', step_description=f'组装 {code}',
            )
            cls.groups.append(team)
            cls.cells.append(Cell.objects.create(
                step=step, barcode=f'{code}-01', test_order_number=f'TEST-{code}',
                test_item=CellTestItem.objects.create(name=f'循环 {code}'),
                active_material_mass_g='0.101',
            ))
        cls.profile.research_group = cls.groups[0]
        cls.profile.save(update_fields=['research_group'])

    def revoke_access(self):
        self.profile.research_group = None
        self.profile.save(update_fields=['research_group'])
        self.user.authorized_projects.clear()

    def setUp(self):
        self.client.force_login(self.user)
        self.page = reverse('electrical_explorer')
        self.api = reverse('electrical_cells')

    def test_authenticated_read_only_preview(self):
        response = self.client.get(self.page)
        self.assertContains(response, '模拟电测数据')
        self.assertContains(response, 'id="query"')
        self.assertContains(response, '<select id="mode"')
        self.assertContains(response, '<select id="legend-by"')
        self.assertContains(response, 'id="new-exploration"')
        self.assertContains(response, 'id="picker-panel"', count=1)
        self.assertContains(response, '所有图表共用已选电芯')
        self.assertNotContains(response, 'id="cell-dialog"')
        self.assertNotContains(response, 'id="choose-cells"')
        self.assertNotContains(response, '播放循环')
        self.assertNotContains(response, 'id="progress"')
        self.assertNotContains(response, '电芯对比')
        self.assertNotContains(response, '数据明细')
        self.assertNotContains(response, 'id="project"')
        self.assertNotContains(response, 'id="item"')
        self.assertNotContains(response, 'BBB001')
        self.assertNotContains(response, '循环 BBB')
        self.assertContains(self.client.get(reverse('index')), self.page)
        detail = self.client.get(reverse('experiment_detail', args=[self.cells[0].step.experiment.project_id]))
        self.assertContains(detail, f'{self.page}?cell={self.cells[0].pk}')
        for url in (self.api, self.page):
            self.assertEqual(self.client.post(url).status_code, 405)
        self.client.logout()
        for url in (self.api, self.page):
            self.assertRedirects(self.client.get(url), reverse('login') + '?next=' + url)

    def test_search_filters_and_saved_ids_recheck_membership(self):
        own, other = self.cells
        for term in ('aaa-01', 'test-aaa', 'AAA001', 'AAA001AA', '组装 AAA', '循环 AAA'):
            result = self.client.get(self.api, {'q': term}).json()['cells']
            self.assertEqual([r['id'] for r in result], [own.pk])
            self.assertEqual(result[0]['mass'], '0.101000')
        for filters in ({'q': 'BBB'}, {'project': 'BBB001'}, {'item': '循环 BBB'}, {'id': other.pk}):
            self.assertEqual(self.client.get(self.api, filters).json()['cells'], [])
        ids = {'id': [own.pk, other.pk]}
        other.step.experiment.project.authorized_users.add(self.user)
        self.assertEqual(len(self.client.get(self.api, ids).json()['cells']), 2)
        self.revoke_access()
        self.assertEqual(self.client.get(self.api, ids).json()['cells'], [])
        for role in ('is_staff', 'is_superuser'):
            self.client.force_login(User.objects.create_user(role, **{role: True}))
            self.assertEqual(len(self.client.get(self.api, ids).json()['cells']), 2)

    def test_page_and_input_limits(self):
        Cell.objects.bulk_create([
            Cell(step=self.cells[0].step, barcode=f'BATCH-{n}', test_order_number='T')
            for n in range(30)
        ])
        tree = self.client.get(self.api, {'tree': 1}).json()
        self.assertEqual(tree['steps'][0]['count'], 31)
        first = self.client.get(self.api, {'step_id': self.cells[0].step_id}).json()
        self.assertEqual(len(first['cells']), 30)
        self.assertTrue(first['more'])
        second = self.client.get(self.api, {
            'step_id': self.cells[0].step_id, 'after': first['cells'][-1]['id'],
        }).json()
        self.assertFalse(second['more'])
        self.assertEqual(len(second['cells']), 1)
        for params in ({'after': '-1'}, {'id': 'bad'}, {'id': [1] * 13}, {'id': 2**64}):
            self.assertEqual(self.client.get(self.api, params).status_code, 400)

    def test_tree_and_branch_are_scoped_to_visible_projects(self):
        own, other = self.cells
        step = own.step
        experiment = step.experiment
        sibling = ExperimentStep.objects.create(experiment=experiment, step_name='AS')
        Cell.objects.create(step=sibling, barcode='SIBLING', test_order_number='T')
        ExperimentStep.objects.create(experiment=experiment, step_name='DS')
        first = self.client.get(self.api, {'tree': 1}).json()
        self.assertFalse(first['more'])
        self.assertEqual([row['step_id'] for row in first['steps']], [step.pk, sibling.pk])
        self.assertEqual(first['steps'][0], {
            'project_id': experiment.project_id, 'project': 'AAA001',
            'experiment_id': experiment.id, 'experiment': 'AAA001AA',
            'step_id': step.pk, 'step': step.full_step, 'description': '组装 AAA', 'count': 1,
        })
        for params in ({'q': own.barcode}, {'id': own.pk}, {'step_id': step.pk}):
            cells = self.client.get(self.api, params).json()['cells']
            self.assertEqual([cell['id'] for cell in cells], [own.pk])
            self.assertEqual(cells[0]['project_description'], '项目 AAA')
            self.assertEqual(cells[0]['experiment_description'], '实验 AAA')
            self.assertEqual(cells[0]['step_description'], '组装 AAA')
            for key in ('project_id', 'experiment_id', 'step_id', 'project', 'experiment', 'step'):
                self.assertEqual(cells[0][key], first['steps'][0][key])
        self.assertEqual(self.client.get(self.api, {'step_id': other.step_id}).json()['cells'], [])
        self.assertEqual(self.client.get(self.api, {'step_id': 'invalid'}).status_code, 400)
        other.step.experiment.project.authorized_users.add(self.user)
        page = self.client.get(self.api, {'tree': 1, 'after': step.pk}).json()
        self.assertEqual([row['step_id'] for row in page['steps']], [other.step_id, sibling.pk])
        self.revoke_access()
        self.assertEqual(self.client.get(self.api, {'tree': 1}).json()['steps'], [])

    def test_boards_are_private_and_survive_sessions_and_source_switches(self):
        url = reverse('electrical_boards') + '?source=atlas'
        board = {'name': '循环跟踪', 'ids': [self.cells[0].id], 'charts': [{
            'title': '放电容量', 'mode': 'cycles', 'x': 'cycle', 'y': 'discharge', 'kind': 'line',
            'legend': 'step', 'colorsById': {str(self.cells[0].id): '#abcd12'},
            'bounds': {'y': {'min': 1.5, 'max': 2.5}}, 'wide': True,
        }]}
        payload = {'revision': 0, 'boards': [board]}
        self.assertEqual(self.client.post(url, payload, content_type='application/json').json(), {'revision': 1})
        self.client.logout()
        self.assertEqual(self.client.get(url).status_code, 302)
        self.assertEqual(self.client.post(url, payload, content_type='application/json').status_code, 302)
        other_browser = Client()
        other_browser.force_login(self.user)
        self.assertEqual(other_browser.get(url).json(), {'revision': 1, 'boards': [board]})
        self.assertContains(other_browser.get(self.page), 'data-initial-source="atlas"')
        self.assertEqual(other_browser.get(reverse('electrical_boards'), {'source': 'demo'}).json()['boards'], [])
        self.client.force_login(User.objects.create_user('different_user', is_staff=True))
        self.assertEqual(self.client.get(url).json(), {'revision': 0, 'boards': []})
        self.assertEqual(self.client.post(url, {**payload, 'user': self.user.pk}, content_type='application/json').status_code, 400)
        self.assertEqual(self.client.post(url, {'revision': 0, 'boards': []}, content_type='application/json').status_code, 200)
        self.assertEqual(other_browser.get(url).json()['boards'], [board])

    def test_board_conflicts_and_csrf(self):
        url = reverse('electrical_boards') + '?source=demo'
        payload = {'revision': 0, 'boards': [{'name': '旧版', 'ids': [2], 'charts': []}]}
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(self.user)
        self.assertEqual(browser.post(url, payload, content_type='application/json').status_code, 403)
        self.assertEqual(self.client.post(url, payload, content_type='application/json').status_code, 200)
        self.assertEqual(self.client.post(url, payload, content_type='application/json').status_code, 409)
        self.assertEqual(self.client.post(url, {'revision': 1, 'boards': []}, content_type='application/json').status_code, 200)
        self.assertEqual(self.client.post(url, {**payload, 'revision': 1}, content_type='application/json').status_code, 409)
        self.assertEqual(self.client.get(url).json(), {'revision': 2, 'boards': []})

    def test_board_validates_access_and_settings(self):
        url = reverse('electrical_boards') + '?source=atlas'
        own, other = self.cells
        board = {'name': 'A', 'ids': [own.pk], 'charts': []}
        def save(item):
            return self.client.post(url, {'revision': 0, 'boards': [item]}, content_type='application/json')
        self.assertEqual(save({**board, 'ids': [other.pk]}).status_code, 403)
        chart = {'mode': 'cycles', 'x': 'cycle', 'y': 'discharge', 'kind': 'line', 'title': '容量'}
        for bad in ({'ids': [True]}, {'ids': [1] * 13}, {'ids': [1, 1]}, {'name': ' '}, {'charts': [chart] * 21},
                    {'charts': [{**chart, 'x': 'invalid'}]}, {'charts': [{**chart, 'bounds': {'bad': {}}}]},
                    {'charts': [{**chart, 'data': [1, 2]}]}, {'charts': [{**chart, 'colorsById': {'1': 'not hex'}}]}):
            self.assertEqual(save({**board, **bad}).status_code, 400)
        self.assertEqual(save(board).status_code, 200)
        self.revoke_access()
        self.assertEqual(self.client.get(self.api, {'id': own.pk}).json()['cells'], [])
        self.assertNotContains(self.client.get(url), own.barcode)

    def test_whole_branches_and_restoring_ids_ignore_search_pagination(self):
        step = self.cells[0].step
        experiment = step.experiment
        another = Experiment.objects.create(project=experiment.project, experiment_code='AB')
        second = ExperimentStep.objects.create(experiment=another, step_name='AS')
        Cell.objects.bulk_create([
            Cell(step=step if i < 99 else second, barcode=f'SCALE-{i}', test_order_number='S')
            for i in range(119)
        ])
        search = self.client.get(self.api, {'q': 'AAA-01', 'counts': 1}).json()
        self.assertEqual(len(search['cells']), 1)
        self.assertEqual(search['totals']['project'][str(experiment.project_id)], 120)
        self.assertEqual(self.client.get(self.api, {'group': 'project', 'group_id': experiment.project_id}).json(),
                         {'cells': [], 'more': True})
        for group, key, total in [('experiment', experiment.pk, 100), ('step', step.pk, 100), ('step', second.pk, 20)]:
            page = self.client.get(self.api, {'group': group, 'group_id': key}).json()
            self.assertFalse(page['more'])
            self.assertEqual(len(page['cells']), total)
        hidden = self.cells[1].step.experiment.project_id
        self.assertEqual(self.client.get(self.api, {'group': 'project', 'group_id': hidden}).json()['cells'], [])
        self.assertEqual(self.client.get(self.api, {'group': 'other', 'group_id': 1}).status_code, 400)
        ids = list(Cell.objects.exclude(pk=self.cells[1].pk).values_list('id', flat=True))
        self.assertEqual(len(self.client.get(self.api, {'id': ids[:100]}).json()['cells']), 100)
        self.assertEqual(self.client.get(self.api, {'id': ids[:101]}).status_code, 400)
        chart = {'mode': 'cycles', 'x': 'cycle', 'y': 'discharge', 'kind': 'line', 'title': '容量'}
        url = reverse('electrical_boards') + '?source=atlas'
        board = {'name': '批量选芯', 'ids': ids[:101], 'charts': [chart] * 20}
        refused = self.client.post(url, {'revision': 0, 'boards': [board]}, content_type='application/json')
        self.assertContains(refused, '100', status_code=400)
        boards = [{**board, 'ids': ids[:100]}, {**board, 'name': '第二组', 'ids': ids[100:]}]
        self.assertEqual(self.client.post(url, {'revision': 0, 'boards': boards},
                                          content_type='application/json').status_code, 200)
        self.assertEqual(self.client.get(url).json()['boards'], boards)
        Cell.objects.create(step=step, barcode='LIMIT-101', test_order_number='S')
        self.assertEqual(self.client.get(self.api, {'group': 'step', 'group_id': step.pk}).json(),
                         {'cells': [], 'more': True})

    def test_oversized_legacy_board_can_be_preserved_or_split_but_not_duplicated(self):
        url = reverse('electrical_boards') + '?source=demo'
        old = {'name': '旧看板', 'ids': list(range(1, 121)), 'charts': []}
        other = {'name': '其他看板', 'ids': [1], 'charts': []}
        ElectricalBoardSet.objects.create(user=self.user, source='demo', boards=[old])

        def save(revision, boards):
            return self.client.post(url, {'revision': revision, 'boards': boards}, content_type='application/json')

        self.assertEqual(save(1, [old, other]).status_code, 200)
        self.assertEqual(save(2, [old, old]).status_code, 400)
        self.assertEqual(save(2, [{**old, 'ids': old['ids'][:101]}]).status_code, 400)
        self.assertEqual(self.client.get(url).json()['boards'], [old, other])
        split = [{**old, 'ids': old['ids'][:100]}, {**old, 'ids': old['ids'][100:]}, other]
        self.assertEqual(save(2, split).status_code, 200)
        self.assertEqual(self.client.get(url).json()['boards'], split)

    def test_each_snapshot_survives_edits_and_deletion(self):
        api = reverse('electrical_boards') + '?source=demo'
        manage = reverse('electrical_manage_share')
        viewer = reverse('electrical_shared')
        guest = Client()
        chart = dict(mode='cycles', kind='line', title='容量', x='cycle', y='discharge')
        board = dict(name='分享', ids=[1], charts=[chart])
        other = dict(name='私人', ids=[2], charts=[chart])

        def save(revision, boards):
            return self.client.post(api, dict(revision=revision, boards=boards), content_type='application/json')

        def share(revision, index, action='enable'):
            return self.client.post(manage, dict(source='demo', revision=revision, index=index, action=action),
                                    content_type='application/json')

        self.assertEqual(save(0, [other, board]).status_code, 200)
        self.assertEqual(guest.post(manage).status_code, 302)
        self.assertEqual(share(0, 1).status_code, 409)
        key = share(1, 1).json()['shareKey']
        self.assertEqual(guest.get(viewer).status_code, 200)
        self.assertEqual(guest.post(viewer).status_code, 405)
        self.assertEqual(guest.get(viewer, HTTP_X_ATLAS_SHARE=key + 'a').status_code, 404)
        live = guest.get(viewer, HTTP_X_ATLAS_SHARE=key)
        self.assertEqual(live.json()['name'], '分享')
        self.assertNotIn('shareKey', live.json())
        self.assertIn('no-store', live['Cache-Control'])
        saved = self.client.get(api).json()['boards'][1]
        duplicate = share(1, 1).json()['shareKey']
        self.assertNotEqual(key, duplicate)
        saved.update(name='改名', ids=[3, 4], charts=[{**chart, 'title': '新版', 'wide': True}])
        self.assertEqual(save(1, [saved]).status_code, 200)
        new_key = share(2, 0).json()['shareKey']
        self.assertEqual(share(2, 0, 'stop').status_code, 400)
        self.assertEqual(save(2, []).status_code, 200)
        for token in (key, duplicate):
            live = guest.get(viewer, HTTP_X_ATLAS_SHARE=token).json()
            self.assertEqual((live['name'], live['ids'], live['charts']), ('分享', [1], [dict(chart, colorsById={})]))
        updated = guest.get(viewer, HTTP_X_ATLAS_SHARE=new_key).json()
        self.assertEqual(updated['ids'], [3, 4])
        self.assertTrue(updated['charts'][0]['wide'])

    def test_live_atlas_link_scopes_cell_fields_and_rechecks_owner(self):
        cell, other = self.cells
        board = dict(name='测试', ids=[cell.pk], charts=[dict(
            mode='cycles', kind='line', title='容量', x='cycle', y='discharge',
            legend='experiment_description', colorsById={str(other.pk): '#123456'})])
        ElectricalBoardSet.objects.create(user=self.user, source='atlas', boards=[board])
        result = self.client.post(reverse('electrical_manage_share'),
                                  dict(source='atlas', revision=1, index=0, action='enable'),
                                  content_type='application/json')
        guest = Client()
        def read():
            return guest.get(reverse('electrical_shared'), {'id': other.pk}, HTTP_X_ATLAS_SHARE=result.json()['shareKey'])
        data = read().json()
        self.assertEqual([row['barcode'] for row in data['cells']], [cell.barcode])
        self.assertEqual(data['charts'][0]['colorsById'], {})
        self.assertEqual(data['cells'][0]['experiment_description'], '实验 AAA')
        self.assertNotIn('step_description', data['cells'][0])
        Cell.objects.filter(pk=cell.pk).update(active_material_mass_g='0.125')
        self.assertEqual(float(read().json()['cells'][0]['mass']), 0.125)
        self.revoke_access()
        self.assertEqual(read().status_code, 404)
