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
// P2-2：重跑注入的检出（拆分型情况说明 + 它对应的方案评论）
const splitComments11: IssueCommentData[] = [
  { body: "【方案编制】施工方案 v1（S3）\n方案全文", url: "https://github.com/wujiren/essay-product/issues/121#issuecomment-7575177668" },
  { body: "【情况说明】issue-to-ready：方案检出需拆分，建议拆分\n……", url: "https://github.com/wujiren/essay-product/issues/121#issuecomment-7575177669" },
];
const rerunRef11 = splitRerunRef(splitComments11);
isTrue(
  "v04/P2-2 重跑注入：拆分通报+对应方案评论在场",
  rerunRef11.includes("7575177668") && rerunRef11.includes("拍板记录优先于旧方案") && rerunRef11.includes("不要从零重写"),
  "注入文本应带方案评论 id、拍板优先级与不重写要求",
);
eq("v04/P2-2 无拆分通报不注入", splitRerunRef([{ body: "【方案编制】施工方案 v1（S3）", url: "https://github.com/x/y/issues/1#issuecomment-1" }]), "");
eq("v04/P2-2 无对应方案评论不注入", splitRerunRef([{ body: "【情况说明】issue-to-ready：方案检出需拆分", url: "https://github.com/x/y/issues/1#issuecomment-2" }]), "");
eq(
  "v04/P2-2 方案评论在拆分通报之后不注入",
  splitRerunRef([
    { body: "【情况说明】issue-to-ready：方案检出需拆分", url: "https://github.com/x/y/issues/1#issuecomment-2" },
    { body: "【方案编制】施工方案 v2（S3）", url: "https://github.com/x/y/issues/1#issuecomment-3" },
  ]),
  "",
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

// ────────────────────────── 汇总 ──────────────────────────
log(`selftest：${passed + failed} 个断言，${passed} 过，${failed} 败`);
return { passed, failed, failures };
