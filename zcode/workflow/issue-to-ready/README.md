# issue-to-ready（v0.6）

一个 ZCode CreateWorkflow 脚本：把一个 GitHub issue 按仓库协作规范的状态机从**任意合法状态**推进到 `status:ready`，全程留痕在 issue 的评论与标签上。

- 设计源（唯一设计源）：[wujiren/essay-common discussion #18](https://github.com/wujiren/essay-common/discussions/18)（正文＝目的与四条设计原则；首条评论＝方案与详细配置 10 节）。
- 适用仓库：共用该状态机的三仓——`wujiren/essay-product` / `wujiren/essay-bulk` / `wujiren/essay_to_video`（协作规范三仓同源）。
- 边界：只做 issue 阶段（S0–S7）。**施工（S8 起）不碰**——不建分支、不开 PR、不改代码；`ready` 后移交 `dispatch.sh` / `task.sh new`。绝不发【拍板记录】，绝不打 `status:review` / `status:approved`。

## 四条设计原则（来自 essay-common #18）

1. **程序化优先**：状态路由、标签迁移、循环控制、评论渲染全部程序化（`world.run("gh", …)`＋脚本逻辑）；agent 只承担五种判断（意图一致性、要素齐备、复现成立、评审分级、gate 三选一）。**agent 永不决定状态迁移**——它只产内容和固定格式的尾块，路由由程序解析尾块后执行。
2. **丰富正文＋机器尾块**：判断点不做结构化输出，一律 `ask<string>`：论述保持丰富，路由只认末尾 `<!--verdict {...}-->` 尾块的最小字段（GitHub 渲染时不可见）。
3. **独立会话防自证**：S0 核对、S1 清单核对、S4 首轮评审、S6 gate 一律全新上下文 subagent。
4. **停点交人**：gate 裁决「不成立」、blocked 解除、大 feature 拆分——程序永不代决，停止并上报。

## 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repo` | string | 是 | 目标仓库，形如 `owner/name` |
| `issue` | number | 是 | 目标 issue 编号 |
| `checkout` | string | 否 | 本机该仓库的检出路径。提供后 S2 复现（检出须干净）与 S3/S4/S5/S6 读代码使用它——**全程只读**，阶段前后脚本做 `git status --porcelain` 守卫；未提供则 S2 用一次性浅克隆（`.scratch/issue-<N>/`，用后删除），读代码用 `gh api` 读远端。**入口即校验**：检出必须干净，且 HEAD 必须是已推送的提交——HEAD 等于远端 `main` 时署名基线写 `main@<前 8 位>`，HEAD 在其他已推送分支上时写 `<分支名>@<前 8 位>`；分支 `main` 但落后远端 `main`（远端 main 包含 HEAD 且不相等）也停（v0.5 P2-5）；不干净或未推送则停在入口并说明（协作规范 §6 基线规则） |
| `allowDataRoots` | json（字符串数组） | 否 | **S2 复现的数据根授权白名单（默认 `[]`，v0.5 P0-1；v0.5 复核补丁收紧）**。复现前程序只读解析检出 `.env`（支持 `export ` 前缀与行内注释；`export` 写法与行内注释不再漏判），值经解析与 realpath 落在检出**realpath 之外**的数据键列为外部数据根——含相对路径、经检出内符号链接指到检出外的路径，以及**当前不存在的路径**（服务可能新建并写入）。**默认拒绝**：未列入本参数的外部数据根，复现起的服务一律覆盖到程序创建的系统临时沙箱目录才能连——沙箱里**只能放拷贝**（禁硬链接如 `cp -al`、禁指向真实数据根的符号链接充当库或数据目录——链接上的写会穿透到真实文件），**总体积上限 1 GiB**（超上限或数据搬不进沙箱就如实报 `reproduced=false` 并写明缺什么数据）；沙箱模式还必须给阳性对照（证明沙箱里有复现所需数据——空沙箱的「返回空」与 bug 现象相同，不得当复现成功）。把某个数据根路径列入本参数即视为**本次运行显式授权**复现服务按原值连用它（如实落点）。启动确认窗口可见本参数——授权对用户明示。`.env` 读不了（权限等读错）时**拒绝起服复现**并发情况说明停止；文件不存在（一次性浅克隆的正常情况）照旧不设防。无论哪种模式，复现报告必须带「数据根落点表」（每键一行、按 env 键名对账，原值写 `.env` 原值），缺表或连到未授权数据根的复现结论**不被程序接受** |
| `planModel` | string | 否 | **方案编制（S3）与方案修订（S5）用的模型（v0.6 增量）**。`mimo`＝`xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled`，是默认；`glm`＝`GLM-5.4$max`（走哪个账号见 `glm54Account`）。出处 [essay-common 讨论 44](https://github.com/wujiren/essay-common/discussions/44)「D12」。只认这两个值且区分大小写，其余值入口即停（不写 issue，也不静默回落——回落会让运行记录标错模型）；不传或空串按 `mimo`。模型引用与评论署名由同一个键选出，署名里的「模型：」如实反映本次用的模型。范围只有 S3／S5，正文编制不在此参数范围内（见下文「模型分配」） |
| `glm54Account` | string | 否 | **GLM-5.4 走哪个账号（v0.6 增量）**。`start`＝Start Plan，是默认；`coding`＝Individual Coding Plan。作用于要素核对、方案评审、bug／feature 的正文编制，以及 `planModel` 为 `glm` 时的方案编制与修订。只认这两个值且区分大小写，其余值入口即停（不写 issue，也不静默回落）；不传或空串按 `start`。GLM-5.3-Flash 的各环节不在本参数范围内（Start Plan 没有这个模型） |

## 怎么运行

在 ZCode 会话里（workflow 工具可用时）：

```
CreateWorkflow { saved: { name: "issue-to-ready", args: { repo: "wujiren/essay-product", issue: 123 } } }
```

或直接以 `path` 指向本 `.dwf.ts` 文件并传 `args`。首次运行前需要把脚本交给 `SaveWorkflow`（或由维护者把它放入 `~/.zcode/workflows/`），参数会按元数据块校验。

**状态**（按版本滚动，详见文末版本记录表）：v0.6 为当前修订版（按第 1 轮独立检查第 5 次尝试修订：P1×2、P2×4 全修，另落 [essay-common#26](https://github.com/wujiren/essay-common/issues/26) 的两条缺口），已完成静态自检（TypeScript 严格模式对照 workflow 契约 facade 零错误）与实跑前自测（[selftest/](./selftest/README.md)，16 组 264 断言本地 node 实跑 `failed === 0`＋生成的 snippet 过 tsc；v0.6 增量的模型分配另加第 17 组 48 条，现共 17 组 312 断言）；workflow 编译器编译与 EvalWorkflowSnippet 实跑由主会话执行，结果回填版本记录表。**v0.5 已经 workflow 编译器编译通过并实跑五次**（task #130 到 ready、feature #148 与 bug #120 停 blocked 等拍板；运行事实与第 5 次独立检查见[第 1 轮实施记录（第 5 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20297953)与[独立检查报告](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20298136)——本轮暴露拍板闭合只查存在性（P1-1）与 S2 退回丢队列（P1-2），v0.6 修订）。

## 状态路由表（脚本硬编码，来源 essay-common #18 §3）

```
bug:            [S0核意, S1展开, S2复现, S3方案, S4评审 ⇄ S5修订, S6gate] → ready
feature:        [S0核意, S1展开,        S3方案, S4评审 ⇄ S5修订, S6gate] → ready
task/chore/docs: 同 feature
转办 task:       正文含 出处/改法/验收 三字段（程序校验，task 类型）→ 免 S3–S6，S1 后直达 ready
```

入口任意：按 `(type, status)` 从队列中间切入，例如 `status:proposal-review` 进入 → `[S4, S6]`、`status:proposal-revising` 进入 → `[S5, S6]`（v0.6 P2-1——S5 完成时的 `unshift("S4")` 恰好补上唯一一次评审，v0.5 入口自带 S4 会叠加成双 S4）。gate 的 `backTo` 是唯一回边：把目标状态处理器拼回队列头部（`clarifying/reproducing/proposal/proposal-review/blocked` 五个合法目标，v0.5 P2-1 起加 `blocked`——gate「补环节」缺的是等拍板类环节时直达 `blocked`（§4.1 S11），不再经 proposal-review 空转一轮评审；`reproducing` 仅 bug）。

**标签恒等于「正在处理的状态」**：每步开始前程序重读 issue 真实标签（外部改动即停），每步结束时按队列头迁移。

### 入口校验（纯程序，不达标即停，不在 issue 上留言）

| 检查 | 不通过处理 |
| --- | --- |
| issue 是 open | 停 |
| `type:*` ∈ {bug, feature, task, chore, docs} | 停（question 已退役，上报） |
| 带 `needs-info` / `needs-decision` 旧标签 | 停＋上报建议映射（needs-info≈S0/S1，needs-decision≈方案已成待拍板；维护者分诊，不自动换） |
| 无 `status:*` 标签 | 停（「缺少 status:* 标签」） |
| **同时存在 ≥2 个 `status:*` 标签（v0.5 调度方热修）** | 停＋整批列出标签名——迁移被中断的中间态（2026-12-10 事故 #148/#130 的遗留形态），不得取碰巧排第一的那个切入；「`status:ready` 直接结束」的短路也只在恰好一个 status 标签且为 ready 时生效 |
| `status:in-progress` | 停＋上报（已有人在做） |
| `status:ready` | 直接结束（无事可做；恰一个 status 标签时） |
| `status:blocked` | 停（解除是外部事件） |
| checkout 分支 `main` 落后远端 `main`（HEAD 已推送、≠远端 main、远端 main 包含 HEAD；v0.5 P2-5） | 停——基线必须锚定当前远端 main 或已推送的非 main 分支（第 4 次尝试两个 run 的 agent 都自查了与远端 main 的差异，但此前靠自觉） |

## 状态处理器 × 模型

| 状态 | 处理器（独立性） | 模型（全称写死） | verdict 尾块 | 程序侧转移 |
| --- | --- | --- | --- | --- |
| S0 整理 A1 | 意图摘要 | `account:bigmodel-individual-coding-plan/GLM-5.3-Flash$high` | `{intentClear, gaps[]}` | — |
| S0 核对 A0 | 一致性比对（全新上下文） | `…GLM-5.3-Flash$high` | `{consistent}` | 不一致 → 打回重整一次（同一整理员带核对意见重整、全新核对员复核；重整评论由程序写明取代上一条摘要，v0.4 P2-1）；复核仍不一致 → 附指针进 S1＋复核评论末尾程序备注 |
| S1 编制 C1 | 按类型要素表（§4.2）写正文（范围上限：只按模板重排补全、不新增模板外章节、不编造，v0.3 P1-3） | bug/feature：`…GLM-5.4$high`（账号随 `glm54Account`，默认 Start Plan）；task/chore/docs 降档：`…GLM-5.3-Flash$high`（v0.2 P1-4） | `{done}` | 折叠块程序校验（原文未保留拒绝写入，v0.2 P1-3）；行数只记日志不评价（v0.4 P2-5） |
| S1 核对 C2 | 要素齐备性核对（全新，只看新正文；范围上限见下，v0.3 P1-2） | `…GLM-5.4$high`（不降档，v0.3 P1-2；账号随 `glm54Account`，默认 Start Plan） | `{elementsComplete, missing[], unfixableNotes[]}`（v0.3 P0-1） | 首行裁决与尾块一致性校验（含 notes 前缀互斥对账，v0.4 P1-1）后三支路由：齐备 → bug 走 S2 / 其余走 S3（unfixableNotes 作备注留痕不拦）；有可补缺失 → 打回 C1；真缺（无可打回缺失）→ blocked |
| S2 复现 R1 | 照正文复现步骤实跑＋取证（bug 专属）；**起服前按程序注入的「数据根落点」覆盖数据键（v0.5 P0-1：未授权根强制沙箱＋阳性对照且沙箱只能放拷贝/上限 1 GiB，授权根如实落点）** | `…GLM-5.3-Flash$high` | `{reproduced}` | 程序先只读解析检出 `.env`（读不了拒绝起服复现）、经 realpath 判定外部数据根并建沙箱；返回后程序验 `git status` 守卫＋**落点表程序校验**（缺表/沙箱违规/缺阳性对照 → 定向重问一次，仍不过不接受复现结论；连到未授权数据根 → 数据安全事件停止）＋**有界改动核查**（时间戳文件＋`find -newer`，改动清单写进复现评论；未授权根有改动按数据安全事件停止）；S2 全部退出路径经 try/finally 单点收尾——复现沙箱（安全校验后删除，失败只记日志）与一次性克隆必清理（v0.5 复核补丁）；运行终态（停止/到达 ready）再补一次改动核查（v0.5 复核补丁）；true → S3；false → **回 S1＋S2**（附差异；v0.6 P1-2：S1 补全信息后重跑复现，走 clarifying → reproducing 合法边——v0.5 只排回 S1，S2 被丢出队列后直迁 proposal，不是 §4.1 合法边） |
| S3 方案 P1 | 取舍点＋验收映射 | 默认 `xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled`；`planModel=glm` 时 `…GLM-5.4$max`（见下文「模型分配」） | `{done, splitNeeded, pendingDecision}`（v0.5 P1-3：§14 是否有自标「必须先拍板/挡施工/硬前置」的条目） | 发【方案编制】评论（含 verdict 尾块，v0.5 P2-8 起捕获链接注入 S4）→ S4；检出「一个 PR 做不完」→ 方案全文仍挂【方案编制】发出，另发简短【情况说明】通报 blocked（拆分等拍板，不自动拆；重跑时程序注入已有方案与拍板记录，v0.4 P2-2） |
| S4 评审 V1 | 逐条 P0/P1/P2 分级（§5 锚点）；v0.5 P2-2 起正文第一行直接写裁决行（不重复标签行）；v0.5 P2-6 起续跑 round 1 也按复审口径；v0.5 P2-3 起轮次跨运行续号；v0.6 P2-4 起复现纪律分级（P0/P1 候选必核、其余抽查 ≤5 处）；v0.6 起承担拍板对照义务（对照全部【拍板记录】逐条核方案一致性，冲突按 §5 属方案侧 P0） | `…GLM-5.4$high`（账号随 `glm54Account`，默认 Start Plan） | `{p0, p1, decisionsChecked}`（v0.6） | **拍板对照自洽校验**（v0.6 P1-1：明文「拍板对照：」行 ↔ `decisionsChecked` ↔ issue 上拍板记录事实三方对账——无拍板记录↔「无拍板记录」+true、一致↔true、冲突↔false 且冲突必须进 P0 计数；不一致定向重问一次，仍不过正文留痕发布〔不带尾块〕并停止）；纯计数终止：`p0==0 && p1==0` → **先查拍板闭合**（v0.5 P1-3：`pendingDecision≠false` 且 issue 无【拍板记录】首行评论 → blocked 等拍板，协作规范 §15；判定不了保守处理）→ **再过时序守卫**（v0.6 P1-1：最新【拍板记录】晚于最新【方案审核】＝拍板后无人对照过 → 不放行回 S4）→ S6；否则 → S5 |
| S5 修订 P1′ | **全新 agent**（v0.6 成本改法：`REVISE_FRESH_AGENT` 默认开启，不再沿用 S3 持久上下文；程序注入基线方案评论链接＋整篇评审正文＋拍板记录链接，`false` 回退 v0.5 同人行为） | 默认 `xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled`；`planModel=glm` 时 `…GLM-5.4$max`（见下文「模型分配」） | `{done, pendingDecision, spillover[]}`（v0.6 尾块加转出声明） | 评论挂【方案编制】（v0.4 P2-3；v0.5 P2-8 起捕获链接）；**spillover 转出**（v0.6，#26 缺口 2：校验→去重→开 issue→回填 §11 占位符→原 issue 发【情况说明】登记去向，先开 issue 再发布修订评论）；回 S4 再审（P1 必修必再审） |
| S6 gate G1 | §8 清单对照＋拍板闭合第 4 查项（v0.5 P1-3，协作规范 §15；v0.6 起查项含「拍板之后是否已有评审对照过」；全新只读，非编制者） | `…GLM-5.3-Flash$high` | `{verdict: pass/backTo/invalid, backTo?}` | 校验三道：枚举合法、明文结论↔尾块一致、**✅ 引用存在性（拆段匹配）＋清单外 ✅ 处置**（v0.5 P1-1）；未过 → 正文以「程序校验未过，结论仅供参考」留痕（不带尾块）＋停止并指明没过的哪道（v0.5 P1-2）。pass → 程序再查拍板闭合（兜底）→ **再过时序守卫**（v0.6 P1-1：最新【拍板记录】晚于最新【方案审核】→ 按 §8「补环节」的程序化形态打回 `proposal-review`，发【情况说明】留痕）→ 打 ready，成功结束；backTo → 校验枚举后回退（目标 `blocked` 直达等拍板，v0.5 P2-1）；invalid → 停止上报（不关 issue，标签停在 gate） |

上下文模型（黑板架构）：issue 是节点唯一共享介质；程序只注入点对点最小载荷——S1 编制者拿 S0 的 gaps（及 S2 复现差异）、S5 拿整篇评审正文、gate 拿最近一轮评审的 p0/p1 计数；其余材料各节点自己从 issue 只读读取。**从 `clarifying` 及之后的状态续跑时（S0 不在队列），程序解析 issue 上已有评论的隐藏尾块，把 S0 的结论回填给编制员**——gaps 取自最新一条【方案编制】意图整理评论（含 v0.4 的「S0·重整」）的尾块，意图核对不一致指针取自最新一条【方案审核】意图一致性核对评论（含「S0·复核」）的尾块（v0.2 P2-2）；回填文本开头注明「以下是早先轮次的 S0 结论，按现行口径自行判断是否仍属缺口」（v0.4 N7①，早先轮次口径可能偏宽，不做语义过滤）。规则（§4.2 要素表、§5 锚点、§8 清单）不抄进 prompt，由 subagent 开工前读仓库现行 `AGENTS.md` 与 `docs/实现手册/collaboration/协作规范.md`（有 checkout 读本地，否则 `gh api` 读远端）；脚本只硬编码路由表与标签集合。

**模型分配（v0.6 增量，[essay-common 讨论 44](https://github.com/wujiren/essay-common/discussions/44)「D12」；默认值由维护者 2026-12-12 定）**：两个启动参数。`planModel` 选 S3 方案编制与 S5 方案修订的模型——默认 `mimo`＝`xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled`，`glm`＝`GLM-5.4$max`。`glm54Account` 选 GLM-5.4 走哪个账号——默认 `start`＝Start Plan，`coding`＝Individual Coding Plan；作用于要素核对、方案评审、bug／feature 的正文编制，以及 `planModel=glm` 时的方案编制与修订。两个参数都只认约定的取值（区分大小写），其余值入口即停，不写 issue 也不回落——回落会让运行记录标错模型。模型引用表（`MREF`）与署名表（`MODELS`）由同一对键选出，署名里的「模型：」如实反映本次用的模型；启动时 `log` 两行实际选中项。运行台账的 `args_json` 记着这两个参数，用量可按它们分组。**为什么这样分**：方案评审的错没有下游兜底，评审位不换模型；方案编制的错由评审接得住，换模型先换这里。MiMo 的档位枚举是 enabled／disabled（推理开关），与 GLM 的 low／high／max 不可比。**改回 v0.6 原配置**：`planModel=glm` 加 `glm54Account=coding`。**没有自动回退**：模型或账号不可用时，瞬时错误由运行时重试，确定性错误（额度上限、模型不在套餐）会让运行停下等人处理；处理后重新启动时换参数即可（[讨论 49](https://github.com/wujiren/essay-common/discussions/49)）。**不在参数范围内的位**：要素核对与方案评审只换账号、不换模型；正文编制不换模型——要素核对只查齐备性，转办 task 更是没有方案评审（讨论 44 评审意见 P1-1）；GLM-5.3-Flash 各环节仍走 Individual Coding Plan（Start Plan 没有这个模型）。

**编制员的读取白名单（v0.2 P1-4）**：persona 只准读两份规则文件、issue 本体（正文与标签）、程序注入的材料，外加 issue 正文点名的文件（至多 5 个）；禁止全仓搜索与目录漫游。首版实跑里编制员一个 task 烧掉 310 万 token，读取无界是独立根因之一。

**编制员的范围上限（v0.3 P1-3）**：persona 与 ask 写明——只按本类型要素模板重排和补全，不新增模板以外的章节；不新增提报人原文没有的事实陈述；确需补充的可核事实必须给出出处（issue 原文、评论，或文件行号），给不出出处的删掉或标「待补」，绝不编造。v0.2 实跑里编制员给 task 新增了 bug 型才有的「验收口径（红转绿）」节并编造了一条红基线断言（其核实材料根本不在白名单内）——ask 有禁令但没有可核查边界，上游收紧比下游拦截便宜（下游拦截靠核对员，花了 17 分钟）。

**核对员的范围上限（v0.3 P1-2）**：persona 与 ask 写明——只核必要要素是否齐备、能否让施工者不问人开工；对要素判定直接引用的行号锚点做抽查（至多 5 处，不逐条全核）；不实跑构建或工具链（实跑取证是复现环节 S2 的事）；发现编制员新增了原文没有的事实陈述时，如实核验并打回。**模型保持 GLM-5.4$high 不降档**——核对员是唯一的质量闸，与编制员同档会共享盲区（v0.2 正是 GLM-5.4 核对员抓到了 Flash 编制员编造的红基线）；省钱从范围上省（那次核对约 2/3 的开销花在实跑 vite 与全量锚点上，第 1 次核对 143 万 token 占整轮约 68%）。

行数标尺（v0.4 起只记日志、不评价）：程序先校验新正文以 `<details>` 折叠块开头且提报人原文逐字在内——不依赖编制员的格式自觉；校验不过先做一次「只补折叠结构、内容一字不改」的定点小修（成本近零），仍不过按「原文未保留」处理：**拒绝写入 issue**（写入会丢提报人原文）、不做行数计数（不静默计数），计一次 S1 败，3 败转 blocked。校验通过后程序剥掉折叠块、对剩余结构化部分数非空行，行数只写进运行日志。**「偏离标尺」的判断与随评论发出的程序备注已删**（v0.2 的区间 bug [5,12] / feature [12,60] / task [1,10] 与非阻断备注一并移除）。理由（P2-5）：连续两轮实跑全部超尺（#120 剥离折叠块后 67 行对 bug [5,12]、#114 30 行对 task [1,10]、#121 31 行界内）——超出部分主要是把折叠块里的证据（边界对照表、复现步骤、期望实际）照录进结构化节、让结构化节自含，而四节骨架本身是 §4.2 的要求；标尺对证据型 bug / task 没有区分力，备注按设计永不触发动作，连续失真后已无信息量。

刻意保留上下文仅一处（v0.6 改）：V1（评审环前两轮同一评审员，评级标尺一致）。原 P1（S3 编制＝S5 修订同人，修订记得当初取舍）在 v0.6 按成本改法 2 改为 **S5 修订换全新 agent**（`REVISE_FRESH_AGENT` 常量，默认开启）：修订所需材料由程序注入（基线方案评论链接＋整篇评审正文＋拍板记录链接），「记得当初取舍」外包给 issue 留痕——v0.5 实跑里 S5 修订单步 1400–1950 万 token 的主因正是「全历史上下文 × 全量重读 × 全文输出」三项相乘；开关保留是为了下一轮拿实跑数据对比两种设计的成本与质量（把开关置 `false` 即回退 v0.5 同人行为）。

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
| gate 质量 | 清单行（✅ 行首）的引用程序验证真实存在（v0.5 P1-1 起**拆段匹配**：括号按「；」拆段、段内「……」章节名或评论数字 id 都可命中——#120 的复合引用 6→16 行全灭是旧整段匹配的口径缺陷）；清单外 ✅ 不允许（`ticksOutsideChecklist` 点名）；明文结论与尾块做一致性校验；定向重问一次（写明匹配规则、禁回显格式说明），仍不过 → **正文以「程序校验未过，结论仅供参考」留痕（不带尾块，避免被当成有效裁决解析）＋停止并指明实际没过的哪道**（v0.5 P1-2） | 停＋上报（留痕 gate 正文） |
| S4→S6 / gate→ready 拍板闭合（v0.5 P1-3；v0.6 P1-1 升级为三道） | ① 存在性：`pendingDecision≠false`（§14 有自标「挡施工」条目，或字段缺失且文本判定不了——保守）且 issue 上无【拍板记录】首行评论；② 时序守卫：最新【拍板记录】晚于最新【方案审核】（拍板后无人对照核过方案）；③ 评审对照自洽：明文「拍板对照：」行 ↔ 尾块 `decisionsChecked` ↔ 拍板记录事实（无拍板记录↔true、一致↔true、冲突↔false 且冲突必须进 P0 计数——§5 方案侧 P0），定向重问一次仍不过 → 评审正文留痕发布（不带尾块）＋停止 | ① → 不迁 gate / 不打 ready，置 `blocked` 等拍板（协作规范 §15；解除＝发【拍板记录】后**改回 `status:proposal-review` 重跑**，v0.6 统一口径——先让评审员对着拍板记录核一遍）；② → S4 点回 S4 重审、gate 点按 §8「补环节」程序化形态打回 `proposal-review`（发【情况说明】留痕）；③ → 停止并指明不自洽的具体项 |
| spillover 转出（v0.6，[essay-common#26](https://github.com/wujiren/essay-common/issues/26) 缺口 2） | 只限「维护者【拍板记录】里带出来的越界内容」：`decisionCommentId` 存在、首行是【拍板记录】、`quote` 逐字在评论里（`includesNorm`）、拟开 issue 正文含拍板原话＋回链＋出处链接＋「边界（不做什么）」节、方案 §11 有 `{{spill:N}}` 占位符——程序逐项校验；标签先查目标仓（`type:<bug|feature>`/`status:new`/`source:agent`，缺的不带并写明）；`gh issue list --search` 标题去重 | 校验不过定向重问一次，仍不过停止（不开 issue、方案不发布）；每次运行上限 2 个（`SPILLOVER_CAP`）；同主题已有 open issue → 不开新、在原 issue【情况说明】指向它；开 issue 失败 `stopWithNotice`（不静默；`gh issue create` 非幂等不做失败重试，停止说明提醒人工先核对是否已开出）；开出后原 issue 发【情况说明】登记去向；agent 自发现的越界问题不走转出（登记进 §14 等维护者定）；workflow 仍然不写【拍板记录】 |
| S1 原文保留（v0.2） | 程序校验新正文以 `<details>` 折叠块开头且提报人原文逐字在内 | 不过先做一次「只补折叠结构」的定点小修；仍不过**拒绝写入 issue**（不丢原文、不静默计数），计同题 3 败护栏 |
| S1 核对三支路由（v0.3 P0-1，v0.4 P1-1 补互斥） | 首行裁决 ↔ 尾块（`elementsComplete`/`missing`/notes 前缀互斥）一致性校验通过后才路由 | 齐备 → 通过（`unfixableNotes` 进评论备注区，不拦）；有可补缺失 → 打回循环（3 败转 `blocked`）；真缺（不齐备且无可打回缺失）→ 直接 `blocked` 等提报人/维护者，备注不写成「信息真缺」；不一致（含 `elementsComplete=true` 而 notes 含「必要要素：」前缀的自相矛盾形态）→ 定向重问一次，仍不一致停＋上报 |
| S2 零代码改动 | 复现前后 `git status --porcelain --untracked-files=no` 必须逐字节相同；另外 checkout 只读守卫比对完整 `--porcelain`（未跟踪差异允许重试一次） | 阶段失败：重试一次后停＋上报，程序不回滚 |
| S2 复现安全 | 红线写进 prompt：零代码改动、只读数据、本地服务只听回环、返回前终止自己启动的进程并列出（PID、端口）；R1 严格按正文步骤执行，跑不通如实 `reproduced:false`，不得即兴换路 | 违反即阶段失败 |
| S2 数据根落点守卫（v0.5 P0-1：默认拒绝、显式授权；v0.5 复核补丁收紧） | 程序只读解析检出 `.env`（`export ` 前缀与行内注释纳入解析；读不了〔权限等〕拒绝起服复现，文件不存在照旧不设防），值经解析与 realpath 落在检出 realpath 之外的键列为外部数据根（含相对路径、经符号链接指到检出外的、当前不存在的）；未授权 → 程序建临时沙箱、ask 要求全部数据键覆盖到沙箱再起服且 `reproduced=true` 必须附阳性对照（空沙箱「返回空」＝bug 现象，不得当复现成功），沙箱里只能放拷贝（禁硬链接/符号链接充当可写库）、总体积上限 1 GiB（超上限如实报 false 并写明缺什么数据）；授权（`allowDataRoots` 参数）→ 如实落点。报告必须带落点表（每键一行，按 env 键名对账，原值写 `.env` 原值），程序逐行解析校验；S2 退出路径统一收尾清理沙箱与一次性克隆 | 缺表/沙箱违规/缺阳性对照 → 定向重问一次，仍不过不接受复现结论（停＋指明原因）；连到未授权数据根 → 数据安全事件停止（醒目【情况说明】，程序不回滚）；复现返回后与运行终态（停止 / 到达 ready）各对全部外部根做一次有界改动核查（时间戳＋`find -newer`，2 分钟超时/根），改动清单写进复现评论与终态说明，未授权根有改动在终态说明/结论里醒目列文件清单（程序不回滚），核查失败写「未能核查」不虚判 |
| checkout 只读守卫 | S2/S3/S4/S5/S6 阶段前后比对 `git -C <checkout> status --porcelain`，有差异即阶段失败并在回报里列差异文件 | 停＋上报 |
| 瞬时网络错误（v0.2 P1-1，v0.3 修订判定口径；v0.5 调度方热修补 GitHub 服务端措辞） | 判定顺序是硬规则：先看 `world.run` rejection（一律瞬时）→ 再看退出码（**0 一律不算失败**）→ 真实失败只看 stderr，数字型标记（429 / 5xx）加词边界。v0.2 对 stderr＋stdout 拼串做子串匹配、不看退出码，读 issue 的「Network」、提交号十六进制里的「429」都把成功命令当成瞬时失败重试过。v0.5 热修：`TRANSIENT_MARKERS` 补「something went wrong」——2026-12-10 晚 GitHub GraphQL 加标签接口报「Something went wrong while executing…」（gh 以退出码非 0 收场），旧表认不出、判成永久失败不重试；4xx 参数错误（422 / 404 / Validation Failed / Not Found）不含该措辞，不放宽 | 幂等命令（读取、标签迁移、读回标签、正文写入、浅克隆）退避重试，最多 3 次尝试；**发评论非幂等**——重试前先按评论末尾的隐藏内容指纹取回评论查重，命中视为已发出；非瞬时错误（422 / 404 / 标签不存在）不重试，走既有停点路径 |
| 标签迁移（v0.5 调度方热修：先加、确认、再摘、终检，全走 REST） | 旧法 `gh issue edit --add-label/--remove-label` 在 gh 2.106 服务端是两个**并发**的 GraphQL mutation（`pkg/cmd/pr/shared/editable.go` 的 `UpdateIssue`，源码注释「Labels are updated through discrete mutations…」）——2026-12-10 加标签侧撞服务端错误、摘标签侧已成功，#148/#130 一度没有任何 status 标签。新法四步：① `gh api -X POST repos/<repo>/issues/<n>/labels -f labels[]=<status:to>`（对已存在标签幂等）；② 读回 issue 真实标签，新标签必须在；③ 仅当旧状态非空、≠目标且②通过时 `gh api -X DELETE repos/<repo>/issues/<n>/labels/<URL 编码旧名>`（404 按已摘掉，不算失败）；④ 再读回终检——恰好一个 `status:*` 且就是目标才算成功。路径/参数构造与「加成功才摘」「404 豁免」「终检」判定全是纯函数（进自测名单） | 每步经 withRetry（含服务端措辞）；任何一步最终失败**不回滚**（回滚同样是写），返回结构化结果——失败在哪一步、stderr 尾部（约 500 字符）、读回的真实标签。失败最坏是新旧两个 status 标签并存，绝不再出现「一个都没有」 |
| 命令 rejection 兜底 | 所有命令经命令包装器（gh / git / rm / node / sleep，命令名全字面量）执行，超时 / spawn 失败 / 输出超 16MiB 的 rejection 被合成失败结果 | 走既有停点路径：能留言时发【情况说明】（哪一步、哪条命令、什么原因），结构化 return |
| S1 写入保险带（v0.2 P1-1） | 正文写入前先把 payload 落 `.scratch/issue-<N>-body.md`，写入改用 `--body-file` | 写入失败时【情况说明】给出该路径，人工可从文件恢复；也避免大正文走单 argv |
| 写权限 | 只动 issue（评论/标签/正文）；subagent 的 prompt 一律禁止 gh 写命令、禁止改任何文件 | 脚本不提供文件写路径 |

**停点约定**：入口校验不通过、外部改动标签、gate「不成立」——不在 issue 留言（前者可能已有别人在做，后者 gate 评论本身就是留痕），只停止并上报；其余内部停点（降级链走尽、步数超限、检出被改动、写入失败）都会留【情况说明】。gate「不成立」只停止上报，**不关 issue**（标签停在 `status:gate`，由维护者确认后处置）。**每条停止说明统一写明「issue 当前停在哪个状态、修好后怎么续跑」**（v0.2 P2-1）——重跑入口按 issue 真实标签断点切入，已完成的环节不会重做。**标签迁移失败的停止说明统一走 `stopOnMoveFailure`（v0.5 调度方热修）**：写明失败在哪一步、gh stderr 尾部、**读回的真实标签**；「当前停在」只取读回结果，读不回来就写「读不到真实标签」（2026-12-10 事故里取脚本自己的认知、与 issue 真实标签不符）。**v0.6（P2-3）起补人工补救命令模板**——按读回标签的三种形态给可照做的命令（并存 → 逐个 `gh api -X DELETE …/labels/<URL 编码多余标签>`；零标签 → `gh api -X POST …/labels -f 'labels[]=status:<目标>'`；读不回 → 先 `gh api repos/<repo>/issues/<n> --jq '.labels[].name'` 核对再补）；迁移成败的 `transition`/`blocked`/`ready` report 事件带读回标签（`labels`/`labelsRead`），复盘不再靠时间线考古。**例外（v0.4 P2-2，拆分重跑）**：拆分 blocked 解除后从 `status:proposal` 重跑时，S3 会重新编制方案（不是复用旧方案直接进评审）——程序把已有的方案评论与其后的拍板记录注入编制指令（拍板记录优先于旧方案），拆分【情况说明】里的重跑说明按此如实写。

## 出口契约

| 出口 | return（另含 `conclusion` / `verified` / `notCovered` 供主会话转述） |
| --- | --- |
| 成功 | `{issue, type, from, to: "ready", rounds, steps}` |
| blocked | `{issue, finalStatus: "blocked", reason, attempts}` |
| 其他停点 | `{issue, stopped: true, reason, attempts?}` |

## 实跑前自测（v0.3 起）

前两版都是到真实 issue 上才暴露回归。v0.3 起在实跑前先跑一遍纯函数样例：[`selftest/gen.mjs`](./selftest/gen.mjs) 从脚本按名单抽取纯声明，与 [`cases.ts`](./selftest/cases.ts) 拼成 snippet，交给 `EvalWorkflowSnippet`（SKILL.md §16.6）同步执行。怎么跑、覆盖哪些函数、怎么加样例见 [selftest/README.md](./selftest/README.md)。样例覆盖 17 组（v0.6 增量起，312 断言；本地 node 实跑与测试台实跑均 `failed === 0`），其中数组是实跑事故的直接样例：成功命令 stdout 含「Network」/ 提交号含「429」不得被当成瞬时失败；首行「要素齐备（成立）」＋ `elementsComplete=true` ＋ 只有 `unfixableNotes` 不得判 blocked；「齐备 + notes 含『必要要素：』前缀」的自相矛盾尾块必须判不一致（v0.4 P1-1）；v0.5 第 12 组——P1-1 复合引用拆段匹配与清单外 ✅ 处置（样例取 #120 gate 留底真句）、P0-1 `.env` 解析/外部数据根判定/落点表程序校验（含沙箱缺阳性对照的假复现防线）、P1-3 `pendingDecision` 回填兜底（#120 真句）、P2-3 续号；第 13 组（复核补丁）——`export ` 前缀与行内注释解析、相对路径与经符号链接指到检出外的 realpath 判定（realpath 结果以数据喂给纯函数，样例不做 IO）、不存在的路径也算外部根、读取 `.env` 三种走向、沙箱路径的安全删除判定、沙箱拷贝契约与 1 GiB 上限（ask 文本与 `REPRO_SYSTEM` 红线）；第 14 组（v0.5 调度方热修，2026-12-10 标签迁移非原子事故）——REST 迁移的路径与参数构造（含标签名冒号的 URL 编码）、「加成功才摘」决策、摘标签 404 豁免（422 不豁免）、终检「恰好一个 status:* 且为目标才算成功」（新旧并存＝事故形态不算成功）、入口多 status 标签判定、「当前停在」只按读回结果说话；另在第 1 组补：当晚真实 stderr（GitHub「Something went wrong while executing」）判瞬时、422 / 404 仍判非瞬时；**第 15 组（v0.6，第 5 次尝试独立检查）**——拍板时序守卫的四种判定（拍板晚于评审回 S4／评审晚于拍板放行／无拍板不触发／有拍板无评审必触发，另含「取最新一条拍板」）、`decisionsChecked` 与明文行的三方自洽（含「冲突必须进 P0 计数」）、S2 退回后队列形态（回归样例：v0.5 丢 S2 的 `[S1,S3,S4,S6]` 不得复现）、`proposal-revising` 入口与 unshift 叠加形态（回归样例：#130 双 S4 白跑约 840 万 token 的案子）、迁移补救命令三形态、评审 SYSTEM 的分级抽查纪律；**第 16 组（v0.6，essay-common#26 缺口 2）**——spillover 三种必须拒（评论 id 不存在／首行不是拍板记录／原话逐字对不上）、正文四要素与占位符校验、上限 2、`gh issue create`/`issue list --search`/`label list` 参数构造、标签可用性降级、标题去重判定、gh 输出解析；**第 17 组（v0.6 增量，essay-common 讨论 44）**——`planModel` 与 `glm54Account` 两个参数：不传 / 空串 / null 的默认分别是 `mimo` 与 `start`；大小写变体、带空白、模型或账号全名、串用另一参数的值、非字符串一律拒且报错点名收到的值；各档署名 id 与 `MODELS` 表同源，`planModel=mimo` 时与账号无关，同档换账号只差前缀，GLM-5.3-Flash 两行不被带动。

## 当前状态与版本记录

每版写清四项：改了什么、为什么、对应的 PR、对应的检查记录（实施记录与独立检查在 wujiren/essay-common discussion #18，长期能用的结论沉淀在 [zcode/workflow/README.md](../README.md)）。

| 版本 | 日期 | 改了什么 | 为什么 | PR 与检查记录 |
| --- | --- | --- | --- | --- |
| v0.1 | 2026-12-10 | 首版＋静态评审修订：P1×5 全修；P2 修 8 条、不修 3 条并在 PR 逐条回应表注明理由。静态自检方法（入库备查）：把 dynamic-workflows SKILL.md §16.2 的 facade（facade-dts 标记之间）存为临时 `.d.ts`，脚本体（去掉元数据块）包进 `async function __wf() { … }`，跑 `tsc --noEmit --strict --target es2022 --lib es2022` 须零错误；另做 §16.3 逐条自查与 §4.1 迁移边逐条核对、`node scripts/validate.mjs`。**未经 workflow 编译器编译，未实跑验证。** | 把 essay-common #18 的 issue 阶段状态机程序化 | PR：[code-factory #4](https://github.com/wujiren/code-factory/pull/4)（头提交 `4f6cc7d`）。检查：[实跑前静态评审](https://github.com/wujiren/code-factory/pull/4#issuecomment-7558660082)；[第 1 轮实施记录（task #114）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20277526)；[第 1 轮独立检查](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20277644) |
| v0.2 | 2026-12-10 | P1×4 全修：①命令层分类重试（幂等命令退避重试 ≤3 次尝试；发评论带隐藏内容指纹、重试前查重；非瞬时错误不重试）；②行数标尺降为非阻断备注（删软提示全量重写）；③行数度量改程序侧（折叠块校验＋定点小修＋拒绝写入不静默计数）；④编制员读取白名单＋task/chore/docs 降档 Flash$high。S1 路径同类隐患：正文写入改 `--body-file`＋临时文件保险带。P2 修 3 条（P2-1 停止说明带状态与续跑方式、P2-2 续跑回填 S0 gaps、P2-5 待补活锁转 blocked）；P2-3、P2-4 不修，理由见 PR 逐条回应表。静态自检同 v0.1 方法，零错误。**已经 workflow 编译器编译通过并实跑一次**（运行 dwfrun-b588f3b2：28 分 29 秒、34 步、约 211 万 token，中途 provider 限流约 10 分钟）。实跑结果：编制成本 310 万→13.4 万 token、折叠块校验/行数标尺/续跑回填/指纹查重均见效；但发现缺陷 D–I，其中 P2-5 的「missing 全为待补·不可补 → blocked」护栏把要素齐备的 #114 误判成 `status:blocked`（根因是核对协议自相矛盾＋程序只看 missing 数组，v0.3 修复），瞬时误重试也浪费了多次 7 秒退避（缺陷 E，v0.3 修复） | 按第 1 轮独立检查修订（4 条 P1：瞬时 EOF 终止运行丢弃 S1 产物；软提示触发约 30 分钟不可能收敛的整篇重写；行数度量不校验折叠块；编制员读取无界＋模型档位偏高——单 task 320 万 token / 41 分钟） | PR：code-factory「fix(workflow): issue-to-ready v0.2」（堆叠于 PR #4，base=`feat/issue-to-ready-workflow`）。检查：[第 1 轮独立检查](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20277644)（依据）；[第 1 轮实施记录](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20277526)（事实）。**实跑与对应检查**：[第 1 轮实施记录（第 2 次尝试：task #114，v0.2）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20278576)；[第 1 轮独立检查（第 2 次尝试，v0.2）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20278758)（P0×1 / P1×3 / P2×4，不通过） |
| v0.3 | 2026-12-10 | P0×1 全修：S1 核对协议改三字段互斥（`elementsComplete` / `missing` / `unfixableNotes`）＋首行裁决与尾块一致性校验（复用 gate acceptGate 模式）＋三支路由（齐备→通过、可补缺失→打回循环、真缺→blocked）；`unfixableNotes` 进核对评论备注区留痕不拦。P1×3 全修：①瞬时错误判定先看退出码（0 一律不算失败）、只看 stderr、数字标记词边界；②核对范围上限写进 persona/ask（只核必要要素、锚点抽查至多 5 处、不实跑构建或工具链），模型保持 GLM-5.4$high 不降档；③编制范围上限写进 persona/ask（只按类型要素模板重排、不新增模板外章节、不编造，补充事实须给出处）。P2 修 3 条（评论只留程序追加的权威尾块；enterBlocked 与 stopWithNotice 口径对齐、真缺与备注分开表述、列表标记统一由 enterBlocked 负责；S0 gaps 收紧为「挡开工的必要要素缺口」）；P2-4（大 payload 走 argv）不修——`world.run` 无标准输入，保留 `--body-file`＋临时文件保险带，理由见 PR 逐条回应表。新增 [`selftest/`](./selftest/README.md) 实跑前自测（82 断言全过，含两次事故的直接样例；生成的 snippet 过 tsc）。静态自检同 v0.1 方法零错误。**已经 workflow 编译器编译通过并实跑三次**（task #114 续跑 / feature #121 / bug #120；运行事实与独立检查见[第 1 轮实施记录（第 3 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20280377)与[第 1 轮独立检查（第 3 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20280720)——本行初稿写作时为「未编译未实跑」，编译与实跑发生在独立检查之前，此处按 v0.4 P2-6 同步） | 按第 1 轮独立检查（第 2 次尝试）修订：要素齐备的 issue 被误置 blocked（P0-1）；成功命令被当瞬时失败反复重试（P1-1）；第 1 次核对 143 万 token 无范围界（P1-2）；编制员编造原文没有的验收细节（P1-3） | PR：code-factory「fix(workflow): issue-to-ready v0.3」（堆叠于 PR #5，base=`feat/issue-to-ready-workflow-v0.2`）。检查：[第 1 轮独立检查（第 2 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20278758)（依据）；[第 1 轮实施记录（第 2 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20278576)（事实） |
| v0.4 | 2026-12-10 | P1×1 全修：S1 三字段协议的互斥整体落进程序——`elementsComplete=true` 而 `unfixableNotes` 含「必要要素：」前缀的自相矛盾尾块判不一致（v0.3 的对账不看 notes 前缀，会被当通过放行并写成非阻断备注），走定向重问（文案写明两种改法：确属补不了的必要要素 → elementsComplete 改 false、首行相应改写；不属于必要要素 → 去掉前缀），仍不一致停止；矛盾样例与 #121/#120 真实无前缀 notes 对照入自测。P2×6 全修：①S0 核对判不一致 → 打回重整一次（同一整理员带核对意见重整、标题「S0·重整」，程序写明取代上一条摘要评论含其 id）＋全新核对员复核（「S0·复核」）；复核仍不一致 → 指针进 S1＋复核评论末尾程序备注；裁决行模板措辞改为与路由一致（不再写程序并不执行的「P0 挡下游」）；②拆分路径拆两条评论（方案全文挂【方案编制】含 verdict 尾块，简短【情况说明】口径对齐 enterBlocked、重跑说明如实），重跑时注入已有方案评论指针与拍板记录优先级（不再写「首次编制」），方案正文首行重复标签由程序剥掉；③S5 修订评论标签改【方案编制】（reviewAsk 双匹配保留一个版本期）；④发布前剥正文末尾 subagent 自写的 AI-Agent 署名行（权威 footer 唯一，正文中间提及不碰）；⑤行数标尺只记日志不评价（删偏离判断、评论备注与 softRange），理由写入本文；⑥文档同步（本节状态滚动化、selftest 期望以 `failed === 0` 为准、PR #6 描述补验证状态）。另：续跑回填加「早先轮次结论按现行口径自行判断」提示（N7①）。不修、记 PR「未做与后续」：N4（task 14 节模板可选化，等维护者定）、N5（核对 token 构成未查）、评论发布单 argv（`gh api -F body=@file` 可行但换命令牵动瞬时错误分类）、N6（外部停止中间态非脚本缺陷）。 | 按第 1 轮独立检查（第 3 次尝试）修订：S1 三字段互斥只落了一半（矛盾尾块被当通过放行，P1-1）；S0 无重整回路、有误摘要滞留 issue（P2-1）；拆分路径整份方案挂【情况说明】且 verdict 不落 issue、拍板后重跑全量重编（P2-2）；S5 修订标签语义错位（P2-3）；双 AI-Agent footer（P2-4）；行数标尺连续失真（P2-5）；文档过时（P2-6） | PR：code-factory「fix(workflow): issue-to-ready v0.4」（堆叠于 PR #6，base=`feat/issue-to-ready-workflow-v0.3`）。检查：[第 1 轮独立检查（第 3 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20280720)（依据，P1×1/P2×6 不通过）；[第 1 轮实施记录（第 3 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20280377)（事实） |
| v0.5 | 2026-12-10 | P0×1、P1×3、P2×8 全修（12 条）。**P0-1 复现红线不覆盖服务进程写库**（已实际发生：复现员起 dev 服务经检出 `.env` 数据键写动部署库 412 行）：新参数 `allowDataRoots`（默认空，启动确认窗口可见）——S2 前程序只读解析检出 `.env`，值为「检出之外已存在目录」的键列为外部数据根，**默认拒绝**（未授权 → 程序建临时沙箱、ask 要求全部数据键覆盖到沙箱再起服、`reproduced=true` 必须附阳性对照——空沙箱「返回空」与 bug 现象相同不得当复现成功，给不出对照如实报 false）、**显式授权**（列入参数才可按原值连用，如实落点）；报告必须带「数据根落点表」（每键：原值→实际），程序逐行解析校验——缺表/沙箱违规/缺阳性对照定向重问一次仍不过即不接受复现结论（不能只靠提示词）；连到未授权数据根按数据安全事件停止；S2 前后对全部外部根做有界改动核查（时间戳＋`find -newer`，2 分钟超时/根），改动清单写进复现评论，未授权根有改动即事故。**P1-1 gate ✅ 引用校验与 ask 口径不一致**（复合引用必然校验失败，#120 两败停机 6→16 行）：ask 收紧为「一个括号一个引用（正文章节名原文或评论完整链接）」、✅ 只允许出现在清单行；`checkGateRefs` 放宽为拆段匹配（按「；」拆段、段内「……」章节名或评论数字 id 兜底命中）、括号允许一层嵌套；重问写明比对规则并列两类违规行、要求不回显格式说明；清单外 ✅ 由 `ticksOutsideChecklist` 程序点名（留底被点名的 6 行里就有一行清单外「属实」记号）。**P1-2 gate 校验失败丢正文、停止说明不指明原因**：`acceptGate` 失败改返回 `{kind:"unvalidated", body, json, reasons}`，调用点先把正文以「程序校验未过，结论仅供参考」为题发布（**不带尾块**——未过校验的 verdict 不得在后续运行被当成有效裁决解析，选不带尾块而非解析跳过：确定性隔离不依赖每处解析器都记得跳过）再停止；停止说明写明实际没过的哪道；「pass 的 ✅ 引用」措辞去掉「pass 的」。**P1-3 挡施工拍板无程序化放行条件**：`planAsk`/`reviseAsk` 尾块加 `pendingDecision`；S4→S6 与 gate pass 前程序查「pendingDecision≠false 且无【拍板记录】首行评论」→ blocked 等拍板（回退点/解除方式对齐协作规范 §15 与 §4.1 S11；字段缺失时从最新【方案编制】评论 §14 文本程序判定，判定不了保守按有待拍板，不得默认放行）；gateAsk 清单补第 4 查项。P2：①gate backTo 目标加 `blocked`（缺拍板直达等拍板，不再空转一轮 S4+S6；明文保持 §8 三选一措辞）；②评审正文第一行直接写裁决行（ask 层，不在发布点剥行——第二行带裁决摘要）；③版本号/评审轮次按既有评论续号（`maxPatternNumber`）；④只能回问提报人的缺口直接进 `unfixableNotes`（不进 missing 空转修订循环）；⑤入口查检出落后远端 main；⑥续跑 round 1 也按复审口径（`reviewAsk` 加 `resumed`）；⑦S1 裁决行措辞与路由一致（可补→打回修订，补不了→blocked）；⑧S3/S5 发布点捕获评论链接注入 S4 评审对象（免全量扫评论）。自测扩至 12 组 140 断言（#120 留底真句样例）；对留底两份 gate 回答做离线复刻验证（旧规则 6/16 行不过、新规则各剩 1 行且剩余项正是重问点名可修的形态）。 | 按第 1 轮独立检查（第 4 次尝试）修订：复现起服写动部署库（P0-1，数据安全）；gate 引用校验口径缺陷致 S6 逢跑必停（P1-1）；gate 失败丢检查员正文且停止说明误导（P1-2）；ready 放行条件不完整、依赖 gate 检查员越权（P1-3）；P2×8 为成本与口径项（见 PR 逐条回应表） | PR：code-factory「fix(workflow): issue-to-ready v0.5」（堆叠于 [PR #7](https://github.com/wujiren/code-factory/pull/7)，base=`feat/issue-to-ready-workflow-v0.4`）。检查：[第 1 轮独立检查（第 4 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20292908)（依据，P0×1/P1×3/P2×8 不通过）；[第 1 轮实施记录（第 4 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20292454)（事实） |
| v0.5 复核补丁 | 2026-12-10 | 调度方复核 P0-1 数据根守卫发现 4 处缺口，同分支追加提交修掉（不重做 v0.5 设计）。**缺口 1 沙箱从不清理**：S2 主体包进 try/finally 单点收尾——每条退出路径（正常结束、stopWithNotice、securityStop、复现后继续往下走）都先经 finally 清理复现沙箱与一次性克隆；删除经 `safeSandboxRmArg` 校验（只删系统临时目录下带 `i2r-sandbox-` 前缀的一级路径；`rm -rf` 不带尾斜杠——路径本身是符号链接时只删链接不进目标，沙箱内链接也不跟随），失败只记日志。**缺口 2 沙箱无体积上限、不禁链接充当可写库**：ask 块与 `REPRO_SYSTEM` 红线写明沙箱里只能放拷贝（禁 `cp -al`/硬链接、禁指向真实数据根的符号链接充当库或数据目录）、总体积上限 `SANDBOX_MAX_BYTES`＝1 GiB；数据搬不进沙箱就如实报 `reproduced=false` 并写明缺什么数据。**缺口 3 `.env` 解析漏判不出声、不看符号链接**：`parseEnvEntries` 支持 `export ` 前缀与行内注释（`stripInlineComment`）；值含路径分隔符即按「绝对或相对检出目录」解析并经 `runNodePathStats` 批量求 realpath——落在检出 realpath 之外的一律算外部数据根（不管当前是否存在；经检出内符号链接指到检出外的也算），不存在的根进落点表、改动核查按「未能核查」写；落点表仍按 env 键名对账、原值写 `.env` 原值（`DataRoot` 加 `raw`/`exists`）；`runNodeReadTextFile` 改 JSON 输出，`parseEnvReadResult` 区分文件不存在（浅克隆正常，不设防）与其他读错（**拒绝起服复现**，发情况说明停止）。**缺口 4 改动核查只做一次**：运行终态补一次核查（`finalDataRootAudit` 挂进 `stopWithNotice`/`enterBlocked`/到达 ready 的返回点）——复现员忘停服务的后续写入也查得到；未授权根有改动在最终情况说明/结论里醒目列文件清单（程序不回滚），授权根改动如实附上。自测扩至 13 组 177 断言（新增 37 条全为复核补丁样例），生成的 snippet 过 tsc；整脚本对照 workflow 契约 facade 的严格 tsc 零错误 | 调度方复核（PR #8 评论 7591042015）：沙箱残留系统临时目录、无体积上限且可用链接穿透写真实数据根、`.env` 漏判（export/行内注释/读错当无文件）且符号链接穿透判定、改动核查在忘停服务时查不到后续写入 | PR：code-factory [Draft PR #8](https://github.com/wujiren/code-factory/pull/8)（同一分支追加提交，base 不变）。检查：调度方复核评论（依据）；自测为纯函数断言实跑与本地 tsc，workflow 编译器编译随下次启动进行 |
| v0.5 调度方热修（标签迁移） | 2026-12-11 | **标签迁移非原子事故**（2026-12-10 晚，essay-product #148/#130 一度没有任何 status 标签，调度方已用 REST 手动修复；范围仅限标签迁移，不动数据根守卫 / gate 校验 / 拍板闭合）。**改法①：迁移改「先加、确认、再摘、终检」全走 REST**——① `POST repos/<repo>/issues/<n>/labels`（幂等）→ ② 读回确认新标签在 → ③ 仅当旧状态非空、≠目标且确认通过才 `DELETE repos/<repo>/issues/<n>/labels/<URL 编码旧名>`（404 按已摘掉）→ ④ 读回终检恰好一个 `status:*` 且为目标；每步经 withRetry，任何一步最终失败**不回滚**，返回结构化结果（失败步 / stderr 尾部 500 字符 / 读回的真实标签）——失败最坏是新旧标签并存，不会再出现「一个都没有」；路径与参数构造、决策与终检全是纯函数（进自测名单）。根因：`gh issue edit` 在 gh 2.106 服务端把加/摘标签作为两个**并发** GraphQL mutation（`pkg/cmd/pr/shared/editable.go` 的 `UpdateIssue`），当晚加标签侧撞 GitHub 服务端错误、摘标签侧已成功。**改法②：`TRANSIENT_MARKERS` 补「something went wrong」**（GitHub 通用服务端错误措辞，今晚真实 stderr 进入重试而非直接停；4xx 参数错误 422 / 404 不放宽，成功命令退出码 0 的旧口径不动——读 issue / 写正文等共用路径行为不变）。**改法③：迁移失败的停止说明统一走 `stopOnMoveFailure`**（原先十来处各写一句）——写明失败在哪一步、stderr 尾部、读回的真实标签；「当前停在」只取读回结果，读不回就写「读不到真实标签」（事故③：原取脚本自己的认知）；`enterBlocked` 与 S3 拆分通报改先迁移后发说明、按读回结果措辞，不再先斩后奏声称「已置为 blocked」。**改法④：入口对 ≥2 个 `status:*` 标签整批列出并停**（迁移中断的中间态，不取碰巧排第一的）；「ready 直接结束」的短路只在恰好一个 status 标签且为 ready 时生效；「缺少 status:* 标签」的处理不变。自测扩至 14 组 202 断言（新增 25 条：今晚真实 stderr 判瞬时、422 / 404 仍非瞬时、REST 路径与冒号编码、「加成功才摘」、404 豁免、终检四形态、多 status 判定、真实状态表述），生成的 snippet 过本地 tsc；断言本地 node 空跑 `failed === 0`；整脚本对照 workflow 契约 facade 的严格 tsc 零错误。REST 读回命令形态与 `%3A` 路径段编码经只读 GET 实证 | 热修指令（调度方）：迁移不是原子的——gh 并发 mutation 让「摘成功、加失败」把 issue 留在非法态；今晚 GraphQL 加标签接口报「Something went wrong while executing…」，旧瞬时表认不出、不重试；同一时刻 REST 接口正常 | PR：code-factory [Draft PR #8](https://github.com/wujiren/code-factory/pull/8)「调度方热修：标签迁移」一节（同一分支追加提交，base 不变）。检查：EvalWorkflowSnippet 实跑由主会话执行，workflow 编译器编译随下次启动进行 |
| v0.6 | 2026-12-11 | P1×2、P2×4 全修，另落 [essay-common#26](https://github.com/wujiren/essay-common/issues/26) 两条缺口（规则出处 #18#discussioncomment-20294033）。**P1-1 拍板闭合升级三道**：①时序守卫（程序面，零语义解析）——最新【拍板记录】晚于最新【方案审核】（或评审不存在）不放行回 S4（S4 0/0 放行点与 gate pass 放行点都查；gate 面命中按 §8「补环节」程序化形态打回 proposal-review 并发【情况说明】留痕；**按协调方口径取「晚于最近一次评审」而非检查员原文的「晚于方案」**——纯选项式拍板、方案不用改的情形按「晚于方案」判会卡死在回 S4 的循环里）；②评审对照义务（ask 面）——`reviewAsk` 加拍板对照项（对照全部【拍板记录】逐条核一致性，冲突按 §5 属方案侧 P0；初审复审都要求——比检查员原文「复审要求加一条」更宽，理由：拍板可先于任何一轮评审在场，只约束复审会漏初审面），明文「拍板对照：」行＋尾块 `decisionsChecked`；③程序校验三方自洽（无拍板记录↔true、一致↔true、冲突↔false 且必须进 P0 计数），定向重问一次，仍不过正文留痕发布（不带尾块）并停止。直达 S6 条件＝0/0＋守卫通过＋`decisionsChecked=true`；「挡施工条目无拍板 → blocked」不变；拍板相关 blocked 的解除说明统一改「改回 `status:proposal-review` 重跑」。**P1-2 S2 复现失败退回丢队列**：`unshift("S1")` 改 `unshift("S1","S2")`（补全后重跑复现，走 clarifying→reproducing 合法边；s2Fails 与 3 败护栏不变）；其余退回上游的队列操作逐条核对（PR 有关系表）。**#26 缺口 2 越界内容转出**：S3/S5 尾块加 `spillover` 数组（{title,type,decisionCommentId,quote,body}），程序校验评论 id 存在＋首行【拍板记录】＋quote 逐字（includesNorm）＋正文四要素＋§11 占位符，不过定向重问一次、仍不过停止不开；新增 `createSpilloverIssue`（`gh issue create` 命令名字面量；非幂等不做失败重试，失败停止并提醒人工核对）；标签先查目标仓缺则不带并写明；上限 2（`SPILLOVER_CAP`）；`gh issue list --search` 标题去重、同主题降级为【情况说明】指向既有 issue；开出后原 issue 发【情况说明】登记去向、§11 占位符回填新 issue 链接（先开 issue 拿到编号再发布方案/修订评论）；只做 §7 档二；**workflow 仍然不写【拍板记录】**。**P2-1**：`buildQueue("proposal-revising")` 改 `["S5","S6"]`（双 S4 白跑一轮评审，#130 约 840 万 token）；**P2-2**：重编注入放宽为「issue 上存在方案评论即注入」（`splitRerunRef` 更名 `planRerunRef`，非拆分不再从零重写）；**P2-3**：`stopOnMoveFailure` 按读回标签三形态补人工补救命令模板，`transition`/`blocked`/`ready` report 事件带读回标签；**P2-4**：评审复现纪律改分级——P0/P1 候选必核、其余抽查至多 5 处（数值写进两个评审 SYSTEM 与 `reviewAsk`；未做「注入上一轮评审链接」，见 PR 未做与后续）；**成本改法 2**：S5 修订换全新 agent（`REVISE_FRESH_AGENT` 默认开启），程序注入基线方案链接＋评审正文＋拍板记录链接，不再沿用 S3 持久上下文（原「同人记得取舍」的取舍记录在 README，下一轮拿数据对比）。自测扩至 16 组 264 断言（新增 62 条），生成的 snippet 过本地 tsc、本地 node 实跑 `failed === 0`；整脚本对照 workflow 契约 facade 的严格 tsc 零错误。**EvalWorkflowSnippet 实跑与 workflow 编译器编译待主会话执行** | 按第 1 轮独立检查（第 5 次尝试）修订（P0×0、P1×2、P2×4 未达标），并落实维护者 2026-12-10 定的「拍板带出越界内容由 workflow 转出」规则与 #26 的两条缺口 | PR：code-factory Draft「fix(workflow): issue-to-ready v0.6」（堆叠于 [PR #8](https://github.com/wujiren/code-factory/pull/8)，base=`feat/issue-to-ready-workflow-v0.5`）。检查：[第 1 轮独立检查（第 5 次尝试）](https://github.com/wujiren/essay-common/discussions/18#discussioncomment-20298136)（依据，P1×2/P2×4）；[脚本缺陷简表](https://github.com/wujiren/code-factory/pull/8#issuecomment-7597366478)；[essay-common#26](https://github.com/wujiren/essay-common/issues/26)（缺口与验收） |
| v0.6 增量（模型分配：编制切 MiMo、GLM-5.4 走 Start Plan） | 2026-12-12 | 两个启动参数。`planModel`：S3 方案编制与 S5 方案修订的模型，默认 `mimo`＝`xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled`，`glm`＝`GLM-5.4$max`。`glm54Account`：GLM-5.4 走哪个账号，默认 `start`＝Start Plan，`coding`＝Individual Coding Plan，作用于要素核对、方案评审、bug／feature 的正文编制与 `planModel=glm` 时的方案编制／修订；GLM-5.3-Flash 各环节不动。两张模型表（`MREF` / `MODELS`）按模型与账号分键，模型引用与评论署名由同一对键选出（S3、S5 两处 agent 定义与 24 处署名走 `planModel*Of`；要素核对、评审、正文编制的 4 处引用与 20 处署名走 `composeRef` / `composeModelId`）。两个参数都只认约定的取值（区分大小写），其余值入口即停、不写 issue、不回落。自测第 17 组 48 条（17 组共 312 断言；六个突变——方案编制默认翻回 glm、账号默认翻回 coding、评审档不随账号、方案编制不随账号、账号校验放行任何值、Flash 被误带动——均被拦）。改回 v0.6 原配置：`planModel=glm` 加 `glm54Account=coding` | [essay-common 讨论 44](https://github.com/wujiren/essay-common/discussions/44)「D12」（编制与评审的模型分配）：方案把 MiMo 放到编制侧——评审位的错没有下游兜底，未经验证的模型放在错了有人接的位置。先以开关形式落地（零行为变化），做过两项启动检查（编译器编译；MiMo 与 Start Plan GLM-5.4 在工作流里启动并按输出协议作答）后，维护者 2026-12-12 定下默认值。正文编制不换模型：要素核对只查齐备性，转办 task 没有方案评审（[评审意见](https://github.com/wujiren/essay-common/discussions/44#discussioncomment-20329672) P1-1）。模型不可用时没有自动回退（[讨论 49](https://github.com/wujiren/essay-common/discussions/49)），停下等人处理后换参数重启 | PR：code-factory #10。检查：讨论 44 的[评审意见](https://github.com/wujiren/essay-common/discussions/44#discussioncomment-20329672)与 [zcode 能力答复](https://github.com/wujiren/essay-common/discussions/44#discussioncomment-20314791)；验证状态与实跑记录见 PR 说明 |
