# ready-to-merged（v0.1）

把一个 `status:ready` 的 GitHub issue 从施工推进到「可合并」。设计源是 [code-factory#21](https://github.com/wujiren/code-factory/issues/21)
（essay-common 讨论 #65 方案的入库版）；意图 / 复现 / 方案 / gate 归 [`issue-to-ready`](../issue-to-ready/README.md)。
**合并由维护者执行，脚本不提供合并命令，也不发【拍板记录】。**

八个可执行单元：S8 接手 → S9 施工规划 → S10 施工 → S11 本地门禁留证 → S12 开 Draft PR 与自审 →
S13 内容审查 → S14 修订 → S15 独立验收并转 Ready。

## 设计原则

1. **程序化优先**：状态迁移、变基、推送、标签迁移、循环控制、评论渲染全部由程序执行；
   子代理只产「正文 + `<!--verdict …-->` 尾块」，程序解析后与条目清单对账，对不上不路由。
2. **写权限**：只往自己的任务分支推（改写过历史才用 `--force-with-lease`），不碰 main 与共享分支，
   不用 `--no-verify`；提交内容经程序扫描（见「护栏」）。
3. **门禁是确定性闸门**：typecheck / test / check 由 `world.run` 实跑，路由只认退出码；原始输出尾部由程序
   直接贴到 PR 上。阶段表给 S11 配的模型只读原始输出写证据说明，尾块 `gate` 与退出码对账，对不上不路由。
4. **独立性靠输入隔离**：S13 不读 S9 的清单；S15 不读 PR 评论与裁决正文，只看 issue 方案与最终代码。
5. **真相源是 PR 头**：续跑按 PR 评论里最新的 verdict 尾块定起点，HEAD 与记录不同就从 S11 重跑。

## 参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `repo` | string | 目标仓库，`owner/name` |
| `issue` | number | 目标 issue 编号。全新接手须为 `status:ready`；续跑须已是本 workflow 接手的 `status:in-progress` |
| `checkout` | string | 本机该仓库主检出的绝对路径。S8 经 `scripts/collab/task.sh new` 在它旁边建任务 worktree；主检出本身只读 |

## 怎么运行

仓内模板的模型表是空的，不能直接启动。固定三步（在 code-factory 仓库根目录）：

```bash
# 1. 在 ZCode 会话里调 ListModels，把输出原文存成文件（如 .scratch/models.txt）

# 2. 生成可启动的脚本副本（只写清单里存在的「账号 × 模型 × 档位」；生成器复用 issue-to-ready 的）：
node zcode/workflow/issue-to-ready/gen-models.mjs --inventory .scratch/models.txt \
  --script zcode/workflow/ready-to-merged/ready-to-merged.dwf.ts --out .scratch/ready-to-merged.gen.dwf.ts

# 3. 在 ZCode 主会话里以副本的 path 启动（参数按元数据块校验）：
#    CreateWorkflow { path: ".scratch/ready-to-merged.gen.dwf.ts", args: { repo, issue, checkout } }
```

## 阶段与模型

模型三档按启动时的清单自动归属（#21「模型分工与降级表」，维护者 2026-12-14 定：三种情况都按表实施）：

| 阶段 | 正常 | Flash 不可用 | MiMo 不可用 |
| --- | --- | --- | --- |
| S8 | 程序 | 程序 | 程序 |
| S9 施工规划 | MiMo | MiMo | GLM-5.4`$high` |
| S10 施工 | GLM-5.3-Flash`$high` | MiMo | GLM-5.3-Flash`$high` |
| S11 门禁证据 | GLM-5.3-Flash`$high` | MiMo | GLM-5.3-Flash`$high` |
| S12 开 Draft + 自审 | MiMo | MiMo | GLM-5.4`$high` |
| S13 内容审查 | MiMo | GLM-5.4`$high` | GLM-5.4`$high` |
| S14 修订 | GLM-5.3-Flash`$high` | MiMo | GLM-5.3-Flash`$high` |
| S15 独立验收 | GLM-5.4`$max` | GLM-5.4`$max` | GLM-5.4`$max` |

两个以上同时不可用（只剩一个模型）或缺 S15 的 GLM-5.4 → S8 之前发 blocked 评论停住，不硬跑。
Flash 不可用档的施工者是 MiMo，所以 S13 改 GLM-5.4（施工者 ≠ 审查者）；MiMo 不可用档的 S13 与 S15 同为
GLM-5.4，独立性靠 S15 的输入白名单。下表的「模型」列写正常档。

| 阶段 | 做什么 | 谁做 | 模型（正常档） | 留痕 |
| --- | --- | --- | --- | --- |
| S8 | 读 issue、定起点、建或定位任务 worktree、与 PR 头同步 | 程序 | 无 | issue 的接手评论、`status:in-progress` |
| S9 | 出施工规划（范围、验收标准、范围外、是否做不完） | 施工规划者 | MiMo | issue 评论【执行处置】S9 施工规划（含 `plan` 标记块） |
| S10 | 按规划施工并提交 | 施工者 | GLM-5.3-Flash`$high` | 任务分支上的提交 |
| S11 | 变基到 main → 红线扫描 → 跑门禁 → 写证据说明 → 推送 → 贴证据 | 程序 + 门禁证据员 | GLM-5.3-Flash`$high` | PR 评论【执行处置】S11 本地门禁证据 |
| S12 | 写 PR 标题 / 正文 / 自审，开 Draft PR | PR 文书 | MiMo | Draft PR、PR 评论【执行处置】施工自审 |
| S13 | 审查改动内容，逐条给 P0 / P1 / P2 | 内容审查员（同一运行内同一人） | MiMo | PR 评论【方案审核】PR 侧第 N 轮评审 |
| S14 | 按审查意见或门禁 / CI 失败修订 | 修订者 | GLM-5.3-Flash`$high` | PR 评论【执行处置】S14 修订说明 |
| S15 | 对照 issue 验收标准独立验收；通过则 PR 转 Ready，issue 停在 `status:in-progress` | 独立验收人 | GLM-5.4`$max`（不可替代） | PR 评论【方案审核】独立验收 |

调度循环最多 60 步。修订轮次上限 3 轮（#21 配套规则 2），在统一下发点把关：出环前（S13 裁决零 P0 + P1 全闭
之前）已修订满 3 轮仍要再修 → `status:blocked` 停。**修订不升级模型**（维护者 2026-12-14 定）：施工与修订
始终用本档的 S10 模型。出环后重新计数；S15 退回施工不经 S14，不计入这 3 轮。

issue 全程停在 `status:in-progress`（AGENTS.md：issue 侧不设 `status:review` / `status:approved`，PR 状态用
GitHub 原生）。workflow 只在护栏触发时把 issue 打成 `status:blocked`；任务 PR 合并后重跑一次，清掉残留的旧状态标签。

## verdict 协议

每个判断节点的回答是「正文 + 成对标记 + 隐藏清单（findings）+ verdict 尾块」。程序逐项校验：

- 尾块缺字段或类型不对 → 定向重问一次，仍不过 → 停（没有「换模型提取」这一层，见取舍 3）。
- 条目清单：id 不重复、`level` 只能是 P0 / P1 / P2、`scope` 只能是 in / out、P0 / P1 必须带修法。
- 尾块计数与清单逐条计数相等；首行裁决与尾块一致（「零 P0」「P1 ×N」「P1 全闭」三种写法）。
- 独立验收的 `mergeable` 必须等于「验收标准全满足且范围内无未豁免的 P0 / P1」。
- 门禁证据员的 `gate`（PASS / FAIL）必须等于程序按退出码得出的结论；不一致时重问一次，仍不一致 → 停。
- 禁止升格回锅：本轮定 P2 的条目，下轮不得原 id（或同标题）改标 P0 / P1 重提；带新事实的升格用新 id，`of` 填旧 id。

## 护栏（全部程序判定）

| 护栏 | 处置 |
| --- | --- |
| 提交内容红线：`.env` 及同类环境文件（`.example` / `.sample` / `.template` 模板除外）、密钥、数据文件、`data/` 根目录 | 打回修订，从历史里去掉 |
| 单个文件超过 5 MB | 打回修订 |
| 契约锁清单里登记的文件、改动行里出现 `/v1/` 路径字面量 | 停点交人（维护者确认后续跑，脚本内没有这个入口） |
| 提交标题不是 Conventional Commits；提交缺署名 trailer `AI-Agent:`（协作规范 §11）；bug 没有先红后绿（新增过 `it.fails(` 且已翻回） | 打回修订 |
| 推送只到任务分支；改写过历史才 `--force-with-lease`；不用 `--no-verify` | 写法固定，无开关 |
| 本地 pre-push 钩子拒推：质量门未过（typecheck / 测试 / 依赖未装 / essay-bulk 的 embed-kit A 层门禁，三仓钩子措辞都认）→ 回修订；其他原因 → 停并报告 | 程序分流 |
| 子代理越权写：施工 / 修订前后对比远端任务分支与主检出状态 | 事后核对，发现即停 |
| 瞬时网络错误：先看退出码、只看 stderr；幂等命令退避重试最多 3 次 | 程序重试 |
| 发评论非幂等：重试前按评论末尾的隐藏内容指纹查重 | 防重复发 |
| 标签迁移：REST 加目标标签成功后才摘旧标签，读回后终检「恰好一个 `status:*` 且为目标」 | 不满足即如实报告 |

## 停点（交人）

停点都在 issue 或 PR 上留【情况说明】，并写明「本次运行做了什么、没做什么」：

- 入口：参数不合法；issue 不是 open、没有可施工的 `type:*`、`status:*` 不是恰好一个、状态还没到 ready；
  正文带 `Closes #N` 的开放 PR 多于一个；任务 PR 已关闭未合并。
- 模型：Flash 与 MiMo 同时不可用，或缺 S15 的 GLM-5.4`$max` → `status:blocked`。
- S8：issue 是 `in-progress` 但不是本 workflow 接手的；主检出不可用；本地 worktree 与 PR 头分叉。
- 取不到合格输出：规划 / 门禁证据 / 自审 / 评审 / 验收的回答重问一次仍通不过程序校验。
- CI：读不到 Actions run；没有有效结论且找不到本地替代证据。
- 契约红线命中；出环前修订满 3 轮仍不出环（`status:blocked`）。

## 出口契约

脚本返回 `{ conclusion, issue, repo, pr, stopped, reason, verified, notCovered }`。四种收场：

| 出口 | 含义 | issue 标签 |
| --- | --- | --- |
| 已到可合并态 | PR 已转 Ready、验收标准全满足、范围内无未豁免 P0 / P1、P2 已转出 | 保持 `status:in-progress`（不设 `status:review`） |
| 停在停点 | 需要维护者处理；`reason` 写明卡在哪 | 保持 `status:in-progress` |
| blocked | 模型不满足、规划判定做不完、出环前修订满 3 轮仍不出环 | `status:blocked` |
| 入口校验不通过 | 未做任何写入 | 不变 |

任务 PR 已合并时只做收尾：清掉残留的旧状态标签后返回。

## 实跑前自测

见 [selftest/](./selftest/README.md)：`node zcode/workflow/ready-to-merged/selftest/run.mjs`，
对 154 个纯声明跑断言（当前 351 个断言；node ≥ 22.6，22.18 之前的版本自动带类型剥离标记）。

## 实现取舍与已知缺口

以下是 #21 没写明或与本实现不同的地方：

1. **S11 的模型只写证据说明，不跑门禁。** 阶段表给 S11 配了模型（三档表：Flash / MiMo / Flash），
   实现里变基 / 门禁 / 推送 / 贴原始输出由程序做（设计原则「程序化优先」），模型读原始输出写证据说明，
   尾块 `gate` 与程序的退出码对账。这样 Flash 不可用档「门禁证据贴原始输出」的约束（降级表 §三）由程序保证，
   不依赖模型自觉。
2. **门禁顺序是「变基 → 红线扫描 → 门禁 → 推送」**，门禁不过的提交不进远端；门禁统一带
   `NODE_OPTIONS=--max-old-space-size=4096`（本机 8 GB，eslint 冷跑会 OOM）。
3. **verdict 缺尾块的处置是「解析 → 重问一次 → 停」**，没有 issue-to-ready 的第 3 层「换模型提取」
   （那一层在 MiMo 上不稳，见 code-factory#20）。
4. **尾块字段比阶段表多**：S9 多 `blocked`，S10 / S14 多 `done / commits / redLine / fixed / unfixed`。
   路由仍只认计数与枚举。
5. **修订不升级模型**（维护者 2026-12-14 定）：#21 配套规则 2 写的是「超过 3 轮升级到 MiMo」，本实现只取
   其中「修订轮次上限 3 轮」——出环前满 3 轮仍不出环即 `status:blocked`（AGENTS.md 禁止清单：同一问题尝试
   超过 3 次仍失败 → 停），施工与修订始终用本档模型。出环后重新计数；S15 退回不计入（#21 两处写法相反，
   按「以 S15 定稿为准」）。
6. **P2 转出由程序开 issue**，「改法 / 验收」取自 S13 条目的 `fix / acceptance`；三字段齐备的打
   `status:ready`，否则打 `status:new`。每轮最多转 2 个，超出的只记录。
7. **范围外发现的讨论开在 essay-common**，每次运行最多 2 条，其余列在验收评论里请人工转开。
8. **「转 Ready 前重读本 issue 全部评论」**实现为重读正文 / 方案栏 / 拍板记录并喂给独立验收；
   别人新增的评论只列出不拦。协作规范 §7.1 的「点名接手者 + 接手者确认」在运行中无法完成。
9. **CI 进行中**最多等 30 分钟；仍没结论就先做独立验收，转 Ready 前再等一轮，还没有结论就停在转 Ready 之前。
10. **CI 替代证据的补跑**只补 `test:coverage` 与 `knip`。essay_to_video 的 CI 另有 `test:integration`
    不在 `pnpm check` 内，未补；另两仓的 CI 步骤没有逐项核对。CI 不可用（`NOT_RUN`，或 PR 为 FAIL 且 main
    基线同为 FAIL）时以本地 `pnpm check` 结果替代——这是 #65 / #21 的方案内容，**只在 workflow 内实施，不写入
    协作规范**（维护者 2026-12-14 定）。
11. **契约红线命中后是停点交人**，没有「维护者确认后续跑」的入口。改动落在 engine-service 目录
    但没改 `/v1/` 的只提示不拦。
12. **bug 先红后绿的识别是启发式**：只看 `*.test.*` / `*.spec.*` / `tests` 路径下补丁里 `it.fails(` 的增删，
    测试不放在这些路径的仓库会误报。
13. **子代理越权写只能事后核对**，无法在工具层拦截。
14. **提交署名按协作规范 §11 程序校验**：分支上每个提交都要有 `AI-Agent:` 行，缺了打回施工 / 修订
    （#21 没写；三个仓的 commit-msg 钩子只查标题，署名是区分「谁做的」的唯一手段）。
15. **范围外讨论的落点与上限**：#21 只写「开新 discuss」，没写开在哪、开几条。实现取 essay-common 的
    「构想」分类、每次运行最多 2 条（见第 7 条），属实现选择，可随拍板调整。

## 当前状态与版本记录

**v0.1：脚本与自测已入库，尚未经工作流编译器编译，也未实跑。** 首次启动请按「怎么运行」生成副本，
用一个小而完整的 `status:ready` issue 试跑，把暴露的问题补进 selftest 与下表。

| 版本 | 改了什么 | 为什么 | 对应 PR | 检查评论 |
| --- | --- | --- | --- | --- |
| v0.1 | 新增 S8–S15 全流程脚本、自测（`gen.mjs` / `cases.ts` / `run.mjs`） | 把 #21 的方案入库 | [#22](https://github.com/wujiren/code-factory/pull/22) | 未实跑 |
