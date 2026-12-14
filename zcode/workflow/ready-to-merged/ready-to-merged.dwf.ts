/* zcode-workflow
description: 把一个 status:ready 的 GitHub issue 从施工推进到「可合并」——接手并准备工作区（S8）、施工规划（S9）、施工（S10）、本地门禁留证（S11）、开 Draft PR 与自审（S12）、内容审查（S13）、修订（S14）、独立验收并转 Ready（S15）。状态路由、推送、标签迁移、循环控制、评论渲染全部由程序执行；判断节点只产「丰富正文＋verdict 尾块」。合并由维护者执行，程序不提供合并命令。适用于共用协作规范的仓库（essay-product / essay-bulk / essay_to_video）。
whenToUse: 当用户要求「施工这个 ready issue」「推进到可合并」「跑 ready-to-merged」并给出仓库、issue 编号与本机主检出路径时使用；只做施工到可合并（S8 起），意图 / 复现 / 方案 / gate 归 issue-to-ready；绝不合并 PR、绝不发【拍板记录】。
args:
  repo:
    type: string
    required: true
    description: 目标仓库，形如 owner/name（例如 wujiren/essay_to_video）。
  issue:
    type: number
    required: true
    description: 目标 issue 编号。全新接手须为 status:ready；续跑须已是本 workflow 接手的 status:in-progress。
  checkout:
    type: string
    required: true
    description: 本机该仓库主检出的绝对路径。S8 经 scripts/collab/task.sh new 在它旁边建任务 worktree；S10 施工、S11 门禁、S13 / S15 读代码都在任务 worktree 内进行，主检出本身只读。
*/

// ============================================================================
// ready-to-merged v0.1 —— 把一个 status:ready 的 issue 从施工推进到「可合并」
// 设计源：wujiren/code-factory#21（essay-common 讨论 #65 方案的入库版）
//
// 八个可执行单元（#21「阶段表」）：S8 接手 → S9 施工规划 → S10 施工 → S11 门禁证据 →
// S12 开 Draft + 自审 → S13 内容审查 → S14 修订 → S15 独立验收 + 收尾。
// - 程序化优先：agent 只产内容与 verdict 尾块，状态迁移、推送、标签、循环全在程序里。
// - 写权限（#21「写权限门禁」）：脚本只往自己的任务分支推（refspec 固定
//   HEAD:refs/heads/<任务分支>，改写过历史才用 --force-with-lease 并带旧远端 sha 做租约），
//   不提供合并命令，不碰 main 与共享分支，不用 --no-verify；提交内容经程序扫描
//   （.env / 密钥 / 数据文件 / >5 MB 二进制一律打回，契约锁清单文件与 /v1/* 命中即停点交人）。
// - 门禁是确定性闸门：S11 的 typecheck / test / check 由 world.run 实跑，路由只认退出码；证据是原始输出
//   的尾部（#21 降级表第三节约束 2）。阶段表给 S11 配的模型（Flash / MiMo / Flash）只读原始输出写证据
//   说明，尾块 gate 与退出码对账，对不上不路由。
// - 独立性靠输入隔离：S13 不读 S9 的清单；S15 不读 PR 评论与裁决正文，只看 issue 方案与
//   最终代码（#21「S15 功能定稿」）。
// - 真相源是 PR 头：续跑按 PR 评论里最新的 verdict 尾块定起点，HEAD 与记录不同就从 S11 重跑
//   （#21 配套规则 5）。
// - 修订不升级模型：S14 修订与独立验收退回施工合计满 3 轮还要再修即 status:blocked（维护者 2026-12-14 定）。
// ============================================================================

// ────────────────────────── 参数收窄 ──────────────────────────
const repoArg = args.repo;
if (typeof repoArg !== "string" || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoArg) === false) {
  return {
    conclusion: "参数不合法：repo 需要形如 owner/name 的字符串。",
    issue: -1,
    repo: String(args.repo ?? ""),
    pr: 0,
    stopped: true,
    reason: `args.repo 不合法（应为 owner/name）：${String(args.repo)}`,
    verified: [],
    notCovered: [],
  };
}
const repo = repoArg;

let issueNum = -1;
if (typeof args.issue === "number" && Number.isInteger(args.issue) && args.issue > 0) {
  issueNum = args.issue;
} else if (typeof args.issue === "string" && /^\d+$/.test(args.issue)) {
  issueNum = Number(args.issue);
}
if (issueNum <= 0) {
  return {
    conclusion: "参数不合法：issue 需要正整数编号。",
    issue: -1,
    repo,
    pr: 0,
    stopped: true,
    reason: `args.issue 不合法：${String(args.issue)}`,
    verified: [],
    notCovered: [],
  };
}
const issueRef = String(issueNum);

const checkoutArg = args.checkout;
const checkout = typeof checkoutArg === "string" ? checkoutArg.trim().replace(/\/+$/, "") : "";
if (checkout === "" || checkout.startsWith("/") === false || checkout.includes("'")) {
  return {
    conclusion: "参数不合法：checkout 需要本机主检出的绝对路径。",
    issue: issueNum,
    repo,
    pr: 0,
    stopped: true,
    reason: `args.checkout 不合法（应为不含单引号的绝对路径）：${String(args.checkout)}`,
    verified: [],
    notCovered: [],
  };
}

// ────────────────────────── 模型：当次清单（生成块）+ 三档选择 ──────────────────────────
// 模型字面量只存在于下方 generated-models 区块，由 gen-models.mjs 按当次 ListModels 清单写入
// （命令见 README「怎么运行」——复用 issue-to-ready 的生成器，--script 指向本脚本）。启动校验
// 只认清单内的模型字面量，不要直接启动仓内模板。

// <generated-models v="1">
// 由 zcode/workflow/issue-to-ready/gen-models.mjs 按当次 ListModels 清单生成——手改无效，重新生成即覆盖。
const GEN_INVENTORY: GenModelRow[] = [];
const GEN_REFS: Record<ModelRole, Record<string, ModelRef | undefined>> = {
  build: {},
  mimo: {},
  glmHigh: {},
  judge: {},
};
// </generated-models>

interface GenModelRow {
  providerId: string;
  modelId: string;
  providerLabel: string;
  levels: string[];
  disabledReason: string;
}
// 工作流用到的模型 × 档位（gen-models.mjs 从 ROLE_SPECS 读这份清单决定写入哪些组合——
// 保持一行一个条目、字段顺序固定：modelId、level、purpose）。
type ModelRole = "build" | "mimo" | "glmHigh" | "judge";
const ROLE_SPECS: Record<ModelRole, { modelId: string; level: string; purpose: string }> = {
  build: { modelId: "GLM-5.3-Flash", level: "high", purpose: "S10 施工 / S11 门禁证据 / S14 修订（正常档）" },
  mimo: { modelId: "mimo-v2.6-pro", level: "enabled", purpose: "S9 / S12 / S13（正常档）；Flash 缺档时的施工、门禁证据与修订" },
  glmHigh: { modelId: "GLM-5.4", level: "high", purpose: "S9 / S12 / S13 的降级替代" },
  judge: { modelId: "GLM-5.4", level: "max", purpose: "S15 独立验收（恒为 GLM-5.4，不可替代）" },
};
const ROLE_ALLOWED_KINDS: Record<ModelRole, AccountKind[]> = {
  build: ["start", "coding"],
  mimo: ["mimo"],
  glmHigh: ["start", "coding"],
  judge: ["start", "coding"],
};
const ACCOUNT_PRIORITY: string[] = ["start", "coding", "mimo"];
type AccountKind = "start" | "coding" | "mimo" | "other" | "excluded";
function accountKindOf(row: GenModelRow): AccountKind {
  const hay = `${row.providerId} ${row.providerLabel}`;
  if (/idle|highspeed/i.test(hay)) return "excluded";
  if (row.providerId === "account:bigmodel-start-plan" || /start plan/i.test(row.providerLabel)) return "start";
  if (row.providerId === "account:bigmodel-individual-coding-plan" || /individual coding plan/i.test(row.providerLabel)) return "coding";
  if (row.providerId === "xiaomi-mimo-token-plan" || /mimo/i.test(row.providerLabel)) return "mimo";
  return "other";
}
function chosenId(row: GenModelRow, role: ModelRole): string {
  return `${row.providerId}/${row.modelId}$${ROLE_SPECS[role].level}`;
}
function accountLabelOf(row: GenModelRow): string {
  return row.providerLabel === "" ? row.providerId : row.providerLabel;
}
type AccountPick = { ok: true; row: GenModelRow } | { ok: false; problem: string };
// 选账号：按 Start Plan → Individual Coding Plan 取清单里第一个有的（MiMo 角色只认 MiMo Token
// Plan；没点名的提供方不是替代账号、永不自动选；disabled 行不可用）。
function selectAccountFor(role: ModelRole, rows: GenModelRow[]): AccountPick {
  const spec = ROLE_SPECS[role];
  const what = `${spec.modelId}$${spec.level}（${spec.purpose}）`;
  const allowed = ROLE_ALLOWED_KINDS[role];
  const matching = rows.filter((r) => r.modelId === spec.modelId && r.levels.includes(spec.level));
  const usable = matching.filter((r) => r.disabledReason === "");
  const candidates = usable.filter((r) => allowed.includes(accountKindOf(r)));
  if (matching.length === 0) {
    const levelGap = rows.some((r) => r.modelId === spec.modelId && !r.levels.includes(spec.level));
    return { ok: false, problem: `${what}：清单里没有账号提供它${levelGap ? `（清单里有 ${spec.modelId}，但没有 ${spec.level} 档）` : ""}` };
  }
  if (usable.length === 0) return { ok: false, problem: `${what}：清单里只有 disabled 的行，不可用` };
  if (candidates.length === 0) {
    const only = usable.map(accountLabelOf);
    const allowedNote = role === "mimo" ? "只认 MiMo Token Plan" : "只认 Start Plan / Individual Coding Plan";
    return { ok: false, problem: `${what}：只有 ${only.join("、")} 提供，它们不是替代账号（本工作流${allowedNote}）` };
  }
  const sorted = [...candidates].sort((a, b) => ACCOUNT_PRIORITY.indexOf(accountKindOf(a)) - ACCOUNT_PRIORITY.indexOf(accountKindOf(b)));
  return { ok: true, row: sorted[0] };
}
interface ChosenModel {
  role: ModelRole;
  providerId: string;
  modelId: string;
  level: string;
  id: string;
}
function chosenOf(row: GenModelRow, role: ModelRole): ChosenModel {
  return { role, providerId: row.providerId, modelId: row.modelId, level: ROLE_SPECS[role].level, id: chosenId(row, role) };
}
function pickProblem(p: AccountPick): string {
  return p.ok ? "" : p.problem;
}
// 三档归属（#21「模型分工与降级表」；维护者 2026-12-14 定：三种情况都按表实施）：
// - 正常：S10 / S11 / S14 用 Flash，S9 / S12 / S13 用 MiMo，S15 用 GLM-5.4；
// - Flash 不可用：S10 / S11 / S14 改 MiMo，S9 / S12 仍 MiMo，S13 改 GLM-5.4（施工者 ≠ 审查者）；
// - MiMo 不可用：S9 / S12 / S13 改 GLM-5.4，S10 / S11 / S14 仍 Flash，S15 仍 GLM-5.4（独立性靠输入隔离）。
// 两个以上同时不可用只剩一个模型 → 入口即停（独立审查在结构上不可能存在）；
// S15 恒为 GLM-5.4，缺了同样入口即停。修订不升级模型：S14 修订与 S15 退回施工合计满 REVISE_CAP 轮还要再修即 blocked。
type TierName = "normal" | "flashMissing" | "mimoMissing";
interface TierSel {
  tier: TierName;
  build: ChosenModel; // S10 / S11 / S14
  planner: ChosenModel; // S9 / S12
  reviewer: ChosenModel; // S13
  judge: ChosenModel; // S15
  notes: string[];
}
type TierResult = { ok: true; sel: TierSel } | { ok: false; problems: string[] };
function selectTier(rows: GenModelRow[]): TierResult {
  if (rows.length === 0) {
    return { ok: false, problems: ["本脚本副本未嵌入模型清单——按 README「怎么运行」先用 gen-models.mjs 生成后再以 path 启动"] };
  }
  const flash = selectAccountFor("build", rows);
  const mimo = selectAccountFor("mimo", rows);
  const glmHigh = selectAccountFor("glmHigh", rows);
  const judge = selectAccountFor("judge", rows);
  if (judge.ok && flash.ok && mimo.ok) {
    return {
      ok: true,
      sel: {
        tier: "normal",
        build: chosenOf(flash.row, "build"),
        planner: chosenOf(mimo.row, "mimo"),
        reviewer: chosenOf(mimo.row, "mimo"),
        judge: chosenOf(judge.row, "judge"),
        notes: [],
      },
    };
  }
  if (judge.ok && !flash.ok && mimo.ok && glmHigh.ok) {
    return {
      ok: true,
      sel: {
        tier: "flashMissing",
        build: chosenOf(mimo.row, "mimo"),
        planner: chosenOf(mimo.row, "mimo"),
        reviewer: chosenOf(glmHigh.row, "glmHigh"),
        judge: chosenOf(judge.row, "judge"),
        notes: [
          `清单里没有可用的 GLM-5.3-Flash（${flash.problem}），按「Flash 不可用」档：施工、门禁证据与修订改走 ${chosenId(mimo.row, "mimo")}，内容审查改走 ${chosenId(glmHigh.row, "glmHigh")}`,
        ],
      },
    };
  }
  if (judge.ok && flash.ok && !mimo.ok && glmHigh.ok) {
    return {
      ok: true,
      sel: {
        tier: "mimoMissing",
        build: chosenOf(flash.row, "build"),
        planner: chosenOf(glmHigh.row, "glmHigh"),
        reviewer: chosenOf(glmHigh.row, "glmHigh"),
        judge: chosenOf(judge.row, "judge"),
        notes: [`清单里没有可用的 mimo-v2.6-pro（${mimo.problem}），按「MiMo 不可用」档：S9 / S12 / S13 改走 ${chosenId(glmHigh.row, "glmHigh")}`],
      },
    };
  }
  const problems: string[] = [];
  if (!judge.ok) problems.push(`S15 独立验收恒为 GLM-5.4（不可替代）：${judge.problem}`);
  if (!flash.ok && !mimo.ok) {
    problems.push(
      `GLM-5.3-Flash 与 mimo-v2.6-pro 同时不可用（${flash.problem}；${mimo.problem}）——只剩一个模型时独立审查在结构上不可能存在，入口即停、不硬跑`,
    );
  } else {
    if (!flash.ok) problems.push(`清单缺 GLM-5.3-Flash，且顶替内容审查的 GLM-5.4$high 也不可用：${pickProblem(glmHigh)}`);
    if (!mimo.ok) problems.push(`清单缺 mimo-v2.6-pro，且顶替的 GLM-5.4$high 也不可用：${pickProblem(glmHigh)}`);
  }
  return { ok: false, problems };
}


// ────────────────────────── 常量与阈值 ──────────────────────────
// 阈值只放在脚本控制流里，不插进 ask 文本（改阈值不重写 prompt、不冲缓存）。
const ALL_TYPES: string[] = ["bug", "feature", "task", "chore", "docs"];
// 修订轮次上限（#21 配套规则 2 的上限；规则 4：S15 退回施工的轮次也计入）：S14 修订与 S15 退回合计满 3 轮
// 还要再修即 blocked，不升级模型（维护者 2026-12-14 定）。#21 的 S15 定稿表写的是「退回不计上限」，与配套规则 4
// 相反；取「计入」——AGENTS.md 禁止清单有「同一问题尝试超过 3 次仍失败 → 停」，且「以 S15 定稿为准」那条优先规则
// 只管降级表。这是推定，可否决。
const REVISE_CAP = 3;
const STEP_CAP = 60; // 调度循环硬上限
const CMD_RETRY_CAP = 3; // 幂等命令最多 3 次尝试
const COMMENT_RETRY_CAP = 3; // 发评论最多 3 次尝试（每次重试前先按指纹查重）
const RETRY_BACKOFF_SECONDS: string[] = ["2", "5"];
const OUTPUT_TAIL = 16_384; // 命令输出只留尾部
const TASK_SH_TIMEOUT_MS = 1_800_000;
const QUICK_GATE_TIMEOUT_MS = 1_800_000;
const FULL_GATE_TIMEOUT_MS = 5_400_000;
const PUSH_TIMEOUT_MS = 1_800_000;
const CI_WAIT_ROUNDS = 30; // CI 进行中最多等 30 轮
const CI_WAIT_SECONDS = "60";
const TRANSFER_CAP_PER_ROUND = 2; // 每轮转办 task 上限（协作规范：每轮 ≤ 2 个）
const DISCUSS_CAP_PER_RUN = 2; // 每次运行开讨论的上限
const MAX_BINARY_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 900_000;
const REBASE_TIMEOUT_MS = 1_800_000;
const WORKTREE_ADD_TIMEOUT_MS = 900_000;
const INSTALL_TIMEOUT_MS = 1_800_000;
// 门禁统一带 Node 堆上限：本机 8 GB，eslint 冷跑超默认堆会 OOM（CI 给 lint 步骤加堆同理）
const GATE_NODE_OPTIONS = "--max-old-space-size=4096";
// sh -c 包装的命令先把常见安装位置补进 PATH：GUI 启动的工具 PATH 常缺 pnpm（仓库 pre-push 钩子同款补法）
const SH_PATH_PREFIX = 'export PATH="$HOME/Library/pnpm:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"';
// CI 替代证据的补跑项：各仓 CI 工作流里有、而 pnpm check 没带上的门禁（#21「另两仓实施时照 CI 步骤逐项核对」；
// 2026-12-14 逐仓对照 .github/workflows/*.yml 与根 package.json 的 check 脚本）：
// - essay_to_video：test:coverage（覆盖率阈值只在 CI 把关）、knip（check 脚本不含）
// - essay-product：Quality Gate 的每一步 check 都带上了，没有补跑项
// - essay-bulk：embed-kit.yml 的 A 层门禁（check 不含），照它的 paths 过滤，只在 PR 改到 embed-kit/** 或 *.py 时触发
// 表里没有的仓库退回 #21 点名的两项。各项仍按 package.json 是否有脚本取舍。
const SUPPLEMENT_SCRIPTS_BY_REPO: Record<string, string[]> = {
  "wujiren/essay_to_video": ["test:coverage", "knip"],
  "wujiren/essay-product": [],
  "wujiren/essay-bulk": ["check:embed-kit"],
};
const DEFAULT_SUPPLEMENT_SCRIPTS: string[] = ["test:coverage", "knip"];
const CONDITIONAL_SUPPLEMENTS: Record<string, { script: string; paths: RegExp[] }> = {
  "wujiren/essay-bulk": { script: "check:embed-kit", paths: [/^embed-kit\//, /\.py$/, /^\.github\/workflows\/embed-kit\.yml$/] },
};
// CI 里有、这份替代证据不覆盖的作业（各仓 CI 工作流实读，2026-12-14）：替代证据评论里如实列出，不冒充全覆盖。
const CI_NOT_SUPPLEMENTED: Record<string, string> = {
  "wujiren/essay_to_video": "Integration job（`pnpm test:integration`：server-health 冒烟与固件管线）",
  "wujiren/essay-product": "E2E flows job（product-web flows）——它在 CI 里本身就是暂不阻断的（步骤级 continue-on-error），这里同样不阻断",
};
// 生产数据根红线（各仓 AGENTS.md「生产数据红线」，先于一切）。这是任务文本约束，没有机械门禁：子代理经仓根软链写
// 数据卷不留 git 痕迹，事后核对看不到（出口的 notCovered 如实声明）。
const DATA_ROOT_RULE =
  "生产数据根禁止任何写入：仓根指向生产数据卷的软链（如 essay-bulk 的 product_data/、deploy/、Crouton_Alpha/，以该仓 AGENTS.md「生产数据红线」为准）及其目标，不起会写生产库的命令、不跑写库脚本；需要数据根时把数据目录指到临时目录。";
const EVIDENCE_RAW_CHARS = 12_000; // 每条命令贴进评论的原始输出尾部上限
const GATE_ASK_PASS_CHARS = 2_000; // 门禁证据员看得到的输出尾部：通过的命令只给结尾（没有失败可读）
const GATE_ASK_FAIL_CHARS = 12_000; // 失败的命令给足失败现场
const COMMENT_TEXT_MAX_CHARS = 48_000; // GitHub 评论上限 65,536 字符，给标题 / footer / 尾块留余量
// 本地 pre-push 钩子的拒推行：拒推 + 质量门未过 = 内容问题（回 S14）；其余拒推原因不是修订能解决的。
// 质量门的措辞三仓不同：essay_to_video 是「typecheck:all 未通过 / test:all 未通过」，essay-bulk 是
// 「typecheck 未通过 / test 未通过」，essay-product 是「typecheck 未通过 / unit 测试未通过」；essay-bulk
// 推送触及 Python / embed-kit 时另跑 A 层门禁（「embed-kit A 层门禁未通过」），同属内容问题。
const HOOK_REJECT = /\[pre-push\] 拒绝推送/;
const HOOK_QUALITY = /typecheck(?::all)? 未通过|test(?::all)? 未通过|unit 测试未通过|embed-kit A 层门禁未通过|未安装依赖/;
const AGENT_LABEL = "ZCode（ready-to-merged workflow）";
const FINGERPRINT_PREFIX = "<!--wf-fp:";
const PLAN_BEGIN = "<!--plan-begin-->";
const PLAN_END = "<!--plan-end-->";
const PR_TITLE_BEGIN = "<!--pr-title-begin-->";
const PR_TITLE_END = "<!--pr-title-end-->";
const PR_BODY_BEGIN = "<!--pr-body-begin-->";
const PR_BODY_END = "<!--pr-body-end-->";
const REVIEW_BEGIN = "<!--self-review-begin-->";
const REVIEW_END = "<!--self-review-end-->";
const FINDINGS_BEGIN = "<!--findings-begin-->";
const FINDINGS_END = "<!--findings-end-->";
const DISCUSS_REPO = "wujiren/essay-common";
const DISCUSS_CATEGORY_PREFS: string[] = ["构想", "Ideas"];
const TYPE_TO_COMMIT: Record<string, string> = { bug: "fix", feature: "feat", task: "chore", chore: "chore", docs: "docs" };
// 提交内容红线（#21 写权限门禁：.env / 密钥 / 数据文件 / 二进制 > 5 MB 不得入库）。
const FORBIDDEN_PATH_RES: RegExp[] = [
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /\.db$/,
  /\.sqlite3?$/,
  /(^|\/)id_(rsa|ed25519|ecdsa)$/,
  /(^|\/)credentials\.json$/,
  /(^|\/)\.npmrc$/,
  /^data\//,
];
const ENV_SUFFIX_ALLOWED: string[] = ["example", "sample", "template"];

// ────────────────────────── 类型 ──────────────────────────
type Step = "S8" | "S9" | "S10" | "S11" | "S12" | "S13" | "S14" | "S15";
// P1-1：world.run 的 rejection（超时 / spawn 失败 / 输出超限）被包装器合成 exitCode=-1 的
// 失败结果，由调用方既有的非零退出码路径统一收场。
interface CmdOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
  rejected: boolean;
  cmd: string;
}
interface IssueCommentData {
  body: string;
  url: string;
}
interface IssueData {
  title: string;
  state: string;
  body: string;
  labels: string[];
  comments: IssueCommentData[];
}
interface PrCommentData {
  body: string;
  url: string;
}
interface PrData {
  number: number;
  state: string;
  isDraft: boolean;
  headRefName: string;
  headRefOid: string;
  url: string;
  title: string;
  body: string;
  mergedAt: string;
  comments: PrCommentData[];
}
interface PrHit {
  number: number;
  state: string;
  isDraft: boolean;
  headRefName: string;
  headRefOid: string;
  url: string;
}
interface CiRun {
  id: number;
  name: string;
  event: string;
  status: string;
  conclusion: string;
  headSha: string;
}
// 审查 / 验收的条目：id 形如 P1-1 / S15-1；of 是它对应的上一环节条目 id（对账用，可空）；
// scope：in＝issue 范围内，out＝范围外；acceptance 是转出 issue 的验收字段。
interface Finding {
  id: string;
  of: string;
  level: string;
  scope: string;
  title: string;
  where: string;
  why: string;
  fix: string;
  acceptance: string;
}
interface FieldNeed {
  key: string;
  kind: "bool" | "int" | "str" | "strlist";
}
interface Obtained {
  fields: Record<string, unknown>;
  body: string;
  json: string;
}
interface MarkedPayload {
  text: string;
  outside: string;
}
interface GateCmd {
  name: string;
  exitCode: number;
  seconds: string;
  tail: string;
  rejected: boolean; // world.run 被拒（超时 / spawn 失败 / 输出超限）
}
interface GateEvidence {
  head: string;
  branch: string;
  startedAt: string;
  endedAt: string;
  passed: boolean;
  cmds: GateCmd[];
}
interface DiffEntry {
  status: string;
  path: string;
}
interface WorktreeEntry {
  path: string;
  branch: string;
}
interface MoveStatusResult {
  ok: boolean;
  from: string;
  to: string;
  failedStep: string;
  stderrTail: string;
  labels: string[];
  labelsRead: boolean;
}
interface ResumePlan {
  start: Step;
  note: string;
}

// ────────────────────────── 运行期状态 ──────────────────────────
let baseline = "main@未知";
let steps = 0;
let reviewRound = 0; // S13 已发评论的轮数（跨运行按 PR 评论续号）
let fixRounds = 0; // 修订累计：S14 修订 + 独立验收退回施工，跨出环累计（续跑按 PR 评论回填）
let fixRoundsAtStart = 0; // 本次运行入口处的修订累计——人工解除 blocked 后重跑，每次运行再给一轮修订
let s15Returns = 0; // 其中独立验收退回施工的次数
let wtPath = "";
let branch = "";
let prNumber = 0;
let prUrl = "";
let prExists = false;
let currentLabel = "in-progress";
let planText = "";
let evidenceFull: GateEvidence | null = null; // 本次运行 S11 实跑出的完整证据（开 PR 时贴到 PR 上）
let todo: Finding[] = []; // 待处理清单：交给 S14 修订或 S10 返工的条目
let knownP2: string[] = []; // 已定 P2 的条目 id 与标题（归一化）——防升格回锅
let transferred: string[] = []; // 已转出的条目 id（续跑时从转出登记的留痕回填）
let discussed: string[] = []; // 本次运行已开讨论的条目 id
let discussedBefore: string[] = []; // 上一程已开讨论的条目 id（续跑时从 S15 尾块回填）——不重复开，也不占本次运行的上限
let fixerReason = ""; // 本轮修订的直接原因（门禁失败输出 / rebase 冲突 / CI 红）
let plannerSeq = 0;
let builderSeq = 0;
let writerSeq = 0;
let fixerSeq = 0;
let judgeSeq = 0;
let reviewer: Agent | null = null; // S13 同一运行内同一评审员（跨轮同一把标尺）
let mainSha = "";

// ────────────────────────── 纯函数工具 ──────────────────────────
function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
function statusOf(labels: string[]): string {
  const found = labels.find((l) => l.startsWith("status:"));
  return found === undefined ? "" : found.slice("status:".length);
}
function typeOf(labels: string[]): string {
  const found = labels.find((l) => l.startsWith("type:"));
  return found === undefined ? "" : found.slice("type:".length);
}
function statusLabelsOf(labels: string[]): string[] {
  return labels.filter((l) => l.startsWith("status:"));
}
function readStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string" && item.trim() !== "") out.push(item);
  }
  return out;
}
function fieldBoolOr(fields: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = fields[key];
  return typeof v === "boolean" ? v : fallback;
}
function fieldIntOr(fields: Record<string, unknown>, key: string, fallback: number): number {
  const v = fields[key];
  return typeof v === "number" && Number.isInteger(v) ? v : fallback;
}
function fieldStrOr(fields: Record<string, unknown>, key: string, fallback: string): string {
  const v = fields[key];
  return typeof v === "string" ? v : fallback;
}
function firstLineOf(text: string): string {
  for (const line of text.split("\n")) {
    if (line.trim() !== "") return line.trim();
  }
  return "";
}

// 确定性内容指纹（FNV-1a 两组初值拼 16 位十六进制；不用 Math.random、不含 run.id）：
// 同一内容得到同一指纹，供「重试前查重」判断该条评论是否已发出。
function fnv1a(text: string, basis: number): string {
  let h = basis >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
function contentFingerprint(core: string): string {
  return `${fnv1a(core, 0x811c9dc5)}${fnv1a(core, 0x01000193)}`;
}

// 瞬时网络错误识别。判定顺序是硬规则：① world.run 的 rejection 一律按瞬时；② 退出码 0 一律
// 不算失败（成功命令的 stdout 是业务数据，不是错误证据）；③ 真实失败只看 stderr。
const TRANSIENT_MARKERS: string[] = [
  "eof",
  "timeout",
  "timed out",
  "connection reset",
  "connection refused",
  "broken pipe",
  "dial tcp",
  "tls handshake",
  "tls: failed",
  "network",
  "temporarily",
  "aborted",
  "rate limit",
  "internal server error",
  "bad gateway",
  "service unavailable",
  "gateway timeout",
  "server error",
  "something went wrong",
];
const TRANSIENT_NUMERIC: RegExp[] = [/\b429\b/, /\bhttp 5\d\d\b/, /\b5\d\d\b/];
function isTransientFailure(r: CmdOutcome): boolean {
  if (r.rejected) return true;
  if (r.exitCode === 0) return false;
  const hay = r.stderr.toLowerCase();
  return TRANSIENT_MARKERS.some((m) => hay.includes(m)) || TRANSIENT_NUMERIC.some((re) => re.test(hay));
}

// ────────────────────────── verdict 尾块与成对标记 ──────────────────────────
function extractTail(raw: string): { body: string; json: string | null } {
  const marker = "<!--verdict";
  const idx = raw.lastIndexOf(marker);
  if (idx === -1) return { body: raw.trim(), json: null };
  const head = raw.slice(0, idx).trim();
  const tail = raw.slice(idx + marker.length);
  const end = tail.indexOf("-->");
  if (end === -1) return { body: head, json: null };
  const inner = tail.slice(0, end).trim();
  return { body: head, json: inner === "" ? null : inner };
}
function tryParseFields(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
    return v as Record<string, unknown>;
  } catch {
    return null;
  }
}
function fieldsValid(fields: Record<string, unknown>, need: FieldNeed[]): boolean {
  for (const n of need) {
    const v = fields[n.key];
    if (n.kind === "bool" && typeof v !== "boolean") return false;
    if (n.kind === "int" && (typeof v !== "number" || !Number.isInteger(v) || v < 0)) return false;
    if (n.kind === "str" && typeof v !== "string") return false;
    if (n.kind === "strlist") {
      if (!Array.isArray(v)) return false;
      for (const x of v) {
        if (typeof x !== "string") return false;
      }
    }
  }
  return true;
}
function kindName(kind: FieldNeed["kind"]): string {
  if (kind === "bool") return "true/false";
  if (kind === "int") return "非负整数";
  if (kind === "strlist") return "字符串数组（没有就写 []）";
  return "字符串（没有就写空串）";
}
function parseTailFields(body: string): Record<string, unknown> | null {
  const t = extractTail(body);
  if (t.json === null) return null;
  return tryParseFields(t.json);
}
// 发布前剥掉 subagent 原样输出、留在正文里的 verdict 尾块——每条评论只保留程序追加的权威尾块。
function stripVerdictBlocks(text: string): string {
  return text.replace(/<!--verdict[\s\S]*?-->/g, "").replace(/\n{3,}/g, "\n\n").trim();
}
// 剥掉 subagent 原样输出、留在正文里的 AI-Agent 署名行——程序追加的权威 footer 保持唯一。末尾的自写署名
// （含其上方的 --- 分隔线）整段剥掉；写在正文别处的独立署名行也去掉（模型爱把「AI-Agent: … ｜ 模型 …」
// 写在开头，实跑 #114 的自审评论里就同时出现了自写署名和程序 footer）。
function stripTrailingAgentFooter(text: string): string {
  const lines = text.split("\n");
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === "") end -= 1;
  let stripped = false;
  while (end > 0 && /^\*{0,2}AI-Agent\*{0,2}\s*[：:]/.test(lines[end - 1].trim())) {
    end -= 1;
    stripped = true;
  }
  if (stripped) {
    while (end > 0 && lines[end - 1].trim() === "") end -= 1;
    if (end > 0 && /^-{3,}\s*$/.test(lines[end - 1].trim())) end -= 1;
  }
  return stripAgentSignatureLines(lines.slice(0, end)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
// 围栏代码块之外、以 AI-Agent 起行的独立署名行去掉。两种保留：围栏里的（那是被引用的原文）；
// 「AI-Agent: … 接手（…）」这种行（是在转述接手事实，不是署名）。
function stripAgentSignatureLines(lines: string[]): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      out.push(line);
    } else if (!fenced && /^\s*\*{0,2}AI-Agent\*{0,2}\s*[：:]/.test(line) && !/接手（/.test(line)) {
      // 署名行：丢弃
    } else {
      out.push(line);
    }
  }
  return out;
}
// 一条评论只留一个首行标签：subagent 爱在正文第一行再写一个标签行，发布前剥掉开头那行。
function stripLeadingLabelLine(text: string): string {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i += 1;
  const first = i < lines.length ? lines[i] : "";
  if (/^#{0,6}\s*【(方案编制|方案审核|执行处置|情况说明|流程检查|拍板记录)】/.test(first.trim())) {
    return lines.slice(i + 1).join("\n").trim();
  }
  return text.trim();
}
function extractMarked(raw: string, begin: string, end: string): MarkedPayload {
  const bi = raw.indexOf(begin);
  const ei = raw.indexOf(end);
  if (bi === -1 || ei === -1 || ei < bi) {
    return { text: "", outside: raw.trim() };
  }
  return {
    text: raw.slice(bi + begin.length, ei).trim(),
    outside: (raw.slice(0, bi) + " " + raw.slice(ei + end.length)).trim(),
  };
}

// ────────────────────────── gh 输出解析 ──────────────────────────
function parseJsonObjectArray(stdout: string): Record<string, unknown>[] {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: Record<string, unknown>[] = [];
  for (const item of data) {
    if (typeof item === "object" && item !== null && !Array.isArray(item)) out.push(item as Record<string, unknown>);
  }
  return out;
}
function strOf(o: Record<string, unknown>, key: string): string {
  const v = o[key];
  return typeof v === "string" ? v : "";
}
function boolOf(o: Record<string, unknown>, key: string): boolean {
  const v = o[key];
  return typeof v === "boolean" ? v : false;
}
function parseIssueView(stdout: string): IssueData | null {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const o = data as Record<string, unknown>;
  const labels: string[] = [];
  const labelsRaw = o["labels"];
  if (Array.isArray(labelsRaw)) {
    for (const item of labelsRaw) {
      if (typeof item === "object" && item !== null) labels.push(strOf(item as Record<string, unknown>, "name"));
    }
  }
  const comments: IssueCommentData[] = [];
  const commentsRaw = o["comments"];
  if (Array.isArray(commentsRaw)) {
    for (const item of commentsRaw) {
      if (typeof item === "object" && item !== null) {
        const c = item as Record<string, unknown>;
        comments.push({ body: strOf(c, "body"), url: strOf(c, "url") });
      }
    }
  }
  const s = strOf(o, "state");
  // gh 的 state 大小写不固定（issue view 为大写、pr 为小写），统一归一成小写再比较
  return { title: strOf(o, "title"), state: s.toLowerCase(), body: strOf(o, "body"), labels, comments };
}
function parsePrList(stdout: string): PrHit[] {
  return parseJsonObjectArray(stdout).map((o) => ({
    number: typeof o["number"] === "number" ? o["number"] : 0,
    state: strOf(o, "state").toLowerCase(),
    isDraft: boolOf(o, "isDraft"),
    headRefName: strOf(o, "headRefName"),
    headRefOid: strOf(o, "headRefOid"),
    url: strOf(o, "url"),
  }));
}
function parsePrView(stdout: string): PrData | null {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const o = data as Record<string, unknown>;
  const comments: PrCommentData[] = [];
  const commentsRaw = o["comments"];
  if (Array.isArray(commentsRaw)) {
    for (const item of commentsRaw) {
      if (typeof item === "object" && item !== null) {
        const c = item as Record<string, unknown>;
        comments.push({ body: strOf(c, "body"), url: strOf(c, "url") });
      }
    }
  }
  const numberRaw = o["number"];
  return {
    number: typeof numberRaw === "number" ? numberRaw : prNumber,
    state: strOf(o, "state").toLowerCase(),
    isDraft: boolOf(o, "isDraft"),
    headRefName: strOf(o, "headRefName"),
    headRefOid: strOf(o, "headRefOid"),
    url: strOf(o, "url"),
    title: strOf(o, "title"),
    body: strOf(o, "body"),
    mergedAt: strOf(o, "mergedAt"),
    comments,
  };
}
function parseWorkflowRuns(stdout: string): CiRun[] {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return [];
  const runsRaw = (data as Record<string, unknown>)["workflow_runs"];
  if (!Array.isArray(runsRaw)) return [];
  const out: CiRun[] = [];
  for (const item of runsRaw) {
    if (typeof item === "object" && item !== null) {
      const o = item as Record<string, unknown>;
      const id = o["id"];
      out.push({
        id: typeof id === "number" ? id : 0,
        name: strOf(o, "name"),
        event: strOf(o, "event"),
        status: strOf(o, "status"),
        conclusion: strOf(o, "conclusion"),
        headSha: strOf(o, "head_sha"),
      });
    }
  }
  return out;
}
function parseLabelNames(stdout: string): string[] {
  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}
// git worktree list --porcelain：每段以「worktree <path>」起头，branch 行是 refs/heads/<名>。
function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = [];
  let path = "";
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) {
      path = line.slice("worktree ".length).trim();
      out.push({ path, branch: "" });
    } else if (line.startsWith("branch refs/heads/") && out.length > 0) {
      out[out.length - 1].branch = line.slice("branch refs/heads/".length).trim();
    }
  }
  return out;
}
// git diff --name-status（--no-renames）：每行「状态<TAB>路径」。
function parseDiffNames(stdout: string): DiffEntry[] {
  const out: DiffEntry[] = [];
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    const tab = line.indexOf("\t");
    if (tab === -1) {
      out.push({ status: line.trim(), path: line.trim() });
      continue;
    }
    out.push({ status: line.slice(0, tab).trim(), path: line.slice(tab + 1).trim() });
  }
  return out;
}
function parseLines(stdout: string): string[] {
  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

// ────────────────────────── 纯判定 ──────────────────────────
// 提交内容红线：命中即打回修订（从历史里去掉）。.env.example / .sample / .template 是模板，放行。
function forbiddenPathReason(path: string): string {
  const env = /(^|\/)\.env(\.[^/]+)?$/.exec(path);
  if (env !== null) {
    const suffix = env[2] === undefined ? "" : env[2].slice(1);
    if (suffix === "" || ENV_SUFFIX_ALLOWED.includes(suffix) === false) return ".env 或同类环境文件不得入库";
    return "";
  }
  for (const re of FORBIDDEN_PATH_RES) {
    if (re.test(path)) return "疑似密钥 / 数据文件，不得入库";
  }
  return "";
}
// 契约锁清单里登记的路径：命中即停点交人（改 /v1/* 对外面须维护者确认并知会兄弟仓；
// /v1/* 本身写在源码里，由 redLineScan 扫改动行的内容）。
function contractPaths(manifestText: string): string[] {
  try {
    const v: unknown = JSON.parse(manifestText);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return [];
    const entries = (v as Record<string, unknown>)["entries"];
    if (!Array.isArray(entries)) return [];
    const out: string[] = [];
    for (const e of entries) {
      if (typeof e === "object" && e !== null) {
        const p = strOf(e as Record<string, unknown>, "path");
        if (p !== "") out.push(p);
      }
    }
    return out;
  } catch {
    return [];
  }
}
// 任务分支名：type/N-slug（task.sh 的命名约定）。
function branchProblemForIssue(name: string): string {
  const m = /^(fix|feat|docs|chore)\/(\d+)-.+/.exec(name);
  if (m === null) return `分支名 ${name} 不符合 type/N-slug`;
  if (Number(m[2]) !== issueNum) return `分支 ${name} 不是 issue #${issueNum} 的任务分支`;
  return "";
}
function branchTypeOf(name: string): string {
  const m = /^(fix|feat|docs|chore)\//.exec(name);
  return m === null ? "" : m[1];
}
function branchSlugOf(name: string): string {
  const m = /^[a-z]+\/\d+-(.+)$/.exec(name);
  return m === null ? "" : m[1];
}
function commitSubjectProblem(subject: string): string {
  if (/^(feat|fix|docs|test|refactor|chore)(\([^)\s]+\))?: \S.+/.test(subject)) return "";
  return `提交标题不符合 Conventional Commits：${subject}`;
}
// 提交署名（协作规范 §11）：每个提交末尾要有 trailer「AI-Agent: <工具>」——所有 agent 共用维护者的
// GitHub 身份，这是区分谁做的唯一手段。入参是 git log --format=@@C@@%h %s%n%b 的输出，每段一个提交。
function commitTrailerProblems(logText: string): string[] {
  const out: string[] = [];
  for (const chunk of logText.split("@@C@@")) {
    if (chunk.trim() === "") continue;
    if (!/^AI-Agent\s*:\s*\S/m.test(chunk)) out.push(`提交「${chunk.trim().split("\n")[0].trim()}」末尾缺少 trailer「AI-Agent: zcode」`);
  }
  return out;
}
async function branchTrailerProblems(): Promise<string[]> {
  const r = await runGit("读提交署名", ["-C", wtPath, "log", "--format=@@C@@%h %s%n%b", "--no-merges", "origin/main..HEAD"]);
  return r.exitCode === 0 ? commitTrailerProblems(r.stdout) : ["读不到分支上提交的完整信息，无法确认提交署名"];
}
// bug 的先红后绿：分支历史里新增过 it.fails( ，且到 HEAD 为止新增数等于删除数（修复提交把它翻回 it）。
// git log 的补丁是「新提交在前」，这里不依赖顺序，只看净增减——仍是启发式：只认得出字面 it.fails( 的增删。
function bugRedGreenProblems(logPatch: string): string[] {
  let adds = 0;
  let removes = 0;
  for (const line of logPatch.split("\n")) {
    if (/^\+.*\bit\.fails\(/.test(line)) adds += 1;
    else if (/^-.*\bit\.fails\(/.test(line)) removes += 1;
  }
  const out: string[] = [];
  if (adds === 0) out.push("没找到新增 it.fails( 的提交——bug 必须先单独提交标 it.fails 的复现测试");
  else if (removes < adds) out.push("复现测试仍标着 it.fails——修复提交应把它翻回 it");
  return out;
}
function templateHeadings(templateText: string): string[] {
  const out: string[] = [];
  for (const line of templateText.split("\n")) {
    if (line.startsWith("## ")) out.push(normalize(line.slice(3)));
  }
  return out;
}
// PR 正文的程序校验：Closes 只能指向本任务 issue、模板节标题齐全、AI-Agent footer 在。
function prBodyProblems(body: string, headings: string[]): string[] {
  const out: string[] = [];
  const refs = new Set<string>();
  for (const m of body.matchAll(/\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\s+#(\d+)/gi)) {
    refs.add(m[1]);
  }
  if (refs.size !== 1 || !refs.has(issueRef)) {
    out.push(`「关联」节必须且只能有一行 Closes #${issueRef}（不得出现其他 Closes / Fixes / Resolves；实际：${refs.size === 0 ? "无" : [...refs].map((n) => `#${n}`).join("、")}）`);
  }
  const bodyLines = new Set<string>();
  for (const line of body.split("\n")) {
    if (line.startsWith("## ")) bodyLines.add(normalize(line.slice(3)));
  }
  for (const h of headings) {
    if (!bodyLines.has(h)) out.push(`正文缺少模板节标题「## ${h}」（模板标题须原样保留）`);
  }
  if (!/^\s*AI-Agent\s*[：:]/m.test(body)) out.push("正文末尾缺少 footer 行「AI-Agent: zcode」");
  if (/<!--\s*必填/.test(body)) out.push("正文里还留着模板的占位注释");
  return out;
}
// 条目清单与尾块计数的对账：计数必须与清单逐级相等，id 不重复，P0 / P1 必须带修法。
function findingsProblems(items: Finding[], p0: number, p1: number, p2: number): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  let c0 = 0;
  let c1 = 0;
  let c2 = 0;
  for (const it of items) {
    if (it.id === "" || ids.has(it.id)) out.push(`条目 id 缺失或重复：${it.id}`);
    ids.add(it.id);
    if (["P0", "P1", "P2"].includes(it.level) === false) out.push(`${it.id}：level 只能是 P0 / P1 / P2`);
    if (["in", "out"].includes(it.scope) === false) out.push(`${it.id}：scope 只能是 in / out`);
    if (it.title === "" || it.where === "" || it.why === "") out.push(`${it.id}：title / where / why 不能为空`);
    if (it.level === "P0" || it.level === "P1") {
      if (it.fix === "") out.push(`${it.id}：P0 / P1 必须给可执行的修法`);
    }
    if (it.level === "P0") c0 += 1;
    else if (it.level === "P1") c1 += 1;
    else if (it.level === "P2") c2 += 1;
  }
  if (c0 !== p0) out.push(`尾块 p0=${p0} 与清单里 P0 条数 ${c0} 不一致`);
  if (c1 !== p1) out.push(`尾块 p1=${p1} 与清单里 P1 条数 ${c1} 不一致`);
  if (c2 !== p2) out.push(`尾块 p2=${p2} 与清单里 P2 条数 ${c2} 不一致`);
  return out;
}
// 首行裁决与尾块的一致性（「零 P0」↔ p0=0；「P1 ×N」↔ p1=N；「P1 全闭」↔ p1=0）。
function verdictLineProblems(line: string, p0: number, p1: number): string[] {
  const out: string[] = [];
  const l = normalize(line);
  if (/零\s*P0/.test(l) && p0 !== 0) out.push("首行写「零 P0」但尾块 p0 不是 0");
  const m = /P1\s*[×x]\s*(\d+)/.exec(l);
  if (m !== null && Number(m[1]) !== p1) out.push(`首行写「P1 ×${m[1]}」但尾块 p1=${p1}`);
  if (/P1\s*全闭/.test(l) && p1 !== 0) out.push(`首行写「P1 全闭」但尾块 p1=${p1}`);
  return out;
}
// 禁止升格回锅：本轮定 P2 的条目，下轮不得原 id（或同标题）改标 P1 / P0 再提。带新事实够到锚点的
// 升格必须换新 id 另起条目（of 里填旧条目 id），所以 of 不参与判定。
function upgradeViolations(items: Finding[], known: string[]): Finding[] {
  return items.filter((it) => (it.level === "P0" || it.level === "P1") && (known.includes(normalize(it.title)) || known.includes(it.id)));
}
// 进「已定 P2」名单的键只有 id 与标题。of 是它指向的上一环节条目，不是它自己——收进来的话，
// 被某个 P2 的 of 指到的旧 P1 下一轮会被 upgradeViolations 当成升格回锅而从必修清单里消失。
function findingKey(it: Finding): string[] {
  return [it.id, normalize(it.title)];
}
function parseFindings(raw: string): Finding[] | null {
  const m = extractMarked(raw, FINDINGS_BEGIN, FINDINGS_END);
  if (m.text === "") return null;
  try {
    const v: unknown = JSON.parse(m.text);
    if (!Array.isArray(v)) return null;
    const out: Finding[] = [];
    for (const x of v) {
      if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
      out.push({
        id: strOf(x as Record<string, unknown>, "id"),
        of: strOf(x as Record<string, unknown>, "of"),
        level: strOf(x as Record<string, unknown>, "level"),
        scope: strOf(x as Record<string, unknown>, "scope"),
        title: strOf(x as Record<string, unknown>, "title"),
        where: strOf(x as Record<string, unknown>, "where"),
        why: strOf(x as Record<string, unknown>, "why"),
        fix: strOf(x as Record<string, unknown>, "fix"),
        acceptance: strOf(x as Record<string, unknown>, "acceptance"),
      });
    }
    return out;
  } catch {
    return null;
  }
}
function findingsJson(items: Finding[]): string {
  return JSON.stringify(items.map((it) => ({ id: it.id, of: it.of, level: it.level, scope: it.scope, title: it.title, where: it.where, why: it.why, fix: it.fix, acceptance: it.acceptance })));
}
// CI 三态：进行中 → RUNNING；有 failure / timed_out → FAIL；有 success → PASS；都没有（全
// SKIPPED / 未创建 / 被取消）→ NOT_RUN。
function ciStateOf(runs: CiRun[]): "PASS" | "FAIL" | "NOT_RUN" | "RUNNING" {
  if (runs.some((r) => r.status !== "completed")) return "RUNNING";
  if (runs.some((r) => r.conclusion === "failure" || r.conclusion === "timed_out")) return "FAIL";
  if (runs.some((r) => r.conclusion === "success")) return "PASS";
  return "NOT_RUN";
}
function failedRunIds(runs: CiRun[]): number[] {
  return runs.filter((r) => r.conclusion === "failure" || r.conclusion === "timed_out").map((r) => r.id);
}
// CI 结论 → 下一步（#21「CI 三态与替代口径」的程序侧要求）：
// PASS 放行；进行中等待；NOT_RUN、或 FAIL 且 main 基线同为红 → 找替代证据（S11 的本地门禁，
// HEAD 须与 PR 头一致），找不到回 S11 重跑；FAIL 且基线为绿 → 等同 CI 红，回 S14 修订。
type CiAction = "go" | "wait" | "rerun-gate" | "revise";
function ciAction(state: "PASS" | "FAIL" | "NOT_RUN" | "RUNNING", baselineState: "PASS" | "FAIL" | "NONE", hasEvidence: boolean): CiAction {
  if (state === "RUNNING") return "wait";
  if (state === "PASS") return "go";
  if (state === "NOT_RUN") return hasEvidence ? "go" : "rerun-gate";
  if (baselineState === "FAIL") return hasEvidence ? "go" : "rerun-gate";
  return "revise";
}
function ciBaselineOf(runs: CiRun[]): "PASS" | "FAIL" | "NONE" {
  const s = ciStateOf(runs);
  return s === "PASS" || s === "FAIL" ? s : "NONE";
}
// PR 评论里全部 verdict 尾块（按时间序）。
// 参与路由的阶段：转出登记（transfer）等留痕类尾块不算，否则续跑起点会被它们带偏。
const ROUTING_STAGES: string[] = ["S11", "S12", "S13", "S14", "S15", "S15g"];
function tailsOf(comments: PrCommentData[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const c of comments) {
    const t = parseTailFields(c.body);
    if (t !== null && ROUTING_STAGES.includes(fieldStrOr(t, "stage", ""))) out.push(t);
  }
  return out;
}
function commentsOfStage(comments: PrCommentData[], stage: string): PrCommentData[] {
  return comments.filter((c) => {
    const t = parseTailFields(c.body);
    return t !== null && fieldStrOr(t, "stage", "") === stage;
  });
}
// 续跑起点（配套规则 5）：以 PR 评论里最新的 verdict 尾块判断已完成的阶段；最新尾块记录的
// HEAD 与 PR 头不同时从 S11 重跑，不直接进 S13。
function resumeStart(comments: PrCommentData[], head: string): ResumePlan {
  const tails = tailsOf(comments);
  const last = tails.length === 0 ? null : tails[tails.length - 1];
  if (last === null) return { start: "S11", note: "PR 上没有 verdict 尾块，从本地门禁重跑" };
  const stage = fieldStrOr(last, "stage", "");
  const tailHead = fieldStrOr(last, "head", "");
  if (tailHead !== "" && head !== "" && tailHead !== head) {
    return { start: "S11", note: `最新尾块（${stage}）记录的 HEAD ${tailHead.slice(0, 8)} 与 PR 头 ${head.slice(0, 8)} 不同，从本地门禁重跑` };
  }
  if (stage === "S13") {
    return fieldIntOr(last, "p0", 0) === 0 && fieldIntOr(last, "p1", 0) === 0
      ? { start: "S15", note: "最新一轮审查零 P0 + P1 全闭，进独立验收" }
      : { start: "S14", note: "最新一轮审查有未闭合的 P0 / P1，先进修订" };
  }
  if (stage === "S14") return { start: "S11", note: "修订说明已发，重跑本地门禁" };
  if (stage === "S11" || stage === "S12") return { start: "S13", note: "门禁证据对应的是当前 HEAD，进内容审查" };
  if (stage === "S15g") return { start: "S15", note: "CI 替代证据已登记，续做独立验收与收尾" };
  if (stage === "S15") {
    return fieldBoolOr(last, "mergeable", false)
      ? { start: "S15", note: "上一轮独立验收已判可合并，续做收尾" }
      : { start: "S10", note: "上一轮独立验收退回了范围内的 P0 / P1，回施工" };
  }
  return { start: "S11", note: `不认识的尾块阶段「${stage}」，从本地门禁重跑` };
}
// 续跑时回填修订累计：PR 评论里 S14 尾块的条数 + 判了「退回施工」的 S15 尾块的条数（与运行中的计数同一口径）。
function fixRoundsFromTails(tails: Record<string, unknown>[]): number {
  return tails.filter((t) => fieldStrOr(t, "stage", "") === "S14" || (fieldStrOr(t, "stage", "") === "S15" && !fieldBoolOr(t, "mergeable", false))).length;
}
// 修订轮次上限在这里判：累计满 REVISE_CAP 之后还要再修就停。入口时累计已满的运行（维护者解除 blocked 后重跑）
// 再给一轮——blocked 说明里写的「摘掉 blocked 重跑，每次重跑再给一轮修订」靠它成立。
function reviseCapReached(fixNow: number, atStart: number): boolean {
  return fixNow >= REVISE_CAP && fixNow - atStart >= 1;
}
// 入口处的修订累计按续跑起点折算：起点是 S10（上一轮独立验收已退回）时，那次退回在本程才兑现成施工，算本程的一轮。
function fixRoundsAtStartOf(start: string, fixNow: number): number {
  return start === "S10" ? Math.max(0, fixNow - 1) : fixNow;
}
// 还没开过讨论的范围外发现（上一程开过的与本程已开的都不再开）。
function undiscussedOutliers(items: Finding[], done: string[]): Finding[] {
  return items.filter((it) => !done.includes(it.id));
}
// 续跑时回填「已闭环的 P2」：内容审查的 P2 记在转出登记的留痕尾块（stage=transfer，不参与路由）的 ids，
// 独立验收自己提的 P2 记在 S15 尾块的 transferred。不回填就会在续做收尾时重复开转办 task。
function transferredFromComments(comments: PrCommentData[]): string[] {
  const out: string[] = [];
  for (const c of comments) {
    const t = parseTailFields(c.body);
    if (t === null) continue;
    const stage = fieldStrOr(t, "stage", "");
    const ids = stage === "transfer" ? readStringArray(t["ids"]) : stage === "S15" ? readStringArray(t["transferred"]) : [];
    for (const id of ids) if (!out.includes(id)) out.push(id);
  }
  return out;
}
// 接手署名：接手评论形如「AI-Agent: <名> 接手（日期）…」。取最新一条，判断是否本 workflow。
function handoffOwnerOf(comments: IssueCommentData[]): string {
  let owner = "";
  for (const c of comments) {
    const m = /^AI-Agent:\s*(.+?)\s*接手（/.exec(c.body.trim());
    if (m !== null) owner = m[1];
  }
  return owner;
}
// 转办 issue 正文三字段（出处 / 改法 / 验收各占一行且冒号后非空——issue-to-ready 与 task.sh
// 按「出处：」「改法：」「验收：」行首识别转办 task）。
function transferBody(item: Finding, source: string): string {
  const acceptance =
    item.acceptance === ""
      ? `按「改法」完成后，${item.where}不再出现「${item.why}」所述问题，并有测试覆盖该改动。`
      : item.acceptance;
  return [
    `- 出处：${source}，条目 ${item.id}「${item.title}」（位置：${item.where}；为什么是问题：${item.why}）`,
    `- 改法：${item.fix}`,
    `- 验收：${acceptance}`,
    "",
    "---",
    "",
    `AI-Agent: ${AGENT_LABEL}`,
  ].join("\n");
}
// 范围外发现的讨论正文：署名沿用评论的口径（工具、模型、基线、证据出处），讨论开在验收评论发布之前，
// 所以出处指向 PR 的独立验收评论而不是它的链接。
function discussionBody(item: Finding, issueUrl: string, prLink: string, source: { model: string; base: string }): string {
  return [
    `来自 ${issueUrl} 的施工验收（PR：${prLink}），范围外发现，按「只开讨论、不回退 PR」处理。`,
    "",
    `- 标题：${item.title}`,
    `- 位置：${item.where}`,
    `- 说明：${item.why}`,
    `- 建议：${item.fix === "" ? "（未给）" : item.fix}`,
    "",
    "---",
    "",
    `AI-Agent: ${AGENT_LABEL}｜模型：${source.model}｜基线：${source.base}｜证据出处：${prLink} 的【方案审核】独立验收评论`,
  ].join("\n");
}
// 标签迁移的 REST 路径与参数构造：标签名里的冒号在 URL 路径段里必须编码。
function encodeLabelPath(label: string): string {
  return encodeURIComponent(label);
}
function addLabelArgv(num: number, label: string): string[] {
  return ["api", "-X", "POST", `repos/${repo}/issues/${num}/labels`, "-f", `labels[]=${label}`];
}
function removeLabelArgv(num: number, label: string): string[] {
  return ["api", "-X", "DELETE", `repos/${repo}/issues/${num}/labels/${encodeLabelPath(label)}`];
}
function issueLabelsArgv(num: number): string[] {
  return ["api", `repos/${repo}/issues/${num}`, "--jq", ".labels[].name"];
}
function finalStatusCheck(labels: string[], toStatus: string): boolean {
  const sts = statusLabelsOf(labels);
  return sts.length === 1 && sts[0] === `status:${toStatus}`;
}
function shouldRemoveOldLabel(fromStatus: string, toStatus: string): boolean {
  return fromStatus !== "" && fromStatus !== toStatus;
}
function removedLabelAbsent(stderr: string): boolean {
  const hay = stderr.toLowerCase();
  return hay.includes("404") || hay.includes("not found");
}
function realStatusLabel(res: MoveStatusResult): string {
  if (!res.labelsRead) return "读不到真实标签（读回失败）";
  const sts = statusLabelsOf(res.labels);
  if (sts.length === 0) return "没有 status 标签（读回为空）";
  if (sts.length > 1) return `多个 status 标签并存（${sts.join("、")}）`;
  return sts[0];
}
function uniqSteps(steps: Step[]): Step[] {
  return steps.filter((s, i, a) => a.indexOf(s) === i);
}
function queueFrom(start: Step, hasPr: boolean): Step[] {
  if (start === "S9") return ["S9", "S10", "S11", "S12", "S13", "S15"];
  if (start === "S10" || start === "S11") {
    return uniqSteps(hasPr ? [start, "S11", "S13", "S15"] : [start, "S11", "S12", "S13", "S15"]);
  }
  if (start === "S13") return ["S13", "S15"];
  if (start === "S14") return ["S14", "S11", "S13", "S15"];
  if (start === "S15") return ["S15"];
  return hasPr ? ["S11", "S13", "S15"] : ["S11", "S12", "S13", "S15"];
}

// ────────────────────────── world 侧工具 ──────────────────────────
// 所有命令统一经命令包装器执行；命令名在每个包装器里都是字面量（契约：world.run 的第一个
// 参数必须是编译期字面量）。rejection 被合成 exitCode=-1 的失败结果。
type CmdName = "gh" | "git" | "sh" | "date" | "sleep";
function cmdRejected(step: string, cmd: CmdName, e: unknown): CmdOutcome {
  const reason = `${step}：world.run(${cmd}, …) 被拒（超时 / spawn 失败 / 输出超限）——${String(e)}`;
  log(`world.run 被拒：${reason}`);
  return { exitCode: -1, stdout: "", stderr: reason, rejected: true, cmd };
}
// ────────────────────────── 命令包装器 ──────────────────────────
// 所有命令统一经包装器执行；命令名在每个包装器里都是字面量（契约：world.run 的第一个参数
// 必须是编译期字面量）。rejection（超时 / spawn 失败 / 输出超限）被合成 exitCode=-1 的失败结果。
// 脚本自身不写任务 worktree 之外的任何本地路径：评论与 PR 正文走单个 argv，不落临时文件。
async function runGh(step: string, argv: string[]): Promise<CmdOutcome> {
  try {
    const r = await world.run("gh", argv);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "gh" };
  } catch (e) {
    return cmdRejected(step, "gh", e);
  }
}
// 大输出的 gh 命令（CI 失败日志）：带超时，只留尾部。
async function runGhLong(step: string, argv: string[], timeoutMs: number): Promise<CmdOutcome> {
  try {
    const r = await world.run("gh", argv, { timeoutMs, output: { tail: OUTPUT_TAIL } });
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "gh" };
  } catch (e) {
    return cmdRejected(step, "gh", e);
  }
}
async function runGit(step: string, argv: string[]): Promise<CmdOutcome> {
  try {
    const r = await world.run("git", argv);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "git" };
  } catch (e) {
    return cmdRejected(step, "git", e);
  }
}
// 长命令（fetch / rebase / push / 建 worktree / 补丁日志）：带超时，输出只留尾部。
async function runGitLong(step: string, argv: string[], timeoutMs: number, tail: number): Promise<CmdOutcome> {
  try {
    const r = await world.run("git", argv, { timeoutMs, output: { tail } });
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "git" };
  } catch (e) {
    return cmdRejected(step, "git", e);
  }
}
// task.sh 与门禁要在任务 worktree / 主检出里运行，并通过环境变量传参：world.run 没有 cwd 与
// env 入参，用 sh -c 包一层（命令名是字面量 "sh"，脚本全文在 args 里，启动确认窗口可见）。
async function runSh(step: string, script: string, timeoutMs: number): Promise<CmdOutcome> {
  try {
    const r = await world.run("sh", ["-c", script], { timeoutMs, output: { tail: OUTPUT_TAIL } });
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "sh" };
  } catch (e) {
    return cmdRejected(step, "sh", e);
  }
}
// 时间戳由 date 命令给（脚本里不能用 Date.now）：输出「<本地时间> <epoch 秒>」。
async function runClock(step: string): Promise<CmdOutcome> {
  try {
    const r = await world.run("date", ["+%Y-%m-%dT%H:%M:%S%z %s"]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "date" };
  } catch (e) {
    return cmdRejected(step, "date", e);
  }
}
function clockText(r: CmdOutcome): string {
  return r.exitCode === 0 ? r.stdout.trim().split(" ")[0] : "未知";
}
function clockEpoch(r: CmdOutcome): string {
  return r.exitCode === 0 ? r.stdout.trim().split(" ")[1] : "0";
}
async function runSleep(seconds: string): Promise<void> {
  try {
    await world.run("sleep", [seconds]);
  } catch (e) {
    log(`等待用的 sleep 被拒（忽略，直接继续）：${String(e)}`);
  }
}
// 幂等命令的命令层重试——瞬时错误最多 CMD_RETRY_CAP 次尝试；非瞬时错误原样返回首个失败结果。
async function withRetry(step: string, once: (label: string) => Promise<CmdOutcome>): Promise<CmdOutcome> {
  let result = await once(step);
  for (let attempt = 2; attempt <= CMD_RETRY_CAP; attempt++) {
    if (!isTransientFailure(result)) break;
    const backoff = RETRY_BACKOFF_SECONDS[attempt - 2];
    log(`${step}：失败属瞬时错误（退出码 ${result.exitCode}，stderr 尾部：${result.stderr.slice(-160)}），退避 ${backoff} 秒后重试`);
    await runSleep(backoff);
    result = await once(`${step}（第 ${attempt - 1} 次重试）`);
  }
  return result;
}

// ────────────────────────── gh 操作面（全部经 runGh） ──────────────────────────
async function fetchIssue(): Promise<IssueData | null> {
  const r = await withRetry("读取 issue", (label) =>
    runGh(label, ["issue", "view", issueRef, "-R", repo, "--json", "number,title,state,labels,body,comments"]),
  );
  if (r.exitCode !== 0) return null;
  return parseIssueView(r.stdout);
}
function dig(v: unknown, path: string[]): unknown {
  let cur = v;
  for (const k of path) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
// 方案栏：issue 的置顶评论是方案的唯一真身（gh issue view --json comments 不含置顶字段，
// 按时间顺序读会读到旧版），只能走 GraphQL 的 pinnedIssueComment。
async function fetchPinnedPlan(): Promise<string> {
  const parts = repo.split("/");
  const owner = parts[0];
  const name = parts.length > 1 ? parts[1] : "";
  const r = await withRetry("读取置顶方案栏", (label) =>
    runGh(label, [
      "api",
      "graphql",
      "-f",
      "query=query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){pinnedIssueComment{issueComment{body}}}}}",
      "-F",
      `owner=${owner}`,
      "-F",
      `name=${name}`,
      "-F",
      `n=${issueNum}`,
    ]),
  );
  if (r.exitCode !== 0) return "";
  try {
    const body = dig(JSON.parse(r.stdout), ["data", "repository", "issue", "pinnedIssueComment", "issueComment", "body"]);
    return typeof body === "string" ? body : "";
  } catch {
    return "";
  }
}
// 任务 PR：按正文里的 Closes #N 找（不依赖本地分支状态）。失败返回 null（与「没有」区分）。
async function findPr(): Promise<PrHit[] | null> {
  const r = await withRetry("查找任务 PR", (label) =>
    runGh(label, [
      "pr",
      "list",
      "-R",
      repo,
      "--state",
      "all",
      "--search",
      `"Closes #${issueNum}" in:body`,
      "--json",
      "number,headRefName,state,isDraft,headRefOid,url",
    ]),
  );
  return r.exitCode === 0 ? parsePrList(r.stdout) : null;
}
async function fetchPr(num: number): Promise<PrData | null> {
  const r = await withRetry("读取 PR", (label) =>
    runGh(label, [
      "pr",
      "view",
      String(num),
      "-R",
      repo,
      "--json",
      "number,state,isDraft,headRefName,headRefOid,url,title,body,mergedAt,comments",
    ]),
  );
  return r.exitCode === 0 ? parsePrView(r.stdout) : null;
}
// CI 结论走 actions/runs?head_sha=：本机令牌读不了 statusCheckRollup（GraphQL 报
// Resource not accessible by personal access token）。失败返回 null（与「没有 run」区分）。
async function ciRunsFor(sha: string): Promise<CiRun[] | null> {
  const r = await withRetry("读取 CI 结论", (label) => runGh(label, ["api", `repos/${repo}/actions/runs?head_sha=${sha}&per_page=30`]));
  return r.exitCode === 0 ? parseWorkflowRuns(r.stdout) : null;
}
function commentUrlOfOutput(stdout: string): string {
  const m = /https:\/\/github\.com\/\S*#(?:issuecomment|discussioncomment)-\d+/.exec(stdout);
  return m === null ? "" : m[0];
}
function prUrlOfOutput(stdout: string): string {
  const m = /https:\/\/github\.com\/[^\s]+\/pull\/\d+/.exec(stdout);
  return m === null ? "" : m[0];
}
function issueUrlOfOutput(stdout: string): string {
  const m = /https:\/\/github\.com\/[^\s]+\/issues\/\d+/.exec(stdout);
  return m === null ? "" : m[0];
}
function prNumberOfUrl(url: string): number {
  const m = /\/pull\/(\d+)/.exec(url);
  return m === null ? 0 : Number(m[1]);
}
function prBaseline(): string {
  return branch !== "" && curHead !== "" ? `${branch}@${curHead.slice(0, 8)}` : baseline;
}
// 正文截断（GitHub 评论上限 65,536 字符；截断只作用于模型正文，尾块永远完整）。
function fitText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n\n（正文超出长度上限，已由程序截断）` : text;
}
// 发评论（PR 或 issue）：发布前剥掉 subagent 带进正文的 verdict 尾块、开头重复的标签行与末尾
// 自写署名；程序在末尾追加唯一权威 footer 与尾块；再附隐藏内容指纹。发评论非幂等——重试前
// 先取回评论按指纹查重，命中即视为已发出。成功返回评论链接（或指纹），失败返回空串。
async function postCommentTo(
  target: "pr" | "issue",
  titleLine: string,
  bodyText: string,
  modelId: string,
  base: string,
  tailJson: string | null,
): Promise<string> {
  const where: "pr" | "issue" = target === "pr" && prNumber > 0 ? "pr" : "issue";
  const clean = fitText(stripTrailingAgentFooter(stripVerdictBlocks(stripLeadingLabelLine(bodyText))), COMMENT_TEXT_MAX_CHARS);
  const lines: string[] = [
    titleLine,
    "",
    clean,
    "",
    `AI-Agent: ${AGENT_LABEL}｜模型：${modelId}｜基线：${base}｜证据出处：见本评论正文（判断类内容为该模型只读取证；命令结果是程序截取的原始输出尾部）`,
  ];
  if (tailJson !== null) lines.push("", "<!--verdict", tailJson, "-->");
  const mark = `${FINGERPRINT_PREFIX}${contentFingerprint(lines.join("\n"))}-->`;
  const text = `${lines.join("\n")}\n${mark}`;
  const send = (label: string): Promise<CmdOutcome> =>
    runGh(
      label,
      where === "pr"
        ? ["pr", "comment", String(prNumber), "-R", repo, "--body", text]
        : ["issue", "comment", issueRef, "-R", repo, "--body", text],
    );
  const alreadyPosted = async (): Promise<boolean> => {
    if (where === "pr") {
      const seenPr = await fetchPr(prNumber);
      return seenPr !== null && seenPr.comments.some((c) => c.body.includes(mark));
    }
    const seenIssue = await fetchIssue();
    return seenIssue !== null && seenIssue.comments.some((c) => c.body.includes(mark));
  };
  let r = await send(where === "pr" ? "发布 PR 评论" : "发布 issue 评论");
  for (let attempt = 2; attempt <= COMMENT_RETRY_CAP; attempt++) {
    if (r.exitCode === 0) {
      const url = commentUrlOfOutput(r.stdout);
      return url === "" ? mark : url;
    }
    if (!isTransientFailure(r)) break;
    await runSleep(RETRY_BACKOFF_SECONDS[attempt - 2]);
    if (await alreadyPosted()) {
      log("同一内容的评论已经发出（指纹命中），不再重发");
      return mark;
    }
    r = await send(`发布评论（第 ${attempt - 1} 次重试）`);
  }
  if (r.exitCode === 0) {
    const url = commentUrlOfOutput(r.stdout);
    return url === "" ? mark : url;
  }
  log(`评论发布失败（gh 退出码 ${r.exitCode}${r.rejected ? "，world.run 被拒" : ""}）：${r.stderr.slice(-500)}`);
  return "";
}
// 标签迁移四步（先加 → 确认读回 → 再摘 → 终检），全走 REST：gh issue edit 的加减标签是两个
// 并发 mutation，撞服务端错误会把 issue 留在「一个 status 标签都没有」的中间态。任何一步
// 最终失败不回滚，最坏是新旧并存。
async function readIssueLabelsStep(purpose: string): Promise<{ readOk: boolean; labels: string[]; stderrTail: string }> {
  const argv = issueLabelsArgv(issueNum);
  const r = await withRetry(`读回 issue 标签（${purpose}）`, (label) => runGh(label, argv));
  if (r.exitCode !== 0) return { readOk: false, labels: [], stderrTail: r.stderr.slice(-500) };
  return { readOk: true, labels: parseLabelNames(r.stdout), stderrTail: "" };
}
async function moveStatus(fromStatus: string, toStatus: string): Promise<MoveStatusResult> {
  const toLabel = `status:${toStatus}`;
  const fromLabel = `status:${fromStatus}`;
  const addArgv = addLabelArgv(issueNum, toLabel);
  const add = await withRetry(`迁移状态标签·加 ${toLabel}`, (label) => runGh(label, addArgv));
  if (add.exitCode !== 0) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `加 ${toLabel}（POST labels）`, stderrTail: add.stderr.slice(-500), labels: [], labelsRead: false };
  }
  const confirmR = await readIssueLabelsStep(`确认 ${toLabel} 已在`);
  if (!confirmR.readOk || !confirmR.labels.includes(toLabel)) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `确认 ${toLabel} 已在（读回）`, stderrTail: confirmR.stderrTail, labels: confirmR.labels, labelsRead: confirmR.readOk };
  }
  if (shouldRemoveOldLabel(fromStatus, toStatus)) {
    const rmArgv = removeLabelArgv(issueNum, fromLabel);
    const rm = await withRetry(`迁移状态标签·摘 ${fromLabel}`, (label) => runGh(label, rmArgv));
    if (rm.exitCode !== 0 && !removedLabelAbsent(rm.stderr)) {
      return { ok: false, from: fromStatus, to: toStatus, failedStep: `摘 ${fromLabel}（DELETE labels/<名>）`, stderrTail: rm.stderr.slice(-500), labels: confirmR.labels, labelsRead: true };
    }
  }
  const finalR = await readIssueLabelsStep("终检");
  if (!finalR.readOk) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: "终检读回", stderrTail: finalR.stderrTail, labels: confirmR.labels, labelsRead: true };
  }
  if (!finalStatusCheck(finalR.labels, toStatus)) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `终检（issue 上应恰好一个 status:* 标签且为 ${toLabel}）`, stderrTail: "", labels: finalR.labels, labelsRead: true };
  }
  return { ok: true, from: fromStatus, to: toStatus, failedStep: "", stderrTail: "", labels: finalR.labels, labelsRead: true };
}
// 开 issue（转出）：非幂等，不做失败重试；创建前按标题查重，失败后回查一次，仍不确定才算失败。
async function createIssue(title: string, body: string, labels: string[]): Promise<{ ok: boolean; url: string; note: string }> {
  const search = `${title.replace(/"/g, "")} in:title`;
  const findDup = async (): Promise<string> => {
    const q = await withRetry("转出前按标题查重", (label) =>
      runGh(label, ["issue", "list", "-R", repo, "--state", "all", "--search", search, "--json", "number,url,title"]),
    );
    if (q.exitCode !== 0) return "";
    const dup = parseJsonObjectArray(q.stdout).find((o) => strOf(o, "title") === title);
    return dup === undefined ? "" : strOf(dup, "url");
  };
  const pre = await findDup();
  if (pre !== "") return { ok: true, url: pre, note: "同标题 issue 已存在，复用" };
  const argv = ["issue", "create", "-R", repo, "--title", title, "--body", body];
  for (const l of labels) argv.push("--label", l);
  const c = await runGh("开转出 issue", argv);
  if (c.exitCode === 0) {
    const url = issueUrlOfOutput(c.stdout);
    return { ok: true, url, note: url === "" ? "已创建，但没从输出里取到链接" : "" };
  }
  const post = await findDup();
  if (post !== "") return { ok: true, url: post, note: "创建命令报错，但回查到同标题 issue，按已创建处理" };
  return { ok: false, url: "", note: `gh issue create 失败（退出码 ${c.exitCode}）：${c.stderr.slice(-300)}` };
}
// 讨论落在 essay-common（三仓的讨论枢纽）：分类优先「构想」，其次 Ideas。
async function discussTarget(): Promise<{ repoId: string; categoryId: string } | null> {
  const parts = DISCUSS_REPO.split("/");
  const r = await withRetry("读讨论仓库与分类", (label) =>
    runGh(label, [
      "api",
      "graphql",
      "-f",
      "query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id hasDiscussionsEnabled discussionCategories(first:30){nodes{id name isAnswerable}}}}",
      "-F",
      `owner=${parts[0]}`,
      "-F",
      `name=${parts.length > 1 ? parts[1] : ""}`,
    ]),
  );
  if (r.exitCode !== 0) return null;
  try {
    const repoNode = dig(JSON.parse(r.stdout), ["data", "repository"]);
    if (typeof repoNode !== "object" || repoNode === null) return null;
    const rn = repoNode as Record<string, unknown>;
    const repoId = strOf(rn, "id");
    if (repoId === "" || boolOf(rn, "hasDiscussionsEnabled") === false) return null;
    const nodes = dig(rn, ["discussionCategories", "nodes"]);
    if (!Array.isArray(nodes)) return null;
    const cats: { id: string; name: string }[] = [];
    for (const n of nodes) {
      if (typeof n === "object" && n !== null) {
        cats.push({ id: strOf(n as Record<string, unknown>, "id"), name: strOf(n as Record<string, unknown>, "name") });
      }
    }
    for (const pref of DISCUSS_CATEGORY_PREFS) {
      const hit = cats.find((c) => c.name === pref);
      if (hit !== undefined) return { repoId, categoryId: hit.id };
    }
    return cats.length === 0 ? null : { repoId, categoryId: cats[0].id };
  } catch {
    return null;
  }
}
async function createDiscussion(target: { repoId: string; categoryId: string }, title: string, body: string): Promise<{ url: string; id: string }> {
  const r = await runGh("开讨论", [
    "api",
    "graphql",
    "-f",
    "query=mutation($input:CreateDiscussionInput!){createDiscussion(input:$input){discussion{id url}}}",
    "-F",
    `input[repositoryId]=${target.repoId}`,
    "-F",
    `input[categoryId]=${target.categoryId}`,
    "-F",
    `input[title]=${title}`,
    "-F",
    `input[body]=${body}`,
  ]);
  if (r.exitCode !== 0) {
    log(`开讨论失败（gh 退出码 ${r.exitCode}）：${r.stderr.slice(-300)}`);
    return { url: "", id: "" };
  }
  try {
    const node = dig(JSON.parse(r.stdout), ["data", "createDiscussion", "discussion"]);
    if (typeof node !== "object" || node === null) return { url: "", id: "" };
    const d = node as Record<string, unknown>;
    const url = d["url"];
    const id = d["id"];
    return { url: typeof url === "string" ? url : "", id: typeof id === "string" ? id : "" };
  } catch {
    return { url: "", id: "" };
  }
}
// 讨论型内容的固定标签（AGENTS.md：讨论打 status:needs-decision）。加标签幂等，照状态标签迁移的做法带重试；
// 打不上不影响收尾，由调用方在登记行里注明请人工补。
async function labelDiscussion(discussionId: string): Promise<boolean> {
  const parts = DISCUSS_REPO.split("/");
  const owner = parts[0];
  const name = parts.length > 1 ? parts[1] : "";
  const q = await withRetry("读讨论标签编号", (label) =>
    runGh(
      label,
      [
        "api",
        "graphql",
        "-f",
        "query=query($owner:String!,$name:String!,$labelName:String!){repository(owner:$owner,name:$name){label(name:$labelName){id}}}",
        "-F",
        `owner=${owner}`,
        "-F",
        `name=${name}`,
        "-F",
        "labelName=status:needs-decision",
      ],
    ),
  );
  if (q.exitCode !== 0) return false;
  let labelId: unknown;
  try {
    labelId = dig(JSON.parse(q.stdout), ["data", "repository", "label", "id"]);
  } catch {
    return false;
  }
  if (typeof labelId !== "string" || labelId === "") return false;
  const add = await withRetry("给讨论打 status:needs-decision", (label) =>
    runGh(label, [
      "api",
      "graphql",
      "-f",
      "query=mutation($input:AddLabelsToLabelableInput!){addLabelsToLabelable(input:$input){labelable{ ... on Discussion { url }}}}",
      "-F",
      `input[labelableId]=${discussionId}`,
      "-F",
      `input[labelIds][]=${labelId}`,
    ]),
  );
  return add.exitCode === 0;
}

// ────────────────────────── git 操作面（全部带 -C，不依赖会话工作目录） ──────────────────────────
async function refreshHead(): Promise<string> {
  const r = await withRetry("读 worktree HEAD", (label) => runGit(label, ["-C", wtPath, "rev-parse", "HEAD"]));
  curHead = r.exitCode === 0 ? r.stdout.trim() : "";
  return curHead;
}
async function worktreeList(): Promise<WorktreeEntry[]> {
  const r = await withRetry("读 worktree 列表", (label) => runGit(label, ["-C", checkout, "worktree", "list", "--porcelain"]));
  return r.exitCode === 0 ? parseWorktreeList(r.stdout) : [];
}
async function branchesForIssue(kind: "heads" | "remotes"): Promise<string[]> {
  const refDir = kind === "heads" ? "heads" : "remotes/origin";
  const r = await withRetry(`读任务分支（${kind}）`, (label) => runGit(label, ["-C", checkout, "for-each-ref", "--format=%(refname:short)", `refs/${refDir}`]));
  if (r.exitCode !== 0) return [];
  const re = new RegExp(`^(origin/)?(fix|feat|docs|chore)/${issueNum}-`);
  return parseLines(r.stdout).filter((l) => re.test(l)).map((l) => l.replace(/^origin\//, ""));
}
async function isAncestor(a: string, b: string): Promise<boolean> {
  const r = await runGit("比较提交先后", ["-C", wtPath, "merge-base", "--is-ancestor", a, b]);
  return r.exitCode === 0;
}
async function remoteSha(): Promise<string> {
  const r = await runGit("读远端任务分支", ["-C", wtPath, "rev-parse", "--verify", "-q", `origin/${branch}`]);
  return r.exitCode === 0 ? r.stdout.trim() : "";
}
// 推送只走这一条路：refspec 固定为 HEAD:refs/heads/<任务分支>；变基改写过历史才需要
// --force-with-lease，租约钉在推送前读到的远端 sha（远端被别人动过就推不上去）。永不 --no-verify。
async function runPush(remoteBefore: string): Promise<CmdOutcome> {
  let r = await withRetry("推送到任务分支", (label) =>
    runGitLong(label, ["-C", wtPath, "push", "origin", `HEAD:refs/heads/${branch}`], PUSH_TIMEOUT_MS, OUTPUT_TAIL),
  );
  if (r.exitCode !== 0 && !r.rejected && remoteBefore !== "" && !HOOK_REJECT.test(`${r.stdout}\n${r.stderr}`)) {
    log(`普通推送被拒（非快进），改用带租约的 --force-with-lease（租约 ${remoteBefore.slice(0, 8)}）`);
    r = await withRetry("推送任务分支（带租约强推）", (label) =>
      runGitLong(
        label,
        ["-C", wtPath, "push", `--force-with-lease=refs/heads/${branch}:${remoteBefore}`, "origin", `HEAD:refs/heads/${branch}`],
        PUSH_TIMEOUT_MS,
        OUTPUT_TAIL,
      ),
    );
  }
  return r;
}
async function trackedText(rel: string): Promise<string> {
  const r = await runGit("读仓库内文件", ["-C", wtPath, "show", `HEAD:${rel}`]);
  return r.exitCode === 0 ? r.stdout : "";
}
async function dirtyLines(): Promise<string[]> {
  const r = await runGit("读 worktree 状态", ["-C", wtPath, "status", "--porcelain"]);
  return r.exitCode === 0 ? parseLines(r.stdout) : [];
}
async function commitCount(): Promise<number> {
  const r = await runGit("数分支提交", ["-C", wtPath, "rev-list", "--count", "origin/main..HEAD"]);
  return r.exitCode === 0 ? Number(r.stdout.trim()) : 0;
}
// 主检出是只读的：施工前后各读一次状态，多出来的行就是子代理写了任务 worktree 之外的路径。
async function mainDirty(): Promise<string[]> {
  const r = await runGit("读主检出状态", ["-C", checkout, "status", "--porcelain"]);
  return r.exitCode === 0 ? parseLines(r.stdout) : [];
}
// 写面越界的机械核对：子代理工作期间，远端任务分支不该变（推送只由程序执行），主检出不该多出改动。
async function strayWriteNotes(remoteBefore: string, mainBefore: string[]): Promise<string[]> {
  const out: string[] = [];
  const remoteAfter = await remoteSha();
  if (remoteAfter !== remoteBefore) {
    out.push(
      `任务分支的远端在子代理工作期间从 ${remoteBefore === "" ? "（不存在）" : remoteBefore.slice(0, 8)} 变成 ${remoteAfter === "" ? "（不存在）" : remoteAfter.slice(0, 8)}，而程序没有执行过推送——子代理越权推送，或有人并行操作这条分支`,
    );
  }
  for (const line of await mainDirty()) {
    if (!mainBefore.includes(line)) out.push(`主检出 ${checkout} 多出改动：${line}——子代理写了任务 worktree 之外的路径`);
  }
  return out;
}
function wtDirFor(name: string): string {
  const slash = checkout.lastIndexOf("/");
  const parent = checkout.slice(0, slash);
  const base = checkout.slice(slash + 1);
  const type = branchTypeOf(name) === "" ? "chore" : branchTypeOf(name);
  return `${parent}/${base}-wt/${type}-${issueRef}-${branchSlugOf(name)}`;
}
// 有 PR 时的代码同步（配套规则 5）：本地落后快进、领先推送、分叉停并报告。返回空串表示已对齐。
async function syncToPrHead(prHead: string): Promise<string> {
  const local = await refreshHead();
  if (local === "") return `读不到任务 worktree 的 HEAD（${wtPath}）`;
  if (local === prHead) return "";
  const remoteBehindLocal = await isAncestor(prHead, local);
  const localBehindRemote = await isAncestor(local, prHead);
  if (localBehindRemote) {
    const ff = await runGit("快进到 PR 头", ["-C", wtPath, "merge", "--ff-only", `origin/${branch}`]);
    return ff.exitCode === 0 ? "" : `本地落后于 PR 头，但快进失败（worktree 可能有未提交改动）：${ff.stderr.slice(-400)}`;
  }
  if (remoteBehindLocal) {
    const p = await runPush(prHead);
    return p.exitCode === 0 ? "" : `本地有未推送的提交，但推送失败：${p.stderr.slice(-400)}`;
  }
  return `本地（${local.slice(0, 8)}）与 PR 头（${prHead.slice(0, 8)}）分叉——本地改写过历史。停并报告，不强推、不重置`;
}
async function siteStatus(): Promise<string> {
  const head = await refreshHead();
  const dirty = await dirtyLines();
  const lg = await runGit("读分支提交", ["-C", wtPath, "log", "--format=%h %s", "origin/main..HEAD"]);
  const commits = lg.exitCode === 0 ? parseLines(lg.stdout) : [];
  return [
    `- worktree：${wtPath}`,
    `- 分支：${branch}；HEAD：${head === "" ? "读不到" : head}`,
    `- 相对 origin/main 的提交（${commits.length} 个）${commits.length === 0 ? "：无" : ""}`,
    ...commits.slice(0, 30).map((c) => `  - ${c}`),
    `- 未提交改动（${dirty.length} 项）${dirty.length === 0 ? "：无" : ""}`,
    ...dirty.slice(0, 20).map((c) => `  - ${c}`),
  ].join("\n");
}

// ────────────────────────── 门禁（确定性闸门，无模型参与） ──────────────────────────
async function scriptNames(): Promise<Set<string>> {
  const pkgText = await trackedText("package.json");
  const out = new Set<string>();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(pkgText) as unknown;
  } catch {
    parsed = null;
  }
  const scripts = dig(parsed, ["scripts"]);
  if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)) {
    for (const k of Object.keys(scripts as Record<string, unknown>)) out.add(k);
  }
  return out;
}
// 门禁命令：仍是在任务 worktree 里跑 pnpm run <脚本>，只多给了 Node 堆上限——本机 8 GB，
// eslint 冷跑超默认堆会 OOM（CI 给 lint 步骤加堆是同一个原因）。
function gateScript(name: string): string {
  return `${SH_PATH_PREFIX}; NODE_OPTIONS=${GATE_NODE_OPTIONS} pnpm -C '${wtPath}' run ${name}`;
}
async function timedGate(step: string, name: string, script: string, timeoutMs: number): Promise<GateCmd> {
  const t0 = await runClock("命令开始时间");
  const r = await runSh(step, script, timeoutMs);
  const t1 = await runClock("命令结束时间");
  const seconds = String(Number(clockEpoch(t1)) - Number(clockEpoch(t0)));
  log(`${name}：退出码 ${r.exitCode}，耗时 ${seconds}s${r.rejected ? "（world.run 被拒）" : ""}`);
  return { name, exitCode: r.exitCode, seconds, tail: `${r.stdout}\n${r.stderr}`.slice(-OUTPUT_TAIL), rejected: r.rejected };
}
// 任务 worktree 没装依赖时先装（从任务分支新建的 worktree 不经过 task.sh，没有 pnpm install 这一步）。
async function installIfMissing(): Promise<{ ok: boolean; note: string }> {
  const probe = await runSh("检查依赖目录", `test -d '${wtPath}/node_modules'`, 60_000);
  if (probe.exitCode === 0) return { ok: true, note: "" };
  if (probe.exitCode !== 1) return { ok: false, note: `检查 node_modules 的命令没有正常结束：${probe.stderr.slice(-300)}` };
  log("任务 worktree 没有 node_modules：先 pnpm install --frozen-lockfile（不入库）");
  const r = await withRetry("安装依赖", (label) => runSh(label, `${SH_PATH_PREFIX}; pnpm -C '${wtPath}' install --frozen-lockfile`, INSTALL_TIMEOUT_MS));
  return r.exitCode === 0 ? { ok: true, note: "已安装依赖" } : { ok: false, note: `pnpm install 失败（瞬时错误已自动退避重试；退出码 ${r.exitCode}）：${r.stderr.slice(-600)}` };
}
// S11 的三道门（#21 阶段表）：typecheck:all → test:all → pnpm check。哪个仓没有前两个脚本
// 就不跑（essay-bulk / essay-product 的 package.json 里没有），pnpm check 是全量门禁。
async function runGates(): Promise<GateEvidence | null> {
  const scripts = await scriptNames();
  const specs: { name: string; script: string; timeoutMs: number }[] = [];
  if (scripts.has("typecheck:all")) specs.push({ name: "pnpm typecheck:all", script: "typecheck:all", timeoutMs: QUICK_GATE_TIMEOUT_MS });
  if (scripts.has("test:all")) specs.push({ name: "pnpm test:all", script: "test:all", timeoutMs: QUICK_GATE_TIMEOUT_MS });
  if (scripts.has("check")) specs.push({ name: "pnpm check", script: "check", timeoutMs: FULL_GATE_TIMEOUT_MS });
  if (specs.length === 0) return null;
  const startClock = await runClock("门禁开始时间");
  const head = await refreshHead();
  const ev: GateEvidence = { head, branch, startedAt: clockText(startClock), endedAt: "", passed: true, cmds: [] };
  for (const s of specs) {
    const cmd = await timedGate(`本地门禁 ${s.name}`, s.name, gateScript(s.script), s.timeoutMs);
    ev.cmds.push(cmd);
    if (cmd.exitCode !== 0) {
      ev.passed = false;
      break;
    }
  }
  const endClock = await runClock("门禁结束时间");
  ev.endedAt = clockText(endClock);
  return ev;
}
// CI 替代证据的补跑：CI 步骤里有、而 pnpm check 没带上的门禁（#65 点名 test:coverage 与 knip）。
// 本仓要补跑的脚本：按仓取清单；带 paths 过滤的只在 PR 改到匹配路径时才跑。改动清单读不到（changed 为 null）
// 时按改到了处理——宁多跑一项，不漏一项。
function supplementScriptsFor(repoName: string, changed: string[] | null): string[] {
  const base: string[] = SUPPLEMENT_SCRIPTS_BY_REPO[repoName] ?? DEFAULT_SUPPLEMENT_SCRIPTS;
  const cond: { script: string; paths: RegExp[] } | undefined = CONDITIONAL_SUPPLEMENTS[repoName];
  if (cond === undefined) return base;
  const touched = changed === null || changed.some((p) => cond.paths.some((re) => re.test(p)));
  return touched ? base : base.filter((s) => s !== cond.script);
}
// 替代证据没有覆盖的 CI 作业：没有就返回空串（评论里不出这一行）。
function ciNotSupplementedNote(repoName: string): string {
  const note: string | undefined = CI_NOT_SUPPLEMENTED[repoName];
  return note === undefined ? "" : `CI 里还有、这份替代证据**没有覆盖**的作业：${note}。本评论不对它下结论。`;
}
function supplementTableLines(cmds: GateCmd[]): string[] {
  return [
    "| 命令 | 退出码 | 耗时 |",
    "| --- | --- | --- |",
    ...(cmds.length === 0 ? ["| （没有需要补跑的门禁脚本） | — | — |"] : []),
    ...cmds.map((c) => `| ${c.name} | ${c.exitCode} | ${c.seconds}s |`),
  ];
}
async function runSupplements(): Promise<{ ok: boolean; cmds: GateCmd[] }> {
  const scripts = await scriptNames();
  const namesRun = await runGit("读改动文件清单（定补跑项）", ["-C", wtPath, "diff", "--name-status", "--no-renames", "origin/main...HEAD"]);
  const changed = namesRun.exitCode === 0 ? parseDiffNames(namesRun.stdout).map((e) => e.path) : null;
  const cmds: GateCmd[] = [];
  for (const name of supplementScriptsFor(repo, changed)) {
    if (!scripts.has(name)) continue;
    const cmd = await timedGate(`CI 替代证据补跑 pnpm ${name}`, `pnpm ${name}`, gateScript(name), FULL_GATE_TIMEOUT_MS);
    cmds.push(cmd);
    if (cmd.exitCode !== 0) break;
  }
  return { ok: cmds.every((c) => c.exitCode === 0), cmds };
}
function evidenceSummaryLines(ev: GateEvidence): string[] {
  return [
    `- 分支：\`${ev.branch}\`；HEAD：\`${ev.head}\`（已推送到任务分支）；基线：main@${gateBaseSha.slice(0, 8)}`,
    `- 起止：${ev.startedAt} → ${ev.endedAt}；本地门禁结论：**${ev.passed ? "PASS" : "FAIL"}**`,
    "- 门禁命令是在任务 worktree 里实跑的 \`pnpm run <脚本>\`，统一带 NODE_OPTIONS 堆上限（本机内存所限，与 CI 给 lint 加堆同理）；下面贴的是原始输出尾部，未经模型转述。",
    "",
    "| 命令 | 退出码 | 耗时 |",
    "| --- | --- | --- |",
    ...ev.cmds.map((c) => `| ${c.name} | ${c.exitCode} | ${c.seconds}s |`),
  ];
}
function evidenceRawLines(ev: GateEvidence): string[] {
  return [
    "",
    "<details><summary>原始输出尾部（程序截取）</summary>",
    "",
    ...ev.cmds.map((c) => `#### ${c.name}（退出码 ${c.exitCode}）\n\n\`\`\`\`\`text\n${c.tail.slice(-EVIDENCE_RAW_CHARS)}\n\`\`\`\`\``),
    "",
    "</details>",
  ];
}
function gateFailureText(cmds: GateCmd[]): string {
  return cmds
    .filter((c) => c.exitCode !== 0)
    .map((c) => `「${c.name}」退出码 ${c.exitCode}。输出尾部：\n\`\`\`text\n${c.tail.slice(-6000)}\n\`\`\``)
    .join("\n\n");
}
// S11 的模型调用（阶段表：门禁证据由 Flash 写；Flash 不可用时 MiMo；MiMo 不可用时 Flash）。程序已经实跑
// 完门禁并留下原始输出，模型只读输出写证据说明——喂给它的输出尾部按结论取舍：通过的命令只给结尾
// （没有失败可读），失败的命令给足失败现场。
function gateAskText(ev: GateEvidence, baseSha: string): string {
  return [
    `${repo}#${issueRef} 的任务分支 ${branch}（HEAD ${ev.head.slice(0, 8)}，基线 main@${baseSha.slice(0, 8)}）的本地门禁已由程序实跑完毕，结果如下。`,
    "",
    "【门禁结果（程序截取的原始输出尾部）】",
    ...ev.cmds.map(
      (c) =>
        `### ${c.name}（退出码 ${c.exitCode}，耗时 ${c.seconds}s${c.rejected ? "，命令超时或被拒" : ""}）\n\n\`\`\`text\n${c.tail.slice(-(c.exitCode === 0 ? GATE_ASK_PASS_CHARS : GATE_ASK_FAIL_CHARS))}\n\`\`\``,
    ),
    "",
    "任务：写一份如实的门禁证据说明（Markdown）：",
    "1. 第一行一句话结论：本地门禁 PASS 或 FAIL（与退出码一致——任何一条命令退出码非 0 就是 FAIL，全部为 0 才是 PASS）。",
    "2. 逐命令一行：命令、退出码、耗时、结论。",
    "3. 失败的命令逐个列出失败用例名 / 首条错误（文件:行），并判断是内容问题（代码或测试本身）还是环境阻断（依赖缺失、端口占用、网络、超时），给出该修哪里的线索。",
    "只依据上面给的输出，不臆测；PASS 时不要编造警告，第 3 点写「无」。",
    "",
    "输出格式：证据说明正文；最后尾块：",
    "<!--verdict",
    '{"gate": "PASS", "contentFailures": ["…"], "envBlocked": ""}',
    "-->",
    '字段说明：gate＝"PASS" 或 "FAIL"；contentFailures＝属于内容问题（代码或测试本身）的失败摘要，没有写 []；envBlocked＝环境阻断说明，没有写空串。',
  ].join("\n");
}
// 尾块与程序结果的对账：gate 必须等于程序按退出码得出的结论（任何一条非 0 即 FAIL）——路由只认退出码。
function gateNarrativeProblems(fields: Record<string, unknown>, ev: GateEvidence): string[] {
  const gate = fieldStrOr(fields, "gate", "");
  const truth = ev.passed ? "PASS" : "FAIL";
  if (gate !== "PASS" && gate !== "FAIL") return ["尾块 gate 只能是 PASS 或 FAIL"];
  return gate === truth ? [] : [`尾块 gate=${gate} 与程序的退出码结论（${truth}）不一致——结论以退出码为准，请对齐后再输出`];
}
// PR 评论里对应指定 HEAD 的本地门禁通过证据（续跑时内存里没有，从留痕回填）。同一 HEAD 上 S11 证据与 CI
// 替代证据（S15g）都在时取 S11——它才有逐命令的退出码与耗时；只有 S15g 时才退而取它。（实跑 #114 续跑时
// 原实现取了后发的 S15g，喂给独立验收的门禁摘要与出口的 verified 行都只剩补跑的 knip。）
function evidenceCommentFor(comments: PrCommentData[], head: string): PrCommentData | null {
  let gateHit: PrCommentData | null = null;
  let subHit: PrCommentData | null = null;
  for (const c of comments) {
    const t = parseTailFields(c.body);
    if (t === null || fieldStrOr(t, "gate", "") !== "PASS" || fieldStrOr(t, "head", "") !== head) continue;
    const stage = fieldStrOr(t, "stage", "");
    if (stage === "S11") gateHit = c;
    else if (stage === "S15g") subHit = c;
  }
  return gateHit === null ? subHit : gateHit;
}
function substituteCommentFor(comments: PrCommentData[], head: string): PrCommentData | null {
  let hit: PrCommentData | null = null;
  for (const c of comments) {
    const t = parseTailFields(c.body);
    if (t !== null && fieldStrOr(t, "stage", "") === "S15g" && fieldStrOr(t, "head", "") === head) hit = c;
  }
  return hit;
}
// 证据评论的摘要部分（<details> 之前）：喂给审查与验收节点的门禁结论。
function evidenceSummaryOf(commentBody: string): string {
  const cut = commentBody.indexOf("<details");
  return (cut === -1 ? commentBody : commentBody.slice(0, cut)).replace(/<!--[\s\S]*?-->/g, "").trim();
}
// 提交内容红线扫描（推送之前）。
// - 打回修订：禁入库文件、>5 MB 的文件。
// - 停点交人：契约锁清单在列文件或清单本身；改动行里出现 /v1/ 路径字面量（engine-service 对外面
//   ——路由写在源码里而不是路径段上，所以要扫内容；文档与测试里的提及不算）。
// - 只提示不拦：改动落在 engine-service 目录内（请合并前确认 /v1/* 对外面未变）。
async function redLineScan(): Promise<{ fixProblems: string[]; contractHits: string[]; notes: string[] }> {
  const fixProblems: string[] = [];
  const contractHits: string[] = [];
  const notes: string[] = [];
  const namesRun = await runGit("读改动文件清单", ["-C", wtPath, "diff", "--name-status", "--no-renames", "origin/main...HEAD"]);
  const entries = namesRun.exitCode === 0 ? parseDiffNames(namesRun.stdout) : [];
  if (namesRun.exitCode !== 0) contractHits.push(`读不到改动文件清单（git diff --name-status 失败）：${namesRun.stderr.slice(-200)}——无法完成红线扫描，停点交人核对`);
  const manifest = await trackedText("scripts/governance/contract-lock.manifest.json");
  const locked = manifest === "" ? [] : contractPaths(manifest);
  const treeRun = await runGit("读文件体积", ["-C", wtPath, "ls-tree", "-r", "-l", "HEAD"]);
  const sizes = new Map<string, number>();
  if (treeRun.exitCode === 0) {
    for (const line of treeRun.stdout.split("\n")) {
      const tab = line.indexOf("\t");
      if (tab === -1) continue;
      sizes.set(line.slice(tab + 1).trim(), Number(line.slice(0, tab).trim().split(/\s+/)[3]));
    }
  }
  const servicePaths: string[] = [];
  for (const d of entries) {
    if (d.status !== "D") {
      const why = forbiddenPathReason(d.path);
      if (why !== "") fixProblems.push(`${d.path}：${why}`);
      if (/(^|\/)engine-service\//.test(d.path)) servicePaths.push(d.path);
    }
    if (locked.includes(d.path)) contractHits.push(`${d.path}（契约锁清单在列文件；${d.status}）`);
    else if (/contract-lock\.[^/]*manifest\.json$/.test(d.path)) contractHits.push(`${d.path}（契约锁清单本身；${d.status}）`);
    const size = sizes.get(d.path);
    if (size !== undefined && size > MAX_BINARY_BYTES) fixProblems.push(`${d.path}：体积 ${size} 字节，超过 5 MB 上限`);
  }
  if (servicePaths.length > 0) {
    notes.push(
      `改动落在 engine-service 目录内（${servicePaths.slice(0, 10).join("、")}${servicePaths.length > 10 ? " 等" : ""}）——程序没有在改动行里发现 /v1/ 路径字面量；请合并前再确认 /v1/* 对外面（路由 / SSE 心跳 / 错误语义 / 超时）未变，或已过契约锁并知会兄弟仓。`,
    );
  }
  const contentRun = await runGit("读改动内容", [
    "-C",
    wtPath,
    "diff",
    "--unified=0",
    "--no-color",
    "origin/main...HEAD",
    "--diff-filter=AM",
    "--",
    ".",
    ":(exclude)docs",
    ":(exclude)*.md",
    ":(exclude)*.test.*",
    ":(exclude)*.spec.*",
    ":(exclude)tests",
  ]);
  if (contentRun.rejected) {
    contractHits.push("改动内容读不回来（diff 超过输出上限），确认不了 /v1/* 对外面有没有被改——停点交人核对");
  } else if (contentRun.exitCode !== 0) {
    contractHits.push(`读不到改动内容（git diff 失败）：${contentRun.stderr.slice(-200)}——确认不了 /v1/* 对外面有没有被改，停点交人核对`);
  } else {
    let file = "";
    let hit = false;
    for (const line of contentRun.stdout.split("\n")) {
      if (line.startsWith("+++ b/")) {
        file = line.slice(6);
        hit = false;
      } else if ((line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---")) {
        if (!hit && line.includes("/v1/")) {
          contractHits.push(`${file}：改动行里出现 /v1/ 路径字面量（engine-service 对外面）`);
          hit = true;
        }
      }
    }
  }
  return { fixProblems, contractHits, notes };
}
// 施工结果的程序校验：全部改动已提交、分支上有提交、提交标题合规、bug 先红后绿。
async function builderChecks(isBug: boolean): Promise<string[]> {
  const out: string[] = [];
  const dirty = await dirtyLines();
  if (dirty.length > 0) out.push(`worktree 还有未提交改动（必须全部提交）：${dirty.slice(0, 10).join("；")}`);
  if ((await commitCount()) === 0) out.push("任务分支上相对 origin/main 没有任何提交");
  const lg = await runGit("读提交标题", ["-C", wtPath, "log", "--format=%s", "--no-merges", "origin/main..HEAD"]);
  if (lg.exitCode !== 0) out.push("读不到分支上的提交标题");
  for (const s of parseLines(lg.stdout)) {
    const p = commitSubjectProblem(s);
    if (p !== "") out.push(p);
  }
  if (isBug) {
    const lp = await runGitLong(
      "读测试文件补丁",
      ["-C", wtPath, "log", "-p", "--format=@@C@@", "--no-merges", "origin/main..HEAD", "--", "*.test.*", "*.spec.*", "tests"],
      300_000,
      16_777_216,
    );
    if (lp.exitCode !== 0) out.push("读不到测试文件的提交补丁，无法确认 bug 的先红后绿");
    else out.push(...bugRedGreenProblems(lp.stdout));
  }
  out.push(...(await branchTrailerProblems()));
  return out;
}
// 修订结果的程序校验：改动全部提交、没有留在中间态的 rebase、新提交带署名 trailer。
async function fixerChecks(): Promise<string[]> {
  const out: string[] = [];
  const dirty = await dirtyLines();
  if (dirty.length > 0) out.push(`worktree 还有未提交改动（必须全部提交）：${dirty.slice(0, 10).join("；")}`);
  const st = await runGit("读 worktree 状态", ["-C", wtPath, "status"]);
  if (st.exitCode === 0 && /rebase in progress|You are currently rebasing/.test(st.stdout)) {
    out.push("worktree 里还留着进行中的 rebase——必须完成，或 git rebase --abort 回到干净状态，不得留在中间态");
  }
  out.push(...(await branchTrailerProblems()));
  return out;
}
// ────────────────────────── 运行期状态（主流程用） ──────────────────────────
let issueType = "";
let issueTitle = "";
let issueBody = "";
let pinnedPlan = ""; // 置顶方案栏（方案的唯一真身）
let decisionNotes: string[] = []; // issue 上的【拍板记录】评论（按时间序）
let curHead = ""; // 任务 worktree 的 HEAD（每次读 HEAD 时刷新）
let fixNote = ""; // 上一轮修订说明（增量再审时喂给审查员）
let knownP2Shown: string[] = []; // 已定 P2 的可读列表（喂给审查员防升格回锅）
let reviewedInRun = 0; // 本次运行内已做的内容审查轮数（同一评审员跨轮同一把标尺）
let reviseTotal = 0; // S14 修订的累计轮数（跨运行按 PR 评论续号）
let evidenceHead = ""; // 本地门禁证据对应的 HEAD
let evidenceText = ""; // 本地门禁证据摘要（命令 / 退出码 / 耗时），喂给后续节点
let gateBaseSha = ""; // 跑门禁时变基到的 origin/main（CI「基线同为红」要比对的提交）
let s15Items: Finding[] = []; // 最近一轮独立验收的条目（出口汇报用）
let ciLabel = ""; // 转 Ready 时采用的 CI 结论口径
let gateNotes: string[] = []; // 红线扫描的提示（不拦截），随门禁证据贴到 PR 上
let gaterSeq = 0;
let gateNarrativeText = ""; // S11 模型写的门禁证据说明（随 S11 证据贴到 PR 上）

// ────────────────────────── subagent persona ──────────────────────────
const PLANNER_SYSTEM = [
  "你是施工规划者：判断 issue 的方案够不够开工，不够就补出到「施工者拿着就能开工」的改动清单、测试点与越界边界。只出规划：不写代码、不拍板、不替提报人发明需求。方案栏（置顶评论）是方案的唯一真身，以它为准；每条事实断言要用只读命令核实过才能写。",
  "只读工作：禁止执行任何 gh / git 写命令，禁止创建、修改、删除任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。方案做不出来或指令互相矛盾时，如实说明并停下，不要硬编。",
].join("");
const BUILDER_SYSTEM = [
  "你是施工者：在指定 worktree 里按施工规划写代码与测试，严格按仓库的 AGENTS.md 与实现手册施工。",
  "纪律：按步提交；Conventional Commits 中文描述 type(scope): 做了什么——为什么，每个提交末尾加 trailer「AI-Agent: zcode」；每个提交能独立通过 typecheck；全部改动必须提交；只动 worktree 内的文件；禁止 push、禁止任何 gh 写命令、禁止 --no-verify；禁止提交 .env、密钥、数据文件与大二进制。" + DATA_ROOT_RULE,
  "红线（碰到就停，不要绕）：需要改 engine-service /v1/* 对外面或契约锁清单文件；需要 kernel import lab 或本仓 import 兄弟仓；方案与现场矛盾到无法开工——把已完成的工作提交好，在尾块 redLine 里写明。",
  "如果某项检查不可能通过，或指令互相矛盾，如实说明并停下，不要伪造通过。回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");
const WRITER_SYSTEM = [
  "你是 PR 文书：为任务分支写 Draft PR 的标题、正文与自审评论。只读工作：禁止改任何文件，禁止任何 gh / git 写命令。",
  "内容必须来自你实际读到的提交、diff、issue 与门禁证据——不虚构验证、不夸大完成度；没把握的地方如实写进「哪里没把握」。三段内容分别用指定的成对标记包裹，回答末尾必须有 <!--verdict ...--> 尾块。",
].join("");
const REVIEWER_SYSTEM = [
  "你是内容审查员，跨轮保持同一把评级标尺，只读。用「内容尺」审：diff 与验收标准逐条比对、测试是否真覆盖、是否越界。",
  "定级由动作定义，不由形容词：P0＝挡合并、必修再审；P1＝修一次或转出、本轮必须闭合；P2＝自动转出、不进终止计数。宁可错放 P2 不虚标 P0；本轮已定 P2 的条目下轮不得原 id 升格重提，除非出现新事实够到锚点。",
  "纪律：每条意见给位置（文件:行）、为什么错、可执行的一次性修法；P0 / P1 候选的事实断言必须自己用只读命令复现；增量再审只重开本轮碰过的面与上轮未闭合条目。禁止执行任何 gh / git 写命令，禁止改任何文件，不要自己跑全量门禁（证据已给）。",
  "回答第一行是裁决行；末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");
const FIXER_SYSTEM = [
  "你是修订者：只按给到的清单修订，清单之外的改动视为越界（下一轮审查会挡回）。在指定 worktree 里改，新提交用 Conventional Commits（fix(scope): 做了什么——为什么），每个提交末尾加 trailer「AI-Agent: zcode」，全部改动必须提交；禁止 push、禁止任何 gh 写命令、禁止 --no-verify；不碰施工红线。" + DATA_ROOT_RULE,
  "逐条如实说明怎么修的；修不了的写明原因，不要假装修好。如果某项修不了或指令互相矛盾，如实说明。回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");
const JUDGE_SYSTEM = [
  "你是独立验收人：不看 PR 的历史过程，只看 issue 的方案与最终代码，判断是否完成了最初的要求、范围内还有没有没修好的 P0 / P1。",
  "只读工作：禁止执行任何 gh / git 写命令，禁止改任何文件，禁止读 PR 评论、评审正文与自审（输入只限任务里给的材料）。" + DATA_ROOT_RULE,
  "需要起服务做验证时可以起，但只在临时数据目录上起；跑完清理进程、端口与临时目录。",
  "发现按「是否在 issue 范围内」分流，不按「是否新提出」分流：范围内的 P0 / P1 退回施工；范围内的 P2 开新 issue；范围外的发现只开讨论、不回退本 PR。issue 没写但你觉得该做的一律算范围外，不挡回。只提具体、可执行、值得单独处理的发现；泛泛的改进感想不要列。",
  "内容审查已定的条目不重新定级，只有确实不需要修的才列进 waived 并写明理由。回答第一行是明文结论；末尾必须有 <!--verdict ...--> 尾块。拿不准就如实报，不要放水。",
].join("");
const GATER_SYSTEM = [
  "你是门禁证据员：程序已经在任务 worktree 里实跑完本地门禁，把每条命令的退出码与原始输出尾部交给你。你只读这些结果，写一份如实的门禁证据说明：逐命令结论；失败的列出失败用例名与首条错误，并判断是内容问题（代码或测试本身）还是环境阻断（依赖缺失、端口占用、网络、超时）。",
  "只读工作：禁止改任何文件，禁止执行任何 gh / git 写命令，不要重跑全量门禁（程序已跑，退出码即结论）。结论必须与程序给的退出码一致：任何一条命令退出码非 0 就是 FAIL，全部为 0 才是 PASS。",
  "如果材料自相矛盾或看不懂，如实说明并停下，不要编。回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

// ────────────────────────── ask 文本 ──────────────────────────
function issueMaterial(): string {
  return [
    `【issue 标题】${issueTitle}`,
    "【issue 正文】",
    issueBody === "" ? "（空）" : issueBody,
    "【方案栏（置顶评论，方案的唯一真身）】",
    pinnedPlan === "" ? "（没有置顶方案栏）" : pinnedPlan,
    "【拍板记录（按时间序）】",
    decisionNotes.length === 0 ? "（无【拍板记录】评论）" : decisionNotes.map((d, i) => `— 拍板记录 ${i + 1} —\n${d}`).join("\n\n"),
  ].join("\n");
}
function findingsLines(items: Finding[]): string[] {
  return items.map((it) => `- ${it.id}（${it.level}）${it.title}｜位置：${it.where}｜为什么：${it.why}｜修法：${it.fix}`);
}
function plannerAsk(site: string): string {
  return [
    `为 ${repo}#${issueRef} 制定施工规划。`,
    issueMaterial(),
    "",
    "【现场】",
    site,
    "",
    "任务：判断上面的方案够不够开工。已含文件清单与验收映射的，只做核对并如实转写；不够的必须补出：改动清单（按文件 / 模块）、测试点、越界边界（明确不做什么）。施工中确需改方案的，写进 blocked（方案栏在 ready 之后只读，要改得回 proposal-revising 重走评审）。",
    `只读：可以读 ${checkout} 与 ${wtPath} 里的代码核实，禁止改任何文件，禁止任何 gh / git 写命令。仓库规则先读 worktree 里的 AGENTS.md 与 docs/实现手册（尤其协作规范 §4.2 的验收口径）。`,
    "",
    "输出格式：先写判断说明（方案够不够、补了什么）；然后施工规划全文（Markdown，至少含「改动清单」「测试点」「验收映射」「越界边界」四节）放在成对标记之间：",
    PLAN_BEGIN,
    "…施工规划…",
    PLAN_END,
    "最后是尾块：",
    "<!--verdict",
    '{"scope": ["改动点"], "acceptance": ["验收标准"], "out_of_scope": ["不做的事"], "blocked": ""}',
    "-->",
    "字段说明：scope＝改动点列表；acceptance＝逐条验收标准；out_of_scope＝明确不做的事；blocked＝开工前必须停下的原因（一个 PR 做不完需拆分 / 缺拍板 / 必须先改方案栏），没有就写空串。",
  ].join("\n");
}
function builderAsk(site: string, plan: string, returned: Finding[]): string {
  const lines = [
    returned.length > 0
      ? `独立验收把下面这些范围内的问题退回了施工，请在 worktree ${wtPath}（分支 ${branch}）里返工。`
      : `在 worktree ${wtPath}（分支 ${branch}）里按施工规划施工。`,
    `任务类型：${issueType}；issue：${repo}#${issueRef}「${issueTitle}」。`,
    "",
    "【施工规划】",
    plan === "" ? "（没有施工规划留痕：按 issue 方案栏与验收标准施工）" : plan,
  ];
  if (returned.length > 0) lines.push("", "【退回施工的条目】", ...findingsLines(returned));
  if (site !== "") lines.push("", "【现场】", site);
  lines.push(
    "",
    "要求：",
    "1. 开工前读 worktree 里的 AGENTS.md、CLAUDE.md 与实现手册相关卷，按仓库约定施工。",
    issueType === "bug"
      ? "2. 这是 bug：先写复现测试并在本地跑红确认，把复现测试单独提交并标 it.fails；修复提交把它翻回 it；最终测试为绿。"
      : "2. 先确认 issue 里的验收标准，再按清单实现，并为每条验收配测试。",
    "3. 提交规范：Conventional Commits 中文描述 type(scope): 做了什么——为什么，每个提交末尾加 trailer「AI-Agent: zcode」（协作规范 §11）；每个提交能独立通过 typecheck；按步拆分提交，不堆成一个提交。",
    "4. 全部改动必须提交（不留未提交改动）；禁止 push（推送由程序执行）；禁止任何 gh 写命令；禁止 --no-verify；只动 worktree 内的文件；禁止提交 .env、密钥、数据文件与大二进制。",
    "5. 红线（碰到就停，不要绕）：需要改 engine-service /v1/* 对外面或契约锁清单文件；需要 kernel import lab 或本仓 import 兄弟仓；方案与现场矛盾到无法开工。遇到红线：把已完成的工作提交好，在尾块 redLine 里写明。",
    `6. worktree 的环境准备（.env、测试夹具软链等）按仓库手册做，一律不入库；依赖没装就先 pnpm install。${DATA_ROOT_RULE}提交前自己跑定向测试与 typecheck 确认；全量门禁由程序在你之后执行，不必自己跑全量。`,
    "",
    "输出：施工说明（改了什么、怎么验证的、哪些没把握）；末尾尾块：",
    "<!--verdict",
    '{"done": true, "commits": 1, "redLine": ""}',
    "-->",
    "字段说明：done＝是否完成施工规划的全部改动点；commits＝本次新增的提交数；redLine＝碰到的红线说明（没有写空串）。",
  );
  return lines.join("\n");
}
function fixFormatAsk(problems: string[], what: string): string {
  return [
    `程序校验未过（${what}）：`,
    ...problems.map((p) => `- ${p}`),
    "",
    "请修正后重新输出完整说明与尾块。不要丢弃已完成的合规工作，只补缺或改正不合规的部分。",
  ].join("\n");
}
function writerAsk(site: string, plan: string, evidence: string, templateText: string): string {
  const commitType = TYPE_TO_COMMIT[issueType] === undefined ? "chore" : TYPE_TO_COMMIT[issueType];
  return [
    `为 ${repo}#${issueRef}「${issueTitle}」的任务分支写 Draft PR 的标题、正文与自审评论。`,
    `只读：读 worktree ${wtPath}（git -C ${wtPath} log origin/main..HEAD、git -C ${wtPath} diff origin/main...HEAD），读下面的 PR 模板与 issue 材料；禁止改任何文件，禁止任何 gh / git 写命令。`,
    issueMaterial(),
    "",
    "【施工规划】",
    plan === "" ? "（没有施工规划留痕：按 issue 方案栏与验收标准写）" : plan,
    "",
    "【本地门禁证据】",
    evidence,
    "",
    "【现场】",
    site,
    "",
    "【PR 模板（.github/pull_request_template.md）】",
    templateText === "" ? "（仓库没有 PR 模板：正文至少含「关联」「变更摘要」「agent 自审」「验证」四节）" : templateText,
    "",
    "要求：",
    `- 标题符合 Conventional Commits（type 用 ${commitType}，可带 scope），一句话写清做了什么。`,
    `- 正文严格按模板：模板里每个「## 」节标题原样保留并填实，模板里的提示注释（<!-- … -->）全部删掉；「关联」节只写一行 Closes #${issueRef}，不得出现其他 Closes / Fixes / Resolves；「契约与不变量检查」逐项如实勾选；「验证」节只写确实跑过的命令与结果（以本地门禁证据为准）；末尾 footer 写「AI-Agent: zcode」。`,
    "- 自审评论分四段：改了什么（按包 / 模块）；怎么验证（命令 + 结果）；哪里没把握 / 需要维护者重点看；与 issue 验收标准逐条对照。内容必须来自你实际读到的提交与 diff，不虚构、不夸大。",
    "",
    "输出格式（三段内容各用成对标记包裹，标记各占一行）：",
    PR_TITLE_BEGIN,
    "…标题…",
    PR_TITLE_END,
    PR_BODY_BEGIN,
    "…正文…",
    PR_BODY_END,
    REVIEW_BEGIN,
    "…自审评论…",
    REVIEW_END,
    "最后尾块：",
    "<!--verdict",
    '{"selfReview": true}',
    "-->",
  ].join("\n");
}
function reviewAsk(round: number, firstInRun: boolean, priorText: string, evidence: string, site: string): string {
  const lines = [
    `对 ${repo}#${issueRef}「${issueTitle}」的任务分支做 PR 侧第 ${round} 轮内容审查。`,
    `只读：读 worktree ${wtPath} 的改动（git -C ${wtPath} diff origin/main...HEAD、git -C ${wtPath} log origin/main..HEAD），逐条对照 issue 的方案与验收标准；禁止改任何文件，禁止任何 gh / git 写命令，不要自己跑全量门禁（证据已给；为核实断言跑定向测试可以）。${DATA_ROOT_RULE}`,
    issueMaterial(),
    "",
    "【本轮门禁证据】",
    evidence,
    "",
    "【现场】",
    site,
  ];
  if (round > 1) {
    if (firstInRun) {
      lines.push("", "【此前各轮意见与修订（按时间序）——增量再审：只重开此后碰过的面与未闭合条目，未碰的面不重审】", priorText === "" ? "（取不到）" : priorText);
    } else {
      lines.push("", "【上一轮之后的修订说明】", fixNote === "" ? "（取不到）" : fixNote);
    }
  }
  lines.push(
    "",
    knownP2Shown.length === 0 ? "【已定 P2（不得原 id 升格重提）】无" : `【已定 P2（不得原 id 升格重提）】${knownP2Shown.join("；")}`,
    "",
    "审查内容（内容尺）：① diff 与验收标准逐条比对；② 测试是否真覆盖（bug 的复现测试是否真红过）；③ 是否越界（超出 issue 范围的改动）。",
    "定级（按动作，不按形容词）：P0＝挡合并、必修再审；P1＝修一次或转出、本轮必须闭合；P2＝自动转出、不进终止计数。宁可错放 P2 不虚标 P0。已定 P2 的条目不得原 id 升格重提；确有新事实够到锚点的，用新 id 另起条目并在 of 里填旧条目 id。上一轮提出、这一轮确认已闭合的条目不再列。",
    "纪律：每条意见给位置（文件:行）、为什么错、可执行的一次性修法；P0 / P1 候选的事实断言自己用只读命令复现；另列「核对无误（抽查实录）」与「环境阻断（非本 PR 缺陷）」。修法要落在修订者做得到的事上：它不许发评论，但它的修订说明会由程序原样发到 PR——要求补证据就写「把证据写进修订说明」，不要写「自己发评论」；需要另一台设备或维护者本人才能做的验证，写明转出给维护者。",
    "",
    "输出格式：",
    "第一行是裁决行，形如「零 P0、P1 ×N → 退回修一次」或「零 P0、P1 全闭」；然后是评审正文（P0-1 / P1-1 / P2-1 编号，每条：标题 → 位置 → 为什么错 → 修法）；然后是隐藏清单（程序要读，GitHub 不渲染；没有发现也要输出空数组）：",
    FINDINGS_BEGIN,
    '[{"id":"P1-1","of":"","level":"P1","scope":"in","title":"…","where":"…","why":"…","fix":"…","acceptance":"…"}]',
    FINDINGS_END,
    "最后尾块：",
    "<!--verdict",
    '{"p0": 0, "p1": 0, "p2": 0}',
    "-->",
    "尾块计数必须与清单条数逐级相等；本轮仍在的条目沿用上一轮的 id；P2 条目的 fix 写改法、acceptance 写转出后的验收口径（转办 task 靠这两项直达 ready）。",
  );
  return lines.join("\n");
}
function fixAsk(reason: string, site: string): string {
  const lines = [`在 worktree ${wtPath}（分支 ${branch}）里修订。`];
  if (todo.length > 0) {
    lines.push("", "【必须修的条目（只改这些面；清单之外的改动视为越界，下一轮审查会挡回）】", ...findingsLines(todo));
  }
  if (reason !== "") lines.push("", "【本轮修订的直接原因】", reason);
  lines.push(
    "",
    "【现场】",
    site,
    "",
    `要求：新提交用 Conventional Commits（fix(scope): 做了什么——为什么），每个提交末尾加 trailer「AI-Agent: zcode」，全部改动必须提交；禁止 push、禁止任何 gh 写命令、禁止 --no-verify；不碰施工红线（/v1/* 对外面、契约锁清单文件、kernel import lab、本仓 import 兄弟仓）；逐条说明怎么修的；修不了的如实写明原因，不要假装修好。${DATA_ROOT_RULE}`,
    "如果给到了 rebase 任务：在 worktree 里执行 git rebase origin/main 并解决冲突，完成后不得留下进行中的 rebase。",
    "如果给的是门禁 / 钩子失败：修的是代码或测试本身，不得用 --no-verify、SKIP_PUSH_CHECK、放宽断言或删测试的方式过关。",
    "关于「贴证据」类修法：你的修订说明会由程序原样发到 PR 上（标题【执行处置】S14 修订说明），你自己不许发评论。所以修法里要求「把证据贴到 PR」「发执行处置评论」的，把证据原文（命令、输出、时间、位置）写进这份修订说明就算完成，并在尾块 fixed 里列出该条。确实做不到的（需要第二台设备、需要维护者本人操作、需要改方案）如实写明并移交，列入 unfixed。",
    "",
    "输出：修订说明（逐条：改了什么、在哪、怎么验证）；末尾尾块：",
    "<!--verdict",
    '{"fixed": ["P1-1"], "unfixed": []}',
    "-->",
    "字段说明：fixed＝已修的条目 id；unfixed＝没修成的条目 id（原因写进修订说明）。没有待修条目（只因门禁、冲突或 CI 失败而修订）时两栏都写 []。",
  );
  return lines.join("\n");
}
function judgeAsk(s13List: string, evidence: string, base: string, head: string): string {
  return [
    `对 ${repo}#${issueRef}「${issueTitle}」做独立验收。`,
    `只读：在 worktree ${wtPath} 里看最终代码——git -C ${wtPath} diff ${base}...${head}（base 是变基后的 origin/main，head 是 PR 头）；禁止改任何文件，禁止任何 gh / git 写命令，禁止读 PR 评论、评审正文与自审（输入只限本任务给的材料）。可以跑定向测试核实。${DATA_ROOT_RULE}`,
    "",
    "【输入白名单】",
    "一、issue 方案与验收标准：",
    issueMaterial(),
    "",
    "二、门禁结果：",
    evidence,
    "",
    "三、内容审查提出的 P0 / P1 清单（只用于对账：已提出的条目是否闭合、有没有修好）：",
    s13List === "" ? "（内容审查各轮均未提出 P0 / P1）" : s13List,
    "",
    "【判定】",
    "- 验收标准逐条对照，每条给证据位置（文件:行或测试名）。",
    "- 发现按「是否在 issue 范围内」分流：范围内＝方案与验收标准覆盖的改动与行为，此外一律范围外。",
    "- 范围内的 P0 / P1 → 退回施工；范围内的 P2 及以下 → 开新 issue；范围外的发现（issue 没写的东西 / 改动引入的新风险 / 方案太薄的意见）→ 开讨论，不回退本 PR。范围外的阻塞性问题（方案前提本身有问题）也只开讨论，不终止本 PR。",
    "- issue 没写但你觉得该做的，一律算范围外，不挡回。",
    "- 内容审查已定的条目不重新定级；只有确实不需要修的，把它的 id 列进 waived 并在正文写明理由。内容审查提过、你认为其实没修好的，用新 id（S15-n）列出并在 of 里填旧条目 id。",
    "",
    "输出格式：",
    "第一行是明文结论：「可合并」或「退回施工」；然后是验收正文；然后是隐藏清单（程序要读，GitHub 不渲染；没有发现也要输出空数组）：",
    FINDINGS_BEGIN,
    '[{"id":"S15-1","of":"","level":"P1","scope":"in","title":"…","where":"…","why":"…","fix":"…","acceptance":"…"}]',
    FINDINGS_END,
    'id 用 S15-1、S15-2…；范围外条目 scope 写 "out"，fix 写建议怎么讨论或处理；范围内的 P2 的 fix 与 acceptance 会直接成为转办 issue 的改法与验收口径。',
    "最后尾块：",
    "<!--verdict",
    '{"acceptanceMet": true, "mergeable": true, "waived": []}',
    "-->",
    "mergeable 必须满足：验收标准全部满足，且范围内没有未豁免的 P0 / P1；尾块与隐藏清单必须说得通（验收未全满足就必须有范围内的 P0 / P1 条目，反之亦然）。",
  ].join("\n");
}

// ────────────────────────── verdict 获取（三层：解析 → 重问一次 → 停） ──────────────────────────
// 任何一层都不产生新判断。不做 issue-to-ready 的第 3 层「换模型提取」：那一层在 MiMo 上不稳
// （code-factory#20），本 workflow 缺尾块时宁可停下上报，也不拿提取结果去路由。
async function obtainFields(holder: Agent, firstRaw: string, need: FieldNeed[]): Promise<Obtained | null> {
  const t1 = extractTail(firstRaw);
  if (t1.json !== null) {
    const f1 = tryParseFields(t1.json);
    if (f1 !== null && fieldsValid(f1, need)) return { fields: f1, body: t1.body, json: JSON.stringify(f1) };
  }
  const fieldList = need.map((n) => `${n.key}（${kindName(n.kind)}）`).join("、");
  const retryRaw = await holder.ask<string>(
    [
      "你上一条回答末尾缺少合格的 verdict 尾块（或字段类型不对）。不要重新做判断、不要改变结论，只在回答最末尾原样补一个尾块。",
      `需要的字段：${fieldList}`,
      "格式：",
      "<!--verdict",
      '{"<字段>": <值>, ...}',
      "-->",
    ].join("\n"),
  );
  const t2 = extractTail(retryRaw);
  if (t2.json !== null) {
    const f2 = tryParseFields(t2.json);
    if (f2 !== null && fieldsValid(f2, need)) {
      return { fields: f2, body: t1.body !== "" ? t1.body : t2.body, json: JSON.stringify(f2) };
    }
  }
  return null;
}
async function obtainMarked(holder: Agent, firstRaw: string, begin: string, end: string): Promise<MarkedPayload | null> {
  const m1 = extractMarked(firstRaw, begin, end);
  if (m1.text.length > 0) return m1;
  const retryRaw = await holder.ask<string>(
    `你上一条回答缺少成对的 ${begin} / ${end} 标记（或标记内为空）。不要改变内容，重新按格式完整输出：说明文字、${begin} 与 ${end} 包裹的完整内容、verdict 尾块。`,
  );
  const m2 = extractMarked(retryRaw, begin, end);
  if (m2.text.length > 0) return m2;
  return null;
}

// ────────────────────────── 转出与讨论 ──────────────────────────
// P2 转出（协作规范 §7 档一）：每个条目开一个转办 task，三字段齐（改法 + 验收口径）直达 ready，
// 缺改法或缺验收的打 status:new 待分诊；每轮预算 TRANSFER_CAP_PER_ROUND 个，超预算降为仅记录。
// 先开 issue 再发登记评论；开不出就如实返回失败，由调用方在转 Ready 前拦住（不静默）。
async function transferP2(items: Finding[], source: string, reviewUrl: string): Promise<{ ok: boolean; lines: string[] }> {
  const fresh = items.filter((it) => !transferred.includes(it.id));
  if (fresh.length === 0) return { ok: true, lines: [] };
  const lines: string[] = [];
  let ok = true;
  const singles = fresh.slice(0, TRANSFER_CAP_PER_ROUND);
  const rest = fresh.slice(TRANSFER_CAP_PER_ROUND);
  for (const it of singles) {
    const threeFields = it.fix !== "" && it.acceptance !== "";
    const labels = threeFields ? ["type:task", "status:ready", "source:agent"] : ["type:task", "status:new", "source:agent"];
    const res = await createIssue(`转办：${it.title}`, transferBody(it, `${source}（${reviewUrl}）`), labels);
    if (!res.ok) {
      ok = false;
      lines.push(`- ${it.id}「${it.title}」：开转办 issue 失败——${res.note}`);
      continue;
    }
    transferred.push(it.id);
    lines.push(
      `- ${it.id}「${it.title}」→ 转办 task ${res.url === "" ? "（未取到链接）" : res.url}${threeFields ? "" : "（缺改法或验收口径，按 status:new 待分诊）"}${res.note === "" ? "" : `（${res.note}）`}`,
    );
  }
  for (const it of rest) {
    transferred.push(it.id);
    lines.push(`- ${it.id}「${it.title}」：超出每轮转办预算（≤ ${TRANSFER_CAP_PER_ROUND} 个），降为仅记录。改法：${it.fix === "" ? "（未给）" : it.fix}`);
  }
  return { ok, lines };
}
// 内容审查历轮提过的 P2 是否都已闭环（开了转办 task 或仅记录）——续跑后内存里没有，从留痕回填后补转。
async function ensureP2Transferred(): Promise<{ ok: boolean; lines: string[] }> {
  const pr = prNumber > 0 ? await fetchPr(prNumber) : null;
  if (pr === null) return { ok: false, lines: ["读不到 PR 评论，无法核对内容审查的 P2 是否都已转出"] };
  const reviews = commentsOfStage(pr.comments, "S13");
  const pending: Finding[] = [];
  let sourceUrl = pr.url;
  for (const c of reviews) {
    const items = parseFindings(c.body) ?? [];
    for (const it of items) if (it.level === "P2" && !transferred.includes(it.id)) pending.push(it);
    if (items.some((it) => it.level === "P2")) sourceUrl = c.url === "" ? sourceUrl : c.url;
  }
  if (pending.length === 0) return { ok: true, lines: [] };
  const res = await transferP2(pending, `${pr.url} 的内容审查`, sourceUrl);
  if (res.lines.length > 0) {
    const posted = await postCommentTo("pr", "【执行处置】P2 转出登记", res.lines.join("\n"), "程序（无模型调用）", prBaseline(), JSON.stringify({ stage: "transfer", ids: pending.map((it) => it.id) }));
    if (posted === "") res.lines.push("- 转出登记评论发布失败");
  }
  return res;
}
// 范围外发现开讨论（S15 定稿：不回退 PR）；开不出的原样带回，由调用方写进评论请人工转开。
// 上一程已开过讨论的条目（续跑回填）不再开：续做收尾只补开没开成的。
async function discussOutliers(items: Finding[], issueLink: string): Promise<{ lines: string[]; leftover: Finding[] }> {
  const lines: string[] = [];
  const leftover: Finding[] = [];
  const fresh = undiscussedOutliers(items, [...discussedBefore, ...discussed]);
  if (fresh.length === 0) return { lines, leftover };
  const target = await discussTarget();
  if (target === null) return { lines, leftover: fresh };
  const source = { model: MODELS.judge, base: prBaseline() };
  for (const it of fresh) {
    if (discussed.length >= DISCUSS_CAP_PER_RUN) {
      leftover.push(it);
      continue;
    }
    const d = await createDiscussion(target, `[${repo}#${issueRef}] ${it.title}`, discussionBody(it, issueLink, prUrl, source));
    if (d.url === "" || d.id === "") {
      leftover.push(it);
      lines.push(`- ${it.id}「${it.title}」：讨论开不出，请人工转开（内容见本评论的隐藏清单）`);
    } else {
      discussed.push(it.id);
      const labeled = await labelDiscussion(d.id);
      lines.push(`- ${it.id}「${it.title}」→ 讨论 ${d.url}${labeled ? "" : "（status:needs-decision 标签没打上，请人工补）"}`);
    }
  }
  return { lines, leftover };
}

// ────────────────────────── 小工具 ──────────────────────────
function stripMarked(text: string, begin: string, end: string): string {
  return text.replace(new RegExp(`${begin}[\\s\\S]*?${end}`), "").trim();
}
function stageOf(body: string): string {
  const t = parseTailFields(body);
  return t === null ? "" : fieldStrOr(t, "stage", "");
}
function countLevel(items: Finding[], level: string): number {
  return items.filter((it) => it.level === level).length;
}
function isBlocking(it: Finding): boolean {
  return it.level === "P0" || it.level === "P1";
}
// 长评论的摘要：取 <details> 之前、去掉隐藏块、限长——喂给审查员回顾此前各轮时用。
function briefOf(body: string, maxChars: number): string {
  const cut = body.indexOf("<details");
  const text = (cut === -1 ? body : body.slice(0, cut)).replace(/<!--[\s\S]*?-->/g, "").trim();
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…（以下从略）` : text;
}
function findingsForReport(items: Finding[]): Record<string, string>[] {
  return items.map((it) => ({
    where: it.where,
    what: `${it.level}（${it.scope === "in" ? "issue 范围内" : "issue 范围外"}）：${it.title}`,
    evidence: it.why,
    status: "unconfirmed",
    severity: it.level === "P0" ? "high" : it.level === "P1" ? "medium" : "low",
  }));
}

// ────────────────────────── 停点与出口 ──────────────────────────
function attemptsSummary(): string {
  return `steps=${steps}，reviewRounds=${reviewRound}，fixRounds=${fixRounds}（S14 ${reviseTotal}、S15 退回 ${s15Returns}；本次运行入口时 ${fixRoundsAtStart}）`;
}
function stopPointLine(): string {
  const prPart = prExists ? `PR #${prNumber}${prUrl === "" ? "" : `（${prUrl}）`}` : "尚未开 PR";
  const wtPart = wtPath === "" ? "未建任务 worktree" : `任务 worktree ${wtPath}（分支 ${branch}）`;
  return `当前停在：issue status:${currentLabel}；${prPart}；${wtPart}。`;
}
function verifiedLines(): string[] {
  return [
    "入口校验、分支推送、标签迁移、循环路由与评论渲染全部由程序执行；推送只指向自己的任务分支",
    "本地门禁由程序实跑（typecheck / test / check，退出码即结论），证据是原始输出尾部，未经模型转述",
    "每个判断节点的 verdict 尾块经程序解析并与条目清单对账（缺失走「解析 → 重问 → 停」）",
    "提交内容在推送前经程序扫描（禁入库文件、体积上限、契约锁清单与 /v1/*）",
  ];
}
function notCoveredLines(): string[] {
  return [
    "合并由维护者执行，本 workflow 不合并；合并后的收尾（清旧标签）需重跑本 workflow 完成",
    "方案与代码的判断质量由各节点的独立上下文保证，脚本不做二次事实复核",
    "生产数据根（仓根指向生产数据卷的软链及其目标）的写防护只有任务文本约束，没有机械门禁——子代理经软链写入不留 git 痕迹，事后核对看不到",
  ];
}
function stoppedReturn(conclusion: string, reason: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    conclusion,
    findings: [],
    issue: issueNum,
    repo,
    pr: prNumber,
    stopped: true,
    reason,
    attempts: attemptsSummary(),
    ...extra,
    verified: verifiedLines(),
    notCovered: notCoveredLines(),
  };
}
// 停点说明：发【情况说明】到 PR（已开）或 issue，不改标签。纯事实通报，不请求动作。
async function stopWithNotice(title: string, lines: string[], extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const target: "pr" | "issue" = prExists && prNumber > 0 ? "pr" : "issue";
  const body = [
    "ready-to-merged workflow 在此停止。原因与证据：",
    "",
    ...lines.map((l) => `- ${l}`),
    "",
    stopPointLine(),
    "续跑方式：排除原因后直接重跑本 workflow——入口按 PR 评论里最新的 verdict 尾块断点切入，已完成的环节不会重做。",
    "本条为情况说明，不请求动作；后续由维护者决定。",
  ].join("\n");
  const posted = await postCommentTo(target, title, body, "程序（无模型调用）", target === "pr" ? prBaseline() : baseline, null);
  if (posted === "") log("停止说明评论发布失败");
  const reason = lines.join("；");
  report({ event: "停止", issue: issueNum, repo, pr: prNumber, title, reason });
  return stoppedReturn(`${repo}#${issueNum}${prNumber > 0 ? `（PR #${prNumber}）` : ""} 推进停止：${reason}`, reason, extra);
}
// 入口校验不通过：未做任何写入，也不在 issue 留言（参数 / 标签不对是调用方的问题）。
function entryRejected(reason: string): Record<string, unknown> {
  log(`入口校验不通过，停止（未做任何写入，不在 issue 留言）：${reason}`);
  report({ event: "入口校验不通过", issue: issueNum, repo, reason });
  return {
    conclusion: `${repo}#${issueNum} 入口校验不通过，未做任何写入：${reason}`,
    findings: [],
    issue: issueNum,
    repo,
    pr: prNumber,
    stopped: true,
    reason,
    verified: [],
    notCovered: ["全部——入口即停"],
  };
}
// 护栏触发：issue 置为 status:blocked + 【情况说明】。blocked 只给工作单元卡死（等拍板 / 依赖 / 同题 3 败）。
async function enterBlocked(reason: string, lines: string[]): Promise<Record<string, unknown>> {
  const moved = await moveStatus(currentLabel, "blocked");
  const blockedSet = moved.ok;
  if (blockedSet) log(`${repo}#${issueRef}：status:${currentLabel} → status:blocked`);
  else log(`打 status:blocked 失败——失败在「${moved.failedStep}」；stderr 尾部：${moved.stderrTail}；读回标签：${moved.labelsRead ? moved.labels.join("、") : "读不到真实标签"}`);
  const body = [
    blockedSet
      ? "ready-to-merged workflow 触发护栏，已把 issue 置为 status:blocked。原因与证据："
      : "ready-to-merged workflow 触发护栏，但打 status:blocked 失败——issue 仍在真实标签上，需人工补打。原因与证据：",
    "",
    ...lines.map((l) => `- ${l}`),
    ...(blockedSet ? [] : [`- 打 blocked 失败在「${moved.failedStep}」；gh stderr 尾部：${moved.stderrTail === "" ? "（空）" : moved.stderrTail}`]),
    "",
    blockedSet
      ? "当前停在：status:blocked（本次运行止于该状态）。"
      : `当前停在（读自 issue 真实标签）：${realStatusLabel(moved)}——打 blocked 未完成。`,
    `解除方式：由维护者处理完后摘掉 blocked，把标签改回 status:${currentLabel} 再重跑本 workflow。`,
    stopPointLine(),
    "本条为情况说明，不请求动作；blocked 仅用于工作单元卡死，解除是外部事件。",
  ].join("\n");
  const target: "pr" | "issue" = prExists && prNumber > 0 ? "pr" : "issue";
  const posted = await postCommentTo(target, "【情况说明】ready-to-merged 置为 blocked", body, "程序（无模型调用）", target === "pr" ? prBaseline() : baseline, null);
  if (posted === "") log("blocked 说明评论发布失败");
  report({ event: "置为 blocked", issue: issueNum, repo, pr: prNumber, reason, labels: moved.labels, labelsRead: moved.labelsRead });
  const trueStatus = blockedSet ? "blocked" : moved.labelsRead && statusLabelsOf(moved.labels).length === 1 ? statusOf(moved.labels) : "";
  return stoppedReturn(
    blockedSet
      ? `${repo}#${issueNum}${prNumber > 0 ? `（PR #${prNumber}）` : ""} 已按护栏置为 status:blocked：${reason}`
      : `${repo}#${issueNum} 触发护栏，但打 status:blocked 失败（${moved.failedStep}），标签现状见情况说明评论：${reason}`,
    reason,
    { finalStatus: blockedSet ? "blocked" : trueStatus === "" ? "标签现状不明（见情况说明）" : trueStatus },
  );
}
async function capStop(): Promise<Record<string, unknown>> {
  return await stopWithNotice("【情况说明】ready-to-merged 停止：调度步数超过硬上限", [
    `外层调度循环已执行 ${steps} 步仍未到达出口（硬上限 ${STEP_CAP} 步）`,
    `尝试统计：${attemptsSummary()}`,
  ]);
}
// 合并后收尾（阶段表 S15 行「合并后 Closes + 清旧标签」；事实底座缺口 1）：issue 已由 Closes 关闭，
// 这里只清残留的 status:* 标签。
async function mergedCleanup(prNum: number, prLink: string): Promise<Record<string, unknown>> {
  const now = await fetchIssue();
  const leftovers = now === null ? [] : statusLabelsOf(now.labels);
  if (now === null) log("合并后清理：读不到 issue 的当前标签");
  const removed: string[] = [];
  const failed: string[] = [];
  for (const label of leftovers) {
    const rm = await withRetry(`摘旧标签 ${label}`, (l) => runGh(l, removeLabelArgv(issueNum, label)));
    if (rm.exitCode === 0 || removedLabelAbsent(rm.stderr)) removed.push(label);
    else failed.push(`${label}：${rm.stderr.slice(-200)}`);
  }
  report({ event: "合并后清理", issue: issueNum, repo, pr: prNum, removed, failed });
  const unreadable = now === null ? ["issue 的当前标签读不到，无法确认是否还有残留的 status:* 标签"] : [];
  return {
    conclusion:
      failed.length === 0 && unreadable.length === 0
        ? `${repo}#${issueNum} 的任务 PR #${prNum} 已合并（${prLink}），issue 已由 Closes 关闭；残留的旧状态标签清掉 ${removed.length} 个${removed.length === 0 ? "（本来就没有残留）" : ""}。`
        : `${repo}#${issueNum} 的任务 PR #${prNum} 已合并，但合并后收尾没做完，需人工处理：${[...failed, ...unreadable].join("；")}`,
    findings: [],
    issue: issueNum,
    repo,
    pr: prNum,
    stopped: false,
    reason: failed.length === 0 && unreadable.length === 0 ? "合并后收尾完成" : "合并后收尾部分完成",
    verified: removed.length === 0 && now === null ? [] : [`逐个摘除 status:* 标签并按 gh 退出码确认（摘掉 ${removed.length} 个）`],
    notCovered: [...failed, ...unreadable],
  };
}
// ────────────────────────── 主流程用的辅助 ──────────────────────────
function refOf(m: ChosenModel): ModelRef {
  const r = GEN_REFS[m.role][m.id];
  if (r === undefined) throw new Error(`generated-models 缺 ${m.role} / ${m.id}`);
  return r;
}
function taskShScript(force: boolean): string {
  return `${SH_PATH_PREFIX}; cd '${checkout}' && AGENT_NAME='${AGENT_LABEL}' scripts/collab/task.sh new ${issueRef}${force ? " --force" : ""}`;
}
// 回修订：S14 → S11 重跑门禁 → 进（增量）内容审查 → 独立验收；S12 不重复（PR 没开时才补开）。
// 修订轮次上限（#21 配套规则 2 的上限 3 轮，S15 退回也计入）在这里统一把关：S14 修订与 S15 退回累计满 REVISE_CAP 轮
// 还要再修 → blocked 出口，不升级模型（维护者 2026-12-14 定；AGENTS.md 禁止清单：同一问题尝试超过 3 次仍失败 → 停，
// issue 留言 + status:blocked）。维护者解除 blocked 后重跑，每次运行再给一轮（见 reviseCapReached）。
async function blockForReviseCap(what: string, blockLines: string[]): Promise<Record<string, unknown>> {
  return enterBlocked(`${what}：累计修订 ${fixRounds} 轮（S14 修订 ${reviseTotal}、独立验收退回 ${s15Returns}）仍没过关`, [
    ...blockLines,
    `修订轮次上限 ${REVISE_CAP} 轮（#21 配套规则 2、4：S14 修订与独立验收退回施工合计），修订不升级模型（维护者 2026-12-14 定）；同一问题尝试超过 3 次仍失败 → 停（AGENTS.md 禁止清单）。换个思路或由维护者接手后，摘掉 blocked 重跑——每次重跑再给一轮修订，仍不过再停。`,
  ]);
}
// 回修订：S14 → S11 重跑门禁 → 进（增量）内容审查 → 独立验收；S12 不重复（PR 没开时才补开）。
// 返回 null 表示已排进队列。
async function routeToRevise(what: string, blockLines: string[]): Promise<Record<string, unknown> | null> {
  if (reviseCapReached(fixRounds, fixRoundsAtStart)) return await blockForReviseCap(what, blockLines);
  queue = prExists ? ["S14", "S11", "S13", "S15"] : ["S14", "S11", "S12", "S13", "S15"];
  return null;
}
// S9 的施工规划发在 issue 上；续跑时内存里没有，从留痕回填。
function planFromComments(comments: IssueCommentData[]): string {
  let plan = "";
  for (const c of comments) {
    const m = extractMarked(c.body, PLAN_BEGIN, PLAN_END);
    if (m.text !== "") plan = m.text;
  }
  return plan;
}
// PR 标题 / 正文 / 自审三段的程序校验。
function prDraftProblems(title: string, body: string, review: string, headings: string[]): string[] {
  const out: string[] = [];
  if (title === "" || body === "" || review === "") out.push("标题、正文、自审三段都要有（各自放在成对标记之间，标记内不能为空）");
  const sp = commitSubjectProblem(title);
  if (title !== "" && sp !== "") out.push(sp.replace("提交标题", "PR 标题"));
  const want = TYPE_TO_COMMIT[issueType] === undefined ? "" : TYPE_TO_COMMIT[issueType];
  const m = /^([a-z]+)(\(|:)/.exec(title);
  if (want !== "" && m !== null && m[1] !== want) out.push(`PR 标题的 type 应为 ${want}（issue 是 type:${issueType}），实际是 ${m[1]}`);
  if (body !== "") out.push(...prBodyProblems(body, headings));
  return out;
}
// 评审正文里的裁决行：前几行里第一行同时提到 P0 与 P1 的。
function verdictLineOf(text: string): string {
  for (const line of text.split("\n").filter((l) => l.trim() !== "").slice(0, 5)) {
    if (/P0/.test(line) && /P1/.test(line)) return line;
  }
  return "";
}
function reviewProblems(items: Finding[] | null, fields: Record<string, unknown>, text: string): string[] {
  if (items === null) return ["回答里没有成对的 findings 标记（隐藏清单）——没有发现也要给空数组"];
  const p0 = fieldIntOr(fields, "p0", 0);
  const p1 = fieldIntOr(fields, "p1", 0);
  return [...findingsProblems(items, p0, p1, fieldIntOr(fields, "p2", 0)), ...verdictLineProblems(verdictLineOf(text), p0, p1)];
}
function blockingOf(items: Finding[], waived: string[]): Finding[] {
  return items.filter((it) => it.scope === "in" && isBlocking(it) && !waived.includes(it.id));
}
// 独立验收的清单校验 + 尾块与清单的一致性（mergeable 由「验收全满足且范围内无未豁免 P0 / P1」推出）。
function judgeProblems(items: Finding[] | null, fields: Record<string, unknown>): string[] {
  if (items === null) return ["回答里没有成对的 findings 标记（隐藏清单）——没有发现也要给空数组"];
  const out: string[] = [];
  const ids = new Set<string>();
  for (const it of items) {
    if (it.id === "" || ids.has(it.id)) out.push(`条目 id 缺失或重复：${it.id}`);
    ids.add(it.id);
    if (["P0", "P1", "P2"].includes(it.level) === false) out.push(`${it.id}：level 只能是 P0 / P1 / P2`);
    if (["in", "out"].includes(it.scope) === false) out.push(`${it.id}：scope 只能是 in（issue 范围内）/ out（范围外）`);
    if (it.title === "" || it.where === "" || it.why === "") out.push(`${it.id}：title / where / why 不能为空`);
    if (it.scope === "in" && isBlocking(it) && it.fix === "") out.push(`${it.id}：范围内的 P0 / P1 必须给修法`);
  }
  const acceptanceMet = fieldBoolOr(fields, "acceptanceMet", false);
  const blocking = blockingOf(items, readStringArray(fields["waived"]));
  if (!acceptanceMet && blocking.length === 0) out.push("尾块 acceptanceMet=false，但隐藏清单里没有范围内的 P0 / P1 条目——验收未满足必须落到条目上");
  const mergeable = fieldBoolOr(fields, "mergeable", false);
  const derived = acceptanceMet && blocking.length === 0;
  if (mergeable !== derived) {
    out.push(`尾块 mergeable=${mergeable} 与「验收全满足且范围内无未豁免 P0 / P1」推出的结论（${derived}）不一致——请对齐后再输出`);
  }
  return out;
}
// 内容审查历轮提出的 P0 / P1（去重，按时间序）——S15 只拿清单对账，不拿裁决正文。
function s13ListText(comments: PrCommentData[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of commentsOfStage(comments, "S13")) {
    const t = parseTailFields(c.body);
    const round = t === null ? 0 : fieldIntOr(t, "round", 0);
    for (const it of parseFindings(c.body) ?? []) {
      if (!isBlocking(it) || seen.has(it.id)) continue;
      seen.add(it.id);
      lines.push(`- ${it.id}（第 ${round} 轮提出，内容审查后续轮次已判闭合）${it.title}｜位置：${it.where}｜当时的修法：${it.fix}`);
    }
  }
  return lines.join("\n");
}
function mergeableVerdictFor(comments: PrCommentData[], head: string): PrCommentData | null {
  let hit: PrCommentData | null = null;
  for (const c of commentsOfStage(comments, "S15")) {
    const t = parseTailFields(c.body);
    if (t !== null && fieldBoolOr(t, "mergeable", false) && fieldStrOr(t, "head", "") === head) hit = c;
  }
  return hit;
}
async function postEvidenceComment(ev: GateEvidence): Promise<string> {
  const body = [
    ...(gateNarrativeText === ""
      ? []
      : [
          "门禁证据说明（S11 模型只读下面的原始输出写成的；结论以程序记录的退出码为准）：",
          "",
          gateNarrativeText,
          "",
        ]),
    "程序记录（退出码即结论；以下未经模型转述）：",
    ...evidenceSummaryLines(ev),
    ...(gateNotes.length > 0 ? ["", "提示（程序不拦截，请合并前过目）：", ...gateNotes.map((n) => `- ${n}`)] : []),
    ...evidenceRawLines(ev),
  ].join("\n");
  const tail = JSON.stringify({
    stage: "S11",
    gate: "PASS",
    head: ev.head,
    branch: ev.branch,
    base: gateBaseSha,
    cmds: ev.cmds.map((c) => c.name),
  });
  return await postCommentTo("pr", "【执行处置】S11 本地门禁证据（PASS）", body, gateNarrativeText === "" ? "程序（无模型调用）" : MODELS.build, `${ev.branch}@${ev.head.slice(0, 8)}`, tail);
}
// S11 的模型调用：门禁证据员读原始输出写证据说明；尾块 gate 与程序的退出码对账，两次都对不上或取不到 → null。
async function obtainGateNarrative(ev: GateEvidence): Promise<{ text: string } | null> {
  gaterSeq += 1;
  const gater = agent(`门禁证据员-${gaterSeq}`, { system: GATER_SYSTEM, model: refOf(TIER.build) });
  const need: FieldNeed[] = [
    { key: "gate", kind: "str" },
    { key: "contentFailures", kind: "strlist" },
    { key: "envBlocked", kind: "str" },
  ];
  let raw = await gater.ask<string>(gateAskText(ev, gateBaseSha));
  let got = await obtainFields(gater, raw, need);
  if (got !== null) {
    const problems = gateNarrativeProblems(got.fields, ev);
    if (problems.length > 0) {
      raw = await gater.ask<string>(fixFormatAsk(problems, "S11 门禁证据的程序校验"));
      got = await obtainFields(gater, raw, need);
      if (got !== null && gateNarrativeProblems(got.fields, ev).length > 0) got = null;
    }
  }
  if (got === null) return null;
  return { text: fitText(stripVerdictBlocks(got.body), 6000) };
}
async function closeTheBooks(items: Finding[], issueLink: string): Promise<{ p2Closed: boolean; lines: string[]; leftover: Finding[]; discussedNow: string[]; transferredNow: string[] }> {
  const inP2 = items.filter((it) => it.scope === "in" && it.level === "P2" && !transferred.includes(it.id));
  const inRes = inP2.length > 0 ? await transferP2(inP2, `${prUrl} 的独立验收`, prUrl) : { ok: true, lines: [] };
  const before = discussed.length;
  const transferredBefore = transferred.length;
  const disc = await discussOutliers(
    items.filter((it) => it.scope === "out"),
    issueLink,
  );
  const s13Res = await ensureP2Transferred();
  return {
    p2Closed: inRes.ok && s13Res.ok,
    lines: [...inRes.lines, ...disc.lines, ...s13Res.lines],
    leftover: disc.leftover,
    discussedNow: discussed.slice(before),
    transferredNow: transferred.slice(transferredBefore),
  };
}

// ────────────────────────── CI 三态与替代口径 ──────────────────────────
type CiState = "PASS" | "FAIL" | "NOT_RUN" | "RUNNING";
type CiSettle =
  | { kind: "go"; label: string; viaCi: boolean }
  | { kind: "running" }
  | { kind: "revise"; failureText: string }
  | { kind: "stop"; reason: string };
async function ciFailureText(runs: CiRun[]): Promise<string> {
  const out: string[] = [];
  for (const id of failedRunIds(runs).slice(0, 3)) {
    const r = await runGhLong("读 CI 失败日志", ["run", "view", String(id), "-R", repo, "--log-failed"], 300_000);
    out.push(
      r.exitCode === 0
        ? `run ${id} 的失败日志尾部：\n\`\`\`text\n${r.stdout.slice(-6000)}\n\`\`\``
        : `run ${id} 的日志读不到（gh run view 退出码 ${r.exitCode}）：${r.stderr.slice(-300)}`,
    );
  }
  return out.join("\n\n");
}
// 读 CI 三态并给出下一步（#21「CI 三态与替代口径」的程序侧要求）：PASS 放行；进行中等待（最多
// waitRounds 轮）；NOT_RUN、或 FAIL 且基线同为 FAIL → 用本地全量门禁替代（先找 PR 评论里的证据，
// 再补跑 CI 独有门禁，结果贴回 PR）；FAIL 且基线不为红 → 等同 CI 红，回 S14；两者都找不到 → 停在人这一侧。
async function settleCi(prHead: string, waitRounds: number): Promise<CiSettle> {
  const unreadable = (what: string): CiSettle => ({ kind: "stop", reason: `读不到 ${what} 的 Actions run（gh api actions/runs?head_sha=… 失败；瞬时错误已自动退避重试）——CI 结论判不了，不自动推进` });
  let runs = await ciRunsFor(prHead);
  if (runs === null) return unreadable(`PR 头 ${prHead.slice(0, 8)}`);
  let state: CiState = ciStateOf(runs);
  for (let round = 1; round <= waitRounds && state === "RUNNING"; round++) {
    log(`CI 还在跑，等 60 秒后再读（${round}/${waitRounds}）`);
    await runSleep(CI_WAIT_SECONDS);
    runs = await ciRunsFor(prHead);
    if (runs === null) return unreadable(`PR 头 ${prHead.slice(0, 8)}`);
    state = ciStateOf(runs);
  }
  if (state === "RUNNING") return { kind: "running" };
  let baselineState: "PASS" | "FAIL" | "NONE" = "NONE";
  if (state === "FAIL") {
    if (gateBaseSha === "") {
      return { kind: "stop", reason: "CI 是 FAIL，但本地门禁证据里没有记录基线提交，判断不了失败是否先于本 PR 存在" };
    }
    const baseRuns = await ciRunsFor(gateBaseSha);
    if (baseRuns === null) return unreadable(`基线提交 ${gateBaseSha.slice(0, 8)}`);
    baselineState = ciBaselineOf(baseRuns);
  }
  const action = ciAction(state, baselineState, evidenceHead === prHead);
  if (state === "PASS") return { kind: "go", label: "PASS（CI 绿）", viaCi: true };
  if (action === "revise") {
    return {
      kind: "revise",
      failureText: [
        `CI 在 PR 头 ${prHead.slice(0, 8)} 上是 FAIL，而基线 ${baseline} 上${baselineState === "PASS" ? "是 PASS" : "没有 FAIL 结论"}——是本 PR 引入的失败，等同 CI 红：不得转 Ready，修复后重跑门禁并更新证据。`,
        "",
        await ciFailureText(runs),
      ].join("\n"),
    };
  }
  // 走到这里：NOT_RUN，或 FAIL 且基线同为 FAIL——以本地全量门禁替代（内存里没有证据就到 PR 评论里找，再没有就停）
  const prNow = await fetchPr(prNumber);
  if (prNow === null) return { kind: "stop", reason: "CI 没有有效结论，需要本地替代证据，但读不到 PR 评论" };
  const prev = substituteCommentFor(prNow.comments, prHead);
  const ciKind = state === "NOT_RUN" ? "NOT_RUN" : "FAIL_BASELINE_RED";
  const label =
    state === "NOT_RUN" ? "NOT_RUN → 以本地 pnpm check（含补跑）结果替代" : "FAIL（基线同为 FAIL）→ 以本地 pnpm check（含补跑）结果替代";
  if (prev !== null) return { kind: "go", label, viaCi: false };
  const evComment = evidenceCommentFor(prNow.comments, prHead);
  if (evComment === null) {
    return { kind: "stop", reason: `CI 没有有效结论（${state}），而 PR 评论里找不到 PR 头 ${prHead.slice(0, 8)} 的本地门禁证据——不自动推进` };
  }
  const t = parseTailFields(evComment.body);
  const cmds = t === null ? [] : readStringArray(t["cmds"]);
  if (!cmds.includes("pnpm check")) {
    return {
      kind: "stop",
      reason: "CI 没有有效结论，而本地证据里没有跑过全量 pnpm check（只跑 typecheck / test 不构成合规替代证据）——停在人这一侧，不自动推进",
    };
  }
  const sub = await runSupplements();
  if (sub.cmds.some((c) => c.rejected)) {
    return { kind: "stop", reason: "补跑 CI 替代证据（CI 步骤里有、pnpm check 没带上的门禁）时命令超时或被拒" };
  }
  if (!sub.ok) {
    return {
      kind: "revise",
      failureText: [
        `CI 没有有效结论（${state === "NOT_RUN" ? "NOT_RUN" : "FAIL 且基线同为 FAIL"}），按替代口径需要本地全量门禁全绿；补跑的 CI 独有门禁失败了：`,
        "",
        gateFailureText(sub.cmds),
      ].join("\n"),
    };
  }
  const title =
    state === "NOT_RUN" ? "【情况说明】CI 未运行，以本地 pnpm check 结果替代" : "【情况说明】CI 为 FAIL 且基线同为 FAIL，以本地 pnpm check 结果替代";
  const body = [
    `- 这不是 CI 通过。PR 头 \`${prHead.slice(0, 8)}\` 上的 CI 结论是 **${state === "NOT_RUN" ? "NOT_RUN（没有有效 run：未创建 / 全部跳过 / 无法启动）" : "FAIL"}**；基线 ${baseline} 上的 CI 结论是 FAIL——失败先于本 PR 存在。`,
    "- 替代证据（#21「CI 三态与替代口径」）：",
    `  1. 全量 \`pnpm check\` 已在任务分支 worktree 内实跑并通过——见 ${evComment.url === "" ? "S11 本地门禁证据评论" : evComment.url}（记录的 HEAD 与 PR 头一致，且已推送）。`,
    "  2. 补跑 CI 步骤里有、`pnpm check` 没带上的门禁（对照本仓 `.github/workflows/` 逐项核对后定的清单）：",
    "",
    ...supplementTableLines(sub.cmds),
    ...(ciNotSupplementedNote(repo) === "" ? [] : ["", `  3. ${ciNotSupplementedNote(repo)}`]),
    "",
    "后续：额度恢复后以 CI 为准——CI 随后跑红视为新事实，重开增量评审（本地绿不构成对 CI 红的豁免；基线仍为红的不因此重开）。",
    "",
    "<details><summary>补跑的原始输出尾部（程序截取）</summary>",
    "",
    ...sub.cmds.map((c) => `#### ${c.name}（退出码 ${c.exitCode}）\n\n\`\`\`\`\`text\n${c.tail.slice(-EVIDENCE_RAW_CHARS)}\n\`\`\`\`\``),
    "",
    "</details>",
  ].join("\n");
  const tail = JSON.stringify({
    stage: "S15g",
    gate: "PASS",
    head: prHead,
    branch,
    base: gateBaseSha,
    ci: ciKind,
    cmds: [...cmds, ...sub.cmds.map((c) => c.name)],
  });
  const posted = await postCommentTo("pr", title, body, "程序（无模型调用）", `${branch}@${prHead.slice(0, 8)}`, tail);
  if (posted === "") return { kind: "stop", reason: "CI 替代证据评论发布失败——替代证据必须落在 PR 上才算闭环，不自动推进" };
  return { kind: "go", label, viaCi: false };
}

// ============================================================================
// 主流程
// ============================================================================

// ────────────────────────── 阶段一：读取 issue 并确定起点（只读） ──────────────────────────
phase("读取 issue 并确定起点");
const issueLink = `https://github.com/${repo}/issues/${issueNum}`;
const entryIssue = await fetchIssue();
if (entryIssue === null) {
  return entryRejected(`读不到 ${repo}#${issueNum}（gh issue view 失败；瞬时错误已自动退避重试，最多 ${CMD_RETRY_CAP} 次）——检查 issue 编号是否存在、本机 GitHub 连通性与 gh 登录态`);
}
issueTitle = entryIssue.title;
issueBody = entryIssue.body;
issueType = typeOf(entryIssue.labels);
const entryStatus = statusOf(entryIssue.labels);
const entryStatusLabels = statusLabelsOf(entryIssue.labels);
currentLabel = entryStatus === "" ? "in-progress" : entryStatus;
const baseRun = await withRetry("取远端 main 基线", (label) => runGh(label, ["api", `repos/${repo}/commits/main`, "--jq", ".sha"]));
if (baseRun.exitCode !== 0) {
  return entryRejected(`取不到远端 main 基线（gh api repos/${repo}/commits/main 失败；瞬时错误已自动退避重试）：${baseRun.stderr.slice(-300)}`);
}
mainSha = baseRun.stdout.trim();
baseline = `main@${mainSha.slice(0, 8)}`;
const prHits = await findPr();
if (prHits === null) {
  return entryRejected(`查找任务 PR 失败（gh pr list --search "Closes #${issueNum}" in:body 失败；瞬时错误已自动退避重试）`);
}
const openHits = prHits.filter((h) => h.state === "open");
if (openHits.length > 1) {
  return entryRejected(
    `正文带 Closes #${issueNum} 的开放 PR 有 ${openHits.length} 个（${openHits.map((h) => `#${h.number} ${h.headRefName}`).join("、")}）——请维护者先收敛到一个`,
  );
}
const mergedHit = prHits.find((h) => h.state === "merged");
const closedHit = prHits.find((h) => h.state === "closed");
const prHit: PrHit | null = openHits.length === 1 ? openHits[0] : null;

// 任务 PR 已合并：issue 已由 Closes 关闭，只做收尾（清残留的旧状态标签）。
if (prHit === null && mergedHit !== undefined) {
  phase("合并后清掉旧状态标签");
  return await mergedCleanup(mergedHit.number, mergedHit.url);
}

const entryProblems: string[] = [];
if (entryIssue.state !== "open") entryProblems.push(`issue 状态是 ${entryIssue.state}，不是 open`);
if (entryStatusLabels.length !== 1) {
  entryProblems.push(`status:* 标签应恰好一个（实际 ${entryStatusLabels.length === 0 ? "没有" : entryStatusLabels.join("、")}）`);
}
if (!ALL_TYPES.includes(issueType)) {
  entryProblems.push(`没有可施工的 type:* 标签（实际：${issueType === "" ? "无" : issueType}；可施工的是 ${ALL_TYPES.join(" / ")}）`);
}
if (entryStatus !== "ready" && entryStatus !== "in-progress") {
  entryProblems.push(
    `issue ${entryStatus === "" ? "没有 status 标签" : `是 status:${entryStatus}`}，还没到 status:ready——意图 / 复现 / 方案 / gate 归 issue-to-ready`,
  );
}
if (prHit === null && closedHit !== undefined) {
  entryProblems.push(`任务 PR #${closedHit.number} 已关闭但未合并——重开该 PR，或由维护者确认后另起`);
}
if (entryProblems.length > 0) return entryRejected(entryProblems.join("；"));

// 模型三档（#21「模型分工与降级表」）：两个以上模型同时不可用 → S8 之前发 blocked 评论停住，不硬跑。
const tierPicked = selectTier(GEN_INVENTORY);
if (!tierPicked.ok) {
  if (GEN_INVENTORY.length === 0) return entryRejected(tierPicked.problems.join("；"));
  return await enterBlocked(`模型清单不满足本次运行：${tierPicked.problems.join("；")}`, [
    "只剩一个模型时独立审查在结构上不可能存在，「零 P0 + P1 全闭」会变成一句空话，所以不在这种情况下开工（#21 降级表 §五）。",
    "模型清单由启动时的 ListModels 生成；等缺的模型恢复可用后重跑即可，不需要改脚本。",
  ]);
}
const TIER = tierPicked.sel;
const MODELS = { build: TIER.build.id, planner: TIER.planner.id, reviewer: TIER.reviewer.id, judge: TIER.judge.id };
const MREF = { planner: refOf(TIER.planner), reviewer: refOf(TIER.reviewer), judge: refOf(TIER.judge) };
for (const note of TIER.notes) log(note);
log(
  `模型档：${TIER.tier}；施工 / 门禁证据 / 修订 ${MODELS.build}；施工规划 / 自审 ${MODELS.planner}；内容审查 ${MODELS.reviewer}；独立验收 ${MODELS.judge}；S14 修订与独立验收退回合计满 ${REVISE_CAP} 轮还要再修即 blocked，不升级模型`,
);

// ────────────────────────── 阶段二：S8 接手与续跑同步 ──────────────────────────
phase("接手任务并准备工作区");
pinnedPlan = await fetchPinnedPlan();
decisionNotes = entryIssue.comments.filter((c) => firstLineOf(c.body).startsWith("【拍板记录】")).map((c) => c.body);
const owner = handoffOwnerOf(entryIssue.comments);
if (entryStatus === "in-progress" && !owner.includes("ready-to-merged workflow")) {
  return await stopWithNotice("【情况说明】ready-to-merged 未接手：issue 不是本 workflow 接手的", [
    `issue 已是 status:in-progress，但最新接手评论的署名是「${owner === "" ? "没有带 AI-Agent 署名的接手评论" : owner}」，不是本 workflow`,
    "按 AGENTS.md：issue 已是 status:in-progress 且不是自己接手的 → 停，报告维护者。本次运行没有做任何改动。",
  ]);
}
const coCheck = await runGit("校验主检出", ["-C", checkout, "rev-parse", "--git-common-dir"]);
if (coCheck.exitCode !== 0) {
  return await stopWithNotice("【情况说明】ready-to-merged 停止：主检出不可用", [`在 ${checkout} 执行 git 失败：${coCheck.stderr.slice(-300)}`]);
}
const fetched = await withRetry("拉取远端", (label) => runGitLong(label, ["-C", checkout, "fetch", "origin"], FETCH_TIMEOUT_MS, OUTPUT_TAIL));
if (fetched.exitCode !== 0) {
  return await stopWithNotice("【情况说明】ready-to-merged 停止：拉取远端失败", [`git fetch origin 失败（瞬时错误已自动退避重试）：${fetched.stderr.slice(-400)}`]);
}
const localBranches = await branchesForIssue("heads");
const remoteBranches = await branchesForIssue("remotes");
const hasBranch = localBranches.length > 0 || remoteBranches.length > 0;

// 无分支、无 PR：S8 正常路径——task.sh new 建 worktree 与分支、打 status:in-progress、留接手评论、装依赖。
// issue 已是 in-progress 且确认是本 workflow 的接手时用 --force（只建 worktree，不改标签、不留评论）。
if (prHit === null && !hasBranch) {
  const ts = await runSh("建任务 worktree", taskShScript(entryStatus === "in-progress"), TASK_SH_TIMEOUT_MS);
  if (ts.exitCode === 3) {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：接手时发现 issue 已被另一路接手", [
      "task.sh new 在换标签前重读发现 issue 已成 status:in-progress，并已回滚刚建的 worktree 与分支",
      "本 workflow 没有留下任何改动；由接手的那一路继续。",
    ]);
  }
  if (ts.exitCode !== 0) {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：task.sh new 失败", [`退出码 ${ts.exitCode}${ts.rejected ? "（world.run 被拒）" : ""}；输出尾部：${ts.stdout.slice(-1200)}\n${ts.stderr.slice(-600)}`]);
  }
  const locals = await branchesForIssue("heads");
  if (locals.length !== 1) {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：建完 worktree 后定位不到任务分支", [
      `按 issue 号匹配到的本地分支：${locals.length === 0 ? "无" : locals.join("、")}`,
      `task.sh 输出尾部：${ts.stdout.slice(-800)}`,
    ]);
  }
  branch = locals[0];
  currentLabel = "in-progress";
}

// 续跑：定任务分支（有 PR 用 PR 头的分支；没有就按 issue 号找）。
if (branch === "") {
  if (prHit !== null) {
    branch = prHit.headRefName;
  } else {
    const cands = localBranches.length > 0 ? localBranches : remoteBranches;
    if (cands.length > 1) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：issue 对应多个候选任务分支", [
        `按 issue #${issueNum} 匹配到 ${cands.length} 个分支：${cands.join("、")}——请维护者先收敛到一个`,
      ]);
    }
    branch = cands.length === 1 ? cands[0] : "";
  }
  if (branch === "") {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：找不到任务分支", [`没有找到形如 type/${issueNum}-slug 的分支，也没有任务 PR`]);
  }
  const bp = branchProblemForIssue(branch);
  if (bp !== "") {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：任务分支名不合规", [bp]);
  }
}
const wtList = await worktreeList();
const wtHit = wtList.find((w) => w.branch === branch);
if (wtHit === undefined) {
  // 有分支但本地没有 worktree：从任务分支新建，不调 task.sh new（它只会从 origin/main 开新分支）
  const dir = wtDirFor(branch);
  const add = await runGitLong("从任务分支建 worktree", ["-C", checkout, "worktree", "add", dir, branch], WORKTREE_ADD_TIMEOUT_MS, OUTPUT_TAIL);
  if (add.exitCode !== 0) {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：任务 worktree 建不出来", [`git worktree add ${dir} ${branch} 失败：${add.stderr.slice(-500)}`]);
  }
  wtPath = dir;
  log(`从任务分支新建了 worktree：${dir}（依赖在 S11 门禁前补装）`);
} else {
  wtPath = wtHit.path;
}
log(`任务 worktree：${wtPath}（分支 ${branch}）`);

// 有 PR：按 PR 头做代码同步（本地落后快进 / 领先推送 / 分叉停并报告）。
if (prHit !== null) {
  prNumber = prHit.number;
  prUrl = prHit.url;
  prExists = true;
  const syncNote = await syncToPrHead(prHit.headRefOid);
  if (syncNote !== "") {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：本地 worktree 与 PR 头对不上", [
      syncNote,
      "按配套规则 5：两边分叉就停并报告，不强推、不重置。",
    ]);
  }
}

// 续跑起点：有 PR 按 PR 评论里最新的 verdict 尾块（配套规则 5）；有分支无 PR 看分支上有没有东西。
let start: Step = "S9";
const startNotes: string[] = [];
planText = planFromComments(entryIssue.comments);
if (prHit !== null) {
  const pr0 = await fetchPr(prNumber);
  if (pr0 === null) {
    return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到任务 PR", [`PR #${prNumber}（${prUrl}）读取失败（瞬时错误已自动退避重试）`]);
  }
  const rs = resumeStart(pr0.comments, pr0.headRefOid);
  start = rs.start;
  startNotes.push(rs.note);
  const s13s = commentsOfStage(pr0.comments, "S13");
  reviewRound = s13s.length;
  reviseTotal = commentsOfStage(pr0.comments, "S14").length;
  for (const c of s13s) {
    for (const it of parseFindings(c.body) ?? []) {
      if (it.level === "P2") {
        knownP2.push(...findingKey(it));
        knownP2Shown.push(`${it.id}「${it.title}」`);
      }
    }
  }
  const tails = tailsOf(pr0.comments);
  // 修订累计回填：S14 修订 + 判了退回施工的独立验收，各算一轮；起点是 S10 时那次退回算本程的一轮
  fixRounds = fixRoundsFromTails(tails);
  fixRoundsAtStart = fixRoundsAtStartOf(start, fixRounds);
  s15Returns = tails.filter((t) => fieldStrOr(t, "stage", "") === "S15" && !fieldBoolOr(t, "mergeable", false)).length;
  // 已开过讨论的范围外发现、已闭环的 P2：续跑补登记时不重复开
  for (const t of tails) {
    for (const id of readStringArray(t["discussed"])) if (!discussedBefore.includes(id)) discussedBefore.push(id);
  }
  for (const id of transferredFromComments(pr0.comments)) if (!transferred.includes(id)) transferred.push(id);
  if (start === "S14") {
    const last = s13s[s13s.length - 1];
    if (last !== undefined) todo = (parseFindings(last.body) ?? []).filter(isBlocking);
  }
  if (start === "S10") {
    const s15s = commentsOfStage(pr0.comments, "S15");
    const last = s15s[s15s.length - 1];
    if (last !== undefined) {
      const t = parseTailFields(last.body);
      const waived = t === null ? [] : readStringArray(t["waived"]);
      todo = blockingOf(parseFindings(last.body) ?? [], waived);
    }
  }
} else {
  const dirty0 = await dirtyLines();
  const commits0 = await commitCount();
  start = commits0 === 0 && dirty0.length === 0 ? "S9" : "S11";
  startNotes.push(start === "S9" ? "分支上是空的，从施工规划开始" : "分支上已有内容：保留未提交改动，不重置，从本地门禁接续");
  if (start === "S11" && planText === "") startNotes.push("issue 上没有施工规划留痕：S12 的自审按提交与 issue 验收标准写");
}

let queue: Step[] = queueFrom(start, prExists);
log(`起点 ${start}：${startNotes.join("；")}。待执行：${queue.join(" → ")}`);

// ────────────────────────── 调度循环：S9 – S15 ──────────────────────────
// 程序化优先：每一步做什么、下一步去哪全由程序决定；模型只产正文与 verdict 尾块。
while (queue.length > 0) {
  const step = queue[0];
  queue = queue.slice(1);
  steps += 1;
  if (steps > STEP_CAP) return await capStop();
  log(`进入 ${step}（第 ${steps} 步）`);

  if (step === "S9") {
    phase("制定施工规划");
    plannerSeq += 1;
    const planner = agent(`施工规划者-${plannerSeq}`, { system: PLANNER_SYSTEM, model: MREF.planner });
    const site = await siteStatus();
    const raw = await planner.ask<string>(plannerAsk(site));
    const got = await obtainMarked(planner, raw, PLAN_BEGIN, PLAN_END);
    if (got === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：施工规划取不到", ["S9 的回答两次都没有成对的 plan 标记（或标记内为空）"]);
    }
    const tail = await obtainFields(planner, raw, [
      { key: "scope", kind: "strlist" },
      { key: "acceptance", kind: "strlist" },
      { key: "out_of_scope", kind: "strlist" },
      { key: "blocked", kind: "str" },
    ]);
    if (tail === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：施工规划的 verdict 取不到", ["S9 的回答两次都没有合格的 verdict 尾块（scope / acceptance / out_of_scope / blocked）"]);
    }
    const scope = readStringArray(tail.fields["scope"]);
    const acceptance = readStringArray(tail.fields["acceptance"]);
    const outOfScope = readStringArray(tail.fields["out_of_scope"]);
    const blocked = fieldStrOr(tail.fields, "blocked", "");
    report({
      event: "S9 施工规划",
      issue: issueNum,
      repo,
      scope,
      acceptance,
      outOfScope,
      blocked,
      plan: got.text,
    });
    if (blocked !== "") {
      return await enterBlocked(`施工规划判定开工前必须停下：${blocked}`, [
        `施工规划者的说明：${got.outside.slice(0, 2000)}`,
        "解除方式（按原因三选一）：一个 PR 做不完 → 在 issue 评论建议拆分后另开 task；缺拍板 → 补【拍板记录】；要改方案 → 回 proposal-revising 改方案栏重走评审。",
      ]);
    }
    if (scope.length === 0 || acceptance.length === 0) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：施工规划没有改动点或验收标准", [
        `scope ${scope.length} 项、acceptance ${acceptance.length} 条——施工者拿着没法开工`,
        `施工规划者的说明：${got.outside.slice(0, 1500)}`,
      ]);
    }
    planText = got.text;
    // 规划落在 issue 上（此时还没有 PR）：全程留痕，也是续跑时回填规划的来源。
    const planUrl = await postCommentTo(
      "issue",
      "【执行处置】S9 施工规划",
      [
        got.outside.trim(),
        "",
        "## 施工规划",
        "",
        PLAN_BEGIN,
        planText,
        PLAN_END,
        "",
        `改动点 ${scope.length} 项；验收标准 ${acceptance.length} 条；越界边界 ${outOfScope.length} 项${outOfScope.length === 0 ? "" : `：${outOfScope.join("；")}`}。`,
      ].join("\n"),
      MODELS.planner,
      baseline,
      null,
    );
    if (planUrl === "") log("施工规划评论发布失败（规划仍在内存里，本次运行照常进行；续跑时将没有规划留痕）");
  } else if (step === "S10") {
    phase("按规划施工");
    builderSeq += 1;
    const builder = agent(`施工者-${builderSeq}`, { system: BUILDER_SYSTEM, model: refOf(TIER.build) });
    const remoteBefore = await remoteSha();
    const mainBefore = await mainDirty();
    const returned = todo;
    const need: FieldNeed[] = [
      { key: "done", kind: "bool" },
      { key: "commits", kind: "int" },
      { key: "redLine", kind: "str" },
    ];
    const firstAsk = builderAsk(await siteStatus(), planText, returned);
    let raw = await builder.ask<string>(firstAsk);
    let got = await obtainFields(builder, raw, need);
    if (got === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：施工者的 verdict 取不到", ["S10 的回答两次都没有合格的 verdict 尾块（done / commits / redLine）"]);
    }
    if (fieldStrOr(got.fields, "redLine", "") !== "") {
      return await stopWithNotice("【情况说明】施工碰到红线，停点交维护者", [
        `施工者的说明：${fieldStrOr(got.fields, "redLine", "")}`,
        "红线（改 /v1/* 对外面或契约锁清单文件、kernel import lab、本仓 import 兄弟仓）不由程序代决。",
      ]);
    }
    if (!fieldBoolOr(got.fields, "done", false)) {
      // 未完成：让同一位施工者接着做完一次（保留上下文），仍完不成就停下上报
      raw = await builder.ask<string>(`${firstAsk}\n\n上一轮你报告 done=false。能继续就接着完成剩余改动；确实做不了就如实说明卡在哪。最后重新输出施工说明与尾块。`);
      got = await obtainFields(builder, raw, need);
      if (got === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：施工者的 verdict 取不到", ["S10 续做后的回答仍没有合格的 verdict 尾块"]);
      }
      if (fieldStrOr(got.fields, "redLine", "") !== "") {
        return await stopWithNotice("【情况说明】施工碰到红线，停点交维护者", [`施工者的说明：${fieldStrOr(got.fields, "redLine", "")}`]);
      }
      if (!fieldBoolOr(got.fields, "done", false)) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：施工者报告无法完成施工规划", [`施工者的说明：${extractTail(raw).body.slice(-3000)}`]);
      }
    }
    const stray = await strayWriteNotes(remoteBefore, mainBefore);
    if (stray.length > 0) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：写面越界", stray);
    }
    let problems = await builderChecks(issueType === "bug");
    if (problems.length > 0) {
      raw = await builder.ask<string>(fixFormatAsk(problems, "施工结果的程序校验"));
      got = await obtainFields(builder, raw, need);
      if (got === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：施工者的 verdict 取不到", ["S10 补正后的回答仍没有合格的 verdict 尾块"]);
      }
      const stray2 = await strayWriteNotes(remoteBefore, mainBefore);
      if (stray2.length > 0) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：写面越界", stray2);
      }
      problems = await builderChecks(issueType === "bug");
      if (problems.length > 0) {
        return await stopWithNotice("【情况说明】施工结果未通过程序校验", problems);
      }
    }
    todo = [];
    report({
      event: "S10 施工",
      issue: issueNum,
      repo,
      branch,
      commits: await commitCount(),
      model: TIER.build.id,
      returnedFromJudge: returned.length,
    });
  } else if (step === "S11") {
    phase("跑本地门禁并留下证据");
    const dirty = await dirtyLines();
    if (dirty.length > 0) {
      fixerReason = `worktree 里有 ${dirty.length} 项未提交改动：${dirty.slice(0, 10).join("；")}。核对后补成合规提交；确认是环境产物（依赖目录、缓存、本地配置）的，移出跟踪范围，不入库。`;
      log(`S11：worktree 有未提交改动（${dirty.length} 项），转 S14`);
      const stopDirty = await routeToRevise("worktree 反复留有未提交改动", [`未提交改动（${dirty.length} 项）：${dirty.slice(0, 10).join("；")}`]);
      if (stopDirty !== null) return stopDirty;
    } else if ((await commitCount()) === 0) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：任务分支上没有提交", [`分支 ${branch} 相对 origin/main 没有任何提交，没有可过门禁的内容`]);
    } else {
      const f = await withRetry("拉取远端", (label) => runGitLong(label, ["-C", wtPath, "fetch", "origin"], FETCH_TIMEOUT_MS, OUTPUT_TAIL));
      if (f.exitCode !== 0) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：拉取远端失败", [`git fetch origin 失败（瞬时错误已自动退避重试）：${f.stderr.slice(-400)}`]);
      }
      // 变基前先核对本地与远端任务分支的关系：只有「本地领先」是可变基可推送的；落后就快进，分叉就停。
      const remoteTip = await remoteSha();
      const localTip = await refreshHead();
      let syncNote = "";
      if (remoteTip !== "" && remoteTip !== localTip) {
        const remoteBehindLocal = await isAncestor(remoteTip, localTip);
        const localBehindRemote = await isAncestor(localTip, remoteTip);
        if (localBehindRemote) {
          const ff = await runGit("快进到远端任务分支", ["-C", wtPath, "merge", "--ff-only", `origin/${branch}`]);
          syncNote = ff.exitCode === 0 ? "" : `本地落后于远端任务分支，但快进失败：${ff.stderr.slice(-400)}`;
        } else if (!remoteBehindLocal) {
          syncNote = `本地（${localTip.slice(0, 8)}）与远端任务分支（${remoteTip.slice(0, 8)}）分叉——本地改写过历史。停并报告，不强推、不重置`;
        }
      }
      if (syncNote !== "") {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：本地与远端任务分支对不上", [syncNote]);
      }
      const baseNow = await runGit("读 origin/main", ["-C", wtPath, "rev-parse", "origin/main"]);
      if (baseNow.exitCode !== 0) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到 origin/main", [baseNow.stderr.slice(-400)]);
      }
      mainSha = baseNow.stdout.trim();
      baseline = `main@${mainSha.slice(0, 8)}`;
      const rb = await runGitLong("变基到 origin/main", ["-C", wtPath, "rebase", "origin/main"], REBASE_TIMEOUT_MS, OUTPUT_TAIL);
      if (rb.exitCode !== 0) {
        await runGit("中止变基", ["-C", wtPath, "rebase", "--abort"]);
        fixerReason = `变基到 origin/main（${baseline}）时发生冲突，程序已执行 git rebase --abort 回到干净状态。请在 worktree 里执行 git rebase origin/main 并解决冲突，完成后不得留下进行中的 rebase。冲突输出尾部：\n${rb.stdout.slice(-4000)}\n${rb.stderr.slice(-2000)}`;
        log("S11：变基冲突，已中止，转 S14 解决冲突");
        const stopRb = await routeToRevise("变基到 origin/main 反复冲突", [`最近一次冲突输出尾部：${rb.stdout.slice(-1500)}\n${rb.stderr.slice(-500)}`]);
        if (stopRb !== null) return stopRb;
      } else {
        gateBaseSha = mainSha;
        await refreshHead();
        // 提交内容红线在推送之前扫：不得入库的文件还没进远端，打回修订即可
        const red = await redLineScan();
        gateNotes = red.notes;
        if (red.contractHits.length > 0) {
          return await stopWithNotice("【情况说明】提交内容命中契约红线，停点交维护者", [
            ...red.contractHits,
            "改 /v1/* 对外面或契约锁清单文件须经维护者确认并知会兄弟仓，程序不代决。",
          ]);
        }
        if (red.fixProblems.length > 0) {
          fixerReason = `提交内容里有不得入库的文件（尚未推送）：\n${red.fixProblems.map((p) => `- ${p}`).join("\n")}\n请从分支上去掉；这些提交还没推送，直接改写历史，不要只补一个删除提交。`;
          log("S11：提交内容命中禁入库红线，转 S14");
          const stopRed = await routeToRevise("提交内容反复命中禁入库红线", red.fixProblems);
          if (stopRed !== null) return stopRed;
        } else {
          const inst = await installIfMissing();
          if (!inst.ok) {
            return await stopWithNotice("【情况说明】ready-to-merged 停止：任务 worktree 装不了依赖", [inst.note]);
          }
          const ev = await runGates();
          if (ev === null) {
            return await stopWithNotice("【情况说明】ready-to-merged 停止：仓库没有可跑的门禁脚本", [
              `${wtPath} 的 package.json scripts 里没有 typecheck:all / test:all / check 中的任何一个`,
            ]);
          }
          evidenceHead = ev.head;
          evidenceText = evidenceSummaryLines(ev).join("\n");
          report({
            event: "S11 本地门禁",
            issue: issueNum,
            repo,
            branch,
            head: ev.head,
            base: gateBaseSha,
            passed: ev.passed,
            cmds: ev.cmds.map((c) => `${c.name}：退出码 ${c.exitCode}，${c.seconds}s`),
          });
          const rejected = ev.cmds.filter((c) => c.rejected);
          if (rejected.length > 0) {
            return await stopWithNotice("【情况说明】ready-to-merged 停止：门禁命令超时或被拒", rejected.map((c) => `${c.name}：${c.tail.slice(-500)}`));
          }
          // S11 的模型调用（阶段表：门禁证据由 Flash / MiMo / Flash 写）：程序已实跑并留下原始输出，模型只读
          // 输出写证据说明；尾块 gate 与退出码对账，取不到或对不上不路由。
          const narrative = await obtainGateNarrative(ev);
          if (narrative === null) {
            return await stopWithNotice("【情况说明】ready-to-merged 停止：S11 门禁证据的 verdict 取不到", [
              "S11 的回答两次都没有合格的 verdict 尾块（gate / contentFailures / envBlocked），或尾块 gate 与程序的退出码结论两次都对不上",
              `程序的退出码结论：${ev.passed ? "PASS" : "FAIL"}（${ev.cmds.map((c) => `${c.name} 退出码 ${c.exitCode}`).join("；")}）`,
            ]);
          }
          gateNarrativeText = narrative.text;
          if (!ev.passed) {
            fixerReason = `本地门禁 FAIL：\n\n${gateNarrativeText}\n\n原始失败输出：\n${gateFailureText(ev.cmds)}`;
            log("S11：本地门禁 FAIL，转 S14");
            const stopGate = await routeToRevise("本地门禁反复 FAIL", [`最近一次失败的输出尾部：\n${gateFailureText(ev.cmds).slice(-3000)}`]);
            if (stopGate !== null) return stopGate;
          } else {
            // 门禁全绿才推送：红的提交不进远端。推送时本地 pre-push 钩子会再跑一遍 typecheck / test。
            const remoteBefore = await remoteSha();
            let pushed = true;
            if (remoteBefore !== curHead) {
              const p = await runPush(remoteBefore);
              const out = `${p.stdout}\n${p.stderr}`;
              if (p.exitCode !== 0 && HOOK_REJECT.test(out) && HOOK_QUALITY.test(out)) {
                fixerReason = `推送到任务分支时被本地 pre-push 钩子挡下（钩子在推送前重跑 typecheck 与测试，推送触及 Python / embed-kit 的仓另跑 A 层门禁，没过就拒推）——请修到它们在钩子环境里也通过，不得用 --no-verify 或 SKIP_PUSH_CHECK 绕过：\n\n${out.slice(-6000)}`;
                pushed = false;
                const stopHook = await routeToRevise("推送反复被 pre-push 钩子挡下", [`钩子输出尾部：\n${out.slice(-3000)}`]);
                if (stopHook !== null) return stopHook;
              } else if (p.exitCode !== 0) {
                return await stopWithNotice("【情况说明】ready-to-merged 停止：推送到任务分支失败", [
                  `退出码 ${p.exitCode}${p.rejected ? "（world.run 被拒）" : ""}；输出尾部：${out.slice(-1500)}`,
                ]);
              }
            }
            if (pushed && prExists) {
              // 已开 PR：证据立刻贴上去（含已推送的 HEAD，供 CI 未运行或基线同红时作替代证据）
              const posted = await postEvidenceComment(ev);
              if (posted === "") {
                return await stopWithNotice("【情况说明】ready-to-merged 停止：门禁证据评论发布失败", ["本地门禁已 PASS 且已推送，但证据没落到 PR 上——重跑本 workflow 会从 S11 重跑门禁并重新贴证据"]);
              }
              evidenceFull = ev;
            } else if (pushed) {
              evidenceFull = ev; // PR 还没开：证据先留在内存里，S12 开完 PR 立刻贴
            }
          }
        }
      }
    }
  } else if (step === "S12") {
    phase("开 Draft PR 并写自审");
    const prNow = prExists ? await fetchPr(prNumber) : null;
    if (prExists && prNow === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到任务 PR", [`PR #${prNumber}（${prUrl}）读取失败（瞬时错误已自动退避重试）`]);
    }
    const hasSelfReview = prNow !== null && commentsOfStage(prNow.comments, "S12").length > 0;
    if (hasSelfReview) {
      log("S12：Draft PR 与自审评论都在，跳过");
    } else if (!prExists && (evidenceFull === null || evidenceFull.head !== curHead)) {
      log("S12：内存里没有当前 HEAD 的门禁证据，回 S11");
      queue = ["S11", "S12", "S13", "S15"];
    } else {
      // PR 已开但缺自审（上次运行在开 PR 与发自审之间断了）：证据从 PR 评论回填
      if (evidenceHead !== curHead) {
        const c = prNow === null ? null : evidenceCommentFor(prNow.comments, curHead);
        if (c === null) {
          log("S12：PR 上没有当前 HEAD 的门禁证据，回 S11");
          queue = ["S11", "S12", "S13", "S15"];
          continue;
        }
        evidenceHead = curHead;
        evidenceText = evidenceSummaryOf(c.body);
      }
      writerSeq += 1;
      const writer = agent(`PR 文书-${writerSeq}`, { system: WRITER_SYSTEM, model: MREF.planner });
      const templateText = await trackedText(".github/pull_request_template.md");
      const headings = templateHeadings(templateText);
      const raw = await writer.ask<string>(writerAsk(await siteStatus(), planText, evidenceText, templateText));
      let title = extractMarked(raw, PR_TITLE_BEGIN, PR_TITLE_END).text;
      let body = extractMarked(raw, PR_BODY_BEGIN, PR_BODY_END).text;
      let review = extractMarked(raw, REVIEW_BEGIN, REVIEW_END).text;
      let problems = prDraftProblems(title, body, review, headings);
      if (problems.length > 0) {
        const again = await writer.ask<string>(fixFormatAsk(problems, "PR 标题 / 正文 / 自审的程序校验"));
        const t2 = extractMarked(again, PR_TITLE_BEGIN, PR_TITLE_END).text;
        const b2 = extractMarked(again, PR_BODY_BEGIN, PR_BODY_END).text;
        const r2 = extractMarked(again, REVIEW_BEGIN, REVIEW_END).text;
        if (t2 !== "") title = t2;
        if (b2 !== "") body = b2;
        if (r2 !== "") review = r2;
        problems = prDraftProblems(title, body, review, headings);
        if (problems.length > 0) {
          return await stopWithNotice("【情况说明】PR 草稿两次都通不过程序校验", problems);
        }
      }
      if (!prExists) {
        const created = await runGh("开 Draft PR", ["pr", "create", "-R", repo, "--draft", "--base", "main", "--head", branch, "--title", title, "--body", body]);
        if (created.exitCode !== 0) {
          // 非幂等：命令报错也不代表没建成，回查一次
          const hits = await findPr();
          const again = hits === null ? undefined : hits.find((h) => h.state === "open" && h.headRefName === branch);
          if (again === undefined) {
            return await stopWithNotice("【情况说明】ready-to-merged 停止：Draft PR 开不出来", [
              `gh pr create 退出码 ${created.exitCode}；输出尾部：${created.stderr.slice(-800)}`,
            ]);
          }
          prNumber = again.number;
          prUrl = again.url;
        } else {
          prUrl = prUrlOfOutput(created.stdout);
          prNumber = prNumberOfUrl(prUrl);
          if (prNumber === 0) {
            const hits = await findPr();
            const again = hits === null ? undefined : hits.find((h) => h.state === "open" && h.headRefName === branch);
            if (again !== undefined) {
              prNumber = again.number;
              prUrl = again.url;
            }
          }
        }
        prExists = true;
        const evPosted = evidenceFull === null ? "" : await postEvidenceComment(evidenceFull);
        if (evPosted === "") {
          return await stopWithNotice("【情况说明】ready-to-merged 停止：门禁证据评论发布失败", ["Draft PR 已开，但 S11 证据没落到 PR 上——重跑本 workflow 会补发"]);
        }
        report({ event: "S12 开 Draft PR", issue: issueNum, repo, pr: prNumber, url: prUrl, title });
      }
      const selfPosted = await postCommentTo("pr", "【执行处置】施工自审", review, MODELS.planner, prBaseline(), JSON.stringify({ stage: "S12", head: curHead, branch }));
      if (selfPosted === "") {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：自审评论发布失败", ["Draft PR 已开，但自审没发出去——重跑本 workflow 会补发"]);
      }
    }
  } else if (step === "S13") {
    phase("审查改动内容");
    const headNow = await refreshHead();
    if (headNow === "") {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到任务 worktree 的 HEAD", [`在 ${wtPath} 执行 git rev-parse HEAD 失败`]);
    }
    const prNow = await fetchPr(prNumber);
    if (prNow === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到任务 PR", [`PR #${prNumber}（${prUrl}）读取失败（瞬时错误已自动退避重试）`]);
    }
    // 进审查的前提：当前 HEAD 有本地门禁通过的证据
    if (evidenceHead !== headNow) {
      const c = evidenceCommentFor(prNow.comments, headNow);
      if (c === null) {
        log("S13：当前 HEAD 没有对应的本地门禁证据，回 S11");
        queue = ["S11", "S13", "S15"];
        continue;
      }
      evidenceHead = headNow;
      evidenceText = evidenceSummaryOf(c.body);
      const t = parseTailFields(c.body);
      gateBaseSha = t === null ? "" : fieldStrOr(t, "base", "");
    }
    const round = reviewRound + 1;
    const firstInRun = reviewedInRun === 0;
    let priorText = "";
    if (firstInRun && round > 1) {
      priorText = prNow.comments
        .filter((c) => ["S13", "S14"].includes(stageOf(c.body)))
        .map((c) => `— ${firstLineOf(c.body)}（${c.url}）—\n${briefOf(c.body, 4000)}`)
        .join("\n\n");
    }
    if (reviewer === null) reviewer = agent("内容审查员", { system: REVIEWER_SYSTEM, model: MREF.reviewer });
    const need: FieldNeed[] = [
      { key: "p0", kind: "int" },
      { key: "p1", kind: "int" },
      { key: "p2", kind: "int" },
    ];
    let raw = await reviewer.ask<string>(reviewAsk(round, firstInRun, priorText, evidenceText, await siteStatus()));
    let got = await obtainFields(reviewer, raw, need);
    if (got === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：内容审查的 verdict 取不到", ["S13 的回答两次都没有合格的 verdict 尾块（p0 / p1 / p2）"]);
    }
    let items = parseFindings(raw);
    let text = fitText(stripMarked(stripVerdictBlocks(raw), FINDINGS_BEGIN, FINDINGS_END), 30000);
    let problems = reviewProblems(items, got.fields, text);
    if (problems.length > 0) {
      raw = await reviewer.ask<string>(fixFormatAsk(problems, "评审输出的程序校验"));
      got = await obtainFields(reviewer, raw, need);
      if (got === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：内容审查的 verdict 取不到", ["S13 补正后的回答仍没有合格的 verdict 尾块"]);
      }
      items = parseFindings(raw);
      text = fitText(stripMarked(stripVerdictBlocks(raw), FINDINGS_BEGIN, FINDINGS_END), 30000);
      problems = reviewProblems(items, got.fields, text);
      if (problems.length > 0 || items === null) {
        return await stopWithNotice("【情况说明】内容审查的输出两次都通不过程序校验", problems);
      }
    }
    if (items === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：内容审查没有给出条目清单", ["S13 的回答里没有成对的 findings 标记"]);
    }
    // 禁止升格回锅：已定 P2 的条目被原 id 升格重提的，不计入本轮 P0 / P1（仍按 P2 处置）
    const upgraded = upgradeViolations(items, knownP2);
    const active = items.filter((it) => !upgraded.includes(it));
    const mustFix = active.filter(isBlocking);
    const p0a = countLevel(active, "P0");
    const p1a = countLevel(active, "P1");
    const p2a = countLevel(items, "P2") + upgraded.length;
    const freshP2 = items.filter((it) => it.level === "P2" && !transferred.includes(it.id));
    for (const it of items) {
      if (it.level === "P2") {
        knownP2.push(...findingKey(it));
        knownP2Shown.push(`${it.id}「${it.title}」`);
      }
    }
    reviewRound = round;
    reviewedInRun += 1;
    const body = [
      `评审基线：${prBaseline()}；对照基准：${baseline} + issue 方案全文（置顶方案栏与【拍板记录】）。`,
      "",
      text,
      "",
      upgraded.length > 0
        ? `程序对账：${upgraded.map((it) => it.id).join("、")} 是已定 P2 的条目被原 id 升格重提，按协作规范 §5 不计入本轮 P0 / P1（仍按 P2 处置）。`
      : "",
      `程序对账：本轮 P0 ×${p0a}、P1 ×${p1a}、P2 ×${p2a}（以隐藏清单逐条计数为准）。`,
      "",
      FINDINGS_BEGIN,
      findingsJson(items),
      FINDINGS_END,
    ]
      .filter((l) => l !== "")
      .join("\n\n");
    const url = await postCommentTo(
      "pr",
      `【方案审核】PR 侧第 ${round} 轮评审`,
      body,
      MODELS.reviewer,
      prBaseline(),
      JSON.stringify({ stage: "S13", round, p0: p0a, p1: p1a, p2: p2a, head: headNow, branch }),
    );
    if (url === "") {
      return await stopWithNotice("【情况说明】评审结论评论发布失败", ["本轮评审结论没有落到 PR 上，续跑会丢失这一轮裁决——停下，重跑即重新评审"]);
    }
    if (freshP2.length > 0) {
      const res = await transferP2(freshP2, `${prUrl} 第 ${round} 轮内容审查`, url);
      if (res.lines.length > 0) {
        const reg = await postCommentTo(
          "pr",
          "【执行处置】P2 转出登记",
          res.lines.join("\n"),
          "程序（无模型调用）",
          prBaseline(),
          JSON.stringify({ stage: "transfer", round, ids: freshP2.map((it) => it.id) }),
        );
        if (reg === "") log("P2 转出登记评论发布失败");
      }
    }
    report({
      event: "S13 内容审查",
      issue: issueNum,
      repo,
      round,
      p0: p0a,
      p1: p1a,
      p2: p2a,
      head: headNow,
      mustFix: mustFix.map((it) => it.id),
      url,
    });
    if (mustFix.length > 0) {
      todo = mustFix;
      log(`S13：第 ${round} 轮有未闭合的 P0 / P1（${mustFix.length} 条），转 S14 修订`);
      const stopReview = await routeToRevise(`内容审查修订 ${reviseTotal} 轮仍不出环（本轮 P0 ×${p0a}、P1 ×${p1a}）`, [
        `未闭合条目：${mustFix.map((it) => it.id).join("、")}`,
        `评审评论：${url}`,
      ]);
      if (stopReview !== null) return stopReview;
    } else {
      todo = [];
      log(`S13：第 ${round} 轮零 P0 + P1 全闭，出环，进 S15`);
      queue = ["S15"];
    }
  } else if (step === "S14") {
    phase("按审查意见修订");
    fixerSeq += 1;
    const fixer = agent(`修订者-${fixerSeq}`, { system: FIXER_SYSTEM, model: refOf(TIER.build) });
    const remoteBefore = await remoteSha();
    const mainBefore = await mainDirty();
    const reason = fixerReason;
    fixerReason = "";
    const need: FieldNeed[] = [
      { key: "fixed", kind: "strlist" },
      { key: "unfixed", kind: "strlist" },
    ];
    let raw = await fixer.ask<string>(fixAsk(reason, await siteStatus()));
    let got = await obtainFields(fixer, raw, need);
    if (got === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：修订者的 verdict 取不到", ["S14 的回答两次都没有合格的 verdict 尾块（fixed / unfixed）"]);
    }
    let problems = await fixerChecks();
    if (problems.length > 0) {
      raw = await fixer.ask<string>(fixFormatAsk(problems, "修订结果的程序校验"));
      got = await obtainFields(fixer, raw, need);
      if (got === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：修订者的 verdict 取不到", ["S14 补正后的回答仍没有合格的 verdict 尾块"]);
      }
      problems = await fixerChecks();
      if (problems.length > 0) {
        return await stopWithNotice("【情况说明】修订结果未通过程序校验", problems);
      }
    }
    const stray = await strayWriteNotes(remoteBefore, mainBefore);
    if (stray.length > 0) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：写面越界", stray);
    }
    fixRounds += 1;
    reviseTotal += 1;
    const fixed = readStringArray(got.fields["fixed"]);
    const unfixed = readStringArray(got.fields["unfixed"]);
    fixNote = fitText(stripVerdictBlocks(raw), 8000);
    if (prExists) {
      const head = await refreshHead();
      const posted = await postCommentTo(
        "pr",
        `【执行处置】S14 修订说明（第 ${reviseTotal} 轮）`,
        [
          fixNote,
          "",
          `程序登记：已修 ${fixed.length} 条${fixed.length > 0 ? `（${fixed.join("、")}）` : ""}；未修 ${unfixed.length} 条${unfixed.length > 0 ? `（${unfixed.join("、")}）` : ""}；本轮修订原因：${reason === "" ? "按审查意见修订" : firstLineOf(reason)}`,
        ].join("\n"),
        TIER.build.id,
        `${branch}@${head.slice(0, 8)}`,
        JSON.stringify({ stage: "S14", round: reviseTotal, fixed, unfixed, head, branch }),
      );
      if (posted === "") log("修订说明评论发布失败（续跑时按 PR 上最新的其他尾块定起点）");
    }
    report({ event: "S14 修订", issue: issueNum, repo, round: reviseTotal, fixed, unfixed, model: TIER.build.id });
    queue = prExists ? ["S11", "S13", "S15"] : ["S11", "S12", "S13", "S15"];
  } else if (step === "S15") {
    phase("独立验收并转 Ready");
    const prNow = await fetchPr(prNumber);
    if (prNow === null) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：读不到任务 PR", [`PR #${prNumber}（${prUrl}）读取失败（瞬时错误已自动退避重试）`]);
    }
    if (prNow.state === "merged") return await mergedCleanup(prNumber, prNow.url);
    if (prNow.state !== "open") {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：任务 PR 已关闭但未合并", [`PR #${prNumber} 不是开放状态（${prNow.state}）——需维护者重开该 PR`]);
    }
    const prHead = prNow.headRefOid;
    await refreshHead();
    if (curHead !== prHead) {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：本地 worktree 与 PR 头不一致", [
        `本地 HEAD ${curHead === "" ? "读不到" : curHead.slice(0, 8)}，PR 头 ${prHead.slice(0, 8)}`,
        "入口的同步没对齐就停；终审阶段不改写任何一侧。",
      ]);
    }
    if (evidenceHead !== prHead) {
      const c = evidenceCommentFor(prNow.comments, prHead);
      if (c === null) {
        log("S15：PR 头没有对应的本地门禁证据，回 S11");
        queue = ["S11", "S13", "S15"];
        continue;
      }
      evidenceHead = prHead;
      evidenceText = evidenceSummaryOf(c.body);
      const t = parseTailFields(c.body);
      gateBaseSha = t === null ? "" : fieldStrOr(t, "base", "");
    }
    // ① 门禁结论：转 Ready 之前读 CI 三态并对照本地证据（门禁结论不进独立验收的判定表）
    const first = await settleCi(prHead, CI_WAIT_ROUNDS);
    if (first.kind === "stop") {
      return await stopWithNotice("【情况说明】ready-to-merged 停止：CI 结论判不了", [first.reason]);
    }
    if (first.kind === "revise") {
      fixerReason = first.failureText;
      log("S15：CI 红且基线不为红，转 S14 修订");
      const stopCi1 = await routeToRevise("CI 红且基线不为红，修订后仍红", [`最近一次 CI 失败输出：\n${first.failureText.slice(-3000)}`]);
      if (stopCi1 !== null) return stopCi1;
      continue;
    }
    // ② 独立验收：全新上下文、只读、输入白名单；同一 HEAD 已有「可合并」结论的续跑不重判
    let mergeable = true;
    let blocking: Finding[] = [];
    let books = { p2Closed: true, lines: [] as string[], leftover: [] as Finding[], discussedNow: [] as string[], transferredNow: [] as string[] };
    const newNotes: string[] = [];
    let verdictUrl = ""; // 本次独立验收结论评论的链接（续做收尾时没有新发评论，留空）
    const prior = mergeableVerdictFor(prNow.comments, prHead);
    if (prior !== null) {
      s15Items = parseFindings(prior.body) ?? [];
      log("当前 PR 头已有「可合并」的独立验收结论：不重判，续做收尾");
      books = await closeTheBooks(s15Items, issueLink);
      if (books.lines.length > 0) {
        const reg = await postCommentTo("pr", "【执行处置】转出补登记", books.lines.join("\n"), "程序（无模型调用）", prBaseline(), null);
        if (reg === "") books.lines.push("补登记评论发布失败");
      }
    } else {
      // 转 Ready 前重读 issue：正文 / 方案栏 / 拍板记录在施工期间有变的，独立验收按最新的判
      const issueNow = await fetchIssue();
      if (issueNow !== null) {
        decisionNotes = issueNow.comments.filter((c) => firstLineOf(c.body).startsWith("【拍板记录】")).map((c) => c.body);
        if (issueNow.body !== issueBody) newNotes.push("issue 正文在施工期间有变更——独立验收按最新正文判定");
        issueBody = issueNow.body;
        pinnedPlan = await fetchPinnedPlan();
        // 施工期间别人新增的评论：本 workflow 自己留的（接手评论、施工规划、停点说明）不算
        const fresh = issueNow.comments
          .slice(entryIssue.comments.length)
          .filter((c) => !c.body.includes(AGENT_LABEL))
          .map((c) => firstLineOf(c.body))
          .filter((l) => l !== "");
        if (fresh.length > 0) {
          newNotes.push(`施工期间 issue 新增 ${fresh.length} 条评论（未纳入验收，请维护者合并前过目）：${fresh.slice(0, 5).join("｜")}`);
        }
      }
      judgeSeq += 1;
      const judge = agent(`独立验收人-${judgeSeq}`, { system: JUDGE_SYSTEM, model: MREF.judge });
      const need: FieldNeed[] = [
        { key: "acceptanceMet", kind: "bool" },
        { key: "mergeable", kind: "bool" },
        { key: "waived", kind: "strlist" },
      ];
      let raw = await judge.ask<string>(judgeAsk(s13ListText(prNow.comments), evidenceText, baseline, prHead));
      let got = await obtainFields(judge, raw, need);
      if (got === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：独立验收的 verdict 取不到", ["S15 的回答两次都没有合格的 verdict 尾块（acceptanceMet / mergeable / waived）"]);
      }
      let items = parseFindings(raw);
      let problems = judgeProblems(items, got.fields);
      if (problems.length > 0) {
        raw = await judge.ask<string>(fixFormatAsk(problems, "独立验收输出的程序校验"));
        got = await obtainFields(judge, raw, need);
        if (got === null) {
          return await stopWithNotice("【情况说明】ready-to-merged 停止：独立验收的 verdict 取不到", ["S15 补正后的回答仍没有合格的 verdict 尾块"]);
        }
        items = parseFindings(raw);
        problems = judgeProblems(items, got.fields);
        if (problems.length > 0 || items === null) {
          return await stopWithNotice("【情况说明】独立验收的输出两次都通不过程序校验", problems);
        }
      }
      if (items === null) {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：独立验收没有给出条目清单", ["S15 的回答里没有成对的 findings 标记"]);
      }
      const waived = readStringArray(got.fields["waived"]);
      blocking = blockingOf(items, waived);
      mergeable = fieldBoolOr(got.fields, "acceptanceMet", false) && blocking.length === 0;
      s15Items = items;
      // 记账：范围内的 P2 开转办 task，范围外的发现开讨论，内容审查的 P2 没闭环的补转
      books = await closeTheBooks(items, issueLink);
      const count = commentsOfStage(prNow.comments, "S15").length + 1;
      const text = fitText(stripMarked(stripVerdictBlocks(raw), FINDINGS_BEGIN, FINDINGS_END), 30000);
      const inP2 = items.filter((it) => it.scope === "in" && it.level === "P2").length;
      const outN = items.filter((it) => it.scope === "out").length;
      const body = [
        `验收基线：${prBaseline()}（对照 ${baseline} + issue 方案全文）。输入白名单：issue 方案与验收标准、最终代码、门禁结论、S13 的 P0 / P1 清单——未读 PR 评论与裁决正文。`,
        ...newNotes.map((n) => `- ${n}`),
        "",
        text,
        "",
        "记账（程序执行）：",
        ...(books.lines.length > 0 ? books.lines : ["- 无需转出的条目"]),
        `- P2 转出闭环：${books.p2Closed ? "是" : "否"}`,
        `- 门禁结论：${first.kind === "go" ? first.label : "CI 仍在运行（出结论前不转 Ready）"}`,
        books.leftover.length > 0 ? `- 有 ${books.leftover.length} 条范围外发现没开成讨论（超出每次运行上限或创建失败），请人工转开，条目见隐藏清单` : "",
        "",
        FINDINGS_BEGIN,
        findingsJson(items),
        FINDINGS_END,
      ]
        .filter((l) => l !== "")
        .join("\n\n");
      const verdict = await postCommentTo(
        "pr",
        `【方案审核】独立验收（第 ${count} 次）：${mergeable ? "可合并" : "退回施工"}`,
        body,
        MODELS.judge,
        prBaseline(),
        JSON.stringify({
          stage: "S15",
          mergeable,
          ci: first.kind === "go" ? first.label : "RUNNING",
          via_ci: first.kind === "go" ? first.viaCi : false,
          p2_closed: books.p2Closed,
          in_p0: countLevel(blocking, "P0"),
          in_p1: countLevel(blocking, "P1"),
          in_p2: inP2,
          out: outN,
          waived,
          discussed: books.discussedNow,
          transferred: books.transferredNow,
          head: prHead,
          branch,
        }),
      );
      if (verdict === "") {
        return await stopWithNotice("【情况说明】独立验收结论评论发布失败", ["结论没有落到 PR 上——停下；重跑会在同一 HEAD 上重新验收一次"]);
      }
      verdictUrl = verdict;
      report({
        event: "S15 独立验收",
        issue: issueNum,
        repo,
        count,
        mergeable,
        blocking: blocking.map((it) => it.id),
        inP2,
        out: outN,
        waived,
        p2Closed: books.p2Closed,
        url: verdict,
      });
    }
    if (!mergeable) {
      // 退回施工也是一轮修订，计入同一个上限（#21 配套规则 4）
      if (reviseCapReached(fixRounds, fixRoundsAtStart)) {
        return await blockForReviseCap("独立验收退回施工", [
          `范围内未修好的条目：${blocking.map((it) => it.id).join("、")}`,
          `验收评论：${verdictUrl === "" ? "（见 PR 上最新的【方案审核】独立验收评论）" : verdictUrl}`,
        ]);
      }
      fixRounds += 1;
      s15Returns += 1;
      todo = blocking;
      log(`独立验收退回施工：范围内 P0 ×${countLevel(blocking, "P0")}、P1 ×${countLevel(blocking, "P1")}（计入修订轮次上限，累计 ${fixRounds} 轮）`);
      queue = ["S10", "S11", "S13", "S15"];
    } else {
      // ③ 收尾：P2 转出闭环 + CI 结论可判 → 转 Ready → 停人合并
      if (!books.p2Closed) {
        return await stopWithNotice("【情况说明】独立验收已判可合并，但 P2 转出没落地——不转 Ready", [
          ...books.lines,
          "合并判据要求 P2 全部转出且出处链接落地；排除原因后重跑，同一 HEAD 不重判。",
        ]);
      }
      let ciFinal: CiSettle = first;
      if (ciFinal.kind === "running") ciFinal = await settleCi(prHead, CI_WAIT_ROUNDS);
      if (ciFinal.kind === "stop") {
        return await stopWithNotice("【情况说明】ready-to-merged 停止：CI 结论判不了", [ciFinal.reason]);
      }
      if (ciFinal.kind === "revise") {
        fixerReason = ciFinal.failureText;
        const stopCi2 = await routeToRevise("CI 红且基线不为红，修订后仍红", [`最近一次 CI 失败输出：\n${ciFinal.failureText.slice(-3000)}`]);
        if (stopCi2 !== null) return stopCi2;
        continue;
      }
      if (ciFinal.kind === "running") {
        return await stopWithNotice("【情况说明】已到可合并态，但 CI 还在跑——停在转 Ready 之前", [
          "独立验收已判可合并且结论已留痕；CI 出结论后重跑本 workflow 即续做收尾，同一 HEAD 不重判。",
        ]);
      }
      ciLabel = ciFinal.label;
      if (prNow.isDraft) {
        const ready = await withRetry("PR 转 Ready", (label) => runGh(label, ["pr", "ready", String(prNumber), "-R", repo]));
        if (ready.exitCode !== 0) {
          return await stopWithNotice("【情况说明】ready-to-merged 停止：PR 转 Ready 失败", [`gh pr ready 退出码 ${ready.exitCode}：${ready.stderr.slice(-500)}`]);
        }
      }
      report({ event: "已到可合并态", issue: issueNum, repo, pr: prNumber, url: prUrl, head: prHead, ci: ciLabel, reviewRounds: reviewRound });
      return {
        conclusion: `${repo}#${issueNum} 已推进到可合并态：PR #${prNumber}（${prUrl}）${prNow.isDraft ? "已转 Ready" : "本就在 Ready"}，停在合并停点，由维护者合并。独立验收：验收标准全部满足、范围内无未豁免的 P0 / P1；内容审查第 ${reviewRound} 轮零 P0 + P1 全闭；P2 转出闭环；门禁结论：${ciLabel}。`,
        findings: findingsForReport(s15Items),
        issue: issueNum,
        repo,
        pr: prNumber,
        prUrl,
        stopped: false,
        reason: "停在合并停点（设计内停点）：合并由维护者执行",
        attempts: attemptsSummary(),
        verified: [
          `本地门禁（HEAD ${prHead.slice(0, 8)}，已推送）：${evidenceText.split("\n").filter((l) => l.startsWith("| pnpm")).join("；")}`,
          `门禁结论：${ciLabel}`,
          `内容审查 ${reviewRound} 轮，最后一轮零 P0 + P1 全闭；独立验收人未读 PR 过程`,
        ],
        notCovered: [
          "合并由维护者执行；合并后重跑本 workflow 清旧状态标签",
          "生产数据根（仓根指向生产数据卷的软链及其目标）的写防护只有任务文本约束，没有机械门禁——子代理经软链写入不留 git 痕迹，事后核对看不到",
          ...(books.leftover.length > 0 ? [`有 ${books.leftover.length} 条范围外发现没开成讨论，条目见独立验收评论`] : []),
          ...newNotes,
        ],
      };
    }
  }
}

// 走到这里说明队列里出现了没有处理器的步骤：如实上报，不假装完成。
return stoppedReturn(`${repo}#${issueNum} 调度队列走空但没到达出口（最后起点 ${start}）`, `未识别的调度步骤：${start}`, {});
