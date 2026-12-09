# issue-to-ready（v0.1）

一个 ZCode CreateWorkflow 脚本：把一个 GitHub issue 按仓库协作规范的状态机从**任意合法状态**推进到 `status:ready`，全程留痕在 issue 的评论与标签上。

- 设计源（唯一设计源）：[wujiren/essay-product discussion #126](https://github.com/wujiren/essay-product/discussions/126)（正文＝目的与四条设计原则；首条评论＝方案与详细配置 10 节）。
- 适用仓库：共用该状态机的三仓——`wujiren/essay-product` / `wujiren/essay-bulk` / `wujiren/essay_to_video`（协作规范三仓同源）。
- 边界：只做 issue 阶段（S0–S7）。**施工（S8 起）不碰**——不建分支、不开 PR、不改代码；`ready` 后移交 `dispatch.sh` / `task.sh new`。绝不发【拍板记录】，绝不打 `status:review` / `status:approved`。

## 四条设计原则（来自 discussion #126）

1. **程序化优先**：状态路由、标签迁移、循环控制、评论渲染全部程序化（`world.run("gh", …)`＋脚本逻辑）；agent 只承担五种判断（意图一致性、要素齐备、复现成立、评审分级、gate 三选一）。**agent 永不决定状态迁移**——它只产内容和固定格式的尾块，路由由程序解析尾块后执行。
2. **丰富正文＋机器尾块**：判断点不做结构化输出，一律 `ask<string>`：论述保持丰富，路由只认末尾 `<!--verdict {...}-->` 尾块的最小字段（GitHub 渲染时不可见）。
3. **独立会话防自证**：S0 核对、S1 清单核对、S4 首轮评审、S6 gate 一律全新上下文 subagent。
4. **停点交人**：gate 裁决「不成立」、blocked 解除、大 feature 拆分——程序永不代决，停止并上报。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repo` | string | 是 | 目标仓库，形如 `owner/name` |
| `issue` | number | 是 | 目标 issue 编号 |
| `checkout` | string | 否 | 本机该仓库的检出路径。提供后 S2 复现（检出须干净）与 S3/S4/S5/S6 读代码使用它——**全程只读**，阶段前后脚本做 `git status --porcelain` 守卫；未提供则 S2 用一次性浅克隆（`.scratch/issue-<N>/`，用后删除），读代码用 `gh api` 读远端。**入口即校验**：检出必须干净，且 HEAD 必须是已推送的提交——HEAD 等于远端 `main` 时署名基线写 `main@<前 8 位>`，HEAD 在其他已推送分支上时写 `<分支名>@<前 8 位>`；不干净或未推送则停在入口并说明（协作规范 §6 基线规则） |

## 怎么运行

在 ZCode 会话里（workflow 工具可用时）：

```
CreateWorkflow { saved: { name: "issue-to-ready", args: { repo: "wujiren/essay-product", issue: 123 } } }
```

或直接以 `path` 指向本 `.dwf.ts` 文件并传 `args`。首次运行前需要把脚本交给 `SaveWorkflow`（或由维护者把它放入 `~/.zcode/workflows/`），参数会按元数据块校验。

**本版（v0.1）状态**：首版，只做了静态自检（TypeScript 严格模式对照 workflow 契约 facade 零错误＋§16.3 规则逐条自查），**尚未经 workflow 编译器编译，也没有实跑验证**。

## 状态路由表（脚本硬编码，来源 discussion #126 §3）

```
bug:            [S0核意, S1展开, S2复现, S3方案, S4评审 ⇄ S5修订, S6gate] → ready
feature:        [S0核意, S1展开,        S3方案, S4评审 ⇄ S5修订, S6gate] → ready
task/chore/docs: 同 feature
转办 task:       正文含 出处/改法/验收 三字段（程序校验，task 类型）→ 免 S3–S6，S1 后直达 ready
```

入口任意：按 `(type, status)` 从队列中间切入，例如 `status:proposal-review` 进入 → `[S4, S6]`。gate 的 `backTo` 是唯一回边：把目标状态处理器拼回队列头部（`clarifying/reproducing/proposal/proposal-review` 四个合法目标；`reproducing` 仅 bug）。

**标签恒等于「正在处理的状态」**：每步开始前程序重读 issue 真实标签（外部改动即停），每步结束时按队列头迁移。

### 入口校验（纯程序，不达标即停，不在 issue 上留言）

| 检查 | 不通过处理 |
| --- | --- |
| issue 是 open | 停 |
| `type:*` ∈ {bug, feature, task, chore, docs} | 停（question 已退役，上报） |
| 带 `needs-info` / `needs-decision` 旧标签 | 停＋上报建议映射（needs-info≈S0/S1，needs-decision≈方案已成待拍板；维护者分诊，不自动换） |
| `status:in-progress` | 停＋上报（已有人在做） |
| `status:ready` | 直接结束（无事可做） |
| `status:blocked` | 停（解除是外部事件） |

## 状态处理器 × 模型

| 状态 | 处理器（独立性） | 模型（全称写死） | verdict 尾块 | 程序侧转移 |
| --- | --- | --- | --- | --- |
| S0 整理 A1 | 意图摘要 | `account:bigmodel-individual-coding-plan/GLM-5.3-Flash$high` | `{intentClear, gaps[]}` | — |
| S0 核对 A0 | 一致性比对（全新上下文） | `…GLM-5.3-Flash$high` | `{consistent}` | 不一致 → 附指针进 S1 |
| S1 编制 C1 | 按类型要素表（§4.2）写正文 | `…GLM-5.4$high` | `{done}` | 行数粗检作软提示（提示一次） |
| S1 核对 C2 | 要素逐项对照（全新，只看新正文） | `…GLM-5.4$high` | `{missing[]}` | 空 → bug 走 S2 / 其余走 S3；非空 → 打回 C1 |
| S2 复现 R1 | 照正文复现步骤实跑＋取证（bug 专属） | `…GLM-5.3-Flash$high` | `{reproduced}` | true → S3；false → 回 S1（附差异）；返回后程序验 `git status` 守卫 |
| S3 方案 P1 | 取舍点＋验收映射 | `…GLM-5.4$max` | `{done, splitNeeded}` | 发【方案编制】评论 → S4；检出「一个 PR 做不完」→ 停＋【情况说明】建议拆分，不自动拆 |
| S4 评审 V1 | 逐条 P0/P1/P2 分级（§5 锚点） | `…GLM-5.4$high` | `{p0, p1}` | 纯计数终止：`p0==0 && p1==0` → S6；否则 → S5 |
| S5 修订 P1′ | 拿整篇评审正文修方案（= S3 同一 subagent） | `…GLM-5.4$max` | `{done}` | 回 S4 再审（P1 必修必再审） |
| S6 gate G1 | §8 清单对照（全新只读，非编制者） | `…GLM-5.3-Flash$high` | `{verdict: pass/backTo/invalid, backTo?}` | pass → 打 ready，成功结束；backTo → 校验枚举后回退；invalid → 停止上报（不关 issue，标签停在 gate） |

上下文模型（黑板架构）：issue 是节点唯一共享介质；程序只注入点对点最小载荷——S1 编制者拿 S0 的 gaps（及 S2 复现差异）、S5 拿整篇评审正文、gate 拿最近一轮评审的 p0/p1 计数；其余材料各节点自己从 issue 只读读取。规则（§4.2 要素表、§5 锚点、§8 清单）不抄进 prompt，由 subagent 开工前读仓库现行 `AGENTS.md` 与 `docs/实现手册/collaboration/协作规范.md`（有 checkout 读本地，否则 `gh api` 读远端）；脚本只硬编码路由表与标签集合。

行数软提示（S1）的程序触发区间做了有意的放宽：bug 5–12 行、feature 12–60 行、task/chore/docs 1–10 行（去掉提报人原文折叠块后计）——结构化章节与原文保留会增加行数；ask 里引用的仍是 §4.2 原文标尺（bug 5–10 行 / feature 半页–一页 / task 1–3 行），软提示每轮至多一次。

刻意保留上下文仅两处：P1（S3 编制＝S5 修订同人，修订记得当初取舍）、V1（评审环前两轮同一评审员，评级标尺一致）。

## verdict 协议与降级链

每个判断节点的输出＝丰富正文＋末尾隐藏尾块：

```
<!--verdict
{"p0": 0, "p1": 2}
-->
```

程序只解析尾块做路由，正文原样发 issue 评论（尾块冗余保留，隐藏留痕）。verdict 缺失/非法时四层降级，**任何一层不产生新判断**：

1. 正则解析尾块；
2. 原 agent 重问一次（补格式，结论在其上下文里）；
3. `GLM-5.3-Flash$low` 只提取不重判——逐字段要一字不改的原文引用，程序对账（bool 为 true 与整数字段的引用必须是原文子串，否则对账失败），标记 extracted 留痕；
4. 停＋上报（issue 留【情况说明】）。

需要程序落盘的大段文本（S1 的新正文、S3/S5 的方案全文）用 `<!--issue-body-begin--> … <!--issue-body-end-->` / `<!--plan-begin--> … <!--plan-end-->` 包裹；标记缺失或不配对走同一降级链。

## 评论与署名（全部由程序拼装、经 `world.run("gh", …)` 发出）

评论标签映射（六标签里 workflow 只用五个，**绝不发【拍板记录】**）：

| 节点 | 标签 |
| --- | --- |
| S0 整理 / S1 编制 / S3 方案 | 【方案编制】 |
| S0 核对 / S1 核对 / S4 评审 | 【方案审核】 |
| S2 复现 / S5 修订 | 【执行处置】 |
| S6 gate | 【流程检查】（明文结论＋尾块冗余副本，程序做一致性校验） |
| 停点 / blocked / 拆分建议 | 【情况说明】 |

每条评论末尾署名行（§6 三件套齐备）：`AI-Agent: ZCode（issue-to-ready workflow）｜模型：<该节点模型名>｜基线：<main@hash 前 8 位 或 分支名@hash 前 8 位>｜证据出处：见本评论正文（判断节点只读取证，程序原样发布）`。基线优先取远端 `main`（`gh api repos/<repo>/commits/main`）；提供 checkout 时取该检出已推送的 HEAD（见参数表），署名与证据来源一致。

## 护栏（全部程序判定，阈值在脚本控制流里）

| 护栏 | 阈值 | 动作 |
| --- | --- | --- |
| 同题 3 败 | 同一处理器连续 3 次未通过（S1 反复 missing / S2 反复复现失败 / S2 反复破坏零代码不变量） | 打 `status:blocked`＋【情况说明】 |
| 评审环轮数 | 兜底上限 5 轮 | `blocked` |
| gate 回退 | 同一目标累计 ≥ 2 次 | `blocked` |
| 全局步数 | 外层调度循环硬上限 30 步 | 停＋【情况说明】＋上报 |
| verdict | 降级链第 4 层仍失败 | 停＋【情况说明】＋上报 |
| gate 质量 | pass 的每项 ✅ 必须附正文位置引用且程序验证引用真实存在（重试一次后仍不存在即停）；明文结论与尾块做一致性校验 | 停＋上报 |
| S2 零代码改动 | 复现前后 `git status --porcelain --untracked-files=no` 必须逐字节相同；另外 checkout 只读守卫比对完整 `--porcelain`（未跟踪差异允许重试一次） | 阶段失败：重试一次后停＋上报，程序不回滚 |
| S2 复现安全 | 红线写进 prompt：零代码改动、只读数据、本地服务只听回环、返回前终止自己启动的进程并列出（PID、端口）；R1 严格按正文步骤执行，跑不通如实 `reproduced:false`，不得即兴换路 | 违反即阶段失败 |
| checkout 只读守卫 | S2/S3/S4/S5/S6 阶段前后比对 `git -C <checkout> status --porcelain`，有差异即阶段失败并在回报里列差异文件 | 停＋上报 |
| 命令 rejection 兜底 | 所有命令经 runGh / runGit / runRm 执行，超时 / spawn 失败 / 输出超 16MiB 的 rejection 被合成失败结果 | 走既有停点路径：能留言时发【情况说明】（哪一步、哪条命令、什么原因），结构化 return |
| 写权限 | 只动 issue（评论/标签/正文）；subagent 的 prompt 一律禁止 gh 写命令、禁止改任何文件 | 脚本不提供文件写路径 |

**停点约定**：入口校验不通过、外部改动标签、gate「不成立」——不在 issue 留言（前者可能已有别人在做，后者 gate 评论本身就是留痕），只停止并上报；其余内部停点（降级链走尽、步数超限、检出被改动、写入失败）都会留【情况说明】。gate「不成立」只停止上报，**不关 issue**（标签停在 `status:gate`，由维护者确认后处置）。

## 出口契约

| 出口 | return（另含 `conclusion` / `verified` / `notCovered` 供主会话转述） |
| --- | --- |
| 成功 | `{issue, type, from, to: "ready", rounds, steps}` |
| blocked | `{issue, finalStatus: "blocked", reason, attempts}` |
| 其他停点 | `{issue, stopped: true, reason, attempts?}` |

## 当前状态与版本记录

| 版本 | 日期 | 说明 |
| --- | --- | --- |
| v0.1 | 2026-12-10 | 首版＋静态评审修订（PR #4 独立评审：P1×5 全修；P2 修 8 条、不修 3 条并在 PR 逐条回应表注明理由）。静态自检方法（入库备查）：把 dynamic-workflows SKILL.md §16.2 的 facade（facade-dts 标记之间）存为临时 `.d.ts`，脚本体（去掉元数据块）包进 `async function __wf() { … }`，跑 `tsc --noEmit --strict --target es2022 --lib es2022` 须零错误；另做 §16.3 逐条自查与 §4.1 迁移边逐条核对、`node scripts/validate.mjs`。**未经 workflow 编译器编译，未实跑验证。** |
