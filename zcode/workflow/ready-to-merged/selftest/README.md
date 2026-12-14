# ready-to-merged 实跑前自测（selftest）

工作流脚本要经 ZCode 的工作流编译器才能启动（编译器只注册在用户以 `/workflow` 发起的主会话里），
所以纯函数的逻辑在本地先跑一遍：`gen.mjs` 从 [`../ready-to-merged.dwf.ts`](../ready-to-merged.dwf.ts)
按名单抽取纯声明，与 [`cases.ts`](./cases.ts) 拼成一个 snippet，再用 node 直接执行断言。
机制照搬 [`../../issue-to-ready/selftest`](../../issue-to-ready/selftest/README.md)。

## 怎么跑

在 code-factory 仓库根目录：

```bash
# 1. 断言本地实跑（内部先跑 gen.mjs 生成 .scratch/r2m-selftest.*，再用 node ≥ 22.6 执行；
#    22.18 之前的 node 自动带 --experimental-strip-types；期望 0 败）：
node zcode/workflow/ready-to-merged/selftest/run.mjs

# 2. 片段的严格类型检查（必须零错误；tsc 用任一装了 typescript 的仓库里的 node_modules/.bin/tsc）：
<essay-product 主检出>/node_modules/.bin/tsc --noEmit --strict --target es2022 \
  --lib es2022 --skipLibCheck --noUnusedLocals --noUnusedParameters \
  .scratch/r2m-selftest.check.ts .scratch/r2m-selftest.facade.d.ts

# 3. 能用 EvalWorkflowSnippet 时（由主会话执行）：把 .scratch/r2m-selftest.snippet.ts 作为 path 参数，
#    在真实编译器与沙箱里再跑一遍，期望 failed === 0（片段没有 world.run，不弹确认窗口）。
```

`.scratch/` 已被 git 忽略，生成物不入库；`gen.mjs` / `cases.ts` / `run.mjs` 入库。

## 覆盖哪些函数

`gen.mjs` 里的 `NAMES` 名单（接口 / 常量 / 纯函数，共 166 个声明）。名单与样例的对应关系，22 组：

| 组 | 函数 | 样例要点 |
| --- | --- | --- |
| 0 | `ALL_TYPES`、`TYPE_TO_COMMIT`、`REVISE_CAP`、`SUPPLEMENT_SCRIPTS_BY_REPO`、`DEFAULT_SUPPLEMENT_SCRIPTS`、`CONDITIONAL_SUPPLEMENTS`、`CI_NOT_SUPPLEMENTED`、`supplementScriptsFor`、`ciNotSupplementedNote`、`supplementTableLines`、`FINGERPRINT_PREFIX`、`HOOK_REJECT`、`HOOK_QUALITY`、`ROUTING_STAGES` | 可施工的 issue 类型、type → 提交 type、CI 替代证据的补跑项按仓定（essay-bulk 的 embed-kit 门禁照 CI 的路径过滤；没覆盖的 CI 作业要如实列出——回归样例：独立检查 P1）、pre-push 钩子拒推行与质量门措辞的识别（三仓钩子的写法都要认：essay_to_video 的 `typecheck:all` / `test:all`、essay-bulk 的 `typecheck` / `test` 与 embed-kit A 层门禁、essay-product 的 `unit 测试`；lint、分支名、直推 main 不算质量门）、参与续跑路由的尾块阶段 |
| 1 | `isTransientFailure`、`cmdRejected` | 判定顺序：rejection 一律瞬时 → 退出码 0 一律不算 → 只看 stderr（上级 README 踩坑第 9 条）；stderr 的 EOF / HTTP 429 / 5xx / GitHub「Something went wrong」→ 瞬时；422 / 404 → 非瞬时；提交号里的 429、端口号 5222 不命中；门禁失败不算瞬时 |
| 2 | `extractTail`、`tryParseFields`、`fieldsValid`、`kindName`、`parseTailFields` | 无尾块 / 缺箭头 / 空尾块 → null；两个尾块取最后一个；字段类型逐项校验（布尔写成字符串、负整数、小数、strlist 混类型都不过） |
| 3 | `stripVerdictBlocks`、`stripTrailingAgentFooter`、`stripAgentSignatureLines`、`stripLeadingLabelLine`、`extractMarked`、`stripMarked`、`fitText`、`briefOf`、`normalize`、`firstLineOf` | 发布前清理：正文里的尾块、末尾自写署名行（含 `---` 与加粗写法）、正文中间自写的署名行（围栏里的引用与「AI-Agent: … 接手（…）」转述行保留——回归样例：实跑的自审评论开头多了一行自写署名）、首行重复标签行；成对标记的四种残缺形态；超长截断与限长 |
| 4 | `fnv1a`、`contentFingerprint` | 同内容同指纹、差一字符不同、16 位十六进制（发评论重试前查重靠它） |
| 5 | `readStringArray`、`fieldBoolOr`、`fieldIntOr`、`fieldStrOr`、`statusOf`、`typeOf`、`statusLabelsOf` | null / 非数组 / 混类型 / 缺键的兜底值；标签读取 |
| 6 | `parseJsonObjectArray`、`parseIssueView`、`parsePrList`、`parsePrView`、`parseWorkflowRuns`、`parseLabelNames`、`parseWorktreeList`、`parseDiffNames`、`parseLines`、`commentUrlOfOutput`、`prUrlOfOutput`、`issueUrlOfOutput`、`prNumberOfUrl`、`clockText`、`clockEpoch` | gh / git 输出解析：`state` 大小写归一、非法 JSON 的空返回、porcelain 的 worktree 段、`--name-status` 的制表符分隔、Actions 的 `workflow_runs`、评论 / PR / issue 链接提取、`date` 输出的时间与 epoch |
| 7 | `forbiddenPathReason`、`contractPaths` | 提交红线：`.env` 与 `.env.local` / `.env.backup` 不得入库，`.env.example` / `.sample` / `.template` 放行，`.envrc` / `env.ts` 不误伤；密钥 / 数据文件 / `data/` 根目录；契约锁清单的路径 |
| 8 | `branchProblemForIssue`、`branchTypeOf`、`branchSlugOf`、`commitSubjectProblem`、`commitTrailerProblems`、`bugRedGreenProblems`、`templateHeadings` | 任务分支名 `type/N-slug`（别人的 issue、`feature/` 前缀都不过）；Conventional Commits 标题；提交署名（每个提交要有 `AI-Agent:` 行，标题行里顺带提到不算）；**回归样例**（提交 `9a7ec23`）：`git log -p` 新提交在前，先红后绿只看 `it.fails(` 的净增减——两种顺序都合规，没翻回、只翻回一处不过 |
| 9 | `prBodyProblems`、`prDraftProblems` | PR 正文：`Closes` 只能且必须指向本任务 issue（正文里顺带的 `fixes #N` 同样计入）、模板节标题齐全、`AI-Agent:` 署名行、占位注释要删；PR 标题的 type 跟随 issue 的 type（bug → fix） |
| 10 | `findingsProblems`、`verdictLineProblems`、`verdictLineOf`、`parseFindings`、`findingsJson`、`countLevel`、`isBlocking`、`reviewProblems` | 评审对账：尾块计数与隐藏清单逐级相等、id 不重复、P0 / P1 必须带修法；首行裁决 ↔ 尾块（「零 P0」「P1 ×N」「P1 全闭」三种写法）。**回归样例**：首行写「P1 全闭」而尾块 p1=1 必须判不一致 |
| 11 | `upgradeViolations`、`findingKey` | 禁止升格回锅：原 id 或同标题把 P2 改标 P0 / P1 → 拦；带新事实的新 id（`of` 填旧 id）→ 放行。**回归样例**：`findingKey` 不得把 `of` 收进「已定 P2」名单，否则被某个 P2 的 `of` 指到的旧 P1 下一轮会被误判成升格而从必修清单里消失 |
| 12 | `judgeProblems`、`blockingOf` | 独立验收对账：`mergeable` 必须等于「验收全满足且范围内无未豁免 P0 / P1」；验收未满足必须落到条目上；范围外与豁免的条目不挡合并；范围内的 P0 / P1 必须给修法 |
| 13 | `s13ListText`、`findingsForReport`、`stageOf`、`planFromComments`、`evidenceCommentFor`、`substituteCommentFor`、`evidenceSummaryOf`、`mergeableVerdictFor` | 留痕回填：内容审查历轮 P0 / P1 去重后只给清单；规划取最新一份；门禁证据与 CI 替代证据按 HEAD 取且只认通过，同一 HEAD 上两种都在时取 S11（回归样例：实跑续跑时取了后发的替代证据，验收人拿到的门禁摘要只剩补跑的 knip）；可合并结论只取同一 HEAD 的 |
| 14 | `ciStateOf`、`failedRunIds`、`ciAction`、`ciBaselineOf` | CI 三态：未完成 → RUNNING；failure / timed_out → FAIL；全跳过或取消 → NOT_RUN；四种结论 × 基线 × 有无本地证据 → 等待 / 放行 / 找替代证据 / 回修订 |
| 15 | `resumeStart`、`fixRoundsFromTails`、`reviseCapReached`、`fixRoundsAtStartOf`、`tailsOf`、`commentsOfStage`、`handoffOwnerOf`、`undiscussedOutliers`、`transferredFromComments` | 续跑起点：按 PR 评论里最新的路由尾块定阶段；尾块记录的 HEAD 与 PR 头不同 → 从 S11 重跑；转出登记这类留痕尾块不带偏起点；修订累计（S14 修订数 + 判了退回的 S15 数，跨出环不清零）、满 3 轮还要再修即停、人工解除 blocked 后重跑每次再给一轮、入口按 S10 起点折算（回归样例：独立检查 P1，原实现「S15 退回不计上限」）；接手评论的署名提取；续跑回填：转出登记尾块的 `ids` 与 S15 尾块的 `transferred` 是已闭环的 P2，上一程开过讨论的条目不再开（否则续做收尾会重复开转办 task 与讨论） |
| 16 | `transferBody`、`discussionBody` | 转办 task 三字段（出处 / 改法 / 验收各一行且冒号后非空——issue-to-ready 按「出处：」「改法：」「验收：」识别）；没有验收口径时按改法与位置生成；讨论正文写明「只开讨论、不回退 PR」，署名带工具、模型、基线与出处（回归样例：实跑自动开的讨论只有工具名一行） |
| 17 | `encodeLabelPath`、`addLabelArgv`、`removeLabelArgv`、`issueLabelsArgv`、`finalStatusCheck`、`shouldRemoveOldLabel`、`removedLabelAbsent`、`realStatusLabel` | 标签迁移：POST 表单值不编码、DELETE 路径段编码冒号、读回走 issue 本体；终检「恰好一个 status:* 且为目标」；加成功才摘旧标签；摘标签 404 按已摘掉（422 不豁免） |
| 18 | `uniqSteps`、`queueFrom` | 调度队列形态：每个起点 × 有无 PR；都恰好一个 S15 且在末位、无重复步骤 |
| 19 | `accountKindOf`、`chosenId`、`accountLabelOf`、`selectAccountFor`、`chosenOf`、`pickProblem`、`selectTier` | 模型三档（#21 降级表的三种情况）：清单齐全 → 正常档（S10 / S11 / S14 Flash，S9 / S12 / S13 MiMo，S15 GLM-5.4）；缺 Flash → 施工 / 门禁证据 / 修订改 MiMo、审查改 GLM-5.4（施工者 ≠ 审查者）；缺 MiMo → 规划 / 自审 / 审查改 GLM-5.4；Flash 与 MiMo 同时缺、缺 MiMo 又缺 GLM-5.4 的 high 档、或缺 S15 的 `GLM-5.4$max` → 入口即停；正常档不依赖 GLM-5.4`$high`；disabled 行不可用；没点名的提供方（Team）不是替代账号；Start Plan 优先 |
| 20 | `wtDirFor`、`taskShScript` | 任务 worktree 的目录名；`task.sh new` 命令（主检出里执行、带本 workflow 署名、续做才带 `--force`） |
| 21 | `GateCmd`、`GateEvidence`、`GATE_ASK_PASS_CHARS`、`GATE_ASK_FAIL_CHARS`、`gateAskText`、`gateNarrativeProblems` | S11 门禁证据：ask 带 issue / 分支 / 头的短 sha 与基线，逐命令给退出码；通过的命令只给输出结尾、失败的给足失败现场、被拒的点明；尾块 `gate` 必须等于退出码结论——全 0 却写 FAIL、有失败却写 PASS、不是 PASS / FAIL 都对账出来 |

自测只覆盖「进模型之前的程序判定」：提示词写得好不好、模型是否照尾块协议输出、阶段划分能否通过工作流编译器，
都要靠真实启动。首次实跑（2026-12-14，essay-product #114，见[上级 README](../README.md#当前状态与版本记录)）
暴露的程序侧回归已补进第 0 / 3 / 13 / 15 / 16 组。

## 怎么加样例

1. 在 `cases.ts` 对应的组里加断言（`eq(name, actual, expected)` / `isTrue(name, cond, detail)`）；
   用到新声明时，把声明名加进 `gen.mjs` 的 `NAMES` 名单。
2. 名单里的声明在脚本里找不到时，`gen.mjs` 直接报错退出（防改名后悄悄失去覆盖）——
   改名 / 删除脚本里的纯函数时，先同步改名单和样例。
3. snippet 只能是纯代码：不含 `agent` / `phase` / `report` / `artifact` / `hole`（`log` 允许），
   `gen.mjs` 拼装后发现禁用 API 会报错退出；样例末尾保持 `return { passed, failed, failures }`。
4. 样例里会用到脚本运行期才有的变量（`repo`、`issueNum`、`issueRef`、`checkout`、`issueType`、`prNumber`），
   `cases.ts` 顶部按一次典型运行给了值；新增这类变量时在那里补。

## 已知局限

- 断言的期望值是对照 #21 的口径与协作规范手写的，不是从真实运行采的样例。实跑暴露回归后，
  把真实形态补进对应组（像 issue-to-ready 的「事故样例」那样）——2026-12-14 首次实跑与其后的独立检查已按此补了五组；
  实跑没走到的路径（P2 转办 task、修订满 3 轮置 blocked、Flash / MiMo 不可用两档）仍只有手写样例。
- 抽取靠 `gen.mjs` 的 `findDecl` 按括号深度找声明结尾；它先抹掉字符串 / 模板 / 正则 / 注释再计数
  （正则里的括号不必成对，朴素计数会让声明吞到文件末尾）。脚本若出现跨行字符串里顶格写 `}` 这类写法，
  抽取可能提前结束——`gen.mjs` 报「找不到声明」或 tsc 报未定义名字时先查这里。
