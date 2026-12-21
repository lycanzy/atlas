# Electrical Data Explorer（EDE）移植与验收

适用于从 lycanzy/atlas 移植到已经分叉的公司版本。公开版基线为 `a1f5d63`（v0.1.10-alpha）。本次功能提交的标题为 `Add Electrical Data Explorer, account dashboards and shareable snapshots`。发布机器人后续的 Release 提交只整理更新日志。

## 1. 取完整功能提交

在公司仓库的集成分支根目录执行。先保存本地工作，解决冲突时保留公司已有的路由、模型和授权规则。

```bash
git fetch https://github.com/lycanzy/atlas.git main
ede=$(git log FETCH_HEAD --format=%H -1 --fixed-strings --grep='Add Electrical Data Explorer, account dashboards and shareable snapshots')
git show --stat "$ede"
git diff-tree --no-commit-id --name-status -r "$ede"
git cherry-pick -x "$ede"
```

先确认提交标题和下方清单再执行最后一行。若有冲突，逐处合并并检查 `git status`，将处理过的文件加入暂存区，再执行 `git cherry-pick --continue`。离线交付可在干净的集成分支用 `git am -3 Atlas-EDE.patch` 代替摘取提交。两种方法选一种。

## 2. 文件核对

以下路径从仓库根目录开始。共享文件按功能合并，尤其要保留本地的团队权限实现。

| 路径 | 必须保留的内容 |
| --- | --- |
| `experiment_app/experiment_app/urls.py` | 导入 electrical，注册下方 5 个 URL 名称 |
| `experiment_app/experiment_flow/models.py` | ElectricalBoardSet、ElectricalBoardSnapshot，含用户外键、唯一约束、revision、token |
| `experiment_app/experiment_flow/electrical.py` | 页面、选芯、看板保存、快照生成与只读访问，以及字段白名单和数量限制 |
| `experiment_app/experiment_flow/migrations/` | 0059_electrical_board_set.py、0060_electrical_board_snapshot.py |
| `experiment_app/experiment_flow/templates/experiment_flow/` | 新增 electrical.html、electrical_shared.html。修改 base.html、base_no_sidebar.html 的导航和 experiment_detail.html 的电芯条码链接 |
| `experiment_app/static/app/css/electrical.css` | 探索、选芯、看板与分享页样式 |
| `experiment_app/static/app/js/` | 9 个模块，见下表 |
| `experiment_app/static/vendor/echarts/` | Apache ECharts 6.0.0 的 echarts.min.js、LICENSE、NOTICE |
| `experiment_app/experiment_flow/tests/test_electrical.py` | Django 接口、权限、数量上限、保存冲突和快照测试 |
| `scripts/test_electrical_data.mjs` | Node 数据、图例、看板、交互测试 |
| `CHANGELOG.md`、`docs/ede-integration.md` | 发布说明和本移植清单 |

| JS 文件 | 作用 |
| --- | --- |
| electrical.js | 主页面、探索图表、看板编辑和账号同步 |
| electrical-picker.js | 层级选择、搜索、勾选整组与已选树 |
| electrical-demo.js | 示例电芯、四种数据表、字段单位与模拟曲线 |
| electrical-chart.js | ECharts 绘图、提示框和末值表 |
| electrical-navigation.js | 框选、滚轮缩放、平移和点位定位 |
| electrical-legend.js | 分组、图例和配色 |
| electrical-board.js | 看板恢复、统一选芯与旧看板拆分 |
| electrical-csv.js | 导出当前图表数据 |
| electrical-shared.js | 匿名只读页、手动刷新和导出 |

### 已存在的依赖也要检查

- 公开版使用 Django 5.2，沿用 Atlas 的登录、CSRF、用户和静态资源配置。页面继承 base_no_sidebar.html，检查 body_class、content_container_class、extra_css、content、extra_js 模板块。
- 检查 static/app/css/app.css 及 static/vendor 下 Bootstrap、Bootstrap Icons（含 woff/woff2 字体）、jQuery、Select2 和 Bootstrap 5 主题。无侧栏模板改用现有本地文件，内网无需 CDN。保留 JS 模块相对路径，静态服务器须返回 JavaScript MIME 类型。部署时从 static 源目录收集资源。
- 电芯查询沿用 Cell → step → experiment → project。对照 electrical.py 的 visible_cells、step_path、cell_list 核对主键、barcode、test_order_number、test_item.name、active_material_mass_g、步骤反向关系 cells、编号与描述字段。实验详情链接使用 `?cell=<Cell 主键>`，界面显示条码。
- visible_cells 复用 views.get_experiments_for_user(user)，该函数返回可见的 **Project** 查询集。若公司版本采用多团队或其他授权模型，在这里适配，并同步调整测试中的成员关系和授权夹具。搜索、整组勾选、保存和分享都必须使用同一可见范围。

## 3. 路由及分享边界

| 路径 | URL 名称 | 行为 |
| --- | --- | --- |
| /electrical/ | electrical_explorer | 登录后 GET，支持从条码进入 |
| /api/electrical/cells/ | electrical_cells | 登录后 GET，支持 tree、q、step_id、group 与 group_id、重复 id 和 after 分页 |
| /api/electrical/boards/ | electrical_boards | 登录后 GET / POST，查询参数 source=demo 或 atlas，保存时提交 revision 和 boards，版本冲突返回 409 |
| /api/electrical/share/ | electrical_manage_share | 登录后 POST，传入 source、revision、index、action=enable，每次生成新快照 |
| /dashboard/share/ | electrical_shared | 免登录 GET，先取页面，再用 X-Atlas-Share 请求头读取指定快照 |

写操作需要 CSRF。代理应透传 X-Atlas-Share，保留完整的链接片段（# 后的令牌），不要缓存分享数据响应或记录令牌值。公司若有统一登录网关，需确认是否允许分享页匿名访问。**持有链接的人能查看并下载 CSV，产品内没有撤回按钮。** 修改或删除原看板不影响已生成的快照。创建者账号失效或失去对应 Atlas 电芯的权限时，读取会失败。分享页只在打开及手动刷新时读取，无定时轮询。

## 4. 迁移与部署

先在公司测试库备份并检查迁移图。公开版依赖链为 `0058_step_sample_usage → 0059_electrical_board_set → 0060_electrical_board_snapshot`。两张新表分别保存账号看板集与独立分享配置。0060 还会把旧版内嵌的分享令牌及配置迁出，反向迁移不会自动还原这些数据，回滚需依靠备份。

- 如果公司已有不同的迁移末端或编号冲突，在首次应用之前给两份新迁移分配空闲文件名，将第一份依赖指向公司的实际末端，第二份依赖指向第一份，保留用户模型依赖和旧链接迁移逻辑。
- 若已试装同名模型或迁移，先核对迁移记录、表结构与已有快照，再写增量迁移。避免重复建表或直接 fake。EDE 不要求移植另一套团队管理迁移。

从仓库根目录执行，使用公司对应的虚拟环境和 settings。

```bash
python experiment_app/manage.py showmigrations experiment_flow
python experiment_app/manage.py makemigrations --check --dry-run
python experiment_app/manage.py migrate --plan
python experiment_app/manage.py migrate
python experiment_app/manage.py collectstatic --noinput
python experiment_app/manage.py check
python experiment_app/manage.py test experiment_flow.tests.test_electrical
node --test scripts/test_electrical_data.mjs
```

Node 22.7+ 用于前端测试。发布后重启 Django 服务并更新静态资源缓存。

## 5. 数据范围和验收

**目前 Atlas 来源读取真实电芯目录和元数据，四类电测曲线和 CSV 的数值均由浏览器模拟。** 此提交没有公司电测 SQL 表、连接凭据或采集任务。刷新会重读快照和可见元数据，无法获取尚未接入的实测曲线。

接入实测库时，以 electrical-demo.js 的 tables 与 electrical.py 的 TABLE_FIELDS 对齐字段和单位。Raw Data（points）按时间，Cycle（cycles）按圈次，CAP（cap）含活化预处理，DCIR（dcir）可固定圈次或 SOC。绘图与 CSV 目前分别在 electrical-chart.js、electrical-csv.js 调用 simulatedRows。替换时应让探索页、看板、只读页和 CSV 共用后端授权后的数据结果。分享请求由服务端按快照限定电芯范围。100 颗的限制只约束电芯数量，实测时序查询还需要单独控制采样点数和时间范围。

- [ ] 首页与实验详情均可进入 EDE，条码直达能选中正确电芯。浏览器没有模块、字体或 ECharts 加载错误。
- [ ] 普通用户只能查到授权电芯。搜索后整组选中覆盖该组全部可见条码，超过 100 颗会提示拆分。
- [ ] 四种表都可出图，分类轴、双 Y 轴、手动范围、分组配色、缩放及 CSV 正常。
- [ ] 探索图可分别选芯，同一看板的图共用电芯。保存、编辑、重新登录和换浏览器后能恢复，其他账号看不到私人看板。每个看板上限 100 颗、20 张图。
- [ ] 同一看板连续生成两个不同链接，修改或删除原看板后，两份快照仍可在无痕窗口打开。刷新、下载和创建者失去权限后的访问行为符合上文说明。
