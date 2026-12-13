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
3. **门禁是确定性闸门**：typecheck / test / check 由 `world.run` 实跑，证据是原始输出的尾部，不经模型转述。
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

模型三档按启动时的清单自动归属（#21「模型分工与降级表」）。下表的「模型」列写正常档；
Flash 不可用时施工与修订改 MiMo、内容审查改 GLM-5.4`$high`；MiMo 不可用时规划 / 自审 / 审查改 GLM-5.4`$high`。

| 阶段 | 做什么 | 谁做 | 模型（正常档） | 留痕 |
| --- | --- | --- | --- | --- |
| S8 | 读 issue、定起点、建或定位任务 worktree、与 PR 头同步 | 程序 | 无 | issue 的接手评论、`status:in-progress` |
| S9 | 出施工规划（范围、验收标准、范围外、是否做不完） | 施工规划者 | MiMo | issue 评论里的 `plan` 标记块 |
| S10 | 按规划施工并提交 | 施工者 | GLM-5.3-Flash`$high` | 任务分支上的提交 |
| S11 | 变基到 main → 红线扫描 → 跑门禁 → 推送 → 贴证据 | 程序 | 无 | PR 评论【执行处置】S11 本地门禁证据 |
| S12 | 写 PR 标题 / 正文 / 自审，开 Draft PR | PR 文书 | MiMo | Draft PR |
| S13 | 审查改动内容，逐条给 P0 / P1 / P2 | 内容审查员（同一运行内同一人） | MiMo | PR 评论里的裁决与隐藏清单 |
| S14 | 按审查意见或门禁 / CI 失败修订 | 修订者 | 与 S10 同一档 | PR 评论【执行处置】S14 |
| S15 | 对照 issue 验收标准独立验收；通过则转 Ready、打 `status:review` | 独立验收人 | GLM-5.4`$max`（不可替代） | PR 评论【执行处置】S15 |

调度循环最多 60 步。修订轮次在统一下发点把关：当前施工模型档修订满 3 轮仍要再修 → 升到修订升级链的下一档
（GLM-5.3-Flash → MiMo → GLM-5.4`$high`），到顶仍不出环 → `status:blocked` 停。S15 退回施工不计入这 3 轮。

## verdict 协议

每个判断节点的回答是「正文 + 成对标记 + 隐藏清单（findings）+ verdict 尾块」。程序逐项校验：

- 尾块缺字段或类型不对 → 定向重问一次，仍不过 → 停（没有「换模型提取」这一层，见取舍 3）。
- 条目清单：id 不重复、`level` 只能是 P0 / P1 / P2、`scope` 只能是 in / out、P0 / P1 必须带修法。
- 尾块计数与清单逐条计数相等；首行裁决与尾块一致（「零 P0」「P1 ×N」「P1 全闭」三种写法）。
- 独立验收的 `mergeable` 必须等于「验收标准全满足且范围内无未豁免的 P0 / P1」。
- 禁止升格回锅：本轮定 P2 的条目，下轮不得原 id（或同标题）改标 P0 / P1 重提；带新事实的升格用新 id，`of` 填旧 id。

## 护栏（全部程序判定）

| 护栏 | 处置 |
| --- | --- |
| 提交内容红线：`.env` 及同类环境文件（`.example` / `.sample` / `.template` 模板除外）、密钥、数据文件、`data/` 根目录 | 打回修订，从历史里去掉 |
| 单个文件超过 5 MB | 打回修订 |
| 契约锁清单里登记的文件、改动行里出现 `/v1/` 路径字面量 | 停点交人（维护者确认后续跑，脚本内没有这个入口） |
| 提交标题不是 Conventional Commits；bug 没有先红后绿（新增过 `it.fails(` 且已翻回） | 打回修订 |
| 推送只到任务分支；改写过历史才 `--force-with-lease`；不用 `--no-verify` | 写法固定，无开关 |
| 本地 pre-push 钩子拒推：质量门未过 → 回修订；其他原因 → 停并报告 | 程序分流 |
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
- 取不到合格输出：规划 / 自审 / 评审 / 验收的回答重问一次仍通不过程序校验。
- CI：读不到 Actions run；没有有效结论且找不到本地替代证据。
- 契约红线命中；修订到升级链顶档仍不出环（`status:blocked`）。

## 出口契约

脚本返回 `{ conclusion, issue, repo, pr, stopped, reason, verified, notCovered }`。四种收场：

| 出口 | 含义 | issue 标签 |
| --- | --- | --- |
| 已到可合并态 | PR 已转 Ready、验收标准全满足、范围内无未豁免 P0 / P1、P2 已转出 | `status:review` |
| 停在停点 | 需要维护者处理；`reason` 写明卡在哪 | 保持 `status:in-progress` |
| blocked | 模型不满足、规划判定做不完、修订到顶仍不出环 | `status:blocked` |
| 入口校验不通过 | 未做任何写入 | 不变 |

任务 PR 已合并时只做收尾：清掉残留的旧状态标签后返回。

## 实跑前自测

见 [selftest/](./selftest/README.md)：`node zcode/workflow/ready-to-merged/selftest/run.mjs`，
对 146 个纯声明跑断言（当前 336 个断言）。

## 实现取舍与已知缺口

以下是 #21 没写明或与本实现不同的地方：

1. **S11 没有模型调用。** 阶段表给 S11 配了 Flash；实现里变基 / 门禁 / 推送 / 贴证据全由程序做，
   依据是设计原则 1。要严格按表保留一次模型调用，改动很小。
2. **门禁顺序是「变基 → 红线扫描 → 门禁 → 推送」**，门禁不过的提交不进远端；门禁统一带
   `NODE_OPTIONS=--max-old-space-size=4096`（本机 8 GB，eslint 冷跑会 OOM）。
3. **verdict 缺尾块的处置是「解析 → 重问一次 → 停」**，没有 issue-to-ready 的第 3 层「换模型提取」
   （那一层在 MiMo 上不稳，见 code-factory#20）。
4. **尾块字段比阶段表多**：S9 多 `blocked`，S10 / S14 多 `done / commits / redLine / fixed / unfixed`。
   路由仍只认计数与枚举。
5. **修订升级链多一级**：#21 只写了 Flash → MiMo；实现里 MiMo 再 3 轮不出环升到 GLM-5.4`$high`，
   到顶才 blocked。S15 退回不计上限（#21 两处写法相反，按「以 S15 定稿为准」）。
6. **P2 转出由程序开 issue**，「改法 / 验收」取自 S13 条目的 `fix / acceptance`；三字段齐备的打
   `status:ready`，否则打 `status:new`。每轮最多转 2 个，超出的只记录。
7. **范围外发现的讨论开在 essay-common**，每次运行最多 2 条，其余列在验收评论里请人工转开。
8. **「转 Ready 前重读本 issue 全部评论」**实现为重读正文 / 方案栏 / 拍板记录并喂给独立验收；
   别人新增的评论只列出不拦。协作规范 §7.1 的「点名接手者 + 接手者确认」在运行中无法完成。
9. **CI 进行中**最多等 30 分钟；仍没结论就先做独立验收，转 Ready 前再等一轮，还没有结论就停在转 Ready 之前。
10. **CI 替代证据的补跑**只补 `test:coverage` 与 `knip`。essay_to_video 的 CI 另有 `test:integration`
    不在 `pnpm check` 内，未补；另两仓的 CI 步骤没有逐项核对。
11. **契约红线命中后是停点交人**，没有「维护者确认后续跑」的入口。改动落在 engine-service 目录
    但没改 `/v1/` 的只提示不拦。
12. **bug 先红后绿的识别是启发式**：只看 `*.test.*` / `*.spec.*` / `tests` 路径下补丁里 `it.fails(` 的增删，
    测试不放在这些路径的仓库会误报。
13. **子代理越权写只能事后核对**，无法在工具层拦截。

## 当前状态与版本记录

**v0.1：脚本与自测已入库，尚未经工作流编译器编译，也未实跑。** 首次启动请按「怎么运行」生成副本，
用一个小而完整的 `status:ready` issue 试跑，把暴露的问题补进 selftest 与下表。

| 版本 | 改了什么 | 为什么 | 对应 PR | 检查评论 |
| --- | --- | --- | --- | --- |
| v0.1 | 新增 S8–S15 全流程脚本、自测（`gen.mjs` / `cases.ts` / `run.mjs`） | 把 #21 的方案入库 | [#22](https://github.com/wujiren/code-factory/pull/22) | 未实跑 |
