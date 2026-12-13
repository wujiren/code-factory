// cases.ts —— 实跑前自测的样例与断言（由 gen.mjs 拼进 snippet 末尾；上方是被抽取的纯声明）。
// 样例分 13 组，对应独立检查（essay-common #18#discussioncomment-20278758）的「可测性清单」、
// 第 1 轮独立检查第 3/4 次尝试的修订清单与第 4 次尝试后调度方复核（PR #8 评论 7591042015）
// 的 4 处缺口补丁；标「事故样例」的直接取自 v0.1–v0.5 实跑暴露的回归，实跑前先拦。

// ────────────────────────── 断言器 ──────────────────────────
const failures: string[] = [];
let passed = 0;
let failed = 0;
function eq(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(`${name}：期望 ${e}，实际 ${a}`);
  }
}
function isTrue(name: string, cond: boolean, detail: string): void {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(`${name}：${detail}`);
  }
}

// ────────────────────────── 第 1 组：isTransientFailure（P1-1） ──────────────────────────
// 事故样例（v0.2 缺陷 E）：读 #114 的成功输出含「Network」、取基线的成功输出是提交号
// 5ff7bb94 2921…（十六进制含 429）——v0.2 都被当成瞬时失败反复重试。
const netOut: CmdOutcome = {
  exitCode: 0,
  stdout: "  ➜  Local:   http://localhost:5173/\n  ➜  Network: use --host to expose\n",
  stderr: "",
  rejected: false,
  cmd: "node",
};
isTrue("transient/成功命令含Network不算瞬时（事故样例）", isTransientFailure(netOut) === false, "退出码 0 一律不算失败");
const shaOut: CmdOutcome = { exitCode: 0, stdout: "5ff7bb9429218737", stderr: "", rejected: false, cmd: "gh" };
isTrue("transient/提交号含429不算瞬时（事故样例）", isTransientFailure(shaOut) === false, "退出码 0 不进匹配；词边界也不命中 SHA");
const eofErr: CmdOutcome = { exitCode: 1, stdout: "", stderr: 'Post "https://api.github.com/graphql": EOF', rejected: false, cmd: "gh" };
isTrue("transient/stderr EOF是瞬时", isTransientFailure(eofErr), "EOF 在标记表里，应重试");
const labelErr: CmdOutcome = { exitCode: 1, stdout: "", stderr: "could not add label: status:x", rejected: false, cmd: "gh" };
isTrue("transient/标签4xx错误非瞬时", isTransientFailure(labelErr) === false, "非瞬时错误不重试，走停点路径");
const rejectedRun: CmdOutcome = { exitCode: -1, stdout: "", stderr: "world.run 被拒（超时）", rejected: true, cmd: "gh" };
isTrue("transient/rejection一律瞬时", isTransientFailure(rejectedRun), "world.run 被拒按瞬时处理");
const http429Err: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: HTTP 429: Too Many Requests", rejected: false, cmd: "gh" };
isTrue("transient/stderr的HTTP 429是瞬时", isTransientFailure(http429Err), "词边界命中 HTTP 429");
const shaErr: CmdOutcome = { exitCode: 1, stdout: "", stderr: "fatal: bad object 5ff7bb9429218737", rejected: false, cmd: "git" };
isTrue("transient/stderr里SHA含429不命中", isTransientFailure(shaErr) === false, "词边界：SHA 内部的 429 不命中");
const http502Err: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: HTTP 502: Bad Gateway", rejected: false, cmd: "gh" };
isTrue("transient/stderr的5xx是瞬时", isTransientFailure(http502Err), "词边界命中 5xx");
eq("transient/端口5222不命中5xx", TRANSIENT_NUMERIC.some((re) => re.test("connect port 5222")), false);
eq("transient/数字标记表已移出字符串表", TRANSIENT_MARKERS.includes("429"), false);
// v0.5 热修（2026-12-10 事故②）：GitHub 通用服务端错误措辞「Something went wrong while
// executing…」进瞬时表——当晚 gh 加标签的真实 stderr 被旧表判成永久失败、不重试。
const ghTonightErr: CmdOutcome = {
  exitCode: 1,
  stdout: "",
  stderr:
    "failed to update https://github.com/wujiren/essay-product/issues/148: GraphQL: Something went wrong while executing your query on 2026-12-10T17:10:59Z. Please include `8192:392436:2E4EBB:4BC9E4:6B1ADD20` when reporting this issue.\nfailed to update 1 issue",
  rejected: false,
  cmd: "gh",
};
isTrue("transient/今晚真实stderr(GitHub服务端错误)判瞬时", isTransientFailure(ghTonightErr), "「Something went wrong while executing」应进重试而不是直接停");
const valid422Err: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: Validation Failed (HTTP 422)", rejected: false, cmd: "gh" };
isTrue("transient/422校验失败仍非瞬时", isTransientFailure(valid422Err) === false, "4xx 参数错误不放宽成瞬时，走既有停点路径");
const valid404Err: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)", rejected: false, cmd: "gh" };
isTrue("transient/404不存在仍非瞬时", isTransientFailure(valid404Err) === false, "标签不存在不重试");
eq("transient/退出码0时stdout含服务端措辞不算瞬时", isTransientFailure({ exitCode: 0, stdout: "Something went wrong（正文引用）", stderr: "", rejected: false, cmd: "gh" }), false);

// ────────────────────────── 第 2 组：extractTail / tryParseFields / fieldsValid / parseTailFields ──────────────────────────
eq("tail/无尾块返回null", extractTail("正文没有尾块").json, null);
eq("tail/缺结束箭头返回null", extractTail('<!--verdict\n{"done": true}').json, null);
const twoTails = extractTail('说明A <!--verdict {"done": false}--> 中段 <!--verdict {"done": true}-->');
eq("tail/两个尾块取最后一个", twoTails.json, '{"done": true}');
eq("tail/解析返回字段对象", (tryParseFields(twoTails.json ?? "") ?? {})["done"], true);
eq("fields/strlist混入非字符串无效", fieldsValid({ missing: ["a", 1] }, [{ key: "missing", kind: "strlist" }]), false);
eq("fields/int为-1无效", fieldsValid({ p0: -1 }, [{ key: "p0", kind: "int" }]), false);
eq("fields/bool有效", fieldsValid({ done: true }, [{ key: "done", kind: "bool" }]), true);
eq("fields/非法JSON返回null", tryParseFields("{oops"), null);
eq(
  "parseTailFields/可解析评论尾块",
  (parseTailFields('正文\n<!--verdict\n{"intentClear": true, "gaps": []}\n-->') ?? {})["intentClear"],
  true,
);
eq("parseTailFields/无尾块返回null", parseTailFields("正文"), null);

// ────────────────────────── 第 3 组：extractMarked ──────────────────────────
const marked = extractMarked(`前${BODY_BEGIN}正文A${BODY_END}后`, BODY_BEGIN, BODY_END);
eq("marked/正常配对取中间", marked.text, "正文A");
eq("marked/outside是前后拼合", marked.outside, "前 后");
const inverted = extractMarked(`${BODY_END} A ${BODY_BEGIN}`, BODY_BEGIN, BODY_END);
eq("marked/顺序颠倒返回空", inverted.text, "");
eq("marked/顺序颠倒outside是原文", inverted.outside, `${BODY_END} A ${BODY_BEGIN}`);
const secondPair = extractMarked(`${BODY_BEGIN}A${BODY_END} ${BODY_BEGIN}B${BODY_END}`, BODY_BEGIN, BODY_END);
eq("marked/取第一对", secondPair.text, "A");

// ────────────────────────── 第 4 组：parseIssueView + statusOf / typeOf / 旧标签 ──────────────────────────
const view = parseIssueView(
  '{"number":114,"title":"t","state":"OPEN","body":"b","labels":[{"name":"type:task"},{"name":"status:clarifying"},{"name":"needs-info"}],"comments":[{"body":"c1","url":"u1"}]}',
);
isTrue("issue/合法JSON解析成功", view !== null, "应解析出 IssueData");
if (view !== null) {
  eq("issue/state大写归一成小写", view.state, "open");
  eq("issue/statusOf取status标签", statusOf(view.labels), "clarifying");
  eq("issue/typeOf取type标签", typeOf(view.labels), "task");
  isTrue("issue/旧标签needs-info检出", OLD_LABELS.some((l) => view.labels.includes(l)), "存量旧标签应被检出");
  eq("issue/comments解析", view.comments.length, 1);
}
eq("issue/非法JSON返回null", parseIssueView("nope"), null);
eq("issue/无status标签返回空串", statusOf(["type:bug"]), "");

// ────────────────────────── 第 5 组：hasTransferFields / buildQueue / statusOfStep ──────────────────────────
eq("transfer/三字段齐备", hasTransferFields("出处链接: https://x\n改法: 改它\n验收口径: 绿"), true);
eq("transfer/缺改法不算齐备", hasTransferFields("出处：x\n验收：y"), false);
eq("queue/(task,clarifying)", buildQueue("clarifying", false, false), ["S1", "S3", "S4", "S6"]);
eq("queue/(bug,new)", buildQueue("new", true, false), ["S0", "S1", "S2", "S3", "S4", "S6"]);
eq("queue/转办task中间状态切入为空", buildQueue("proposal", false, true), []);
eq("queue/转办task从new起", buildQueue("new", false, true), ["S0", "S1"]);
eq("statusOfStep/S1", statusOfStep("S1"), "clarifying");
eq("statusOfStep/S4", statusOfStep("S4"), "proposal-review");

// ────────────────────────── 第 6 组：verifyOriginalBlock / countSoftLines ──────────────────────────
// v0.4（P2-5）：行数标尺不再评价——softRange / lineRulerNote 已删，标尺样例改为纯计数。
const original = "提报原文第一行\n第二行";
const folded = '<details><summary>提报人原文（完整保留）</summary>\n' + original + '\n</details>\n\n## 做什么\n\n加一个开关\n\n<!-- hidden -->';
const foldOk = verifyOriginalBlock(folded, original);
isTrue("fold/折叠块校验通过", foldOk.ok, foldOk.reason);
eq("fold/structured剥掉折叠块", foldOk.structured, "## 做什么\n\n加一个开关\n\n<!-- hidden -->");
eq("fold/缺折叠块不通过", verifyOriginalBlock("没有折叠块的正文", original).ok, false);
eq("fold/原文被转写不通过", verifyOriginalBlock("<details><summary>s</summary>\n被改写的原文\n</details>", original).ok, false);
eq("softLines/只数非空行且剔隐藏注释", countSoftLines("a\n\nb\n<!-- c -->\n"), 2);
// 实测样本量级（#120 剥离折叠块后 67 行）：只计数进日志，不评价、不进评论
const bugLong = Array.from({ length: 67 }, (_, i) => `第${i + 1}行`).join("\n");
eq("softLines/证据型bug 67行照实计数", countSoftLines(bugLong), 67);

// ────────────────────────── 第 7 组：fnv1a / contentFingerprint ──────────────────────────
eq("fp/同core两次哈希一致", contentFingerprint("core"), contentFingerprint("core"));
isTrue("fp/core差一字符哈希不同", contentFingerprint("core") !== contentFingerprint("corx"), "哈希应不同");
eq("fp/指纹长度16个十六进制字符", contentFingerprint("核心内容").length, 16);
eq("fp/指纹只含十六进制", /^[0-9a-f]{16}$/.test(contentFingerprint("核心内容")), true);

// ────────────────────────── 第 8 组：gatePlainVerdict / checkGateRefs ──────────────────────────
eq("gate/抽取可施工", gatePlainVerdict("【流程检查】结论：可施工\n清单：……"), "可施工");
eq("gate/抽取补环节", gatePlainVerdict("【流程检查】结论：补环节 X"), "补环节");
eq("gate/无结论行返回空", gatePlainVerdict("没有结论行"), "");
// v0.5（P1-1）：清单行以 ✅ 开头（允许「- 」前缀）——固定格式的行首形态
const gateIssueBody = "正文里有「入口校验」一节";
eq("gate/真实引用不进bad", checkGateRefs("- ✅ 入口校验（入口校验）", gateIssueBody, []).length, 0);
eq("gate/编造引用进bad", checkGateRefs("- ✅ 编造项（不存在的章节）", gateIssueBody, []).length, 1);
eq(
  "gate/评论引用命中",
  checkGateRefs("- ✅ 评论项（见评论 u1）", "正文", [{ body: "见评论 u1 的说明", url: "" }]).length,
  0,
);
eq("gate/无括号引用进bad", checkGateRefs("- ✅ 没写引用的行", gateIssueBody, []).length, 1);

// ────────────────────────── 第 9 组：readStringArray / fieldBoolOr / fieldIntOr / fieldStrOr ──────────────────────────
eq("fields9/readStringArray/null兜底", readStringArray(null), []);
eq("fields9/readStringArray/非数组兜底", readStringArray("x"), []);
eq("fields9/readStringArray/混类型元素过滤", readStringArray(["a", 1, "b"]), ["a", "b"]);
eq("fields9/fieldBoolOr/缺键兜底", fieldBoolOr({}, "x", true), true);
eq("fields9/fieldBoolOr/非布尔兜底", fieldBoolOr({ x: "true" }, "x", false), false);
eq("fields9/fieldIntOr/非整数兜底", fieldIntOr({ x: 1.5 }, "x", 0), 0);
eq("fields9/fieldStrOr/缺键兜底", fieldStrOr({}, "x", "d"), "d");

// ────────────────────────── 第 10 组：v0.3 核对三字段协议（P0-1 事故样例） ──────────────────────────
// 事故（v0.2 缺陷 D）：第 2 次核对首行「要素齐备（成立）」、必要要素全 ✅，missing 里只有
// 「待补·不可补」备注——v0.2 只看 missing 数组，把要素齐备的 issue 置成了 blocked。
// v0.4（P1-1）：checklistConsistent 增加 notes 参数——三字段互斥整体对账。
eq("route/首行抽取齐备", checklistPlainVerdict("要素齐备（成立）\n逐项核对说明……"), "齐备");
eq("route/首行抽取不齐备", checklistPlainVerdict("要素不齐备（不成立，P0——缺必要要素即挡下游开工）"), "不齐备");
eq("route/无首行返回空", checklistPlainVerdict("没有裁决行"), "");
isTrue("route/事故样例：齐备+missing空一致性通过", checklistConsistent("齐备", true, [], []), "首行与尾块一致，应放行");
isTrue("route/事故样例：elementsComplete且只有notes不得blocked", routeChecklistVerdict(true, []) === "pass", "unfixableNotes 不参与路由，只留痕");
eq("route/尾块自相矛盾判不一致", checklistConsistent("齐备", true, ["缺复现步骤"], []), false);
isTrue("route/不齐备一致性通过", checklistConsistent("不齐备", false, ["缺复现步骤"], []), "不齐备+false 应一致");
isTrue("route/读不到首行判不一致", checklistConsistent("", true, [], []) === false, "没有首行不得路由");
eq("route/真缺走blocked", routeChecklistVerdict(false, []), "blocked");
eq("route/有可补缺失走revise", routeChecklistVerdict(false, ["缺复现步骤"]), "revise");
const notes10 = splitChecklistNotes(["必要要素：复现步骤——无法从现有材料补齐", "拍板出处回链——非转化件，不影响开工"]);
eq("notes/必要要素进necessary", notes10.necessary, ["必要要素：复现步骤——无法从现有材料补齐"]);
eq("notes/备注进plain", notes10.plain, ["拍板出处回链——非转化件，不影响开工"]);
eq("notes/空数组两个桶都空", splitChecklistNotes([]).necessary.length + splitChecklistNotes([]).plain.length, 0);
eq("strip/剥掉中间尾块", stripVerdictBlocks('说明A <!--verdict {"done": false}--> 中段'), "说明A  中段");
eq("strip/无尾块原样", stripVerdictBlocks("正文"), "正文");

// ────────────────────────── 第 11 组：v0.4（P1-1 矛盾样例 / P2-1 重整与指针 / P2-2 拆分形态与重跑注入 / P2-4 双 footer） ──────────────────────────
// P1-1 矛盾样例：elementsComplete=true 且 unfixableNotes 含「必要要素：」前缀——按
// checklistAsk 的声明自相矛盾，必须判不一致（v0.3 只对账首行↔complete↔missing，该形态
// 被当通过放行、那一条还被写成非阻断备注）。
isTrue(
  "v04/P1-1 矛盾：complete=true且notes含必要要素前缀判不一致",
  checklistConsistent("齐备", true, [], ["必要要素：验收口径——编制员无法从现有材料补齐"]) === false,
  "三字段互斥的矛盾形态不得放行",
);
// 非矛盾对照：v0.3 实跑（#121/#120）的真实 notes 不带前缀——仍判一致
isTrue(
  "v04/P1-1 对照：实跑的真实 notes（不带前缀）仍一致",
  checklistConsistent("齐备", true, [], ["AC2 使用方行号——下游一次 grep 可得，不问人", "AC3 比对口径——同上"]),
  "本轮 #121/#120 的真实 notes 形态，不得误伤",
);
// 真缺形态（complete=false + 前缀 notes）一致，路由进 blocked
isTrue(
  "v04/P1-1 真缺形态一致且走blocked",
  checklistConsistent("不齐备", false, [], ["必要要素：复现步骤——无法补齐"]) && routeChecklistVerdict(false, []) === "blocked",
  "complete=false + 前缀 notes 不是矛盾，是真缺",
);
// P2-4：末尾 AI-Agent 署名行剥离
eq("v04/P2-4 剥末尾署名行与紧邻分隔线", stripTrailingAgentFooter("改动说明第一行\n\n---\n\nAI-Agent: zcode｜模型：GLM-5.4｜基线：main@5ff7bb94"), "改动说明第一行");
eq("v04/P2-4 连续多行署名全剥", stripTrailingAgentFooter("正文\n**AI-Agent**: zcode｜模型：GLM-5.4\nAI-Agent: zcode｜基线：x"), "正文");
eq("v04/P2-4 反例：正文中间提到AI-Agent不剥", stripTrailingAgentFooter("首行\n正文中间提到 AI-Agent 的行不碰\n尾行"), "首行\n正文中间提到 AI-Agent 的行不碰\n尾行");
eq("v04/P2-4 无署名原样", stripTrailingAgentFooter("正文A\n\n正文B"), "正文A\n\n正文B");
// P2-2：方案正文首行的重复标签行剥离
eq("v04/P2-2 剥正文首行的重复标签行", stripLeadingLabelLine("【方案编制】施工方案（S3）\n\n## 现状\n断言A"), "## 现状\n断言A");
eq("v04/P2-2 首行无标签原样", stripLeadingLabelLine("## 现状\n【方案编制】出现在中间不剥"), "## 现状\n【方案编制】出现在中间不剥");
eq("v04/P2-2 开头空行后的标签行也剥", stripLeadingLabelLine("\n\n【方案编制】施工方案（S3）\n方案正文"), "方案正文");
// P2-1/P2-2：评论 id 与链接提取
eq("v04/评论id从链接提取", commentIdOfUrl("https://github.com/wujiren/essay-product/issues/120#issuecomment-7574837839"), "7574837839");
eq("v04/评论id无链接返回空串", commentIdOfUrl("no url here"), "");
eq("v04/评论链接从gh stdout提取", commentUrlOfOutput("https://github.com/wujiren/essay-product/issues/120#issuecomment-7574837839\n"), "https://github.com/wujiren/essay-product/issues/120#issuecomment-7574837839");
eq("v04/评论链接取不到返回空串", commentUrlOfOutput(""), "");
// P2-1：重整 ask 注入提报原文与核对意见全文
const reviseAskText = intentReviseAsk("提报原文X", "核对意见Y");
isTrue("v04/P2-1 重整ask注入原文与核对意见", reviseAskText.includes("提报原文X") && reviseAskText.includes("核对意见Y"), "重整 ask 应带提报原文与核对评论正文");
isTrue("v04/P2-1 重整ask要求输出尾块", reviseAskText.includes("<!--verdict") && reviseAskText.includes("intentClear") && reviseAskText.includes("gaps"), "重整产出仍是 {intentClear, gaps} 协议");
// P2-2：重跑注入的检出（拆分型情况说明 + 它对应的方案评论）。v0.6（P2-2）起注入条件放宽：
// 非拆分场景的重编（issue 上存在【方案编制】方案评论）同样注入既有方案指针与拍板记录——
// 旧「无拆分通报不注入」「方案评论在通报之后不注入」的期望随之翻转（不再从零重写）。
const splitComments11: IssueCommentData[] = [
  { body: "【方案编制】施工方案 v1（S3）\n方案全文", url: "https://github.com/wujiren/essay-product/issues/121#issuecomment-7575177668" },
  { body: "【情况说明】issue-to-ready：方案检出需拆分，建议拆分\n……", url: "https://github.com/wujiren/essay-product/issues/121#issuecomment-7575177669" },
];
const rerunRef11 = planRerunRef(splitComments11);
isTrue(
  "v04/P2-2 重跑注入：拆分通报+对应方案评论在场",
  rerunRef11.includes("7575177668") && rerunRef11.includes("拍板记录优先于旧方案") && rerunRef11.includes("不要从零重写"),
  "注入文本应带方案评论 id、拍板优先级与不重写要求",
);
const rerunRef11b = planRerunRef([{ body: "【方案编制】施工方案 v1（S3）", url: "https://github.com/x/y/issues/1#issuecomment-1" }]);
isTrue(
  "v06/P2-2 非拆分重编注入既有方案（不再按首次编制从零重写）",
  rerunRef11b.includes("issuecomment-1") && rerunRef11b.includes("拍板记录优先于旧方案") && rerunRef11b.includes("重编原因"),
  "issue 上有方案评论时重编必须注入指针",
);
eq("v04/P2-2 无方案评论不注入（真·首次编制）", planRerunRef([{ body: "【方案审核】方案评审（第 1 轮）", url: "https://github.com/x/y/issues/1#issuecomment-9" }]), "");
eq("v04/P2-2 拆分通报但无对应方案评论不注入", planRerunRef([{ body: "【情况说明】issue-to-ready：方案检出需拆分", url: "https://github.com/x/y/issues/1#issuecomment-2" }]), "");
const rerunRef11c = planRerunRef([
  { body: "【情况说明】issue-to-ready：方案检出需拆分", url: "https://github.com/x/y/issues/1#issuecomment-2" },
  { body: "【方案编制】施工方案 v2（S3）", url: "https://github.com/x/y/issues/1#issuecomment-3" },
]);
isTrue(
  "v06/P2-2 方案评论在拆分通报之后也注入（取最新方案评论）",
  rerunRef11c.includes("issuecomment-3"),
  "通报前无方案评论时回退非拆分路径，注入最新方案评论",
);
const rerunRef11d = planRerunRef([
  { body: "【方案编制】施工方案 v1（S3）\n全文", url: "https://github.com/x/y/issues/1#issuecomment-5" },
  { body: "【拍板记录】✅ 拍板（2026-12-10）：选 A。后续动作。", url: "https://github.com/x/y/issues/1#issuecomment-6" },
]);
isTrue(
  "v06/P2-2 非拆分重编注入带上拍板记录链接",
  rerunRef11d.includes("issuecomment-5") && rerunRef11d.includes("issuecomment-6"),
  "拍板记录在案时注入文本带拍板链接",
);

// ────────────────────────── 第 12 组：v0.5（P0-1 数据根守卫 / P1-1 引用口径与清单外✅ / P1-3 拍板回填 / P2-3 续号） ──────────────────────────
// P1-1：复合引用的拆段匹配——样例取自 #120 gate 留底的真句形态（essay-common #18 检查报告：
// 第一次回答被点名 6 行，其中 5 行是「每段单拎都真实、整段不可能逐字命中」的复合引用）。
const gateBody12 = "## 复现步骤\n## 期望 vs 实际\n## 测试先行策略\n## 验收口径（红转绿）";
const gateComments12: IssueCommentData[] = [
  { body: "S2 复现报告正文", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7586262040" },
  { body: "第 1 轮评审正文", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7587619006" },
  { body: "方案修订 v2 全文", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7588411387" },
];
// 真句形态一：「正文节名；评论 id」复合——拆段后两段各自命中（旧整段匹配必然失败）
eq(
  "v05/P1-1 复合引用拆段命中（留底真句形态）",
  checkGateRefs(
    "- ✅ §4.2 bug 要素②定位齐备（issue 正文「复现步骤」节；S2 复现报告评论 7586262040）",
    gateBody12,
    gateComments12,
  ).length,
  0,
);
// 真句形态二：两段都是「描述文字 + 评论数字 id」
eq(
  "v05/P1-1 双评论 id 复合引用命中（留底真句形态）",
  checkGateRefs(
    "- ✅ 验收映射齐全（方案修订 v2 评论 7588411387 §1「验收映射」；方案评审第 1 轮评论 7587619006「规则级核对」表）",
    gateBody12,
    gateComments12,
  ).length,
  0,
);
// 负样例（留底真句）：复合引用里拼「协作规范 §5」引文——规范文件不在正文与评论里，命不中
eq(
  "v05/P1-1 规范引文段命不中（负样例，留底真句）",
  checkGateRefs(
    "- ✅ 无未闭合 P0/P1（方案评审第 2 轮评论 7588861249 裁决节「P0 = 0」；协作规范 §5「方案侧终止：零 P0 + P1 全部修订并经再审确认 → 流入 S6 gate」）",
    gateBody12,
    gateComments12,
  ).length,
  1,
);
// 嵌套括号的章节名（「验收口径（红转绿）」）经一层嵌套提取后命中
eq(
  "v05/P1-1 嵌套括号章节名命中",
  checkGateRefs("- ✅ 要素④验收口径已定（issue 正文「验收口径（红转绿）」节）", gateBody12, []).length,
  0,
);
// 行中提到 ✅ 的行（如引用里带「同判 ✅」）不是清单行，不按引用校验
eq("v05/P1-1 行中✅不按清单行校验", checkGateRefs("- ❌ 某项未闭合（见评审评论，其中同判 ✅）", gateBody12, []).length, 0);
// refSegmentHits 直测：段内「……」章节名与评论数字 id 两种兜底
isTrue("v05/P1-1 段内章节名命中", refSegmentHits("issue 正文「复现步骤」节", gateBody12, []), "「」内的章节名原文应在正文命中");
isTrue("v05/P1-1 段内评论id命中", refSegmentHits("复现报告评论 7586262040", "正文", gateComments12), "段内 6 位以上评论 id 应在评论链接命中");
isTrue("v05/P1-1 编造段不命中", refSegmentHits("概述性转述文字", gateBody12, gateComments12) === false, "概述/转述不得命中");
// 清单外 ✅ 的处置：留底第一次回答里被点名的一行是「本会话实跑记录」的本地代码抽查行，
// 行内 ✅ 只是「属实」记号——修订规则：✅ 只允许出现在清单行，清单外用文字表述（程序点名）。
const gateFormat12 = [
  "所有核实完成。",
  "",
  "**本会话实跑记录**",
  "- 本地检出抽查锚点：`a.ts:1`=`X` ✅、`b.ts:2`=`Y` ✅",
  "",
  "【流程检查】结论：补环节 X",
  "",
  "清单：",
  "- ✅ 要素①（正文「复现步骤」节）",
  "- ❌ 待拍板未闭合",
  "",
  "欠账：维护者欠 D1【拍板记录】",
].join("\n");
eq("v05/P1-1 清单外✅被点名（实跑记录行）", ticksOutsideChecklist(gateFormat12).length, 1);
isTrue(
  "v05/P1-1 点名的是实跑记录行",
  (ticksOutsideChecklist(gateFormat12)[0] ?? "").includes("抽查锚点"),
  "清单外违规行应为实跑记录行",
);
isTrue(
  "v05/P1-1 清单内✅不误报",
  ticksOutsideChecklist("清单：\n- ✅ A（x）\n\n欠账：无").length === 0,
  "清单行的 ✅ 与欠账行的文字不违规",
);
// 重问写明匹配规则、列两类违规行、要求不回显格式说明
const retryAsk12 = gateRetryAsk("有 1 处清单行的 ✅ 引用找不到。", ["- ✅ 行A"], ["清单外行B"]);
isTrue(
  "v05/P1-1 重问写明拆段与逐字比对规则",
  retryAsk12.includes("拆段") && retryAsk12.includes("逐字包含比对"),
  "gateRetryAsk 应说明程序怎么比对",
);
isTrue(
  "v05/P1-1 重问列两类违规行并禁回显",
  retryAsk12.includes("- ✅ 行A") && retryAsk12.includes("清单外行B") && retryAsk12.includes("不要在回答里回显"),
  "gateRetryAsk 应列出引用违规行与清单外✅行，并要求不要回显格式说明",
);
// P0-1：.env 解析与外部数据根判定（全部用假路径，不碰真实数据根；真实 .env 只读了解格式）
const envText12 = [
  "# 注释行",
  "",
  "ESSAY_DATA_DIR=/data/deploy",
  'DB_BACKUP_DIR="/data/backups"',
  "CORPUS_DIR_A=./corpus",
  "PORT=3126",
  "MISSING_DIR=/data/absent",
].join("\n");
const envEntries12 = parseEnvEntries(envText12);
eq("v05/P0-1 env解析条数", envEntries12.length, 5);
eq("v05/P0-1 env解析去引号", (envEntries12[1] ?? { value: "" }).value, "/data/backups");
eq("v05/P0-1 env跳过注释与空行", (envEntries12[0] ?? { key: "" }).key, "ESSAY_DATA_DIR");
const stats12 = {
  "/data/deploy": { real: "/data/deploy", isDir: true },
  "/data/backups": { real: "/data/backups", isDir: true },
  "/data/absent": { real: "", isDir: false },
};
// 复核补丁（缺口 3）：判定对 realpath 结果做；不存在的路径也算外部根（服务可能新建并写入）
const roots12 = externalDataRoots(envEntries12, "/work/checkout", "/work/checkout", stats12, ["/data/deploy"]);
eq("v05/P0-1 外部数据根：检出外已存在与不存在的都入列", roots12.length, 3);
isTrue(
  "v05/P0-1 授权白名单前缀命中",
  (roots12.find((r) => r.key === "ESSAY_DATA_DIR") ?? { authorized: false }).authorized === true &&
    (roots12.find((r) => r.key === "DB_BACKUP_DIR") ?? { authorized: true }).authorized === false,
  "列入 allowDataRoots 的根 authorized=true，否则 false",
);
isTrue(
  "v05/P0-1 不存在的根带 exists=false 且路径用解析值",
  (roots12.find((r) => r.key === "MISSING_DIR") ?? { exists: true, path: "" }).exists === false &&
    (roots12.find((r) => r.key === "MISSING_DIR") ?? { path: "" }).path === "/data/absent",
  "不存在的路径求不了 realpath，按解析出的绝对路径入列",
);
eq(
  "v05/P0-1 检出内目录不算外部",
  externalDataRoots(parseEnvEntries("DATA_DIR=/work/checkout/data"), "/work/checkout", "/work/checkout", { "/work/checkout/data": { real: "/work/checkout/data", isDir: true } }, []).length,
  0,
);
// 落点表解析与程序校验（「不能只靠提示词」——缺表/违规/缺阳性对照都不接受结论）
const roots12b: DataRoot[] = [
  { key: "ESSAY_DATA_DIR", path: "/data/deploy", raw: "/data/deploy", exists: true, authorized: false },
  { key: "DB_BACKUP_DIR", path: "/data/backups", raw: "/data/backups", exists: true, authorized: true },
];
const tableOk12 = [
  "数据根落点表：",
  "- ESSAY_DATA_DIR｜原值：/data/deploy｜实际：/tmp/i2r-sandbox-X/ESSAY_DATA_DIR",
  "- DB_BACKUP_DIR｜原值：/data/backups｜实际：/tmp/i2r-sandbox-X/DB_BACKUP_DIR",
  "- 阳性对照：沙箱语料查询 Q1 → 返回 3 行",
].join("\n");
eq("v05/P0-1 落点表解析行数", parseLandingTable(tableOk12).length, 2); // 阳性对照行不是落点行，不进 rows
const checkA = landingTableProblems(tableOk12, roots12b, "/tmp/i2r-sandbox-X", true);
eq("v05/P0-1 沙箱落点+阳性对照全合规", checkA.problems.length, 0);
eq("v05/P0-1 沙箱落点无未授权连用", checkA.unauthorizedHits.length, 0);
const checkB = landingTableProblems("- ESSAY_DATA_DIR｜原值：/data/deploy｜实际：/tmp/i2r-sandbox-X/E", roots12b, "/tmp/i2r-sandbox-X", false);
isTrue(
  "v05/P0-1 落点表缺行进问题",
  checkB.problems.some((p) => p.includes("DB_BACKUP_DIR")),
  "缺 DB_BACKUP_DIR 行应被点名",
);
const checkC = landingTableProblems(
  "- ESSAY_DATA_DIR｜原值：/data/deploy｜实际：/data/deploy\n- DB_BACKUP_DIR｜原值：/data/backups｜实际：/data/backups",
  roots12b,
  "/tmp/i2r-sandbox-X",
  true,
);
eq("v05/P0-1 未授权连用进unauthorizedHits", checkC.unauthorizedHits.length, 1);
isTrue(
  "v05/P0-1 未授权连用点名键",
  (checkC.unauthorizedHits[0] ?? "").includes("ESSAY_DATA_DIR"),
  "应点名 ESSAY_DATA_DIR",
);
const checkD = landingTableProblems(
  "- ESSAY_DATA_DIR｜原值：/data/deploy｜实际：/data/deploy\n- DB_BACKUP_DIR｜原值：/data/backups｜实际：/data/backups",
  [
    { key: "ESSAY_DATA_DIR", path: "/data/deploy", raw: "/data/deploy", exists: true, authorized: true },
    { key: "DB_BACKUP_DIR", path: "/data/backups", raw: "/data/backups", exists: true, authorized: true },
  ],
  "",
  true,
);
eq("v05/P0-1 授权模式原值连用合规", checkD.problems.length + checkD.unauthorizedHits.length, 0);
const tableNoPc12 =
  "- ESSAY_DATA_DIR｜原值：/data/deploy｜实际：/tmp/i2r-sandbox-X/E\n- DB_BACKUP_DIR｜原值：/data/backups｜实际：/tmp/i2r-sandbox-X/B";
isTrue(
  "v05/P0-1 沙箱+reproduced缺阳性对照点名（假复现防线）",
  landingTableProblems(tableNoPc12, roots12b, "/tmp/i2r-sandbox-X", true).problems.some((p) => p.includes("阳性对照")),
  "沙箱空数据下的「返回空」与 bug 现象相同——reproduced=true 必须有阳性对照",
);
eq(
  "v05/P0-1 reproduced=false不要求阳性对照",
  landingTableProblems(tableNoPc12, roots12b, "/tmp/i2r-sandbox-X", false).problems.length,
  0,
);
const blockSandbox12 = dataRootsAskBlock("解析到 2 个键", roots12b, "/tmp/i2r-sandbox-X");
isTrue(
  "v05/P0-1 ask块沙箱模式带路径与阳性对照",
  blockSandbox12.includes("/tmp/i2r-sandbox-X") && blockSandbox12.includes("阳性对照") && blockSandbox12.includes("未授权"),
  "沙箱模式注入块应带沙箱路径、阳性对照要求与未授权标记",
);
const blockNone12 = dataRootsAskBlock("没有可解析的 .env", [], "");
isTrue(
  "v05/P0-1 ask块无外部根时如实说明",
  blockNone12.includes("未检出") && blockNone12.includes("没有可解析的 .env"),
  "解析不了/没有 .env 要如实写，不虚构",
);
isTrue(
  "v05/P0-1 落点重问列问题并写明false口径",
  reproRetryAsk(["落点表缺少数据键 X"], true).includes("落点表缺少数据键 X") &&
    reproRetryAsk(["x"], true).includes("reproduced 如实改报 false"),
  "reproRetryAsk 应列问题清单并写明沙箱模式给不出对照就报 false",
);
// P1-3：pendingDecision 的续跑回填兜底——尾块有字段用字段；无字段从 §14 文本程序判定；
// 判定不了留 null（保守按有待拍板处理，不得默认「无待拍板」放行）
const planComments12: IssueCommentData[] = [
  { body: "【方案编制】意图整理（S0）\n摘要", url: "https://x/issues/1#issuecomment-1" },
  {
    body: "【方案编制】施工方案 v1（S3）\n## 待维护者决定事项\nD1（必须先拍板，挡施工）：……\n<!--verdict\n{\"done\": true}\n-->",
    url: "https://x/issues/1#issuecomment-2",
  },
  {
    body: "【方案编制】方案修订 v2（回应第 1 轮评审）\n## 待维护者决定事项\nD1（必须先拍板，挡施工）……\n<!--verdict\n{\"done\": true, \"pendingDecision\": true}\n-->",
    url: "https://x/issues/1#issuecomment-3",
  },
];
const latest12 = latestPlanComment(planComments12);
isTrue("v05/P1-3 最新方案评论取修订稿", (latest12 ?? { url: "" }).url.includes("issuecomment-3"), "应取最新一条施工方案/方案修订，意图整理不算");
eq("v05/P1-3 意图整理不算方案评论", latestPlanComment([{ body: "【方案编制】意图整理（S0）\n摘要", url: "u" }]), null);
eq("v05/P1-3 尾块字段回填 true", (parseTailFields((latest12 ?? { body: "" }).body) ?? {})["pendingDecision"], true);
eq(
  "v05/P1-3 无字段时文本判定 true（#120 真句）",
  planPendingDecisionFromComment("## 待维护者决定事项\nD1（必须先拍板，挡施工）三选一：A / B / C"),
  true,
);
eq(
  "v05/P1-3 无挡施工自标判 false",
  planPendingDecisionFromComment("## 待维护者决定事项\nD2 默认转出；D3 默认纳入（不挡施工，方案已有默认落点）"),
  false,
);
eq(
  "v05/P1-3 连节都没有判 null（保守）",
  planPendingDecisionFromComment("## 其他\n正文缺少相应章节，没有可判定的自标"),
  null,
);
// P2-3：方案版本号与评审轮次按既有评论续号
const seqComments12: IssueCommentData[] = [
  { body: "【方案编制】施工方案 v1（S3）", url: "u1" },
  { body: "【方案审核】方案评审（第 1 轮）", url: "u2" },
  { body: "【方案编制】方案修订 v2（回应第 1 轮评审）", url: "u3" },
  { body: "【方案审核】方案评审（第 2 轮）", url: "u4" },
  { body: "【方案编制】意图整理（S0）", url: "u5" },
];
eq("v05/P2-3 方案版本续号取最大", maxPatternNumber(seqComments12, /【方案编制】(?:施工方案|方案修订) v(\d+)/), 2);
eq("v05/P2-3 评审轮次续号取最大", maxPatternNumber(seqComments12, /【方案审核】方案评审（第 (\d+) 轮）/), 2);
eq("v05/P2-3 无命中返回0", maxPatternNumber([{ body: "无标题评论", url: "u" }], /【方案编制】(?:施工方案|方案修订) v(\d+)/), 0);

// ────────────────────────── 第 13 组：v0.5 复核补丁（调度方 PR #8 复核发现的 4 处缺口） ──────────────────────────
// 缺口 3：export 前缀与行内注释的解析（此前漏判时守卫整体无声——少解析一个键就少设防一条）
const envText13 = [
  "# 注释行",
  "",
  "export ESSAY_DATA_DIR=/data/deploy",
  'DB_BACKUP_DIR="/data/backups" # 行内注释',
  "CORPUS_DIR_A=./corpus",
  "TOKEN_WITH_HASH=abc#def",
  'QUOTED_HASH="/data/a # b" # 注释',
  "exportX=notexport",
  "PORT=3126",
].join("\n");
const envEntries13 = parseEnvEntries(envText13);
eq("v05r/env 解析条数（export/行内注释/引号内#都算）", envEntries13.length, 7);
eq("v05r/env export前缀剥离", envEntries13.find((e) => e.key === "ESSAY_DATA_DIR")?.value, "/data/deploy");
eq("v05r/env 行内注释剥到行尾", envEntries13.find((e) => e.key === "DB_BACKUP_DIR")?.value, "/data/backups");
eq("v05r/env 引号内#不剥", envEntries13.find((e) => e.key === "QUOTED_HASH")?.value, "/data/a # b");
eq("v05r/env 非空白紧贴的#属于值", envEntries13.find((e) => e.key === "TOKEN_WITH_HASH")?.value, "abc#def");
eq("v05r/env 非export前缀不剥", envEntries13.find((e) => e.key === "exportX")?.value, "notexport");
// 缺口 3：相对路径与经符号链接指到检出外的判定（realpath 结果用数据形式喂给纯函数，样例不做 IO）
eq("v05r/像路径判定 数字值不像路径", looksLikePathValue("3126"), false);
eq("v05r/像路径判定 绝对/相对/含分隔符都算", looksLikePathValue("/x") && looksLikePathValue("./corpus") && looksLikePathValue("../out") && looksLikePathValue("data/x"), true);
eq("v05r/候选 相对路径相对检出解析", envPathCandidate("./data", "/w/c"), "/w/c/data");
eq("v05r/候选 .. 穿越检出目录", envPathCandidate("../outside", "/w/c"), "/w/outside");
eq("v05r/候选 绝对路径归一去尾斜杠", envPathCandidate("/data/deploy/", "/w/c"), "/data/deploy");
eq("v05r/候选 空值返回空", envPathCandidate("", "/w/c"), "");
eq("v05r/字面归一 折叠叠斜杠与点段", normalizePosixPath("/w/c//./data"), "/w/c/data");
eq("v05r/字面归一 解析 ..", normalizePosixPath("/w/c/../evil"), "/w/evil");
const entries13: EnvEntry[] = [
  { key: "VIA_LINK", value: "/w/c/deploy" }, // 检出内符号链接 → 指到检出外的数据目录
  { key: "INSIDE", value: "/w/c/data" },
  { key: "ABSENT", value: "/datas/absent" }, // 当前不存在——服务可能新建并写入
  { key: "REL_OUT", value: "../out" }, // 相对路径指到检出外
  { key: "REL_IN", value: "./data" }, // 相对路径落在检出内
];
const stats13 = {
  "/w/c/deploy": { real: "/datas/deploy", isDir: true },
  "/w/c/data": { real: "/w/c/data", isDir: true },
  "/datas/absent": { real: "", isDir: false },
  "/w/out": { real: "", isDir: false },
};
const roots13 = externalDataRoots(entries13, "/w/c", "/w/c", stats13, ["/datas/deploy"]);
eq("v05r/外部根 经链接/不存在/相对指外都入列", roots13.length, 3);
isTrue(
  "v05r/外部根 符号链接判到检出外且授权命中解析后路径",
  (roots13.find((r) => r.key === "VIA_LINK") ?? { path: "", authorized: false, exists: false }).path === "/datas/deploy" &&
    (roots13.find((r) => r.key === "VIA_LINK") ?? { authorized: false }).authorized === true &&
    (roots13.find((r) => r.key === "VIA_LINK") ?? { exists: false }).exists === true,
  "判定对 realpath 结果做——经检出内符号链接进来的路径不再被当成检出内部",
);
isTrue(
  "v05r/外部根 不存在的路径也算外部根",
  (roots13.find((r) => r.key === "ABSENT") ?? { exists: true, authorized: true }).exists === false &&
    (roots13.find((r) => r.key === "ABSENT") ?? { authorized: true }).authorized === false,
  "不管当前是否存在——服务可能在既有目录之外新建并写入",
);
isTrue(
  "v05r/外部根 相对路径指外入列、指内不算",
  roots13.some((r) => r.key === "REL_OUT") && !roots13.some((r) => r.key === "REL_IN"),
  "../out 解析后落在检出外要设防；./data 落在检出内不算",
);
// 缺口 3：不存在的外部根也要求落点表行（对它的 find 失败按既有「未能核查」口径写）
const rootsAbsent13: DataRoot[] = [{ key: "ABSENT", path: "/datas/absent", raw: "/datas/absent", exists: false, authorized: false }];
isTrue(
  "v05r/不存在的外部根也要求落点表行",
  landingTableProblems("", rootsAbsent13, "", false).problems.some((p) => p.includes("ABSENT")),
  "落点表仍按 env 键名对账，缺行点名",
);
// 缺口 3：读取 .env 的三种走向（不存在 / 读错 / 正常）——missing 不设防，error 拒绝起服复现
eq("v05r/env读取 正常", parseEnvReadResult('{"ok":true,"text":"A=1\\n"}').status, "ok");
eq("v05r/env读取 正常带出全文", parseEnvReadResult('{"ok":true,"text":"A=1"}').text, "A=1");
eq("v05r/env读取 ENOENT按不存在", parseEnvReadResult('{"ok":false,"code":"ENOENT"}').status, "missing");
eq("v05r/env读取 ENOTDIR按不存在", parseEnvReadResult('{"ok":false,"code":"ENOTDIR"}').status, "missing");
eq("v05r/env读取 EACCES按读错", parseEnvReadResult('{"ok":false,"code":"EACCES"}').status, "error");
eq("v05r/env读取 非JSON输出按读错", parseEnvReadResult("spawn 崩了").status, "error");
// 缺口 1：沙箱路径的安全删除判定（只删系统临时目录下带前缀的一级路径；argv 不带尾斜杠）
eq("v05r/沙箱删除 合法路径返回argv", safeSandboxRmArg("/tmp/i2r-sandbox-AbCdEf", "/tmp"), ["-rf", "/tmp/i2r-sandbox-AbCdEf"]);
eq("v05r/沙箱删除 路径尾斜杠被剥", safeSandboxRmArg("/tmp/i2r-sandbox-AbCdEf/", "/tmp"), ["-rf", "/tmp/i2r-sandbox-AbCdEf"]);
eq("v05r/沙箱删除 tmpRoot尾斜杠归一", safeSandboxRmArg("/tmp/i2r-sandbox-AbCdEf", "/tmp/"), ["-rf", "/tmp/i2r-sandbox-AbCdEf"]);
eq("v05r/沙箱删除 非临时目录拒绝", safeSandboxRmArg("/home/me/i2r-sandbox-AbCdEf", "/tmp"), null);
eq("v05r/沙箱删除 无前缀拒绝", safeSandboxRmArg("/tmp/other-dir", "/tmp"), null);
eq("v05r/沙箱删除 嵌套路径拒绝", safeSandboxRmArg("/tmp/sub/i2r-sandbox-AbCdEf", "/tmp"), null);
eq("v05r/沙箱删除 等于临时目录本身拒绝", safeSandboxRmArg("/tmp", "/tmp"), null);
eq("v05r/沙箱删除 前缀后缀为空拒绝", safeSandboxRmArg("/tmp/i2r-sandbox-", "/tmp"), null);
// 缺口 2：沙箱契约——只能放拷贝、禁链接充当可写库、总体积上限（数值写进 ask 文本与红线）
eq("v05r/沙箱上限常量 1GiB", SANDBOX_MAX_BYTES, 1073741824);
const blockSandbox13 = dataRootsAskBlock("解析到 2 个键", roots12b, "/tmp/i2r-sandbox-X");
isTrue(
  "v05r/ask块写明拷贝契约与体积上限",
  blockSandbox13.includes("拷贝") && blockSandbox13.includes("硬链接") && blockSandbox13.includes("符号链接") && blockSandbox13.includes("1 GB"),
  "沙箱里只能放拷贝——ask 文本里的数值与 SANDBOX_MAX_BYTES 一致",
);
isTrue(
  "v05r/REPRO_SYSTEM 红线补沙箱契约",
  REPRO_SYSTEM.includes("拷贝") && REPRO_SYSTEM.includes("硬链接") && REPRO_SYSTEM.includes("1 GB") && REPRO_SYSTEM.includes("reproduced=false"),
  "数据安全红线要求沙箱只能放拷贝、数据搬不进沙箱就如实报 false",
);

// ────────────────────────── 第 14 组：标签迁移热修（REST 先加、确认、再摘、终检） ──────────────────────────
// 事故样例（2026-12-10）：gh issue edit 把加/摘标签并发成两个 GraphQL mutation（gh 2.106
// pkg/cmd/pr/shared/editable.go UpdateIssue），加标签撞服务端错误、摘标签已成功——
// essay-product #148/#130 一度没有任何 status 标签。迁移改 REST 四步，纯函数进名单。
eq(
  "move/加标签argv 表单字段不编码",
  addLabelArgv("wujiren/essay-product", 148, "status:proposal-review"),
  ["api", "-X", "POST", "repos/wujiren/essay-product/issues/148/labels", "-f", "labels[]=status:proposal-review"],
);
eq("move/读回argv jq逐行名", issueLabelsArgv("o/r", 130), ["api", "repos/o/r/issues/130", "--jq", ".labels[].name"]);
eq(
  "move/摘标签argv 冒号编码",
  removeLabelArgv("wujiren/essay-product", 148, "status:proposal"),
  ["api", "-X", "DELETE", "repos/wujiren/essay-product/issues/148/labels/status%3Aproposal"],
);
eq("move/encodeLabelPath 空格也编码", encodeLabelPath("status:needs triage"), "status%3Aneeds%20triage");
eq(
  "move/parseLabelNames 逐行解析剔空",
  parseLabelNames("type:bug\nstatus:proposal\n\n  status:proposal-review  \n"),
  ["type:bug", "status:proposal", "status:proposal-review"],
);
eq("move/parseLabelNames 空输出", parseLabelNames(""), []);
// 「加成功才摘」的决策
eq("move/from为空不摘", shouldRemoveOldLabel("", "ready"), false);
eq("move/from等于to不摘", shouldRemoveOldLabel("proposal", "proposal"), false);
eq("move/正常迁移要摘", shouldRemoveOldLabel("proposal", "proposal-review"), true);
// 摘旧标签时旧标签不在：只豁免 404，422 等参数错误不豁免
eq("move/摘标签404按已摘掉", removedLabelAbsent("gh: Not Found (HTTP 404)"), true);
eq("move/摘标签422不豁免", removedLabelAbsent("gh: Validation Failed (HTTP 422)"), false);
// 终检：恰好一个 status:* 且为目标才算迁移成功——新旧并存（事故形态）不算成功
eq("move/终检 恰一个且为目标算成功", finalStatusCheck(["type:bug", "status:proposal-review"], "proposal-review"), true);
eq("move/终检 新旧并存不算成功(事故形态)", finalStatusCheck(["status:proposal", "status:proposal-review"], "proposal-review"), false);
eq("move/终检 零个status不算成功", finalStatusCheck(["type:bug"], "proposal-review"), false);
eq("move/终检 目标不符不算成功", finalStatusCheck(["status:proposal"], "proposal-review"), false);
// 入口对多个 status 标签的判定（迁移被中断的中间态，整批列出并停）
eq(
  "move/statusLabelsOf 多标签全数列出",
  statusLabelsOf(["type:bug", "status:proposal", "status:proposal-review"]),
  ["status:proposal", "status:proposal-review"],
);
eq("move/statusLabelsOf 无标签为空", statusLabelsOf(["type:bug"]), []);
// 「当前停在」只按读回的真实标签说话（事故③：原取脚本自己的认知，与真实标签不符）
eq(
  "move/真实状态 读不回要明说",
  realStatusLabel({ ok: false, from: "proposal", to: "proposal-review", failedStep: "确认 status:proposal-review 已在（读回）", stderrTail: "", labels: [], labelsRead: false }),
  "读不到真实标签（读回失败）",
);
eq(
  "move/真实状态 恰一个取它",
  realStatusLabel({ ok: true, from: "proposal", to: "proposal-review", failedStep: "", stderrTail: "", labels: ["type:bug", "status:proposal-review"], labelsRead: true }),
  "status:proposal-review",
);
eq(
  "move/真实状态 多个并存点名",
  realStatusLabel({ ok: false, from: "proposal", to: "proposal-review", failedStep: "终检", stderrTail: "", labels: ["status:proposal", "status:proposal-review"], labelsRead: true }),
  "多个 status 标签并存（status:proposal、status:proposal-review）",
);
eq(
  "move/真实状态 零个要明说",
  realStatusLabel({ ok: false, from: "proposal", to: "proposal-review", failedStep: "确认", stderrTail: "", labels: ["type:bug"], labelsRead: true }),
  "没有 status 标签（读回为空）",
);

// ────────────────────────── 第 15 组：v0.6 拍板闭合（时序守卫 + 评审对照自洽）／队列形态／迁移补救 ──────────────────────────
// 事故样例（#120 反事实链路，第 5 次尝试独立检查 P1-1）：v0.5 只查「存在【拍板记录】」就放行，
// 写着「900 过泛跳过」的方案（与维护者拍板直接冲突）可一路走到 ready。v0.6 加时序守卫与
// decisionsChecked 自洽校验两道闸。
// 时序守卫：最新【拍板记录】晚于最新【方案审核】（或评审不存在）→ 回 S4；
// 按协调方口径取「晚于最近一次评审」而非检查员原文的「晚于方案」——纯选项式拍板、方案不用改
// 的情形按「晚于方案」判会卡死在回 S4 的循环里。
const guardComments15: IssueCommentData[] = [
  { body: "【方案审核】方案评审（第 2 轮）\n裁决：……", url: "https://github.com/x/y/issues/1#issuecomment-1" },
  { body: "【拍板记录】✅ 拍板（2026-12-10）：修订口径。", url: "https://github.com/x/y/issues/1#issuecomment-2" },
];
eq("v06/时序守卫 拍板晚于评审要回S4", decisionStaleAgainstReview(guardComments15), true);
eq(
  "v06/时序守卫 评审晚于拍板放行",
  decisionStaleAgainstReview([
    { body: "【拍板记录】✅ 拍板：选 A。", url: "https://github.com/x/y/issues/1#issuecomment-1" },
    { body: "【方案审核】方案评审（第 3 轮）\n对照拍板记录：一致", url: "https://github.com/x/y/issues/1#issuecomment-2" },
  ]),
  false,
);
eq(
  "v06/时序守卫 没有拍板记录不触发",
  decisionStaleAgainstReview([{ body: "【方案审核】方案评审（第 1 轮）", url: "https://github.com/x/y/issues/1#issuecomment-1" }]),
  false,
);
eq(
  "v06/时序守卫 有拍板无评审（守卫必触发）",
  decisionStaleAgainstReview([{ body: "【拍板记录】✅ 拍板：选 A。", url: "https://github.com/x/y/issues/1#issuecomment-1" }]),
  true,
);
eq(
  "v06/时序守卫 取最新一条拍板（旧拍板已核、新拍板未核 → 触发）",
  decisionStaleAgainstReview([
    { body: "【拍板记录】✅ 拍板：D1。", url: "https://github.com/x/y/issues/1#issuecomment-1" },
    { body: "【方案审核】方案评审（第 3 轮）", url: "https://github.com/x/y/issues/1#issuecomment-2" },
    { body: "【拍板记录】✅ 拍板：D5。", url: "https://github.com/x/y/issues/1#issuecomment-3" },
  ]),
  true,
);
// decisionsChecked 三方自洽（明文行 ↔ 尾块 ↔ 拍板记录事实）
eq("v06/自洽 无拍板记录+true 过", decisionsConsistent("无【拍板记录】", true, 0, 0), true);
eq("v06/自洽 无拍板记录但事实有拍板 → 不过", decisionsConsistent("无【拍板记录】", true, 1, 0), false);
eq("v06/自洽 无拍板记录+false 不过", decisionsConsistent("无【拍板记录】", false, 0, 0), false);
eq("v06/自洽 一致+true 过", decisionsConsistent("一致", true, 1, 0), true);
eq("v06/自洽 一致+false 不过", decisionsConsistent("一致", false, 1, 0), false);
eq("v06/自洽 一致但零拍板记录 → 应写「无【拍板记录】」", decisionsConsistent("一致", true, 0, 0), false);
eq("v06/自洽 冲突+false+P0 计数 ≥1 过", decisionsConsistent("冲突", false, 1, 2), true);
eq("v06/自洽 冲突但不进 P0 计数 → 不过（冲突按 §5 属方案侧 P0）", decisionsConsistent("冲突", false, 1, 0), false);
eq("v06/自洽 冲突+true 自相矛盾", decisionsConsistent("冲突", true, 1, 2), false);
eq("v06/自洽 缺明文行不过", decisionsConsistent("", true, 0, 0), false);
// 明文行抽取
eq("v06/明文行 一致", decisionCheckPlain("裁决：成立——P0 0 · P1 0\n拍板对照：一致\n正文"), "一致");
eq("v06/明文行 冲突（带条目）", decisionCheckPlain("裁决：不成立\n拍板对照：冲突（P0-1 与拍板冲突）"), "冲突");
eq("v06/明文行 无拍板记录", decisionCheckPlain("拍板对照：无【拍板记录】"), "无【拍板记录】");
eq("v06/明文行 缺行为空", decisionCheckPlain("裁决：成立——P0 0 · P1 0\n正文无对照行"), "");
// 串联样例（2026-12-12 事故：essay_to_video #64 首次实跑）：上面的单项样例把不带方括号的
// 「无拍板记录」直接喂给判定函数，两边的字面量各写各的——抽取函数对合规行返回的是带方括号的
// 「无【拍板记录】」，判定函数却拿它跟不带方括号的比，永不相等。issue 上还没有拍板记录时
// （首次评审的常态）合规评审必判不自洽，定向重问一次仍不过而停机。实跑里评审员写的正是
// 规则要求的形态，所以必须按「抽取 → 判定」连起来测。
const review64Body = "【方案审核】方案评审（第 1 轮）\n\n裁决：有条件成立——P0 0 · P1 1\n拍板对照：无【拍板记录】\n\n评审对象：施工方案 v1";
eq("v06/串联 #64 无拍板记录的合规评审过自洽", decisionsConsistent(decisionCheckPlain(review64Body), true, 0, 0), true);
eq("v06/串联 无拍板记录行 + decisionsChecked=false 不过", decisionsConsistent(decisionCheckPlain(review64Body), false, 0, 0), false);
eq("v06/串联 无拍板记录行但 issue 上有拍板记录不过", decisionsConsistent(decisionCheckPlain(review64Body), true, 1, 0), false);
eq("v06/串联 一致行 + true 过", decisionsConsistent(decisionCheckPlain("裁决：成立——P0 0 · P1 0\n拍板对照：一致"), true, 1, 0), true);
eq("v06/串联 冲突行 + false + 进 P0 计数过", decisionsConsistent(decisionCheckPlain("裁决：不成立\n拍板对照：冲突（P0-1 与拍板记录 D1 冲突）"), false, 1, 1), true);
eq("v06/串联 缺行不过", decisionsConsistent(decisionCheckPlain("裁决：成立——P0 0 · P1 0\n正文无对照行"), true, 0, 0), false);
eq("v06/decisionComments 只取拍板记录首行", decisionComments([
  { body: "【拍板记录】D1", url: "u1" },
  { body: "正文里提到【拍板记录】字样", url: "u2" },
  { body: "【拍板记录】D5", url: "u3" },
]).length, 2);
const retryAsk15 = decisionCheckRetryAsk("一致", false, 1);
isTrue(
  "v06/重问写明规则与三方事实",
  retryAsk15.includes("decisionsChecked=false") && retryAsk15.includes("共 1 条") && retryAsk15.includes("方案侧 P0") && retryAsk15.includes("不要回显"),
  "拍板对照重问要写明自洽规则、计数并禁回显",
);
// P1-2：S2 复现失败退回 S1 后队列形态——S2 必须回到队列（v0.5 把它丢了，clarifying → proposal 不是合法边）
eq(
  "v06/P1-2 S2退回后队列含 S1、S2（回归样例：v0.5 形态 [S1,S3,S4,S6] 不得复现）",
  queueShapeAfterS2Return(["S3", "S4", "S6"]),
  ["S1", "S2", "S3", "S4", "S6"],
);
eq(
  "v06/P1-2 从 clarifying(bug) 完整推演：S1 补全后回 S2 重跑复现",
  queueShapeAfterS2Return(buildQueue("clarifying", true, false).slice(2)),
  ["S1", "S2", "S3", "S4", "S6"],
);
// P2-1：proposal-revising 入口队列与 unshift 叠加（回归样例：#130 双 S4 白跑约 840 万 token）
eq("v06/P2-1 revising入口队列只排 S5、S6", buildQueue("proposal-revising", false, false), ["S5", "S6"]);
const revisingEntry15 = buildQueue("proposal-revising", false, false); // [S5,S6]
const afterS5Shift15 = revisingEntry15.slice(1); // S5 取走 → [S6]
eq(
  "v06/P2-1 revising 续跑 S5 完成后恰好一个 S4（叠加后形态）",
  queueShapeAfterRevise(afterS5Shift15),
  ["S4", "S6"],
);
const inRunEntry15 = buildQueue("proposal-review", false, false); // [S4,S6]
const afterS4Shift15 = inRunEntry15.slice(1); // S4 取走 → [S6]
afterS4Shift15.unshift("S5"); // 有 P0/P1 → 修订（队列 [S5,S6]）
const afterS5Shift15b = afterS4Shift15.slice(1); // S5 取走、修订完成 → 队列 [S6]
eq(
  "v06/P2-1 运行内 S4→S5→S4 循环不受入口改动影响",
  queueShapeAfterRevise(afterS5Shift15b),
  ["S4", "S6"],
);
// P2-4：评审复现纪律改分级抽查（数值写进 SYSTEM）
isTrue(
  "v06/P2-4 首席评审 SYSTEM 写明 P0/P1 必核、其余抽查至多 5 处",
  LEAD_REVIEWER_SYSTEM.includes("必须自己用只读命令复现") && LEAD_REVIEWER_SYSTEM.includes("抽查至多 5 处") && !LEAD_REVIEWER_SYSTEM.includes("每条事实断言自己用只读命令复现"),
  "评审纪律不再是无上限的逐条复现",
);
isTrue(
  "v06/P2-4 全新评审 SYSTEM 同口径",
  FRESH_REVIEWER_SYSTEM.includes("必须自己用只读命令复现") && FRESH_REVIEWER_SYSTEM.includes("抽查至多 5 处"),
  "全新评审员同样按分级抽查",
);
eq("v06/成本 S5 换新 agent 开关默认开启", REVISE_FRESH_AGENT, true);
// P2-3：迁移失败的人工补救命令模板（按读回标签三形态）
const remedyCoexist15 = moveRemedyCommands({ ok: false, from: "proposal", to: "proposal-review", failedStep: "终检", stderrTail: "", labels: ["status:proposal", "status:proposal-review"], labelsRead: true }, "wujiren/essay-product", 130);
isTrue(
  "v06/P2-3 并存形态给逐个 DELETE 多余标签命令",
  remedyCoexist15.some((l) => l.includes("DELETE")) && remedyCoexist15.some((l) => l.includes("status%3Aproposal")) && !remedyCoexist15.some((l) => l.includes("status%3Aproposal-review")),
  "并存时只摘多余标签，目标标签保留",
);
const remedyEmpty15 = moveRemedyCommands({ ok: false, from: "proposal", to: "gate", failedStep: "确认", stderrTail: "", labels: ["type:bug"], labelsRead: true }, "wujiren/essay-product", 148);
isTrue(
  "v06/P2-3 零标签形态给 POST 目标标签命令",
  remedyEmpty15.some((l) => l.includes("-X POST")) && remedyEmpty15.some((l) => l.includes("labels[]=status:gate")),
  "读回为空时补打目标标签",
);
const remedyUnreadable15 = moveRemedyCommands({ ok: false, from: "proposal", to: "ready", failedStep: "加 status:ready（POST labels）", stderrTail: "", labels: [], labelsRead: false }, "o/r", 9);
isTrue(
  "v06/P2-3 读不回形态先 GET 核对再补",
  remedyUnreadable15.some((l) => l.includes("--jq '.labels[].name'")) && remedyUnreadable15.some((l) => l.includes("-X POST")),
  "读不回时先核对真实标签",
);
const remedyWrong15 = moveRemedyCommands({ ok: false, from: "gate", to: "ready", failedStep: "终检", stderrTail: "", labels: ["status:gate"], labelsRead: true }, "o/r", 9);
isTrue(
  "v06/P2-3 恰一个但非目标 → 先补目标再摘",
  remedyWrong15.some((l) => l.includes("-X POST")) && remedyWrong15.some((l) => l.includes("labels/status%3Agate")),
  "单标签不符目标时两步命令齐备",
);

// ────────────────────────── 第 16 组：v0.6 spillover 转出（essay-common#26 缺口 2） ──────────────────────────
// 边界：只限「维护者【拍板记录】里带出来的越界内容」——评论 id 存在、首行是【拍板记录】、
// 原话逐字在评论里，三项程序校验；agent 自发现的越界问题不开 issue。
eq("v06/spill 上限常量 2", SPILLOVER_CAP, 2);
const decisionComments16: IssueCommentData[] = [
  { body: "【方案编制】施工方案 v1\n全文：900 过泛跳过", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7590000001" },
  { body: "【拍板记录】✅ 拍板（2026-12-10）：无论多少都展出；同题与类似标题分别展出，属越界内容转出另开 issue。", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7591625913" },
  { body: "【方案审核】方案评审（第 3 轮）\n拍板对照：冲突（……）", url: "https://github.com/wujiren/essay-product/issues/120#issuecomment-7590000003" },
];
const goodItem16: SpilloverItem = {
  title: "同题与类似标题分别展出",
  type: "feature",
  decisionCommentId: "7591625913",
  quote: "同题与类似标题分别展出",
  body: [
    "出处：https://github.com/wujiren/essay-product/issues/120",
    "拍板记录：https://github.com/wujiren/essay-product/issues/120#issuecomment-7591625913",
    "拍板原话：「同题与类似标题分别展出」",
    "## 边界（不做什么）",
    "不改造既有列表页的排序逻辑。",
  ].join("\n"),
};
const goodPlan16 = "## 范围外事项及去处\n- 同题与类似标题分别展出：另开 issue {{spill:1}}（维护者拍板带出的越界内容）";
eq(
  "v06/spill 合法声明零问题",
  spilloverProblems([goodItem16], decisionComments16, goodPlan16, "wujiren/essay-product", 120),
  [],
);
// 三种必须拒的形态：评论 id 不存在 / 首行不是拍板记录 / 原话对不上
const badId16 = spilloverProblems([{ ...goodItem16, decisionCommentId: "9999999999" }], decisionComments16, goodPlan16, "wujiren/essay-product", 120);
isTrue("v06/spill 评论id不存在要拒", badId16.some((p) => p.includes("在 issue 评论里找不到")), "出处评论不存在不得开 issue");
const badFirstLine16 = spilloverProblems([{ ...goodItem16, decisionCommentId: "7590000001" }], decisionComments16, goodPlan16, "wujiren/essay-product", 120);
isTrue("v06/spill 首行不是拍板记录要拒", badFirstLine16.some((p) => p.includes("首行不是【拍板记录】")), "只允许拍板记录带出的越界内容");
const badQuote16 = spilloverProblems([{ ...goodItem16, quote: "900 过泛继续跳过" }], decisionComments16, goodPlan16, "wujiren/essay-product", 120);
isTrue("v06/spill 原话逐字对不上要拒", badQuote16.some((p) => p.includes("逐字找不到")), "quote 必须逐字在拍板记录里");
const badBody16 = spilloverProblems([{ ...goodItem16, body: "只有标题说明" }], decisionComments16, goodPlan16, "wujiren/essay-product", 120);
isTrue(
  "v06/spill 正文缺原话/回链/出处/边界要逐项点名",
  badBody16.some((p) => p.includes("未包含拍板原话")) && badBody16.some((p) => p.includes("缺拍板记录回链")) && badBody16.some((p) => p.includes("缺出处 issue 完整链接")) && badBody16.some((p) => p.includes("「边界（不做什么）」")),
  "拟开 issue 正文四要素程序校验",
);
const noPlaceholder16 = spilloverProblems([goodItem16], decisionComments16, "## 范围外事项及去处\n- （没写占位符）", "wujiren/essay-product", 120);
isTrue("v06/spill 缺 {{spill:N}} 占位符要拒", noPlaceholder16.some((p) => p.includes("{{spill:1}}")), "占位符是回填新 issue 链接的锚点");
const overCap16 = spilloverProblems(
  [goodItem16, { ...goodItem16, title: "第二项" }, { ...goodItem16, title: "第三项" }],
  decisionComments16,
  goodPlan16,
  "wujiren/essay-product",
  120,
);
isTrue("v06/spill 超上限要拒（每运行 ≤2）", overCap16.some((p) => p.includes("上限 2")), "护栏：每次运行最多 2 个");
const badType16 = spilloverProblems([{ ...goodItem16, type: "task" }], decisionComments16, goodPlan16, "wujiren/essay-product", 120);
isTrue("v06/spill type 只允许 bug/feature", badType16.some((p) => p.includes("只允许 bug 或 feature")), "档二按问题性质定类型，转办 task 不做");
// parseSpillover：fields → 规范化数组（缺键项剔除）
eq(
  "v06/spill parseSpillover 取五键齐备的项",
  parseSpillover({ spillover: [goodItem16, { title: "缺 body" }, "不是对象"], other: 1 }).length,
  1,
);
eq("v06/spill parseSpillover 非数组为空", parseSpillover({ spillover: "x" }).length, 0);
const spillRetry16 = spilloverRetryAsk(["第一处问题", "第二处问题"]);
isTrue(
  "v06/spill 重问点名问题并写明边界",
  spillRetry16.includes("第一处问题") && spillRetry16.includes("第二处问题") && spillRetry16.includes("维护者【拍板记录】里带出来的越界内容") && spillRetry16.includes("不重编方案其他部分"),
  "定向重问只修声明与占位符",
);
// 参数构造（命令名 gh 字面量，运行时值全在 args）
eq(
  "v06/spill gh issue create 参数构造",
  spilloverCreateArgv("wujiren/essay-product", goodItem16, ["type:feature", "status:new", "source:agent"]),
  [
    "issue", "create", "-R", "wujiren/essay-product", "--title", goodItem16.title, "--body", goodItem16.body,
    "--label", "type:feature", "--label", "status:new", "--label", "source:agent",
  ],
);
eq(
  "v06/spill 去重检索参数构造",
  issueSearchArgv("wujiren/essay-product", "同题与类似标题分别展出"),
  ["issue", "list", "-R", "wujiren/essay-product", "--search", "同题与类似标题分别展出", "--state", "open", "--json", "title,number,url", "--limit", "20"],
);
eq(
  "v06/spill 标签清单参数构造",
  labelListArgv("o/r"),
  ["label", "list", "-R", "o/r", "--json", "name", "--jq", ".[].name"],
);
// 标签可用性：目标仓缺标签就不带（说明里写明）
eq(
  "v06/spill 标签齐备全带",
  spilloverLabelsFor("bug", ["type:bug", "status:new", "source:agent", "priority:P1"]),
  { labels: ["type:bug", "status:new", "source:agent"], missing: [] },
);
eq(
  "v06/spill 缺标签降级为 missing（不硬带）",
  spilloverLabelsFor("bug", ["type:bug"]),
  { labels: ["type:bug"], missing: ["status:new", "source:agent"] },
);
eq(
  "v06/spill 标签清单读不到 → 一个不带并全列 missing",
  spilloverLabelsFor("feature", null),
  { labels: [], missing: ["type:feature", "status:new", "source:agent"] },
);
// 去重判定（同主题已有 open issue 不开新，降级为情况说明指向它）
eq("v06/spill 去重 标题相同命中", spilloverDedupHit(["同题与类似标题分别展出", "别的"], "同题与类似标题分别展出"), true);
eq("v06/spill 去重 互相包含（长度≥8）命中", spilloverDedupHit(["同题与类似标题分别展出的页面"], "同题与类似标题分别展出"), true);
eq("v06/spill 去重 短标题包含不算（防误伤）", spilloverDedupHit(["翻页修复方案讨论"], "翻页"), false);
eq("v06/spill 去重 无关标题不命中", spilloverDedupHit(["完全无关的标题"], "同题与类似标题分别展出"), false);
eq("v06/spill 去重 空标题不命中", spilloverDedupHit(["x"], "  "), false);
// gh 输出解析
eq(
  "v06/spill issue list JSON 解析",
  parseIssueList('[{"number":154,"title":"同题与类似标题分别展出","url":"https://github.com/wujiren/essay-product/issues/154"}]'),
  [{ title: "同题与类似标题分别展出", url: "https://github.com/wujiren/essay-product/issues/154" }],
);
eq("v06/spill issue list 非法输出为空", parseIssueList("gh: 出错了"), []);
eq(
  "v06/spill gh issue create stdout 提取新 issue 链接",
  issueUrlOfOutput("https://github.com/wujiren/essay-product/issues/155\n"),
  "https://github.com/wujiren/essay-product/issues/155",
);
eq("v06/spill stdout 无链接返回空串", issueUrlOfOutput("Created issue #156"), "");

// ────────────────── 第 17 组：模型分配的三个参数（planModel / glm54Account / flashAccount） ──────────────────
// essay-common 讨论 44「D12」常态分配 ＋ 讨论 49「D14」/ code-factory#13 清单驱动选账号。
// 四条不变量：① 不传参的默认＝方案编制与修订用 MiMo、账号按清单自动选（见第 18 组）；
// ② 非法值必须被拒——静默回落会让运行记录标错模型；③ 账号参数只认 start / coding 两值，
// 不传＝null（清单决定）；④ 署名 id 与模型引用由同一次 selectModels 选出（第 18 组锁）。
const MIMO_ID = "xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled";
const START_MAX = "account:bigmodel-start-plan/GLM-5.4$max";
const CODING_MAX = "account:bigmodel-individual-coding-plan/GLM-5.4$max";
const START_HIGH = "account:bigmodel-start-plan/GLM-5.4$high";
const CODING_HIGH = "account:bigmodel-individual-coding-plan/GLM-5.4$high";
const CODING_FLASH_HIGH = "account:bigmodel-individual-coding-plan/GLM-5.3-Flash$high";
const CODING_FLASH_LOW = "account:bigmodel-individual-coding-plan/GLM-5.3-Flash$low";
// planModel：取值与默认
eq("planModel 不传 → 默认键 mimo", planModelKeyOf(undefined), "mimo");
eq("planModel 空串 → 默认键 mimo", planModelKeyOf(""), "mimo");
eq("planModel null → 默认键 mimo", planModelKeyOf(null), "mimo");
eq("planModel mimo → mimo", planModelKeyOf("mimo"), "mimo");
eq("planModel glm → glm", planModelKeyOf("glm"), "glm");
eq("planModel 不传不报错", planModelArgCheck(undefined), "");
eq("planModel 空串不报错", planModelArgCheck(""), "");
eq("planModel null 不报错", planModelArgCheck(null), "");
eq("planModel mimo 不报错", planModelArgCheck("mimo"), "");
eq("planModel glm 不报错", planModelArgCheck("glm"), "");
isTrue("planModel 大小写不认（GLM 必须拒）", planModelArgCheck("GLM") !== "", "区分大小写，不得静默回落");
isTrue("planModel 前后空白不认（' mimo ' 必须拒）", planModelArgCheck(" mimo ") !== "", "不自动 trim——参数原样生效");
isTrue("planModel 模型全名不认（mimo-v2.6-pro 必须拒）", planModelArgCheck("mimo-v2.6-pro") !== "", "只认 mimo / glm");
isTrue("planModel 非字符串拒（数字）", planModelArgCheck(5) !== "", "需要是字符串");
isTrue("planModel 非字符串拒（数组）", planModelArgCheck(["mimo"]) !== "", "需要是字符串");
isTrue(
  "planModel 未知值的报错点名收到的值与合法值",
  planModelArgCheck("gpt").includes("gpt") && planModelArgCheck("gpt").includes("mimo") && planModelArgCheck("gpt").includes("glm"),
  "报错要写明收到了什么、只认什么",
);
eq("planModel 取值表只有 mimo 与 glm", PLAN_MODEL_VALUES, ["mimo", "glm"]);
isTrue("planModel 表内每个值都合法", PLAN_MODEL_VALUES.every((v) => planModelArgCheck(v) === ""), "取值表与校验必须一致");
// flashModel（v0.8，code-factory#17 跨模型替代）：取值与默认（不传＝auto——有 Flash 用 Flash、
// 缺 Flash 自动改走 MiMo；auto 不是合法入参，它只是「不传」的内部形态）
eq("flashModel 不传 → 默认键 auto", flashModelKeyOf(undefined), "auto");
eq("flashModel 空串 → 默认键 auto", flashModelKeyOf(""), "auto");
eq("flashModel null → 默认键 auto", flashModelKeyOf(null), "auto");
eq("flashModel flash → flash", flashModelKeyOf("flash"), "flash");
eq("flashModel mimo → mimo", flashModelKeyOf("mimo"), "mimo");
eq("flashModel 不传不报错", flashModelArgCheck(undefined), "");
eq("flashModel 空串不报错", flashModelArgCheck(""), "");
eq("flashModel null 不报错", flashModelArgCheck(null), "");
eq("flashModel flash 不报错", flashModelArgCheck("flash"), "");
eq("flashModel mimo 不报错", flashModelArgCheck("mimo"), "");
isTrue("flashModel 大小写不认（FLASH 必须拒）", flashModelArgCheck("FLASH") !== "", "区分大小写，不得静默回落");
isTrue("flashModel 前后空白不认（' mimo ' 必须拒）", flashModelArgCheck(" mimo ") !== "", "不自动 trim——参数原样生效");
isTrue("flashModel 内部键 auto 不是合法入参（必须拒）", flashModelArgCheck("auto") !== "", "auto 是「不传」的内部形态，显式传要拒");
isTrue("flashModel 串用 planModel 的值不认（glm 必须拒）", flashModelArgCheck("glm") !== "", "参数取值不得互通");
isTrue("flashModel 模型全名不认（GLM-5.3-Flash 必须拒）", flashModelArgCheck("GLM-5.3-Flash") !== "", "只认 flash / mimo");
isTrue("flashModel 非字符串拒（数字）", flashModelArgCheck(3) !== "", "需要是字符串");
isTrue(
  "flashModel 未知值的报错点名收到的值与合法值",
  flashModelArgCheck("gpt").includes("gpt") && flashModelArgCheck("gpt").includes("flash") && flashModelArgCheck("gpt").includes("mimo"),
  "报错要写明收到了什么、只认什么",
);
eq("flashModel 取值表只有 flash 与 mimo", FLASH_MODEL_VALUES, ["flash", "mimo"]);
isTrue("flashModel 表内每个值都合法", FLASH_MODEL_VALUES.every((v) => flashModelArgCheck(v) === ""), "取值表与校验必须一致");
isTrue("flashModel 校验与键映射口径一致", FLASH_MODEL_VALUES.every((v) => flashModelKeyOf(v) === v), "过检的值 flashModelKeyOf 原样返回");
// 账号参数（glm54Account / flashAccount 共用校验）：取值与默认（不传＝按清单自动选）
eq("账号参数 不传 → 显式 null（清单决定）", explicitAccountOf(undefined), null);
eq("账号参数 空串 → null", explicitAccountOf(""), null);
eq("账号参数 null → null", explicitAccountOf(null), null);
eq("账号参数 start → start", explicitAccountOf("start"), "start");
eq("账号参数 coding → coding", explicitAccountOf("coding"), "coding");
eq("账号参数 不传不报错", accountArgCheck(undefined), "");
eq("账号参数 空串不报错", accountArgCheck(""), "");
eq("账号参数 null 不报错", accountArgCheck(null), "");
eq("账号参数 start 不报错", accountArgCheck("start"), "");
eq("账号参数 coding 不报错", accountArgCheck("coding"), "");
isTrue("账号参数 大小写不认（START 必须拒）", accountArgCheck("START") !== "", "区分大小写，不得静默回落");
isTrue("账号参数 前后空白不认（' coding ' 必须拒）", accountArgCheck(" coding ") !== "", "不自动 trim——参数原样生效");
isTrue("账号参数 账号全名不认（bigmodel-start-plan 必须拒）", accountArgCheck("bigmodel-start-plan") !== "", "只认 start / coding");
isTrue("账号参数 串用 planModel 的值不认（glm 必须拒）", accountArgCheck("glm") !== "", "参数取值不得互通");
isTrue("账号参数 非字符串拒（数字）", accountArgCheck(1) !== "", "需要是字符串");
isTrue(
  "账号参数 未知值的报错点名收到的值与合法值",
  accountArgCheck("pro").includes("pro") && accountArgCheck("pro").includes("start") && accountArgCheck("pro").includes("coding"),
  "报错要写明收到了什么、只认什么",
);
eq("账号参数 取值表只有 start 与 coding", ACCOUNT_VALUES, ["start", "coding"]);
isTrue("账号参数 表内每个值都合法", ACCOUNT_VALUES.every((v) => accountArgCheck(v) === ""), "取值表与校验必须一致");
isTrue("账号参数 校验与显式取值口径一致", ACCOUNT_VALUES.every((v) => explicitAccountOf(v) === v), "过检的值 explicitAccountOf 原样返回");

// ────────────────── 第 18 组：清单驱动选账号（selectModels，code-factory#13／#17） ──────────────────
// 样例取 2026-12-13 清单（issue #13「已核实的事实」表）与若干模拟清单。不变量：
// ① 2026-12-13 清单下默认选型与 main@c3fdc13 的默认行为逐项一致（验收 1）；② Start Plan 有
// Flash 就自动切过去、署名跟走（验收 2）；③ 清单缺用到的模型入口即停、写明缺什么（验收 3；
// v0.8 起 Flash 缺席走替代，钉住或双缺才停）；④ 清单无 MiMo 时 S3/S5 改走 GLM-5.4$max
// （讨论 49 待拍板第 1 条已拍板）；⑤ 显式账号不在清单里照样停（不触发替代）；⑥ 候选账号
// 收窄（评审 P1-2）：GLM/Flash 只认 Start Plan 与 Individual Coding Plan、MiMo 角色只认
// MiMo Token Plan，没点名的提供方（含 Idle/Highspeed）永不自动选；⑦ 跨模型替代（v0.8，
// code-factory#17）：清单缺 Flash 默认全行改走 MiMo$enabled 并留痕、flashModel=flash 钉住
// 即停、flashModel=mimo 强制走 MiMo、Flash 与 MiMo 双缺即停、替代后署名与引用同源。
function invRow(providerId: string, modelId: string, providerLabel: string, levels: string[], disabledReason = ""): GenModelRow {
  return { providerId, modelId, providerLabel, levels, disabledReason };
}
const DEF_OPTS: SelectModelsOpts = { plan: "mimo", glm54Acct: null, flashAcct: null, flashModel: "auto" };
eq(
  "ROLE_SPECS/五个角色的模型与档位（与 gen-models 的契约）",
  Object.entries(ROLE_SPECS).map(([r, s]) => [r, s.modelId, s.level]),
  [
    ["planMimo", "mimo-v2.6-pro", "enabled"],
    ["planGlm", "GLM-5.4", "max"],
    ["compose", "GLM-5.4", "high"],
    ["flash", "GLM-5.3-Flash", "high"],
    ["extract", "GLM-5.3-Flash", "low"],
  ],
);
// 2026-12-13 清单（10 行：Start Plan / Individual Coding Plan / MiMo Token Plan / Idle / Highspeed）
const L1213: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "zcode Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.4", "BigModel Individual Coding Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3", "BigModel Individual Coding Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-flash", "MiMo Token Plan", ["disabled", "enabled"]),
  invRow("account:bigmodel-idle-plan", "GLM-5.3", "BigModel Idle plan", ["low", "high", "max"]),
  invRow("account:bigmodel-idle-plan", "GLM-5.3-Flash", "BigModel Idle plan", ["low", "high"]),
  invRow("account:bigmodel-highspeed-card", "GLM-5.3", "BigModel Highspeed card", ["low", "high", "max"]),
  invRow("account:bigmodel-highspeed-card", "GLM-5.3-Flash", "BigModel Highspeed card", ["low", "high"]),
];
const sel1213 = selectModels(L1213, DEF_OPTS);
isTrue("清单1213/默认选型成立", sel1213.ok, "五个用到的模型×档位都该选到");
if (sel1213.ok) {
  eq("清单1213/方案编制＝MiMo（与 main@c3fdc13 默认一致）", sel1213.sel.plan.id, MIMO_ID);
  eq("清单1213/方案编制 kind=mimo", sel1213.sel.plan.kind, "mimo");
  eq("清单1213/要素核对评审＝Start Plan GLM-5.4$high（与 main@c3fdc13 默认一致）", sel1213.sel.compose.id, START_HIGH);
  eq("清单1213/Flash 各行＝Individual Coding Plan（与 main@c3fdc13 默认一致）", sel1213.sel.flash.id, CODING_FLASH_HIGH);
  eq("清单1213/verdict 提取＝Individual Coding Plan Flash$low（与 main@c3fdc13 默认一致）", sel1213.sel.extract.id, CODING_FLASH_LOW);
  eq("清单1213/默认无 notes", sel1213.sel.notes, []);
}
const sel1213c = selectModels(L1213, { plan: "mimo", glm54Acct: "coding", flashAcct: "coding", flashModel: "auto" });
if (sel1213c.ok) {
  eq("清单1213/glm54Account=coding → 评审走 Individual Coding Plan", sel1213c.sel.compose.id, CODING_HIGH);
  eq("清单1213/planModel=mimo 不随账号变", sel1213c.sel.plan.id, MIMO_ID);
}
const sel1213g = selectModels(L1213, { plan: "glm", glm54Acct: "start", flashAcct: null, flashModel: "auto" });
if (sel1213g.ok) {
  eq("清单1213/planModel=glm＋start → Start Plan GLM-5.4$max", sel1213g.sel.plan.id, START_MAX);
}
const sel1213gc = selectModels(L1213, { plan: "glm", glm54Acct: "coding", flashAcct: null, flashModel: "auto" });
if (sel1213gc.ok) {
  eq("清单1213/planModel=glm＋coding → Individual Coding Plan GLM-5.4$max", sel1213gc.sel.plan.id, CODING_MAX);
}
// 模拟清单：Start Plan 也有 GLM-5.3-Flash（验收 2）——下一次启动自动切过去
const L_FLASH_ON_START: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-start-plan", "GLM-5.3-Flash", "Start Plan", ["low", "high"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"]),
];
const selFs = selectModels(L_FLASH_ON_START, DEF_OPTS);
if (selFs.ok) {
  eq("Start Plan 有 Flash/各行自动切 Start Plan（验收 2）", selFs.sel.flash.id, "account:bigmodel-start-plan/GLM-5.3-Flash$high");
  eq("Start Plan 有 Flash/提取同走（署名跟走）", selFs.sel.extract.id, "account:bigmodel-start-plan/GLM-5.3-Flash$low");
}
const selFsC = selectModels(L_FLASH_ON_START, { plan: "mimo", glm54Acct: null, flashAcct: "coding", flashModel: "auto" });
if (selFsC.ok) {
  eq("Start Plan 有 Flash/flashAccount=coding 显式仍走 coding", selFsC.sel.flash.id, CODING_FLASH_HIGH);
}
// 模拟清单：没有 GLM-5.3-Flash——v0.8（code-factory#17）默认（auto）自动改走 MiMo 并留痕；
// flashModel=flash 钉住不换才入口即停（验收 3 的 v0.8 口径）
const L_NO_FLASH: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"]),
];
const selNf = selectModels(L_NO_FLASH, DEF_OPTS);
isTrue("缺 Flash/默认自动替代到 MiMo（v0.8）", selNf.ok, "清单缺 Flash、MiMo 在场应改走 MiMo");
if (selNf.ok) {
  eq("缺 Flash/自动替代后 Flash 各行＝MiMo$enabled", selNf.sel.flash.id, MIMO_ID);
  eq("缺 Flash/自动替代后 verdict 提取＝MiMo$enabled（$low→$enabled 升档）", selNf.sel.extract.id, MIMO_ID);
  eq("缺 Flash/替代选型角色落在 planMimo（生成表同键）", selNf.sel.flash.role, "planMimo");
  isTrue("缺 Flash/notes 留痕替代", selNf.sel.notes.some((n) => n.includes("GLM-5.3-Flash") && n.includes(MIMO_ID)), "替代要在日志留痕");
  isTrue("缺 Flash/notes 点名提取升档", selNf.sel.notes.some((n) => n.includes("low") && n.includes("升")), "low→enabled 要留痕");
}
const selNfPin = selectModels(L_NO_FLASH, { ...DEF_OPTS, flashModel: "flash" });
isTrue("缺 Flash＋flashModel=flash 钉住/入口即停", !selNfPin.ok, "显式钉住不替代（验收 3）");
if (!selNfPin.ok) {
  isTrue("缺 Flash 钉住/写明缺什么（$high）", selNfPin.problems.some((p) => p.includes("GLM-5.3-Flash$high")), "问题行要点名模型×档位");
  isTrue("缺 Flash 钉住/写明缺什么（$low）", selNfPin.problems.some((p) => p.includes("GLM-5.3-Flash$low")), "提取档也要点名");
  isTrue("缺 Flash 钉住/写明钉住缘由", selNfPin.problems.some((p) => p.includes("flashModel=flash") && p.includes("钉住")), "要写明是显式钉住不换");
}
const selNfForce = selectModels(L_NO_FLASH, { ...DEF_OPTS, flashModel: "mimo" });
isTrue("缺 Flash＋flashModel=mimo 强制/走 MiMo", selNfForce.ok && selNfForce.sel.flash.id === MIMO_ID, "强制路径与自动替代同落点");
// 模拟清单：没有 MiMo → S3/S5 改走 GLM-5.4$max（待拍板第 1 条已拍板）
const L_NO_MIMO: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
];
const selNm = selectModels(L_NO_MIMO, DEF_OPTS);
isTrue("缺 MiMo/选型成立（改走 GLM-5.4）", selNm.ok, "GLM-5.4$max 在清单里，S3/S5 应改走");
if (selNm.ok) {
  eq("缺 MiMo/方案编制＝GLM-5.4$max", selNm.sel.plan.id, START_MAX);
  eq("缺 MiMo/方案编制 kind 翻为 glm（署名如实）", selNm.sel.plan.kind, "glm");
  isTrue("缺 MiMo/notes 写明替代", selNm.sel.notes.some((n) => n.includes("mimo-v2.6-pro$enabled") && n.includes("GLM-5.4$max")), "替代要在日志留痕");
}
const L_NOTHING_PLAN: GenModelRow[] = [invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"])];
const selNp = selectModels(L_NOTHING_PLAN, DEF_OPTS);
isTrue("缺 MiMo 且缺 GLM-5.4/入口即停", !selNp.ok, "S3/S5 两个候选都没有必须停");
// 显式账号不在清单里 → 停（人工后备的边界）
const selExp = selectModels(L1213, { plan: "mimo", glm54Acct: "start", flashAcct: "start", flashModel: "auto" });
isTrue("显式 start 但 Start Plan 无 Flash/入口即停", !selExp.ok, "显式指定的组合不在清单里照样停");
if (!selExp.ok) {
  isTrue("显式不命中/报错点名显式账号与缘由", selExp.problems.some((p) => p.includes("Start Plan") && p.includes("不在清单里")), "要写明是显式指定落空");
}
// Idle / Highspeed 不是替代账号——Flash 只在它们手里＝整体不可用（v0.8 起默认替代到 MiMo，
// flashModel=flash 钉住才停）
const L_ONLY_IDLE: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-idle-plan", "GLM-5.3-Flash", "BigModel Idle plan", ["low", "high"]),
  invRow("account:bigmodel-highspeed-card", "GLM-5.3-Flash", "BigModel Highspeed card", ["low", "high"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"]),
];
const selOi = selectModels(L_ONLY_IDLE, DEF_OPTS);
isTrue("只有 Idle/Highspeed 有 Flash/默认自动替代到 MiMo（v0.8）", selOi.ok && selOi.sel.flash.id === MIMO_ID, "它们不是替代账号＝Flash 整体不可用，改走 MiMo");
const selOiPin = selectModels(L_ONLY_IDLE, { ...DEF_OPTS, flashModel: "flash" });
isTrue("只有 Idle/Highspeed 有 Flash＋钉住/入口即停", !selOiPin.ok, "它们不是替代账号");
if (!selOiPin.ok) {
  isTrue("只有 Idle/Highspeed/报错点名它们", selOiPin.problems.some((p) => p.includes("不是替代账号") && p.includes("Idle")), "要写明为什么不选");
}
// disabled 行不可用
const L_DISABLED_MIMO: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"], "quota exhausted"),
];
const selDm = selectModels(L_DISABLED_MIMO, DEF_OPTS);
isTrue("MiMo 行 disabled/改走 GLM-5.4（disabled 不可选）", selDm.ok && selDm.sel.plan.kind === "glm", "disabled 行不算候选");
const selDf = selectModels([invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"], "quota")], DEF_OPTS);
isTrue("Flash 行 disabled 且无 MiMo/入口即停并写明 disabled", !selDf.ok && selDf.problems.some((p) => p.includes("disabled")), "只有 disabled 行时要点名");
isTrue("Flash disabled 且无 MiMo/替代失败也点名", !selDf.ok && selDf.problems.some((p) => p.includes("替代模型 mimo-v2.6-pro$enabled 也不可用")), "替代无路要写明");
// ── v0.8 跨模型替代专项（code-factory#17）：强制 / 双缺 / disabled 可替代 / 留痕 ──
const L_DISABLED_FLASH_SUB: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"], "quota exhausted"),
  invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["disabled", "enabled"]),
];
const selDs = selectModels(L_DISABLED_FLASH_SUB, DEF_OPTS);
isTrue("Flash 全是 disabled 行/默认自动替代到 MiMo", selDs.ok && selDs.sel.flash.id === MIMO_ID, "disabled-only 算 Flash 整体不可用，MiMo 在场即替代");
const selDs2 = selectModels(L_DISABLED_FLASH_SUB, { ...DEF_OPTS, flashModel: "flash" });
isTrue("Flash 全是 disabled 行＋钉住/停并写明 disabled", !selDs2.ok && selDs2.problems.some((p) => p.includes("disabled")), "钉住时 disabled 缺口照停");
// 双缺：Flash 与 MiMo 都没有 → 停，两头都点名
const L_NEITHER: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.4", "BigModel Individual Coding Plan", ["low", "high", "max"]),
];
const selDn = selectModels(L_NEITHER, DEF_OPTS);
isTrue("Flash 与 MiMo 双缺/入口即停", !selDn.ok, "替代无路可走必须停");
if (!selDn.ok) {
  isTrue("双缺/Flash 缺口点名", selDn.problems.some((p) => p.includes("GLM-5.3-Flash$high")), "原缺口要留");
  isTrue("双缺/替代模型缺口点名", selDn.problems.some((p) => p.includes("替代模型 mimo-v2.6-pro$enabled 也不可用")), "替代失败要写明");
}
// 强制 mimo：Flash 在场也换；MiMo 不在场就停
const selForce = selectModels(L1213, { ...DEF_OPTS, flashModel: "mimo" });
isTrue("flashModel=mimo 强制/Flash 在场也走 MiMo", selForce.ok && selForce.sel.flash.id === MIMO_ID && selForce.sel.extract.id === MIMO_ID, "强制路径不经 Flash");
if (selForce.ok) {
  isTrue("flashModel=mimo 强制/notes 留痕", selForce.sel.notes.some((n) => n.includes("flashModel=mimo") && n.includes("强制")), "强制要留痕");
  eq("flashModel=mimo 强制/方案编制不受影响", selForce.sel.plan.id, MIMO_ID);
  eq("flashModel=mimo 强制/要素核对评审不受影响", selForce.sel.compose.id, START_HIGH);
}
const selForceNoMimo = selectModels([L_NEITHER[0]], { ...DEF_OPTS, flashModel: "mimo" });
isTrue("flashModel=mimo 强制但 MiMo 缺/入口即停", !selForceNoMimo.ok, "强制目标不在清单必须停");
const selForceAcct = selectModels(L1213, { ...DEF_OPTS, flashAcct: "coding", flashModel: "mimo" });
isTrue(
  "flashModel=mimo＋flashAccount/账号不生效且留痕",
  selForceAcct.ok && selForceAcct.sel.flash.id === MIMO_ID && selForceAcct.sel.notes.some((n) => n.includes("flashAccount 不生效")),
  "MiMo 角色只认 MiMo Token Plan，账号参数不适用要写明",
);
const selAutoAcct = selectModels(L_NO_FLASH, { ...DEF_OPTS, flashAcct: "coding" });
isTrue("显式 flashAccount 但模型整体缺席/仍按缺口替代", selAutoAcct.ok && selAutoAcct.sel.flash.id === MIMO_ID, "显式账号落空与模型缺席是两回事：缺席可替代");
// 档位缺口：有模型、缺档
const L_NO_MAX: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
];
const selNm2 = selectModels(L_NO_MAX, { plan: "glm", glm54Acct: null, flashAcct: null, flashModel: "auto" });
isTrue("GLM-5.4 有模型但无 max 档/入口即停", !selNm2.ok, "$max 档缺失必须停");
if (!selNm2.ok) {
  isTrue("缺档/报错写明没有 max 档", selNm2.problems.some((p) => p.includes("没有 max 档")), "档位缺口要可诊断");
}
// 空清单＝未生成的模板副本
const selEmpty = selectModels([], DEF_OPTS);
isTrue("空清单/入口即停并指向 gen-models", !selEmpty.ok && selEmpty.problems.some((p) => p.includes("gen-models.mjs")), "未生成的副本要指路");
// 账号分类与优先序
eq("accountKindOf/Start Plan", accountKindOf(invRow("account:bigmodel-start-plan", "GLM-5.4", "zcode Start Plan", ["low"])), "start");
eq("accountKindOf/Individual Coding Plan", accountKindOf(invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low"])), "coding");
eq("accountKindOf/MiMo Token Plan", accountKindOf(invRow("xiaomi-mimo-token-plan", "mimo-v2.6-pro", "MiMo Token Plan", ["enabled"])), "mimo");
eq("accountKindOf/Idle plan 是 excluded", accountKindOf(invRow("account:bigmodel-idle-plan", "GLM-5.3", "BigModel Idle plan", ["low"])), "excluded");
eq("accountKindOf/Highspeed card 是 excluded", accountKindOf(invRow("account:bigmodel-highspeed-card", "GLM-5.3", "BigModel Highspeed card", ["low"])), "excluded");
eq("accountKindOf/没点名的提供方是 other（不自动选）", accountKindOf(invRow("account:bigmodel-team-coding-plan", "GLM-5.4", "BigModel Team Coding Plan", ["low"])), "other");
eq("chosenId/拼 id 含档位", chosenId(invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["high"]), "compose"), "account:bigmodel-start-plan/GLM-5.4$high");
eq("ACCOUNT_PRIORITY/Start → Coding → MiMo", ACCOUNT_PRIORITY, ["start", "coding", "mimo"]);
eq(
  "ROLE_ALLOWED_KINDS/GLM 与 Flash 只认两个大模型账号，MiMo 角色只认 MiMo Token Plan",
  Object.entries(ROLE_ALLOWED_KINDS).map(([r, ks]) => [r, ks]),
  [
    ["planMimo", ["mimo"]],
    ["planGlm", ["start", "coding"]],
    ["compose", ["start", "coding"]],
    ["flash", ["start", "coding"]],
    ["extract", ["start", "coding"]],
  ],
);
// 没点名的提供方不会被自动选上（2026-12-13 评审 P1-2：换提供方是用户的决定）
const L_OTHER_ONLY: GenModelRow[] = [
  invRow("account:bigmodel-team-coding-plan", "GLM-5.4", "BigModel Team Coding Plan", ["high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
];
const selOt = selectModels(L_OTHER_ONLY, DEF_OPTS);
isTrue("只有没点名的提供方有 GLM-5.4/入口即停（P1-2 收窄）", !selOt.ok, "不自动换提供方");
if (!selOt.ok) {
  isTrue("没点名的提供方/报错点名它并写明只认哪些账号", selOt.problems.some((p) => p.includes("Team Coding Plan") && p.includes("不是替代账号") && p.includes("只认 Start Plan / Individual Coding Plan")), "要写明为什么不选");
}
const L_MIMO_KIND_ONLY: GenModelRow[] = [
  invRow("account:bigmodel-start-plan", "GLM-5.4", "Start Plan", ["low", "high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
  invRow("account:bigmodel-team-coding-plan", "mimo-v2.6-pro", "BigModel Team Coding Plan", ["disabled", "enabled"]),
];
const selMk = selectModels(L_MIMO_KIND_ONLY, DEF_OPTS);
isTrue("mimo-v2.6-pro 只在没点名的提供方/不算 MiMo 在场（走 GLM-5.4）", selMk.ok && selMk.sel.plan.kind === "glm", "MiMo 角色只认 MiMo Token Plan");
const L_GLM_ON_MIMO: GenModelRow[] = [
  invRow("xiaomi-mimo-token-plan", "GLM-5.4", "MiMo Token Plan", ["high", "max"]),
  invRow("account:bigmodel-individual-coding-plan", "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low", "high"]),
];
const selGm = selectModels(L_GLM_ON_MIMO, DEF_OPTS);
isTrue("GLM-5.4 只在 MiMo Token Plan/入口即停（GLM 行只认两个大模型账号）", !selGm.ok, "不自动换提供方");
// 接线纯函数（2026-12-13 评审防回归 #2）：选型结果 → 署名表 / 模型引用表
const fakeRefs: Record<ModelRole, Record<string, string | undefined>> = {
  planMimo: { "xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled": "REF-mimo" },
  planGlm: {},
  compose: { "account:bigmodel-start-plan/GLM-5.4$high": "REF-compose" },
  flash: {},
  extract: {},
};
eq("genRefOf/取到表里的引用", genRefOf(fakeRefs, "compose", "account:bigmodel-start-plan/GLM-5.4$high"), "REF-compose");
isTrue(
  "genRefOf/缺键抛错并点名角色与 id",
  (() => {
    try {
      genRefOf(fakeRefs, "flash", "account:bigmodel-individual-coding-plan/GLM-5.3-Flash$high");
      return false;
    } catch (e) {
      return String(e).includes("flash") && String(e).includes("GLM-5.3-Flash$high");
    }
  })(),
  "生成表缺键必须炸在接线上，不能静默用错模型",
);
if (sel1213.ok) {
  eq("signatureIdsOf/署名表与选型结果同源", signatureIdsOf(sel1213.sel), { plan: MIMO_ID, compose: START_HIGH, flash: CODING_FLASH_HIGH, extract: CODING_FLASH_LOW });
}
if (selNf.ok) {
  eq("signatureIdsOf/替代后署名表如实标 MiMo", signatureIdsOf(selNf.sel), { plan: MIMO_ID, compose: START_HIGH, flash: MIMO_ID, extract: MIMO_ID });
  eq("genRefOf/替代角色从 planMimo 键取引用（与生成表同键）", genRefOf(fakeRefs, selNf.sel.flash.role, selNf.sel.flash.id), "REF-mimo");
}

// ────────────────────────── 汇总 ──────────────────────────
log(`selftest：${passed + failed} 个断言，${passed} 过，${failed} 败`);
return { passed, failed, failures };
