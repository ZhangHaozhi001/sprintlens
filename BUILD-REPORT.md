# SprintLens MCP — BUILD REPORT（骨架轮）

> 构建时间：2026-11-19（按用户「不要闲着」令，从原计划 M3 窗口 12-08–14 提前到今天）
> 范围：只建骨架——**未部署、未 forge register、未动 Atlassian 站点**（站点 = mogul-dev.atlassian.net，保持原样）。
> 仓库：github.com/ZhangHaozhi001/sprintlens（public、MIT）

## 已完成

### 1. Forge + MCP 骨架（manifest.yml）
- `rovo:mcp` 模块（key `sprintlens-mcp`）把两个 `action` 暴露为 MCP 工具。字段形状于 2026-11-19 对照官方 manifest reference（一手页面 developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp）核实：一 app 至多一个 `rovo:mcp`、至多 50 个工具、`tools` = action key 列表；外部客户端端点 `https://mcp.atlassian.com/forge/<appId>`，外部暴露默认关闭、由站点/组织管理员按安装开启。
- 两个 action：`get-sprint-health`、`list-risks`（均 `actionVerb: GET`、只读）；函数 `fn-get-sprint-health` / `fn-list-risks` → `index.getSprintHealth` / `index.listRisks`。
- 权限只申请 `read:jira-work`（只读是卖点，不申请写权限）。
- `app.id` 留占位 `REPLACE-WITH-FORGE-REGISTER-OUTPUT`，与 ReleaseGate 同口径，部署时 `forge register` 替换。

### 2. Sprint 健康度判定核心（src/core/，纯函数、平台无关）
9 条规则（任务要求 ≥6）+ 2 条信息类：
`burndown-behind`（燃尽落后日历，warning/blocker 双档）、`burndown-stalled`（停滞无完成）、`scope-creep`（范围蔓延，双档）、`blocked-item`（阻塞项；blocker 优先级或阻塞 ≥2 个他人时升 blocker）、`capacity-overload`（容量超载，双档）、`unassigned-work`、`unestimated-work`、`endgame-crunch`（尾声挤压，含已过结束日仍 active 的 sprint）、`stale-in-sprint`（活跃 sprint 内陈旧工单）；信息类 `capacity-unverified`（无容量数据时如实报告未知，不假装没事）、`no-issues`。
- 等级口径与 ReleaseGate 同构：任一 blocker → `critical`，否则任一 warning → `at-risk`，否则 `healthy`；分数 = 100 − 35·blocker − 10·warning（仅参考，info 不扣分）。
- 阈值全部集中在 `config.ts` 并带校验（resolveConfig 抛错拒绝坏配置），不硬编码进规则。
- 燃尽口径：有估算时按故事点计完成率，全无估算时自动退化为按工单数计（并由 `unestimated-work` 标注）。

### 3. MCP 工具接口层（src/mcp/tools.ts）
- 工具契约：`get_sprint_health` / `list_risks` 两件工具的 name、description、JSON Schema（选择器 sprintId/boardId/projectKey 三选一必填，anyOf 表达；list_risks 另带 minSeverity 枚举 + ruleId）。
- handler 与传输解耦：只依赖 `SprintSource` 接口；参数归一化（字符串 id 强转、选择器缺失报错）只做一处，MCP 与 Forge action 共用。
- 返回结构化结果 + 纯文本 report 双份（agent 回复/日志直接可用）。

### 4. 数据层隔离（src/data/ + src/forge/jiraSprintClient.ts）
- `SprintSource` 接口 + `MockSprintSource`（构造数据，供 demo/单测）。
- `JiraSprintSource`：真实实现骨架，走 Jira Software Agile REST（board/sprint/sprint issues）经 `@forge/api` 映射到核心类型；容量返回 []（Jira 无原生数据，引擎据此发 info）。

### 5. 附带交付
- `skill.md`：给第三方 agent 的开源使用指南（何时用哪个工具、怎么读结果、必须带引用）——PLAN 里为 MCP bonus 准备的搭配件。
- `src/demo/`：健康 sprint（HEALTHY 100/100、零发现）+ 问题 sprint（CRITICAL、9 条规则全触发）两个构造场景 + CLI demo。
- README.md（架构、规则表、本地运行、部署步骤）、LICENSE（MIT）。

## 验证结果（复检一轮，全绿）
- `npm test`：**34/34 通过**（core 23 + tools 11；node --test，零框架依赖）。
- `npm run typecheck`：**tsc strict 干净**，零报错。
- `npm run demo`：实跑输出与设计逐项一致（健康 sprint 零发现；问题 sprint 5 blocker + 7 warning、分数 0、list_risks blocker 过滤 = 5 条）。
- manifest.yml：YAML 解析通过，模块/工具/action/scope 结构核对无误。
- 复检中修掉 1 个真问题：构造器参数属性（`constructor(private readonly …)`）不被 Node 类型剥离模式支持，会让 tools 测试整文件加载失败——已改为显式字段赋值（mockSource、jiraSprintClient 两处）。

## TODO（部署时核，代码内已逐项标 TODO(verify-at-deploy) / TODO(M2)）
1. **真实 Jira 字段形状**：故事点字段 id（现用近乎通用的 `customfield_10016`）、Flagged 字段 id（现 `customfield_10021`）均为站点相关，部署时须经 `GET /rest/api/3/field` 按名解析确认。
2. **Agile 接口细节**：sprint issues 的分页形状（startAt/maxResults/isLast）与总量上限、`read:jira-work` 是否完整覆盖 Agile 端点、action 可选输入（required: false）与字符串型 id 的实际行为——均须在开发者站点实测。
3. **精度近似（M2 升级）**：`addedAfterStart` 现以 issue created > sprint start 近似，精确口径需 changelog 的 Sprint 字段历史；`completedAt` 现以 done 工单的 updated 近似，精确值在 changelog 的状态迁移时间。
4. **容量数据源**：Jira 无原生人均剩余容量，`JiraSprintSource` 返回 []；M2 计划加配置页录入团队容量后注入。
5. **forge register / deploy / install** 未做（本轮范围外）；外部 MCP 暴露需管理员在安装后开启，端点为 `https://mcp.atlassian.com/forge/<appId>`。

## 与 ReleaseGate 的复用关系
- **工程结构同构**：manifest + `src/core`（纯引擎）/ `src/forge`（唯一懂 Jira 载荷的层）/ `src/demo` / `test` 四分法、`node --test` + tsc strict 质量线、package.json 脚本（test/typecheck/demo）与依赖版本（@forge/api ^5、typescript ^5.6、@types/node ^24）逐项对齐。
- **约定同构**：等级三档 + 分数公式（100 − 35·blocker − 10·warning）、Finding 带 refs 引用的「结论必带证据」风格、阈值集中 config + 校验抛错、TODO(verify-at-deploy) 诚实标注法、fixtures 双场景（健康/问题）演示法。
- **刻意不共享代码**：两作是同赛双投的「实质不同」作品（规则要求），各自独立仓库、独立引擎（发布放行 vs sprint 健康）、零代码复制——只共享方法论，避免被判套壳/重复提交。
- **互不依赖**：SprintLens 不 import ReleaseGate 任何文件；ReleaseGate 的 SprintLens 侧 TODO（fetchBuilds 等）与本作无关。
