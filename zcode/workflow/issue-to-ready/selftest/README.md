# issue-to-ready 实跑前自测（selftest）

v0.1、v0.2 两版都是到真实 issue 上才暴露回归（误判 blocked、成功命令被当瞬时失败重试）。
本目录在实跑前先跑一遍纯函数样例：`gen.mjs` 从 [`../issue-to-ready.dwf.ts`](../issue-to-ready.dwf.ts)
按名单抽取纯声明，与 [`cases.ts`](./cases.ts) 拼成一个 snippet，交给 ZCode 的
`EvalWorkflowSnippet`（dynamic-workflows SKILL.md §16.6）在实跑前同步执行。

## 怎么跑

在 code-factory 仓库根目录：

```bash
# 1. 生成（相对当前目录产出 .scratch/selftest.snippet.ts，另附本地 tsc 用的两个脚手架文件）
node zcode/workflow/issue-to-ready/selftest/gen.mjs

# 2. 本地静态检查（无法调用 EvalWorkflowSnippet 时的替代，必须零错误）：
#    把生成时附带的 facade 声明与包进 async function 的 snippet 一起喂给 tsc
/Volumes/work/workspace/essay-product/node_modules/.bin/tsc --noEmit --strict --target es2022 \
  --lib es2022 --skipLibCheck .scratch/selftest.check.ts .scratch/selftest.facade.d.ts

# 3. 断言本地实跑（node ≥ 23.6 原生剥类型，不需要 EvalWorkflowSnippet；期望 failed === 0）：
node zcode/workflow/issue-to-ready/selftest/run.mjs

# 4. EvalWorkflowSnippet 实跑（由主会话执行；workflow 工具只有主会话可用）：
#    把 .scratch/selftest.snippet.ts 的全文作为 EvalWorkflowSnippet 的 code 参数。
#    期望 failed === 0（passed 数量随样例增长，不写死；failures 非空时逐条列出未过的断言）。

# 另：生成器 gen-models.mjs 的自测（清单解析 / 区块生成 / 字面量只写清单内组合，纯 node）：
node zcode/workflow/issue-to-ready/selftest/gen-test.mjs
```

`.scratch/` 已被 git 忽略，生成物不入库；脚本本体与样例（`gen.mjs` / `cases.ts` / `run.mjs` / `gen-test.mjs`）入库。

## 覆盖哪些函数

`gen.mjs` 里的 `NAMES` 名单（接口 / 常量 / 纯函数）。名单与样例的对应关系，18 组（v0.8 起）：

| 组 | 函数 | 样例要点 |
| --- | --- | --- |
| 1 | `isTransientFailure`、`TRANSIENT_MARKERS`、`TRANSIENT_NUMERIC` | **事故样例**：成功命令 stdout 含「Network」、提交号十六进制含 429 → 不算瞬时；stderr EOF / HTTP 429 / 5xx → 瞬时；标签 4xx → 非瞬时；rejection → 瞬时。v0.5 热修补：2026-12-10 今晚 gh 的真实 stderr（GitHub「Something went wrong while executing…」）→ 瞬时（进重试而非直接停）；422 Validation Failed / 404 Not Found → 仍非瞬时；退出码 0 的 stdout 含该措辞 → 不算瞬时 |
| 2 | `extractTail`、`tryParseFields`、`fieldsValid`、`parseTailFields` | 无尾块 / 缺箭头 → null；两个尾块取最后一个；strlist 混类型、int 为 -1 → 无效 |
| 3 | `extractMarked` | 正常配对取中间；begin/end 颠倒 → 空与原文；两个 begin 取第一对 |
| 4 | `parseIssueView`、`statusOf`、`typeOf`、`OLD_LABELS` | state 大写归一小写；无 status 标签 → 空串；needs-info 旧标签检出 |
| 5 | `hasTransferFields`、`buildQueue`、`statusOfStep` | 三字段缺一不可；(task, clarifying) / (bug, new) 队列；转办 task 中间状态切入为空 |
| 6 | `verifyOriginalBlock`、`countSoftLines` | 折叠块在开头被剥、原文转写不通过；只数非空行且剔隐藏注释；67 行（#120 实测量级）照实计数——v0.4 P2-5 起行数不评价，softRange / lineRulerNote 已删 |
| 7 | `fnv1a`、`contentFingerprint` | 同 core 哈希一致；差一字符不同；16 位十六进制 |
| 8 | `gatePlainVerdict`、`checkGateRefs` | 三种明文结论抽取；真实引用不进 bad、编造引用进 bad（v0.5 起清单行以 ✅ 开头——样例用行首形态；无括号引用进 bad） |
| 9 | `readStringArray`、`fieldBoolOr`、`fieldIntOr`、`fieldStrOr` | null / 非数组 / 混类型 / 缺键的兜底值 |
| 10 | `checklistPlainVerdict`、`checklistConsistent`、`routeChecklistVerdict`、`splitChecklistNotes`、`stripVerdictBlocks` | **事故样例**（v0.2 误判 blocked）：首行「要素齐备（成立）」+ `elementsComplete=true` + 只有 `unfixableNotes` → 一致且路由 pass，不得 blocked；首行与尾块不一致 → 重问；真缺 → blocked |
| 11 | `checklistConsistent`、`stripTrailingAgentFooter`、`stripLeadingLabelLine`、`commentIdOfUrl`、`commentUrlOfOutput`、`planRerunRef`、`intentReviseAsk` | **事故样例**（v0.4 P1-1 矛盾尾块）：`elementsComplete=true` 且 notes 含「必要要素：」前缀 → 必须判不一致；#121/#120 实跑的真实无前缀 notes 对照仍一致；真缺形态（false + 前缀）一致且走 blocked。另：末尾 AI-Agent 署名行（含 --- 与连续多行）剥离、正文中间提及不剥；方案正文首行重复标签行剥离；评论 id / 链接提取；重编注入检出（v0.6 P2-2 起非拆分场景同样注入既有方案与拍板记录——「无方案评论才返回空串」「方案评论在拆分通报之后也注入」两个期望随 v0.6 翻转）；重整 ask 注入原文与核对意见 |
| 12 | `checkGateRefs`、`refSegmentHits`、`ticksOutsideChecklist`、`gateRetryAsk`、`parseEnvEntries`、`externalDataRoots`、`parseLandingTable`、`landingTableProblems`、`dataRootsAskBlock`、`reproRetryAsk`、`latestPlanComment`、`planPendingDecisionFromComment`、`maxPatternNumber` | **事故样例**（v0.5，第 4 次尝试的 P0/P1）：P1-1 复合引用拆段匹配（#120 留底真句两种形态要命中：正文节名＋评论 id；负样例：拼「协作规范 §5」引文的段命不中）、嵌套括号章节名（「验收口径（红转绿）」）、行中 ✅ 不按清单行校验、清单外 ✅ 被点名（实跑记录行的「属实」记号）、重问写明拆段规则并禁回显格式说明。P0-1 `.env` 解析（注释/引号/相对路径）、外部数据根判定（检出外才入列、授权前缀命中；复核补丁起判定对 realpath 结果做、不存在的路径也入列）、落点表解析与校验（缺行、未授权连用进 unauthorizedHits、授权模式原值合规、沙箱缺阳性对照点名——假复现防线）、ask 注入块（沙箱路径与阳性对照；解析不了如实写）、落点重问。P1-3 pendingDecision 回填兜底（尾块字段优先；无字段文本判定——#120 真句 true、不挡施工 false、连节都没有 null 保守）。P2-3 续号取既有最大号 |
| 13 | `stripInlineComment`、`parseEnvReadResult`、`looksLikePathValue`、`envPathCandidate`、`normalizePosixPath`、`externalDataRoots`、`landingTableProblems`、`safeSandboxRmArg`、`SANDBOX_MAX_BYTES`、`dataRootsAskBlock`、`REPRO_SYSTEM` | **复核补丁样例**（v0.5 复核补丁，PR #8 评论 7591042015 的 4 处缺口）：缺口 3——`export ` 前缀与行内注释纳入解析（引号内 # 与紧贴值的 # 属于值本身，非 `export` 前缀不剥）；相对路径与经符号链接指到检出外的判定（realpath 结果以数据形式喂给纯函数，样例不做 IO——检出内符号链接判到检出外、`../` 穿越不误判检出内）；不存在的路径也算外部根（`exists=false`，落点表照样要求有行）；读取 `.env` 三种走向（`{ok,text}`＝正常、`ENOENT/ENOTDIR`＝不存在不设防、`EACCES` 等与非 JSON 输出＝读错→S2 拒绝起服复现）。缺口 1——沙箱路径安全删除判定（只删系统临时目录下带 `i2r-sandbox-` 前缀的一级路径；路径/tmpRoot 尾斜杠归一；非临时目录、无前缀、嵌套、等于临时目录本身、空前缀后缀一律拒绝）。缺口 2——`SANDBOX_MAX_BYTES`＝1 GiB，ask 块与 `REPRO_SYSTEM` 写明「沙箱里只能放拷贝、禁硬链接/符号链接充当可写库、超上限如实报 reproduced=false」 |
| 14 | `MoveStatusResult`、`encodeLabelPath`、`addLabelArgv`、`issueLabelsArgv`、`removeLabelArgv`、`parseLabelNames`、`statusLabelsOf`、`finalStatusCheck`、`shouldRemoveOldLabel`、`removedLabelAbsent`、`realStatusLabel` | **事故样例**（v0.5 调度方热修，2026-12-10 标签迁移非原子——gh 2.106 `UpdateIssue` 把加/摘标签并发成两个 GraphQL mutation，#148/#130 一度没有任何 status 标签）：REST 路径与参数构造（POST 表单值不编码、DELETE 路径段 `status:proposal` → `status%3Aproposal`、空格也编码；读回走 issue 本体 `--jq '.labels[].name'` 不漏页）；「加成功才摘」决策（from 空 / from＝to 不摘）；摘标签 404 按已摘掉（422 不豁免）；终检「恰好一个 status:* 且为目标才算成功」——新旧并存（事故形态）、零个、目标不符都不算；入口多 status 标签全数列出；「当前停在」只按读回结果说话（读不回明说、恰一个取它、多个点名、零个明说） |
| 15 | `decisionComments`、`decisionStaleAgainstReview`、`decisionCheckPlain`、`DecisionPlain`、`decisionsConsistent`、`decisionCheckRetryAsk`、`queueShapeAfterS2Return`、`queueShapeAfterRevise`、`buildQueue`、`moveRemedyCommands`、`LEAD_REVIEWER_SYSTEM`、`FRESH_REVIEWER_SYSTEM`、`REVISE_FRESH_AGENT` | **v0.6 样例**（第 5 次尝试独立检查 P1-1/P1-2/P2-1/P2-3/P2-4 + 成本改法）。时序守卫（#120 反事实链路）：拍板晚于最新评审 → 回 S4；评审晚于拍板放行；没有拍板不触发；有拍板无评审必触发；取最新一条拍板判定。`decisionsChecked` 三方自洽：无拍板记录↔「无拍板记录」行+true、一致↔true、冲突↔false 且必须进 P0 计数（§5 方案侧 P0）、缺行不过；明文行抽取四种形态；重问写明规则并禁回显。队列形态（回归样例）：S2 退回后 `[S1,S2,S3,S4,S6]`（v0.5 丢 S2 的 `[S1,S3,S4,S6]` 不得复现）、`proposal-revising` 入口 `[S5,S6]` 与 S5 完成后 `unshift("S4")` 叠加恰好一个 S4（#130 双 S4 白跑约 840 万 token 的案子）、运行内 S4→S5→S4 循环形态不变。迁移补救命令按读回标签三形态（并存逐个 DELETE 多余、零标签 POST 目标、读不回先 GET 核对）。评审 SYSTEM 写明「P0/P1 必核、其余抽查至多 5 处」（P2-4）；`REVISE_FRESH_AGENT` 默认开启（成本改法 2）。**串联样例**（v0.6 热修，2026-12-12 事故 essay_to_video #64）：抽取函数的返回值直接喂判定函数——此前单项样例把不带方括号的「无拍板记录」直接喂给判定函数，入参与比较值写法一致所以全绿；而抽取值带方括号，连起来永不相等，issue 上没有拍板记录时合规评审被判不自洽、重问仍不过而停机。6 条：#64 评审正文形态过、无拍板记录行 + false 不过、无拍板记录行但 issue 上有拍板记录不过、「一致」+ true 过、「冲突」+ false + 进 P0 计数过、缺行不过。明文值类型 `DecisionPlain` 由抽取与判定共用，样例里写错写法过不了 snippet 的 tsc |
| 16 | `SpilloverItem`、`IssueListHit`、`SPILLOVER_CAP`、`parseSpillover`、`spilloverProblems`、`spilloverRetryAsk`、`spilloverDedupHit`、`spilloverLabelsFor`、`labelListArgv`、`issueSearchArgv`、`spilloverCreateArgv`、`parseIssueList`、`issueUrlOfOutput` | **v0.6 样例**（essay-common#26 缺口 2）。合法声明零问题（拍板原话逐字、回链/出处/边界齐、占位符在案）；三种必须拒：`decisionCommentId` 找不到、首行不是【拍板记录】、原话逐字对不上；正文缺原话/回链/出处/边界逐项点名；缺 `{{spill:N}}` 占位符要拒；超上限 2 要拒；type 只允许 bug/feature。参数构造（命令名 gh 字面量）：`gh issue create` / `gh issue list --search` / `gh label list`；标签可用性（缺就不带并记 missing、清单读不到全列 missing）；标题去重判定（相同/互相包含且长度 ≥8 命中，短标题包含防误伤，空标题不命中）；gh 输出解析（issue list JSON、create stdout 链接、无链接空串） |
| 17 | `PlanModelKey`、`AccountKey`、`PLAN_MODEL_VALUES`、`ACCOUNT_VALUES`、`planModelArgCheck`、`planModelKeyOf`、`accountArgCheck`、`explicitAccountOf`、`FlashModelKey`、`FLASH_MODEL_VALUES`、`flashModelArgCheck`、`flashModelKeyOf` | **参数样例**（essay-common 讨论 44「D12」＋讨论 49「D14」/ code-factory#13、#17）。`planModel` 不传 / 空串 / null → `mimo`；账号参数（`glm54Account` / `flashAccount` 共用校验）不传 / 空串 / null → 显式 `null`（按当次清单自动选）；大小写变体、带空白、模型或账号全名、串用另一参数的值（`glm`）、数字、数组都必须拒（不静默回落——回落会让运行记录标错模型），报错点名收到的值与合法值；两张取值表各两个值且表内值全合法，过检的值 `explicitAccountOf` 原样返回。v0.8 补 `flashModel`：不传 / 空串 / null → 内部键 `auto`；`flash` / `mimo` 原样映射；显式传 `auto` 拒（它只是「不传」的内部形态）、串用 `glm` 拒、取值表与键映射口径一致 |
| 18 | `GenModelRow`、`ModelRole`、`ROLE_SPECS`、`ROLE_ALLOWED_KINDS`、`AccountKind`、`ACCOUNT_PRIORITY`、`accountKindOf`、`chosenId`、`accountLabelOf`、`AccountPick`、`selectAccountFor`、`ChosenModel`、`ResolvedSelection`、`SelectModelsOpts`、`SelectModelsResult`、`chosenOf`、`selectFlashRows`、`FlashRowsPick`、`selectModels`、`genRefOf`、`signatureIdsOf` | **清单驱动选账号样例**（code-factory#13／#17；生成器侧另有 gen-test.mjs，含常量初始化顺序的结构断言）。① 2026-12-13 清单（issue #13 十行清单）下默认选型与 `main@c3fdc13` 默认行为逐项一致：方案编制＝MiMo、要素核对／评审＝Start Plan `GLM-5.4$high`、Flash 各行＝Individual Coding Plan、`planModel=glm` 随 `glm54Account`；② Start Plan 有 Flash 自动切过去、提取同走（验收 2）；③ 缺 Flash：v0.8 起默认自动替代 MiMo，`flashModel=flash` 钉住才停并点名 `$high`/`$low` 与钉住缘由（验收 3 的 v0.8 口径）；④ 缺 MiMo 改走 `GLM-5.4$max` 且 kind 翻 `glm`、notes 留痕；⑤ 显式账号不在清单里照样停并点名「不在清单里」（不触发替代）；Idle / Highspeed 只配到 Flash 时＝Flash 整体不可用（默认替代、钉住报「不是替代账号」）；disabled 行不可选（缺口写明 disabled，disabled-only 默认可替代）；有模型无 `$max` 档报「没有 max 档」；空清单指路 gen-models.mjs；账号分类与优先序（Start → Coding → MiMo）；候选账号收窄（评审 P1-2）——GLM/Flash 只认 Start Plan 与 Individual Coding Plan、MiMo 角色只认 MiMo Token Plan，没点名的提供方（含 Idle/Highspeed/Team）报「不是替代账号」入口停；⑥ v0.8 跨模型替代（code-factory#17）：缺 Flash 默认自动替代 MiMo（flash/extract 同改、角色落 `planMimo` 键、notes 留痕并点名 `$low`→`$enabled` 升档）、`flashModel=mimo` 强制（Flash 在场也换、缺 MiMo 即停、`flashAccount` 不生效留痕）、双缺停且两头点名（原缺口＋替代模型缺口）、显式账号落空不触发替代、替代后 `signatureIdsOf` 署名如实＋`genRefOf` 从 `planMimo` 键取引用。`GEN_REFS` 含 `model()` 调用、不进 snippet——署名与模型引用同源由「同一次 `selectModels` 结果建两张表」的脚本结构保证，整脚本 tsc 与审读覆盖 |

## 怎么加样例

1. 在 `cases.ts` 末尾对应的组里加断言（`eq(name, actual, expected)` / `isTrue(name, cond, detail)`）；
   用到新声明时，把声明名加进 `gen.mjs` 的 `NAMES` 名单。
2. 名单里的声明在脚本里找不到时，`gen.mjs` 直接报错退出（防改名后悄悄失去覆盖）——
   改名 / 删除脚本里的纯函数时，先同步改名单和样例。
3. snippet 只能是纯代码：不含 `agent` / `phase` / `report` / `artifact` / `hole`（`log` 允许），
   `gen.mjs` 拼装后发现禁用 API 会报错退出；样例末尾保持 `return { passed, failed, failures }`。
