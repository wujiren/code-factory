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

# 3. 实跑（由主会话执行；workflow 工具只有主会话可用）：
#    把 .scratch/selftest.snippet.ts 的全文作为 EvalWorkflowSnippet 的 code 参数。
#    期望返回 { passed: 60, failed: 0, failures: [] }（数量随样例增长，以 failed === 0 为准）。
```

`.scratch/` 已被 git 忽略，生成物不入库；脚本本体与样例（`gen.mjs` / `cases.ts`）入库。

## 覆盖哪些函数

`gen.mjs` 里的 `NAMES` 名单（接口 / 常量 / 纯函数）。名单与样例的对应关系，10 组：

| 组 | 函数 | 样例要点 |
| --- | --- | --- |
| 1 | `isTransientFailure`、`TRANSIENT_MARKERS`、`TRANSIENT_NUMERIC` | **事故样例**：成功命令 stdout 含「Network」、提交号十六进制含 429 → 不算瞬时；stderr EOF / HTTP 429 / 5xx → 瞬时；标签 4xx → 非瞬时；rejection → 瞬时 |
| 2 | `extractTail`、`tryParseFields`、`fieldsValid`、`parseTailFields` | 无尾块 / 缺箭头 → null；两个尾块取最后一个；strlist 混类型、int 为 -1 → 无效 |
| 3 | `extractMarked` | 正常配对取中间；begin/end 颠倒 → 空与原文；两个 begin 取第一对 |
| 4 | `parseIssueView`、`statusOf`、`typeOf`、`OLD_LABELS` | state 大写归一小写；无 status 标签 → 空串；needs-info 旧标签检出 |
| 5 | `hasTransferFields`、`buildQueue`、`statusOfStep` | 三字段缺一不可；(task, clarifying) / (bug, new) 队列；转办 task 中间状态切入为空 |
| 6 | `verifyOriginalBlock`、`softRange`、`countSoftLines`、`lineRulerNote` | 折叠块在开头被剥、原文转写不通过；task 25 行 → 备注含 [1, 10]；界内 → 空串 |
| 7 | `fnv1a`、`contentFingerprint` | 同 core 哈希一致；差一字符不同；16 位十六进制 |
| 8 | `gatePlainVerdict`、`checkGateRefs` | 三种明文结论抽取；真实引用不进 bad、编造引用进 bad |
| 9 | `readStringArray`、`fieldBoolOr`、`fieldIntOr`、`fieldStrOr` | null / 非数组 / 混类型 / 缺键的兜底值 |
| 10 | `checklistPlainVerdict`、`checklistConsistent`、`routeChecklistVerdict`、`splitChecklistNotes`、`stripVerdictBlocks` | **事故样例**（v0.2 误判 blocked）：首行「要素齐备（成立）」+ `elementsComplete=true` + 只有 `unfixableNotes` → 一致且路由 pass，不得 blocked；首行与尾块不一致 → 重问；真缺 → blocked |

## 怎么加样例

1. 在 `cases.ts` 末尾对应的组里加断言（`eq(name, actual, expected)` / `isTrue(name, cond, detail)`）；
   用到新声明时，把声明名加进 `gen.mjs` 的 `NAMES` 名单。
2. 名单里的声明在脚本里找不到时，`gen.mjs` 直接报错退出（防改名后悄悄失去覆盖）——
   改名 / 删除脚本里的纯函数时，先同步改名单和样例。
3. snippet 只能是纯代码：不含 `agent` / `phase` / `report` / `artifact` / `hole`（`log` 允许），
   `gen.mjs` 拼装后发现禁用 API 会报错退出；样例末尾保持 `return { passed, failed, failures }`。
