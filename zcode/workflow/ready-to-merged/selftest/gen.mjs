#!/usr/bin/env node
// 从 ../ready-to-merged.dwf.ts 按名单抽取纯声明，与 cases.ts 拼成一个 snippet，写到当前目录的
// .scratch/r2m-selftest.snippet.ts（另附本地 tsc 检查用的 facade 与包装文件）。实跑前自测见同目录
// README.md。机制照搬 ../../issue-to-ready/selftest/gen.mjs。
//
// 用法（在 code-factory 仓库根目录）：
//   node zcode/workflow/ready-to-merged/selftest/gen.mjs
//
// 两条硬规则：
// - 名单里的某个声明在脚本里找不到时，直接报错退出（防止改名后悄悄失去覆盖）；
// - snippet 只能是纯代码：不含 agent / phase / report / artifact / hole（log 允许），
//   拼装后发现禁用 API 时报错退出。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "..", "ready-to-merged.dwf.ts");
const CASES_PATH = join(HERE, "cases.ts");
const OUT_DIR = join(process.cwd(), ".scratch");
const PREFIX = "r2m-selftest";

// 抽取名单（与 cases.ts 的样例一一对应；新增样例先在这里加名字）。
const NAMES = [
  // 类型
  "Step",
  "CmdName",
  "CmdOutcome",
  "IssueCommentData",
  "IssueData",
  "PrCommentData",
  "Finding",
  "CiRun",
  "CiAction",
  "FieldNeed",
  "MarkedPayload",
  "PrData",
  "PrHit",
  "DiffEntry",
  "WorktreeEntry",
  "MoveStatusResult",
  "ResumePlan",
  "GateCmd",
  "GateEvidence",
  "GenModelRow",
  "ModelRole",
  "AccountKind",
  "AccountPick",
  "ChosenModel",
  "TierName",
  "TierSel",
  "TierResult",
  // 常量
  "ALL_TYPES",
  "REVISE_CAP",
  "AGENT_LABEL",
  "FINGERPRINT_PREFIX",
  "PLAN_BEGIN",
  "PLAN_END",
  "FINDINGS_BEGIN",
  "FINDINGS_END",
  "TRANSIENT_MARKERS",
  "TRANSIENT_NUMERIC",
  "ROUTING_STAGES",
  "HOOK_REJECT",
  "HOOK_QUALITY",
  "SUPPLEMENT_SCRIPTS_BY_REPO",
  "DEFAULT_SUPPLEMENT_SCRIPTS",
  "CONDITIONAL_SUPPLEMENTS",
  "CI_NOT_SUPPLEMENTED",
  "GATE_ASK_PASS_CHARS",
  "GATE_ASK_FAIL_CHARS",
  "FORBIDDEN_PATH_RES",
  "ENV_SUFFIX_ALLOWED",
  "TYPE_TO_COMMIT",
  "SH_PATH_PREFIX",
  "ROLE_SPECS",
  "ROLE_ALLOWED_KINDS",
  "ACCOUNT_PRIORITY",
  // 纯函数：通用
  "normalize",
  "statusOf",
  "typeOf",
  "statusLabelsOf",
  "readStringArray",
  "fieldBoolOr",
  "fieldIntOr",
  "fieldStrOr",
  "firstLineOf",
  "fnv1a",
  "contentFingerprint",
  "cmdRejected",
  "isTransientFailure",
  "extractTail",
  "tryParseFields",
  "fieldsValid",
  "kindName",
  "parseTailFields",
  "stripVerdictBlocks",
  "stripTrailingAgentFooter",
  "stripAgentSignatureLines",
  "stripLeadingLabelLine",
  "extractMarked",
  "stripMarked",
  "fitText",
  "briefOf",
  // 纯函数：gh / git 输出解析
  "parseJsonObjectArray",
  "strOf",
  "boolOf",
  "parseIssueView",
  "parsePrList",
  "parsePrView",
  "parseWorkflowRuns",
  "parseLabelNames",
  "parseWorktreeList",
  "parseDiffNames",
  "parseLines",
  "commentUrlOfOutput",
  "prUrlOfOutput",
  "issueUrlOfOutput",
  "prNumberOfUrl",
  "clockText",
  "clockEpoch",
  "wtDirFor",
  "taskShScript",
  // 纯函数：入口 / 提交 / PR 程序校验
  "forbiddenPathReason",
  "contractPaths",
  "branchProblemForIssue",
  "branchTypeOf",
  "branchSlugOf",
  "commitSubjectProblem",
  "commitTrailerProblems",
  "bugRedGreenProblems",
  "templateHeadings",
  "prBodyProblems",
  "prDraftProblems",
  // 纯函数：评审 / 验收对账
  "findingsProblems",
  "verdictLineProblems",
  "upgradeViolations",
  "findingKey",
  "parseFindings",
  "findingsJson",
  "verdictLineOf",
  "reviewProblems",
  "blockingOf",
  "judgeProblems",
  "countLevel",
  "isBlocking",
  "s13ListText",
  "findingsForReport",
  // 纯函数：CI 三态与续跑起点
  "ciStateOf",
  "failedRunIds",
  "ciAction",
  "ciBaselineOf",
  "supplementScriptsFor",
  "ciNotSupplementedNote",
  "supplementTableLines",
  "tailsOf",
  "commentsOfStage",
  "resumeStart",
  "fixRoundsFromTails",
  "reviseCapReached",
  "fixRoundsAtStartOf",
  "undiscussedOutliers",
  "transferredFromComments",
  "handoffOwnerOf",
  "evidenceSummaryOf",
  "evidenceCommentFor",
  "substituteCommentFor",
  "mergeableVerdictFor",
  "planFromComments",
  "stageOf",
  // 纯函数：S11 门禁证据的 ask 与对账
  "gateAskText",
  "gateNarrativeProblems",
  // 纯函数：转出 / 标签 / 队列
  "transferBody",
  "discussionBody",
  "encodeLabelPath",
  "addLabelArgv",
  "removeLabelArgv",
  "issueLabelsArgv",
  "finalStatusCheck",
  "shouldRemoveOldLabel",
  "removedLabelAbsent",
  "realStatusLabel",
  "uniqSteps",
  "queueFrom",
  // 纯函数：模型三档
  "accountKindOf",
  "chosenId",
  "accountLabelOf",
  "selectAccountFor",
  "chosenOf",
  "pickProblem",
  "selectTier",
];

// snippet 禁用的 facade 成员（EvalWorkflowSnippet 里它们不存在，见 SKILL.md §16.6）。
const FORBIDDEN = [/\bagent\s*\(/, /\bphase\s*\(/, /\breport\s*\(/, /\bhole\s*\(/, /\bartifact\s*\./];

// 把一行代码里的字符串 / 模板字面量 / 正则字面量 / 注释抹成空格，只留代码骨架，并返回骨架的
// 括号深度变化。朴素计数在这里不成立：正则里的括号不必成对（如 /\bit\.fails\(/、/(\(|:)/），
// 直接数会把深度顶高、让声明一直吞到文件末尾（把 agent / phase / report 带进 snippet）。
// 模板里的 ${…} 是代码：进入时计一个 {，遇到配对的 } 回到模板。
function blankNonCode(line, st) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];
    if (st.state === "lineComment") {
      out += " ";
      i += 1;
      continue;
    }
    if (st.state === "blockComment") {
      if (ch === "*" && next === "/") {
        st.state = "code";
        out += "  ";
        i += 2;
        continue;
      }
      out += " ";
      i += 1;
      continue;
    }
    if (st.state === "sq" || st.state === "dq") {
      if (ch === "\\") {
        out += "  ";
        i += 2;
        continue;
      }
      if ((st.state === "sq" && ch === "'") || (st.state === "dq" && ch === '"')) st.state = "code";
      out += " ";
      i += 1;
      continue;
    }
    if (st.state === "tpl") {
      if (ch === "\\") {
        out += "  ";
        i += 2;
        continue;
      }
      if (ch === "`") st.state = "code";
      else if (ch === "$" && next === "{") {
        st.state = "code";
        st.tpl.push(st.depth + 1);
        out += " {";
        st.depth += 1;
        i += 2;
        continue;
      }
      out += " ";
      i += 1;
      continue;
    }
    if (st.state === "regex") {
      if (ch === "\\") {
        out += "  ";
        i += 2;
        continue;
      }
      if (ch === "[") st.cls = true;
      else if (ch === "]") st.cls = false;
      else if (ch === "/" && !st.cls) st.state = "code";
      out += " ";
      i += 1;
      continue;
    }
    // code
    if (ch === "/" && next === "/") {
      st.state = "lineComment";
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      st.state = "blockComment";
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === "'") {
      st.state = "sq";
      out += " ";
      i += 1;
      continue;
    }
    if (ch === '"') {
      st.state = "dq";
      out += " ";
      i += 1;
      continue;
    }
    if (ch === "`") {
      st.state = "tpl";
      out += " ";
      i += 1;
      continue;
    }
    if (ch === "/") {
      // 前一个有效字符决定是正则还是除法
      const prev = out.trimEnd().slice(-1);
      const prevWord = /[A-Za-z_$][\w$]*$/.exec(out);
      const keyword = prevWord !== null && /^(return|typeof|case|in|of|new|delete|void|do|else|yield|await)$/.test(prevWord[0]);
      if (prev === "" || keyword || "(,=:[!&|?{};+-*%<>~^".includes(prev)) {
        st.state = "regex";
        st.cls = false;
        out += " ";
        i += 1;
        continue;
      }
    }
    if (ch === "{" || ch === "(" || ch === "[") st.depth += 1;
    else if (ch === "}" || ch === ")" || ch === "]") {
      if (ch === "}" && st.tpl.length > 0 && st.tpl[st.tpl.length - 1] === st.depth) {
        st.tpl.pop();
        st.state = "tpl";
      }
      st.depth = st.depth > 0 ? st.depth - 1 : 0;
    }
    out += ch;
    i += 1;
  }
  // 行注释到行尾结束；其余状态（模板 / 块注释）可以跨行，保留
  if (st.state === "lineComment") st.state = "code";
  return out;
}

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
  // 收集到「代码骨架的括号深度归零且该行以 ; 或 } 结尾」为止（字符串 / 模板 / 正则 / 注释
  // 先抹掉再计数，见 blankNonCode）。行尾带注释的单行常量也必须正确终止。
  const st = { state: "code", depth: 0, tpl: [], cls: false };
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) break;
    out.push(line);
    const code = blankNonCode(line, st).trim();
    if (st.state === "code" && st.depth === 0 && (code.endsWith(";") || code.endsWith("}"))) break;
  }
  return out.join("\n");
}

const scriptPathRel = "zcode/workflow/ready-to-merged/ready-to-merged.dwf.ts";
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
  "// 由 selftest/gen.mjs 自动生成——勿手改；重新生成：node zcode/workflow/ready-to-merged/selftest/gen.mjs",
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
writeFileSync(join(OUT_DIR, `${PREFIX}.snippet.ts`), snippet);

// 本地 tsc 检查的两块脚手架：snippet 只用 log（§16.6 的 snippet facade 子集），
// 顶层 return 在 snippet 上下文合法；本地 tsc 时包进 async function 再查。
writeFileSync(
  join(OUT_DIR, `${PREFIX}.facade.d.ts`),
  ["// 由 selftest/gen.mjs 自动生成——snippet facade 子集（SKILL.md §16.6：agent/report/artifact/hole/phase 不存在）。", "declare function log(message: string): void;", ""].join("\n"),
);
writeFileSync(
  join(OUT_DIR, `${PREFIX}.check.ts`),
  `// 由 selftest/gen.mjs 自动生成——本地 tsc 用（snippet 的顶层 return 包进函数体）。\nasync function __t(): Promise<{ passed: number; failed: number; failures: string[] }> {\n${snippet}\n}\n`,
);

console.log(`gen.mjs：抽取 ${NAMES.length} 个声明 + cases.ts → .scratch/${PREFIX}.snippet.ts（另生成 ${PREFIX}.facade.d.ts / ${PREFIX}.check.ts 供本地 tsc）`);
