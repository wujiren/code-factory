// cases.ts —— 实跑前自测的样例与断言（由 gen.mjs 拼进 snippet 末尾；上方是被抽取的纯声明）。
// 样例分 11 组，对应独立检查（essay-common #18#discussioncomment-20278758）的「可测性清单」
// 与第 1 轮独立检查第 3 次尝试（discussioncomment-20280720）的修订清单；
// 标「事故样例」的直接取自 v0.1 / v0.2 / v0.3 实跑暴露的回归，实跑前先拦。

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
const gateIssueBody = "正文里有「入口校验」一节";
eq("gate/真实引用不进bad", checkGateRefs("清单：✅ 入口校验（入口校验）", gateIssueBody, []).length, 0);
eq("gate/编造引用进bad", checkGateRefs("清单：✅ 编造项（不存在的章节）", gateIssueBody, []).length, 1);
eq(
  "gate/评论引用命中",
  checkGateRefs("清单：✅ 评论项（见评论 u1）", "正文", [{ body: "见评论 u1 的说明", url: "" }]).length,
  0,
);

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

// ────────────────────────── 汇总 ──────────────────────────
log(`selftest：${passed + failed} 个断言，${passed} 过，${failed} 败`);
return { passed, failed, failures };
