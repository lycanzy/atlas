# 更新日志

本文件记录 Atlas 每个可发布版本中对用户可见的变化，格式遵循 Keep a Changelog 的简化约定。

Bug 修复条目统一以 `[bug fix]` 标记，并说明具体问题及修复后的表现；自动生成日志时，修复类提交标题也使用该标记。

## [Unreleased]

## [v0.1.11-alpha] - 2026-12-21

### 新增

- Electrical Data Explorer（EDE，电测分析）可从顶部导航或实验详情的电芯条码进入。支持按项目、实验、步骤和条码搜索、整组勾选，已选电芯按层级展示。Atlas 电芯沿用现有项目访问权限。
- 数据探索支持 Raw Data、Cycle、CAP（含活化预处理）和 DCIR。各图可独立选芯，自选 X 轴、左右 Y 轴、分类轴、图表类型、圈次和 SOC。图例可按条码、项目、实验、步骤编号或描述分组并调色。支持悬停读数、框选缩放、手动轴限和导出当前图表 CSV。
- 「我的看板」按账号和数据来源保存，支持跨浏览器恢复、添加与编辑图表、排序和调整宽度。同一看板共用一组电芯，上限为 100 颗电芯和 20 张图。
- 每次分享生成独立只读快照，固定电芯和图表配置。修改或删除原看板不影响快照。持链接者免登录查看和下载 CSV，无撤回入口。只在打开或手动刷新时读取，Atlas 电芯会重新校验分享者的访问权限。

### 集成说明

- 当前版本读取 Atlas 电芯目录及元数据，四类曲线和 CSV 电测数值均为模拟数据，尚未接入实测 SQL 数据源。
- 新增 ElectricalBoardSet、ElectricalBoardSnapshot 两个模型及 0059、0060 迁移，公开版基于 0058_step_sample_usage。新增 5 条路由、2 个页面、9 个 JS 模块、独立样式和本地 Apache ECharts 6.0.0。无侧栏页面改用仓库内的前端依赖。
- 公司分支请按 [EDE 文件清单、迁移适配与验收指南](docs/ede-integration.md) 移植完整功能提交，依次执行 migrate、collectstatic 并更新服务。自动发布提交仅整理日志。


### 提交记录

- Add Electrical Data Explorer, account dashboards and shareable snapshots

## [v0.1.10-alpha] - 2026-12-06

### 新增

- 步骤的「投入材料」支持选择实验样品和原材料批次。样品可按编号搜索并查看来源步骤描述，原材料批次自动带出库存单位。
- Genealogy 可沿投入样品追溯产出步骤，并保留已有的历史前置关系。系统会阻止循环引用，以及删除仍被下游使用的样品来源。

### 变更

- 新增步骤默认生成 3 个样品，可在保存前调整数量。

### 问题修复

- [bug fix] 修正已有样品编号存在缺口时的生成数量，保留已登记样品的编号。
- [bug fix] 编辑步骤时，未提交原材料字段会保留原有投入。无效的用量会提示错误，混入其他项目步骤的批量删除会整批拒绝。
- [bug fix] 谱系在多条分支汇合时只处理一次共享步骤，并能显示包含异常历史循环的记录。


### 提交记录

- Add sample-based genealogy and step material inputs

## [v0.1.9-alpha] - 2026-10-22

### 提交记录

- Allow authenticated users to browse images across teams

## [v0.1.8-alpha] - 2026-10-22

### 提交记录

- docs: expand v0.1.7 feature changelog

## [v0.1.7-alpha] - 2026-10-22

### 新增

- 启用“表征测试”页面，支持搜索并选择有访问权限的 Sample，按 SEM、CP-SEM、FIB-SEM、xCT、XRD 测试项目上传文件或整个文件夹。
- 表征数据按测试项目和 Sample ID 归档，保留原文件名及内部子目录；同名文件不覆盖，发生冲突时整批拒绝，上传操作记录到步骤审计日志。使用前需配置服务器存储目录 `ATLAS_CHARACTERIZATION_DATA_ROOT`。
- 步骤操作栏新增“表征数据”按钮，点击后进入图像数据页面并自动按当前步骤编号搜索。

### 变更

- 图像数据搜索支持样品编号前缀、实验描述和步骤描述；可用空格组合多个关键词，结果须同时满足所有关键词。首次打开页面或搜索内容为空时不加载图片。
- 图像列表新增实验描述，精简重复的数量、目录和操作提示；翻页及查看图片详情时保留搜索条件，方便返回原结果位置。

### 提交记录

- Add characterization uploads and improve image search

## [v0.1.6-alpha] - 2026-10-14

### 提交记录

- docs: clarify bug fix entry in v0.1.5 changelog

## [v0.1.5-alpha] - 2026-10-14

### 问题修复

- [bug fix] 修正前置步骤选择的提示文案，明确普通用户也可跨团队搜索和选择历史步骤；补充新增、编辑步骤时跨团队关联的回归测试，确保该行为持续可用。

## [v0.1.4-alpha] - 2026-09-23

### 提交记录

- Add sample image viewer, cell active material mass, and reliable project numbering

## [v0.1.3-alpha] - 2026-09-07

### 提交记录

- Add experiment activity dashboard and workflow refinements

## [v0.1.2-alpha] - 2026-09-02

### 新增

- 推送到 `main` 时，GitHub Actions 会收集本次 push 的提交标题，将非空的 `[Unreleased]` 固化为带日期的下一个补丁版本，并自动创建新的空 `[Unreleased]` 区域；空区域不会显示在更新日志页面上。
- 实验详情页的“新增实验”“新增步骤”“编辑实验步骤”和删除确认窗口支持在桌面端拖动；拖动位置受可视标题栏约束，关闭后恢复居中。
- 首页概览支持在“我的”和“全局”数据范围之间切换，并保持项目列表与详情的既有访问边界。
- 新增 14、30、90 天实验增长趋势，以及计划步骤、已完成步骤和电芯关联状态等真实指标。
- 新增更新日志页面和 GitHub 自动校验，确保应用变更同步更新本文件。
- 新增 Project 级用户授权：负责人可授权自己 Team 的项目，Superuser 可授权任意项目，授权变更同时写入审计日志。
- 团队和成员管理新增“负责人”角色展示；负责人拥有受 Team 范围限制的项目授权管理入口。
- 首页新增精选教程卡片和常用帮助入口，并加入配套的本地教程图片资源。

### 变更

- 更新日志提交记录改由 GitHub 发布工作流生成，避免本地 Git 钩子在提交后遗留未提交的日志改动。
- 弹窗拖动采用无第三方依赖的 Pointer Events 实现，并增加选定弹窗标记、静态资源缓存版本和视图回归测试。
- 首页采用中文时段问候、精简概览面板、精选教程和常用帮助布局。
- 普通用户现在可以通过“全局”查看所有团队正在进行的实验数量、汇总指标与实验趋势；项目列表和详情权限仍限定在所属团队。
- 电芯的“Package 号”统一更名为“测试单号”，覆盖数据库字段、录入编辑、搜索、谱系展示、管理页面与审计快照。
- 项目可见范围在原有同 Team 自动访问基础上，增加显式授权项目，并同步应用于项目详情、步骤、样品关联和相关 API。

### 维护

- 移除已跟踪的 Codex/设计 QA 临时截图和报告，并忽略 `.codex_tmp/` 与 `design-qa.md`，避免后续将本地验证产物提交到仓库。

### 提交记录

- Automate changelog patch releases
- Make experiment modals draggable and clean QA artifacts
- Add project access controls and refresh Atlas dashboard
