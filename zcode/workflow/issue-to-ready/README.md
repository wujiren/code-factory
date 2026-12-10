# issue-to-ready（v0.4）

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

**状态**（按版本滚动，详见文末版本记录表）：v0.4 为当前修订版（按第 1 轮独立检查第 3 次尝试修订），已完成静态自检（TypeScript 严格模式对照 workflow 契约 facade 零错误＋§16.3 规则逐条自查＋`node scripts/validate.mjs`）与实跑前自测（[selftest/](./selftest/README.md)，`failed === 0`＋生成的 snippet 过 tsc）；workflow 编译器编译与实跑由主会话执行，结果回填版本记录表。**v0.3 已经 workflow 编译器编译通过并实跑三次**（task #114 续跑 / feature #121 / bug #120，运行事实见[第 1 轮实施记录（第 3 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20280377)）。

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
| S0 核对 A0 | 一致性比对（全新上下文） | `…GLM-5.3-Flash$high` | `{consistent}` | 不一致 → 打回重整一次（同一整理员带核对意见重整、全新核对员复核；重整评论由程序写明取代上一条摘要，v0.4 P2-1）；复核仍不一致 → 附指针进 S1＋复核评论末尾程序备注 |
| S1 编制 C1 | 按类型要素表（§4.2）写正文（范围上限：只按模板重排补全、不新增模板外章节、不编造，v0.3 P1-3） | bug/feature：`…GLM-5.4$high`；task/chore/docs 降档：`…GLM-5.3-Flash$high`（v0.2 P1-4） | `{done}` | 折叠块程序校验（原文未保留拒绝写入，v0.2 P1-3）；行数只记日志不评价（v0.4 P2-5） |
| S1 核对 C2 | 要素齐备性核对（全新，只看新正文；范围上限见下，v0.3 P1-2） | `…GLM-5.4$high`（不降档，v0.3 P1-2） | `{elementsComplete, missing[], unfixableNotes[]}`（v0.3 P0-1） | 首行裁决与尾块一致性校验（含 notes 前缀互斥对账，v0.4 P1-1）后三支路由：齐备 → bug 走 S2 / 其余走 S3（unfixableNotes 作备注留痕不拦）；有可补缺失 → 打回 C1；真缺（无可打回缺失）→ blocked |
| S2 复现 R1 | 照正文复现步骤实跑＋取证（bug 专属） | `…GLM-5.3-Flash$high` | `{reproduced}` | true → S3；false → 回 S1（附差异）；返回后程序验 `git status` 守卫 |
| S3 方案 P1 | 取舍点＋验收映射 | `…GLM-5.4$max` | `{done, splitNeeded}` | 发【方案编制】评论（含 verdict 尾块）→ S4；检出「一个 PR 做不完」→ 方案全文仍挂【方案编制】发出，另发简短【情况说明】通报 blocked（拆分等拍板，不自动拆；重跑时程序注入已有方案与拍板记录，v0.4 P2-2） |
| S4 评审 V1 | 逐条 P0/P1/P2 分级（§5 锚点） | `…GLM-5.4$high` | `{p0, p1}` | 纯计数终止：`p0==0 && p1==0` → S6；否则 → S5 |
| S5 修订 P1′ | 拿整篇评审正文修方案（= S3 同一 subagent） | `…GLM-5.4$max` | `{done}` | 评论挂【方案编制】（v0.4 P2-3）；回 S4 再审（P1 必修必再审） |
| S6 gate G1 | §8 清单对照（全新只读，非编制者） | `…GLM-5.3-Flash$high` | `{verdict: pass/backTo/invalid, backTo?}` | pass → 打 ready，成功结束；backTo → 校验枚举后回退；invalid → 停止上报（不关 issue，标签停在 gate） |

上下文模型（黑板架构）：issue 是节点唯一共享介质；程序只注入点对点最小载荷——S1 编制者拿 S0 的 gaps（及 S2 复现差异）、S5 拿整篇评审正文、gate 拿最近一轮评审的 p0/p1 计数；其余材料各节点自己从 issue 只读读取。**从 `clarifying` 及之后的状态续跑时（S0 不在队列），程序解析 issue 上已有评论的隐藏尾块，把 S0 的结论回填给编制员**——gaps 取自最新一条【方案编制】意图整理评论（含 v0.4 的「S0·重整」）的尾块，意图核对不一致指针取自最新一条【方案审核】意图一致性核对评论（含「S0·复核」）的尾块（v0.2 P2-2）；回填文本开头注明「以下是早先轮次的 S0 结论，按现行口径自行判断是否仍属缺口」（v0.4 N7①，早先轮次口径可能偏宽，不做语义过滤）。规则（§4.2 要素表、§5 锚点、§8 清单）不抄进 prompt，由 subagent 开工前读仓库现行 `AGENTS.md` 与 `docs/实现手册/collaboration/协作规范.md`（有 checkout 读本地，否则 `gh api` 读远端）；脚本只硬编码路由表与标签集合。

**编制员的读取白名单（v0.2 P1-4）**：persona 只准读两份规则文件、issue 本体（正文与标签）、程序注入的材料，外加 issue 正文点名的文件（至多 5 个）；禁止全仓搜索与目录漫游。首版实跑里编制员一个 task 烧掉 310 万 token，读取无界是独立根因之一。

**编制员的范围上限（v0.3 P1-3）**：persona 与 ask 写明——只按本类型要素模板重排和补全，不新增模板以外的章节；不新增提报人原文没有的事实陈述；确需补充的可核事实必须给出出处（issue 原文、评论，或文件行号），给不出出处的删掉或标「待补」，绝不编造。v0.2 实跑里编制员给 task 新增了 bug 型才有的「验收口径（红转绿）」节并编造了一条红基线断言（其核实材料根本不在白名单内）——ask 有禁令但没有可核查边界，上游收紧比下游拦截便宜（下游拦截靠核对员，花了 17 分钟）。

**核对员的范围上限（v0.3 P1-2）**：persona 与 ask 写明——只核必要要素是否齐备、能否让施工者不问人开工；对要素判定直接引用的行号锚点做抽查（至多 5 处，不逐条全核）；不实跑构建或工具链（实跑取证是复现环节 S2 的事）；发现编制员新增了原文没有的事实陈述时，如实核验并打回。**模型保持 GLM-5.4$high 不降档**——核对员是唯一的质量闸，与编制员同档会共享盲区（v0.2 正是 GLM-5.4 核对员抓到了 Flash 编制员编造的红基线）；省钱从范围上省（那次核对约 2/3 的开销花在实跑 vite 与全量锚点上，第 1 次核对 143 万 token 占整轮约 68%）。

行数标尺（v0.4 起只记日志、不评价）：程序先校验新正文以 `<details>` 折叠块开头且提报人原文逐字在内——不依赖编制员的格式自觉；校验不过先做一次「只补折叠结构、内容一字不改」的定点小修（成本近零），仍不过按「原文未保留」处理：**拒绝写入 issue**（写入会丢提报人原文）、不做行数计数（不静默计数），计一次 S1 败，3 败转 blocked。校验通过后程序剥掉折叠块、对剩余结构化部分数非空行，行数只写进运行日志。**「偏离标尺」的判断与随评论发出的程序备注已删**（v0.2 的区间 bug [5,12] / feature [12,60] / task [1,10] 与非阻断备注一并移除）。理由（P2-5）：连续两轮实跑全部超尺（#120 剥离折叠块后 67 行对 bug [5,12]、#114 30 行对 task [1,10]、#121 31 行界内）——超出部分主要是把折叠块里的证据（边界对照表、复现步骤、期望实际）照录进结构化节、让结构化节自含，而四节骨架本身是 §4.2 的要求；标尺对证据型 bug / task 没有区分力，备注按设计永不触发动作，连续失真后已无信息量。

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

**S1 要素核对的协议（v0.3 P0-1）**：尾块三字段含义互斥——`elementsComplete`（必要要素是否齐备）、`missing`（使要素不齐备且编制员还能补上的缺失，打回循环只打回这些）、`unfixableNotes`（编制员声明「无法从现有材料补齐」且核对确认理由成立的待补项；其中属于必要要素的以「必要要素：」前缀标注，只作留痕）。回答第一行必须是裁决行，程序做**首行裁决 ↔ 尾块一致性校验**（复用 gate 的 acceptGate 模式：不一致定向重问一次，仍不一致走降级链停止），对账一致后才按 `routeChecklistVerdict` 三支路由：`elementsComplete=true` 且 `missing` 空 → 通过（notes 进核对评论备注区，不拦）；`missing` 非空 → 打回循环（3 败转 blocked）；`elementsComplete=false` 且无未打回缺失 → 直接 blocked（真缺，等提报人或维护者）。**不得只凭单一信号路由**——v0.2 只看 `missing` 数组、不看首行裁决，把要素齐备的 issue 误判成了 blocked（协议「不算缺失却写进 missing」自相矛盾是根因）。**v0.4（P1-1）：互斥整体落进程序**——`elementsComplete=true` 而 `unfixableNotes` 含「必要要素：」前缀的自相矛盾形态，v0.3 的对账不看 notes 前缀、会被当通过放行（那一条还被写成非阻断备注）；现在 `checklistConsistent` 判不一致、走既有定向重问，重问文案写明两种改法：确属补不了的必要要素 → `elementsComplete` 改 false、首行裁决相应改写；不属于必要要素 → 去掉前缀。仍不一致走停止路径。subagent 带进正文的尾块在发布前统一剥掉，每条评论只保留程序追加的权威尾块（v0.3 P2-1）。

## 评论与署名（全部由程序拼装、经 `world.run("gh", …)` 发出）

评论标签映射（六标签里 workflow 只用五个，**绝不发【拍板记录】**）：

| 节点 | 标签 |
| --- | --- |
| S0 整理 / S1 编制 / S3 方案 / S5 修订 | 【方案编制】 |
| S0 核对 / S1 核对 / S4 评审 | 【方案审核】 |
| S2 复现 | 【执行处置】 |
| S6 gate | 【流程检查】（明文结论＋尾块冗余副本，程序做一致性校验） |
| 停点 / blocked / 拆分建议 | 【情况说明】 |

S5 修订的标签 v0.3 硬编码为【执行处置】，v0.4（P2-3）改为【方案编制】——修订稿的下一步是「回 S4 再审、不得自当已定案」，与【执行处置】「声称做事必附验证证据」的语义不符；`reviewAsk` 对【方案编制】/【执行处置】两种标签的双匹配保留一个版本期（兼容旧评论）。

每条评论末尾署名行（§6 三件套齐备）：`AI-Agent: ZCode（issue-to-ready workflow）｜模型：<该节点模型名>｜基线：<main@hash 前 8 位 或 分支名@hash 前 8 位>｜证据出处：见本评论正文（判断节点只读取证，程序原样发布）`。基线优先取远端 `main`（`gh api repos/<repo>/commits/main`）；提供 checkout 时取该检出已推送的 HEAD（见参数表），署名与证据来源一致。**发布前程序剥掉正文末尾 subagent 自写的 `AI-Agent` 署名行**（v0.4 P2-4：可连续多行、连同紧邻其上的 `---` 分隔线；正文中间提到 AI-Agent 的行不碰）——v0.3 三次实跑每条评论双署名双模型名，程序追加的权威 footer 保持唯一。

发评论非幂等，每条评论最末尾另有**隐藏内容指纹标记**（v0.2 P1-1）：`<!--wf-fp:<16 位十六进制>-->`——对不含标记的评论正文做确定性 FNV-1a 哈希（脚本自己算，不用随机数、不含 run.id；GitHub 不渲染）。命令遇瞬时网络错误重试前，程序先取回该 issue 的评论按指纹查重：命中即视为已发出、不再重发，杜绝瞬时 EOF 导致的重复发评论。

## 护栏（全部程序判定，阈值在脚本控制流里）

| 护栏 | 阈值 | 动作 |
| --- | --- | --- |
| 同题 3 败 | 同一处理器连续 3 次未通过（S1 反复 missing / S1 反复丢提报人原文 / S2 反复复现失败 / S2 反复破坏零代码不变量） | 打 `status:blocked`＋【情况说明】 |
| 评审环轮数 | 兜底上限 5 轮 | `blocked` |
| gate 回退 | 同一目标累计 ≥ 2 次 | `blocked` |
| 全局步数 | 外层调度循环硬上限 30 步 | 停＋【情况说明】＋上报 |
| verdict | 降级链第 4 层仍失败 | 停＋【情况说明】＋上报 |
| gate 质量 | pass 的每项 ✅ 必须附正文位置引用且程序验证引用真实存在（重试一次后仍不存在即停）；明文结论与尾块做一致性校验 | 停＋上报 |
| S1 原文保留（v0.2） | 程序校验新正文以 `<details>` 折叠块开头且提报人原文逐字在内 | 不过先做一次「只补折叠结构」的定点小修；仍不过**拒绝写入 issue**（不丢原文、不静默计数），计同题 3 败护栏 |
| S1 核对三支路由（v0.3 P0-1，v0.4 P1-1 补互斥） | 首行裁决 ↔ 尾块（`elementsComplete`/`missing`/notes 前缀互斥）一致性校验通过后才路由 | 齐备 → 通过（`unfixableNotes` 进评论备注区，不拦）；有可补缺失 → 打回循环（3 败转 `blocked`）；真缺（不齐备且无可打回缺失）→ 直接 `blocked` 等提报人/维护者，备注不写成「信息真缺」；不一致（含 `elementsComplete=true` 而 notes 含「必要要素：」前缀的自相矛盾形态）→ 定向重问一次，仍不一致停＋上报 |
| S2 零代码改动 | 复现前后 `git status --porcelain --untracked-files=no` 必须逐字节相同；另外 checkout 只读守卫比对完整 `--porcelain`（未跟踪差异允许重试一次） | 阶段失败：重试一次后停＋上报，程序不回滚 |
| S2 复现安全 | 红线写进 prompt：零代码改动、只读数据、本地服务只听回环、返回前终止自己启动的进程并列出（PID、端口）；R1 严格按正文步骤执行，跑不通如实 `reproduced:false`，不得即兴换路 | 违反即阶段失败 |
| checkout 只读守卫 | S2/S3/S4/S5/S6 阶段前后比对 `git -C <checkout> status --porcelain`，有差异即阶段失败并在回报里列差异文件 | 停＋上报 |
| 瞬时网络错误（v0.2 P1-1，v0.3 修订判定口径） | 判定顺序是硬规则：先看 `world.run` rejection（一律瞬时）→ 再看退出码（**0 一律不算失败**）→ 真实失败只看 stderr，数字型标记（429 / 5xx）加词边界。v0.2 对 stderr＋stdout 拼串做子串匹配、不看退出码，读 issue 的「Network」、提交号十六进制里的「429」都把成功命令当成瞬时失败重试过 | 幂等命令（读取、标签迁移、正文写入、浅克隆）退避重试，最多 3 次尝试；**发评论非幂等**——重试前先按评论末尾的隐藏内容指纹取回评论查重，命中视为已发出；非瞬时错误（422 / 404 / 标签不存在）不重试，走既有停点路径 |
| 命令 rejection 兜底 | 所有命令经命令包装器（gh / git / rm / node / sleep，命令名全字面量）执行，超时 / spawn 失败 / 输出超 16MiB 的 rejection 被合成失败结果 | 走既有停点路径：能留言时发【情况说明】（哪一步、哪条命令、什么原因），结构化 return |
| S1 写入保险带（v0.2 P1-1） | 正文写入前先把 payload 落 `.scratch/issue-<N>-body.md`，写入改用 `--body-file` | 写入失败时【情况说明】给出该路径，人工可从文件恢复；也避免大正文走单 argv |
| 写权限 | 只动 issue（评论/标签/正文）；subagent 的 prompt 一律禁止 gh 写命令、禁止改任何文件 | 脚本不提供文件写路径 |

**停点约定**：入口校验不通过、外部改动标签、gate「不成立」——不在 issue 留言（前者可能已有别人在做，后者 gate 评论本身就是留痕），只停止并上报；其余内部停点（降级链走尽、步数超限、检出被改动、写入失败）都会留【情况说明】。gate「不成立」只停止上报，**不关 issue**（标签停在 `status:gate`，由维护者确认后处置）。**每条停止说明统一写明「issue 当前停在哪个状态、修好后怎么续跑」**（v0.2 P2-1）——重跑入口按 issue 真实标签断点切入，已完成的环节不会重做。**例外（v0.4 P2-2，拆分重跑）**：拆分 blocked 解除后从 `status:proposal` 重跑时，S3 会重新编制方案（不是复用旧方案直接进评审）——程序把已有的方案评论与其后的拍板记录注入编制指令（拍板记录优先于旧方案），拆分【情况说明】里的重跑说明按此如实写。

## 出口契约

| 出口 | return（另含 `conclusion` / `verified` / `notCovered` 供主会话转述） |
| --- | --- |
| 成功 | `{issue, type, from, to: "ready", rounds, steps}` |
| blocked | `{issue, finalStatus: "blocked", reason, attempts}` |
| 其他停点 | `{issue, stopped: true, reason, attempts?}` |

## 实跑前自测（v0.3 起）

前两版都是到真实 issue 上才暴露回归。v0.3 起在实跑前先跑一遍纯函数样例：[`selftest/gen.mjs`](./selftest/gen.mjs) 从脚本按名单抽取纯声明，与 [`cases.ts`](./selftest/cases.ts) 拼成 snippet，交给 `EvalWorkflowSnippet`（SKILL.md §16.6）同步执行。怎么跑、覆盖哪些函数、怎么加样例见 [selftest/README.md](./selftest/README.md)。样例覆盖 11 组（v0.4 起），其中三组是实跑事故的直接样例：成功命令 stdout 含「Network」/ 提交号含「429」不得被当成瞬时失败；首行「要素齐备（成立）」＋ `elementsComplete=true` ＋ 只有 `unfixableNotes` 不得判 blocked；「齐备 + notes 含『必要要素：』前缀」的自相矛盾尾块必须判不一致（v0.4 P1-1，对照样例取 #121/#120 实跑的真实无前缀 notes）。

## 当前状态与版本记录

每版写清四项：改了什么、为什么、对应的 PR、对应的检查记录（实施记录与独立检查在 wujiren/essay-product discussion #126，长期能用的结论沉淀在 [zcode/workflow/README.md](../README.md)）。

| 版本 | 日期 | 改了什么 | 为什么 | PR 与检查记录 |
| --- | --- | --- | --- | --- |
| v0.1 | 2026-12-10 | 首版＋静态评审修订：P1×5 全修；P2 修 8 条、不修 3 条并在 PR 逐条回应表注明理由。静态自检方法（入库备查）：把 dynamic-workflows SKILL.md §16.2 的 facade（facade-dts 标记之间）存为临时 `.d.ts`，脚本体（去掉元数据块）包进 `async function __wf() { … }`，跑 `tsc --noEmit --strict --target es2022 --lib es2022` 须零错误；另做 §16.3 逐条自查与 §4.1 迁移边逐条核对、`node scripts/validate.mjs`。**未经 workflow 编译器编译，未实跑验证。** | 把 discussion #126 的 issue 阶段状态机程序化 | PR：[code-factory #4](https://github.com/wujiren/code-factory/pull/4)（头提交 `4f6cc7d`）。检查：[实跑前静态评审](https://github.com/wujiren/code-factory/pull/4#issuecomment-7558660082)；[第 1 轮实施记录（task #114）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20277526)；[第 1 轮独立检查](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20277644) |
| v0.2 | 2026-12-10 | P1×4 全修：①命令层分类重试（幂等命令退避重试 ≤3 次尝试；发评论带隐藏内容指纹、重试前查重；非瞬时错误不重试）；②行数标尺降为非阻断备注（删软提示全量重写）；③行数度量改程序侧（折叠块校验＋定点小修＋拒绝写入不静默计数）；④编制员读取白名单＋task/chore/docs 降档 Flash$high。S1 路径同类隐患：正文写入改 `--body-file`＋临时文件保险带。P2 修 3 条（P2-1 停止说明带状态与续跑方式、P2-2 续跑回填 S0 gaps、P2-5 待补活锁转 blocked）；P2-3、P2-4 不修，理由见 PR 逐条回应表。静态自检同 v0.1 方法，零错误。**已经 workflow 编译器编译通过并实跑一次**（运行 dwfrun-b588f3b2：28 分 29 秒、34 步、约 211 万 token，中途 provider 限流约 10 分钟）。实跑结果：编制成本 310 万→13.4 万 token、折叠块校验/行数标尺/续跑回填/指纹查重均见效；但发现缺陷 D–I，其中 P2-5 的「missing 全为待补·不可补 → blocked」护栏把要素齐备的 #114 误判成 `status:blocked`（根因是核对协议自相矛盾＋程序只看 missing 数组，v0.3 修复），瞬时误重试也浪费了多次 7 秒退避（缺陷 E，v0.3 修复） | 按第 1 轮独立检查修订（4 条 P1：瞬时 EOF 终止运行丢弃 S1 产物；软提示触发约 30 分钟不可能收敛的整篇重写；行数度量不校验折叠块；编制员读取无界＋模型档位偏高——单 task 320 万 token / 41 分钟） | PR：code-factory「fix(workflow): issue-to-ready v0.2」（堆叠于 PR #4，base=`feat/issue-to-ready-workflow`）。检查：[第 1 轮独立检查](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20277644)（依据）；[第 1 轮实施记录](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20277526)（事实）。**实跑与对应检查**：[第 1 轮实施记录（第 2 次尝试：task #114，v0.2）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20278576)；[第 1 轮独立检查（第 2 次尝试，v0.2）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20278758)（P0×1 / P1×3 / P2×4，不通过） |
| v0.3 | 2026-12-10 | P0×1 全修：S1 核对协议改三字段互斥（`elementsComplete` / `missing` / `unfixableNotes`）＋首行裁决与尾块一致性校验（复用 gate acceptGate 模式）＋三支路由（齐备→通过、可补缺失→打回循环、真缺→blocked）；`unfixableNotes` 进核对评论备注区留痕不拦。P1×3 全修：①瞬时错误判定先看退出码（0 一律不算失败）、只看 stderr、数字标记词边界；②核对范围上限写进 persona/ask（只核必要要素、锚点抽查至多 5 处、不实跑构建或工具链），模型保持 GLM-5.4$high 不降档；③编制范围上限写进 persona/ask（只按类型要素模板重排、不新增模板外章节、不编造，补充事实须给出处）。P2 修 3 条（评论只留程序追加的权威尾块；enterBlocked 与 stopWithNotice 口径对齐、真缺与备注分开表述、列表标记统一由 enterBlocked 负责；S0 gaps 收紧为「挡开工的必要要素缺口」）；P2-4（大 payload 走 argv）不修——`world.run` 无标准输入，保留 `--body-file`＋临时文件保险带，理由见 PR 逐条回应表。新增 [`selftest/`](./selftest/README.md) 实跑前自测（82 断言全过，含两次事故的直接样例；生成的 snippet 过 tsc）。静态自检同 v0.1 方法零错误。**已经 workflow 编译器编译通过并实跑三次**（task #114 续跑 / feature #121 / bug #120；运行事实与独立检查见[第 1 轮实施记录（第 3 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20280377)与[第 1 轮独立检查（第 3 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20280720)——本行初稿写作时为「未编译未实跑」，编译与实跑发生在独立检查之前，此处按 v0.4 P2-6 同步） | 按第 1 轮独立检查（第 2 次尝试）修订：要素齐备的 issue 被误置 blocked（P0-1）；成功命令被当瞬时失败反复重试（P1-1）；第 1 次核对 143 万 token 无范围界（P1-2）；编制员编造原文没有的验收细节（P1-3） | PR：code-factory「fix(workflow): issue-to-ready v0.3」（堆叠于 PR #5，base=`feat/issue-to-ready-workflow-v0.2`）。检查：[第 1 轮独立检查（第 2 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20278758)（依据）；[第 1 轮实施记录（第 2 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20278576)（事实） |
| v0.4 | 2026-12-10 | P1×1 全修：S1 三字段协议的互斥整体落进程序——`elementsComplete=true` 而 `unfixableNotes` 含「必要要素：」前缀的自相矛盾尾块判不一致（v0.3 的对账不看 notes 前缀，会被当通过放行并写成非阻断备注），走定向重问（文案写明两种改法：确属补不了的必要要素 → elementsComplete 改 false、首行相应改写；不属于必要要素 → 去掉前缀），仍不一致停止；矛盾样例与 #121/#120 真实无前缀 notes 对照入自测。P2×6 全修：①S0 核对判不一致 → 打回重整一次（同一整理员带核对意见重整、标题「S0·重整」，程序写明取代上一条摘要评论含其 id）＋全新核对员复核（「S0·复核」）；复核仍不一致 → 指针进 S1＋复核评论末尾程序备注；裁决行模板措辞改为与路由一致（不再写程序并不执行的「P0 挡下游」）；②拆分路径拆两条评论（方案全文挂【方案编制】含 verdict 尾块，简短【情况说明】口径对齐 enterBlocked、重跑说明如实），重跑时注入已有方案评论指针与拍板记录优先级（不再写「首次编制」），方案正文首行重复标签由程序剥掉；③S5 修订评论标签改【方案编制】（reviewAsk 双匹配保留一个版本期）；④发布前剥正文末尾 subagent 自写的 AI-Agent 署名行（权威 footer 唯一，正文中间提及不碰）；⑤行数标尺只记日志不评价（删偏离判断、评论备注与 softRange），理由写入本文；⑥文档同步（本节状态滚动化、selftest 期望以 `failed === 0` 为准、PR #6 描述补验证状态）。另：续跑回填加「早先轮次结论按现行口径自行判断」提示（N7①）。不修、记 PR「未做与后续」：N4（task 14 节模板可选化，等维护者定）、N5（核对 token 构成未查）、评论发布单 argv（`gh api -F body=@file` 可行但换命令牵动瞬时错误分类）、N6（外部停止中间态非脚本缺陷）。 | 按第 1 轮独立检查（第 3 次尝试）修订：S1 三字段互斥只落了一半（矛盾尾块被当通过放行，P1-1）；S0 无重整回路、有误摘要滞留 issue（P2-1）；拆分路径整份方案挂【情况说明】且 verdict 不落 issue、拍板后重跑全量重编（P2-2）；S5 修订标签语义错位（P2-3）；双 AI-Agent footer（P2-4）；行数标尺连续失真（P2-5）；文档过时（P2-6） | PR：code-factory「fix(workflow): issue-to-ready v0.4」（堆叠于 PR #6，base=`feat/issue-to-ready-workflow-v0.3`）。检查：[第 1 轮独立检查（第 3 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20280720)（依据，P1×1/P2×6 不通过）；[第 1 轮实施记录（第 3 次尝试）](https://github.com/wujiren/essay-product/discussions/126#discussioncomment-20280377)（事实） |
