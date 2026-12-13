#!/usr/bin/env node
// 从 ../issue-to-ready.dwf.ts 按名单抽取纯声明，与 cases.ts 拼成一个 EvalWorkflowSnippet
// snippet，写到当前目录的 .scratch/selftest.snippet.ts（另附本地 tsc 检查用的 facade 与
// 包装文件）。实跑前自测见同目录 README.md。
//
// 用法（在 code-factory 仓库根目录）：
//   node zcode/workflow/issue-to-ready/selftest/gen.mjs
//
// 两条硬规则：
// - 名单里的某个声明在脚本里找不到时，直接报错退出（防止改名后悄悄失去覆盖）；
// - snippet 只能是纯代码：不含 agent / phase / report / artifact / hole（log 允许），
//   拼装后发现禁用 API 时报错退出。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "..", "issue-to-ready.dwf.ts");
const CASES_PATH = join(HERE, "cases.ts");
const OUT_DIR = join(process.cwd(), ".scratch");

// 抽取名单（与 cases.ts 的样例一一对应；新增样例先在这里加名字）。
const NAMES = [
  // 接口 / 类型
  "Step",
  "IssueCommentData",
  "IssueData",
  "FieldNeed",
  "MarkedPayload",
  "FoldCheck",
  "CmdOutcome",
  "GateUnvalidated",
  "EnvEntry",
  "DataRoot",
  "LandingRow",
  "LandingCheck",
  // 常量
  "ALL_TYPES",
  "ENTRY_STATUSES",
  "OLD_LABELS",
  "GATE_TARGETS",
  "BODY_BEGIN",
  "BODY_END",
  "PLAN_BEGIN",
  "PLAN_END",
  "FINGERPRINT_PREFIX",
  "UNFIXABLE_PREFIX",
  "FOLD_MISSING_ITEM",
  "TRANSIENT_MARKERS",
  "TRANSIENT_NUMERIC",
  // 纯函数（logS1LineCount 带 log，允许）
  "normalize",
  "includesNorm",
  "statusOf",
  "typeOf",
  "readStringArray",
  "fieldBoolOr",
  "fieldIntOr",
  "fieldStrOr",
  "transferFieldOk",
  "hasTransferFields",
  "countSoftLines",
  "verifyOriginalBlock",
  "fnv1a",
  "contentFingerprint",
  "isTransientFailure",
  "parseIssueView",
  "extractTail",
  "tryParseFields",
  "fieldsValid",
  "kindName",
  "parseTailFields",
  "extractMarked",
  "diffLinesOf",
  "statusOfStep",
  "buildQueue",
  "queueForTarget",
  "gatePlainVerdict",
  "checkGateRefs",
  "refSegmentHits",
  "ticksOutsideChecklist",
  "checklistPlainVerdict",
  "checklistConsistent",
  "routeChecklistVerdict",
  "splitChecklistNotes",
  "stripVerdictBlocks",
  "stripTrailingAgentFooter",
  "stripLeadingLabelLine",
  "commentIdOfUrl",
  "commentUrlOfOutput",
  "planRerunRef",
  "intentReviseAsk",
  "gateEnumProblem",
  "gateRetryAsk",
  // v0.5：P0-1 数据根守卫 / P1-3 拍板回填 / P2-3 续号
  "parseEnvEntries",
  "externalDataRoots",
  "parseLandingTable",
  "landingTableProblems",
  "dataRootsAskBlock",
  "reproRetryAsk",
  "maxPatternNumber",
  "latestPlanComment",
  "planPendingDecisionFromComment",
  // v0.5 复核补丁（PR #8 评论 7591042015 的 4 处缺口）：.env 解析与 realpath / 沙箱契约
  "EnvReadResult",
  "SANDBOX_MAX_BYTES",
  "REPRO_SYSTEM",
  "stripInlineComment",
  "looksLikePathValue",
  "normalizePosixPath",
  "envPathCandidate",
  "envPathCandidates",
  "parseEnvReadResult",
  "safeSandboxRmArg",
  // v0.5 调度方热修（2026-12-10 标签迁移非原子事故）：REST 迁移的路径/参数构造与判定
  "MoveStatusResult",
  "encodeLabelPath",
  "addLabelArgv",
  "issueLabelsArgv",
  "removeLabelArgv",
  "parseLabelNames",
  "statusLabelsOf",
  "finalStatusCheck",
  "shouldRemoveOldLabel",
  "removedLabelAbsent",
  "realStatusLabel",
  // v0.6（第 5 次尝试独立检查）：拍板闭合（时序守卫 + 评审对照自洽）/ 队列形态 / 迁移补救
  "DecisionPlain",
  "decisionComments",
  "decisionStaleAgainstReview",
  "decisionCheckPlain",
  "decisionsConsistent",
  "decisionCheckRetryAsk",
  "queueShapeAfterS2Return",
  "queueShapeAfterRevise",
  "moveRemedyCommands",
  "LEAD_REVIEWER_SYSTEM",
  "FRESH_REVIEWER_SYSTEM",
  "REVISE_FRESH_AGENT",
  // v0.6（essay-common#26 缺口 2）：spillover 转出的程序校验与参数构造
  "SpilloverItem",
  "IssueListHit",
  "SPILLOVER_CAP",
  "parseSpillover",
  "spilloverProblems",
  "spilloverRetryAsk",
  "spilloverDedupHit",
  "spilloverLabelsFor",
  "labelListArgv",
  "issueSearchArgv",
  "spilloverCreateArgv",
  "parseIssueList",
  "issueUrlOfOutput",
  // v0.7（essay-common 讨论 49「D14」/ code-factory#13）：清单驱动选账号。GEN_REFS 含
  // model() 调用、MODELS/MREF 是运行期解析表，都不进 snippet；选账号规则与接线是纯函数、全进。
  "GenModelRow",
  "ModelRole",
  "ROLE_SPECS",
  "ROLE_ALLOWED_KINDS",
  "PlanModelKey",
  "AccountKey",
  "PLAN_MODEL_VALUES",
  "ACCOUNT_VALUES",
  "ACCOUNT_PRIORITY",
  "AccountKind",
  "planModelArgCheck",
  "planModelKeyOf",
  "accountArgCheck",
  "explicitAccountOf",
  "accountKindOf",
  "chosenId",
  "accountLabelOf",
  "AccountPick",
  "selectAccountFor",
  "ChosenModel",
  "ResolvedSelection",
  "SelectModelsOpts",
  "SelectModelsResult",
  "chosenOf",
  "selectModels",
  "genRefOf",
  "signatureIdsOf",
  // v0.8（essay-common 讨论 49「D14」拍板 / code-factory#17）：跨模型替代 Flash→MiMo
  "FlashModelKey",
  "FLASH_MODEL_VALUES",
  "flashModelArgCheck",
  "flashModelKeyOf",
  "FlashRowsPick",
  "selectFlashRows",
];

// snippet 禁用的 facade 成员（EvalWorkflowSnippet 里它们不存在，见 SKILL.md §16.6）。
const FORBIDDEN = [/\bagent\s*\(/, /\bphase\s*\(/, /\breport\s*\(/, /\bhole\s*\(/, /\bartifact\s*\./];

function findDecl(name) {
  const lines = readFileSync(SCRIPT_PATH, "utf8").split("\n");
  const patterns = [
    new RegExp(`^function ${name}\\b`),
    new RegExp(`^interface ${name}\\b`),
    new RegExp(`^type ${name}\\b`),
    new RegExp(`^const ${name}\\b`),
  ];
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    if (patterns.some((re) => re.test(line))) {
      start = i;
      break;
    }
  }
  if (start === -1) return null;
  // 从声明行收集到「括号深度归零且该行以 ; 或 } 结尾」为止。深度计数与结束判定都基于
  // 剥掉行尾 // 注释后的代码（本名单的声明里没有 https:// 这类字符串，统一剥离安全；
  // 声明内字符串与正则里的括号均成对出现，朴素计数成立）。行尾带注释的单行常量
  //（如 FINGERPRINT_PREFIX）也必须正确终止。
  let depth = 0;
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) break;
    out.push(line);
    const code = line.replace(/\s\/\/.*$/, "");
    for (const ch of code) {
      if (ch === "{" || ch === "(" || ch === "[") depth += 1;
      else if (ch === "}" || ch === ")" || ch === "]") depth = depth > 0 ? depth - 1 : 0;
    }
    const trimmed = code.trim();
    if (depth === 0 && (trimmed.endsWith(";") || trimmed.endsWith("}"))) break;
  }
  return out.join("\n");
}

const scriptPathRel = "zcode/workflow/issue-to-ready/issue-to-ready.dwf.ts";
const missing = [];
const parts = [];
for (const name of NAMES) {
  const decl = findDecl(name);
  if (decl === null) {
    missing.push(name);
    continue;
  }
  parts.push(decl);
}
if (missing.length > 0) {
  console.error(`gen.mjs：名单里的声明在 ${scriptPathRel} 里找不到：${missing.join("、")}`);
  console.error("脚本里的声明可能被改名或删除——请同步更新 gen.mjs 名单与 cases.ts 样例，不要让覆盖悄悄消失。");
  process.exit(1);
}

const casesBody = readFileSync(CASES_PATH, "utf8");
const snippet = [
  "// 由 selftest/gen.mjs 自动生成——勿手改；重新生成：node zcode/workflow/issue-to-ready/selftest/gen.mjs",
  "// 用途：EvalWorkflowSnippet 的 code 参数（实跑前自测，见 selftest/README.md）。",
  "",
  ...parts,
  "",
  casesBody,
  "",
].join("\n");

const hit = FORBIDDEN.filter((re) => re.test(snippet));
if (hit.length > 0) {
  console.error(`gen.mjs：拼装后的 snippet 含 snippet 禁用的 facade 成员（${hit.map((r) => r.source).join("、")}）——只能用纯函数与 log。`);
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "selftest.snippet.ts"), snippet);

// 本地 tsc 检查的两块脚手架：snippet 只用 log（§16.6 的 snippet facade 子集），
// 顶层 return 在 snippet 上下文合法；本地 tsc 时包进 async function 再查。
writeFileSync(
  join(OUT_DIR, "selftest.facade.d.ts"),
  [
    "// 由 selftest/gen.mjs 自动生成——snippet facade 子集（SKILL.md §16.6：agent/report/artifact/hole/phase 不存在）。",
    "declare function log(message: string): void;",
    "",
  ].join("\n"),
);
writeFileSync(
  join(OUT_DIR, "selftest.check.ts"),
  `// 由 selftest/gen.mjs 自动生成——本地 tsc 用（snippet 的顶层 return 包进函数体）。\nasync function __t(): Promise<{ passed: number; failed: number; failures: string[] }> {\n${snippet}\n}\n`,
);

console.log(`gen.mjs：抽取 ${NAMES.length} 个声明 + cases.ts → .scratch/selftest.snippet.ts（另生成 selftest.facade.d.ts / selftest.check.ts 供本地 tsc）`);
