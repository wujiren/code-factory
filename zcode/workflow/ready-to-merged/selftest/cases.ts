// cases.ts —— 实跑前自测的样例与断言（由 gen.mjs 拼进 snippet 末尾；上方是被抽取的纯声明）。
// 样例分 22 组（第 0 组是常量口径），按 gen.mjs 名单的纯函数归类；断言的期望值逐条对照 #21 的口径与协作规范
// （§5 分级 / §7 转出 / §10 分支与冲突 / §11 提交署名）写出，标「回归样例」的对应提交 9a7ec23 修掉的那几处误判。
// v0.1 起步：尚无实跑事故可取，标「回归样例」的是写样例时对照代码查出来并已修掉的问题
// （findingKey 的 of、首行「P1 全闭」对账）；实跑暴露回归后，把真实形态补进对应组。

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
function isFalse(name: string, cond: boolean, detail: string): void {
  isTrue(name, !cond, detail);
}

// ────────────────────────── 脚本运行期变量（纯函数里引用到的） ──────────────────────────
// 这些在脚本里是入口参数或运行期状态，snippet 里没有，按一次典型运行给值。
const repo = "wujiren/essay-product";
const issueNum = 21;
const issueRef = "21";
const checkout = "/Users/u/workspace/essay-product";
let prNumber = 0;
let issueType = "bug";
let branch = "fix-21-demo";
let gateBaseSha = "0dd38e8e35d0affc05dd9ecf5f8e6c3b145af1c5";

// ────────────────────────── 样例构造器 ──────────────────────────
function mkFinding(p: Partial<Finding>): Finding {
  return { id: "P1-1", of: "", level: "P1", scope: "in", title: "标题", where: "src/a.ts:1", why: "为什么", fix: "修法", acceptance: "", ...p };
}
// 一条带 verdict 尾块的评论（程序渲染出的形态：正文 + 尾块 + 指纹）。
function vc(stage: string, fields: Record<string, unknown> = {}, body = "正文"): PrCommentData {
  return { body: `${body}\n<!--verdict ${JSON.stringify({ stage, ...fields })}-->\n${FINGERPRINT_PREFIX}0000-->`, url: `https://github.com/${repo}/pull/9#issuecomment-1` };
}
function mkRun(status: string, conclusion: string, id = 1): CiRun {
  return { id, name: "quality", event: "pull_request", status, conclusion, headSha: "abc" };
}
function mrow(providerId: string, modelId: string, providerLabel: string, levels: string[], disabledReason = ""): GenModelRow {
  return { providerId, modelId, providerLabel, levels, disabledReason };
}

// ────────────────────────── 第 0 组：常量口径 ──────────────────────────
eq("const/可施工的issue类型", ALL_TYPES, ["bug", "feature", "task", "chore", "docs"]);
eq("const/类型到提交type", [TYPE_TO_COMMIT["bug"], TYPE_TO_COMMIT["feature"], TYPE_TO_COMMIT["task"], TYPE_TO_COMMIT["docs"], TYPE_TO_COMMIT["question"]], ["fix", "feat", "chore", "docs", undefined]);
// CI 替代证据的补跑项按仓定（2026-12-14 逐仓对照 .github/workflows 与根 package.json 的 check 脚本）；
// 带 paths 过滤的只在改到匹配路径时才跑；改动清单读不到时按改到了处理。
eq("const/补跑项·essay_to_video", supplementScriptsFor("wujiren/essay_to_video", ["src/a.ts"]), ["test:coverage", "knip"]);
eq("const/补跑项·essay-product的Quality门禁check都带上了", supplementScriptsFor("wujiren/essay-product", ["packages/web/package.json"]), []);
eq("const/补跑项·essay-bulk改到embed-kit", supplementScriptsFor("wujiren/essay-bulk", ["embed-kit/x.py"]), ["check:embed-kit"]);
eq("const/补跑项·essay-bulk改到任意py或它的工作流本身", [supplementScriptsFor("wujiren/essay-bulk", ["colab-parts/a.py"]), supplementScriptsFor("wujiren/essay-bulk", [".github/workflows/embed-kit.yml"])], [["check:embed-kit"], ["check:embed-kit"]]);
eq("const/补跑项·essay-bulk没改到就不跑", supplementScriptsFor("wujiren/essay-bulk", ["packages/pipeline/src/a.ts", "docs/x.md.py.bak", "embed-kit.md"]), []);
eq("const/补跑项·改动清单读不到时按改到了处理", supplementScriptsFor("wujiren/essay-bulk", null), ["check:embed-kit"]);
eq("const/补跑项·没登记的仓库退回点名的两项", supplementScriptsFor("wujiren/other", ["x.ts"]), ["test:coverage", "knip"]);
// 回归样例（独立检查 P1）：实跑 essay-product 时替代证据评论写「补跑 CI 步骤里有、pnpm check 没带上的门禁」，
// 却对 CI 另有的 E2E job 只字未提。没覆盖的作业要如实列出来。
eq(
  "const/没覆盖的CI作业如实列出",
  [ciNotSupplementedNote("wujiren/essay-product").includes("E2E flows job"), ciNotSupplementedNote("wujiren/essay_to_video").includes("test:integration"), ciNotSupplementedNote("wujiren/essay-bulk"), ciNotSupplementedNote("wujiren/other")],
  [true, true, "", ""],
);
eq("const/补跑表·空表写明没有可补跑的", supplementTableLines([]), ["| 命令 | 退出码 | 耗时 |", "| --- | --- | --- |", "| （没有需要补跑的门禁脚本） | — | — |"]);
eq(
  "const/补跑表·有结果逐行列出",
  supplementTableLines([{ name: "pnpm knip", exitCode: 0, seconds: "2", tail: "", rejected: false }]),
  ["| 命令 | 退出码 | 耗时 |", "| --- | --- | --- |", "| pnpm knip | 0 | 2s |"],
);
eq("const/指纹前缀", FINGERPRINT_PREFIX, "<!--wf-fp:");
isTrue("const/钩子拒推行的识别", HOOK_REJECT.test("[pre-push] 拒绝推送：typecheck:all 未通过") && !HOOK_REJECT.test("remote rejected"), "本地 pre-push 钩子的拒推行");
eq(
  "const/质量门未过的措辞要覆盖三仓的钩子",
  ["typecheck:all 未通过", "test:all 未通过", "typecheck 未通过", "test 未通过", "unit 测试未通过", "embed-kit A 层门禁未通过", "未安装依赖", "lint 未通过", "分支名须为 type/N-slug", "禁止直推 main"].map((t) =>
    HOOK_QUALITY.test(`[pre-push] 拒绝推送：${t}`),
  ),
  [true, true, true, true, true, true, true, false, false, false],
);
isTrue("const/质量门措辞按子串匹配不要求整行相等", HOOK_QUALITY.test("error: failed to push some refs\n[pre-push] 拒绝推送：typecheck 未通过\n"), "钩子输出前后还有 git 自己的报错行");
eq("const/参与路由的尾块阶段", ROUTING_STAGES, ["S11", "S12", "S13", "S14", "S15", "S15g"]);

// ────────────────────────── 第 1 组：isTransientFailure ──────────────────────────
// 顺序是硬规则：rejection 一律瞬时 → 退出码 0 一律不算 → 只看 stderr（上级 README 踩坑第 9 条）。
const okNet: CmdOutcome = { exitCode: 0, stdout: "  ➜  Network: use --host to expose\n", stderr: "", rejected: false, cmd: "pnpm" };
isFalse("transient/退出码0的stdout含Network不算瞬时", isTransientFailure(okNet), "成功命令的输出不是错误证据");
const okSha: CmdOutcome = { exitCode: 0, stdout: "5ff7bb9429218737", stderr: "", rejected: false, cmd: "git" };
isFalse("transient/退出码0的stdout含429不算瞬时", isTransientFailure(okSha), "退出码 0 不进匹配");
const eofErr: CmdOutcome = { exitCode: 1, stdout: "", stderr: 'Post "https://api.github.com/graphql": EOF', rejected: false, cmd: "gh" };
isTrue("transient/stderr的EOF是瞬时", isTransientFailure(eofErr), "EOF 在标记表里，应重试");
const http429: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: HTTP 429: Too Many Requests", rejected: false, cmd: "gh" };
isTrue("transient/HTTP 429是瞬时", isTransientFailure(http429), "词边界命中 429");
const http502: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: HTTP 502: Bad Gateway", rejected: false, cmd: "gh" };
isTrue("transient/5xx是瞬时", isTransientFailure(http502), "词边界命中 5xx");
const e422: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: Validation Failed (HTTP 422)", rejected: false, cmd: "gh" };
isFalse("transient/422不是瞬时", isTransientFailure(e422), "参数错误重试也没用，走停点");
const e404: CmdOutcome = { exitCode: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)", rejected: false, cmd: "gh" };
isFalse("transient/404不是瞬时", isTransientFailure(e404), "不存在不重试");
const badSha: CmdOutcome = { exitCode: 1, stdout: "", stderr: "fatal: bad object 5ff7bb9429218737", rejected: false, cmd: "git" };
isFalse("transient/stderr里SHA内部的429不命中", isTransientFailure(badSha), "词边界：十六进制串里的 429 不算");
const portErr: CmdOutcome = { exitCode: 1, stdout: "", stderr: "connect port 5222", rejected: false, cmd: "gh" };
isFalse("transient/端口号不命中5xx", isTransientFailure(portErr), "5222 不是三位数");
const ghGlitch: CmdOutcome = { exitCode: 1, stdout: "", stderr: "failed to update …: GraphQL: Something went wrong while executing your query.", rejected: false, cmd: "gh" };
isTrue("transient/GitHub服务端通用错误措辞是瞬时", isTransientFailure(ghGlitch), "进重试而不是直接停");
const rejectedRun: CmdOutcome = { exitCode: -1, stdout: "", stderr: "", rejected: true, cmd: "sh" };
isTrue("transient/world.run被拒一律瞬时", isTransientFailure(rejectedRun), "超时 / spawn 失败按瞬时处理");
const gateFail: CmdOutcome = { exitCode: 1, stdout: "3 failing", stderr: "", rejected: false, cmd: "sh" };
isFalse("transient/门禁失败不算瞬时", isTransientFailure(gateFail), "测试红是内容问题，不是网络问题");
const gateFailOut: CmdOutcome = { exitCode: 1, stdout: "Network request timed out in test", stderr: "", rejected: false, cmd: "sh" };
isFalse("transient/退出码非0时只看stderr不看stdout", isTransientFailure(gateFailOut), "测试名里的措辞不是错误证据");

// ────────────────────────── 第 2 组：verdict 尾块解析与字段校验 ──────────────────────────
eq("tail/无尾块", extractTail("正文没有尾块"), { body: "正文没有尾块", json: null });
eq("tail/缺结束箭头", extractTail('<!--verdict\n{"done": true}'), { body: "", json: null });
eq("tail/取最后一个尾块", extractTail('说明A <!--verdict {"done": false}--> 中段 <!--verdict {"done": true}-->').json, '{"done": true}');
eq("tail/尾块之前的正文是body", extractTail('说明A\n<!--verdict {"p0": 0}-->').body, "说明A");
eq("tail/空尾块不算", extractTail("说明<!--verdict-->").json, null);
eq("tail/两个尾块时body只含第一个尾块之前的文字", extractTail('A <!--verdict {"x": 1}--> B <!--verdict {"x": 2}-->').body, 'A <!--verdict {"x": 1}--> B');
eq("fields/非法JSON返回null", tryParseFields("{oops"), null);
eq("fields/数组不是字段对象", tryParseFields("[1,2]"), null);
eq("fields/数字不是字段对象", tryParseFields("42"), null);
eq("fields/可解析返回对象", tryParseFields('{"p0": 1}'), { p0: 1 });
const needBuild: FieldNeed[] = [
  { key: "done", kind: "bool" },
  { key: "commits", kind: "int" },
  { key: "redLine", kind: "str" },
];
eq("fields/施工尾块字段齐且类型对", fieldsValid({ done: true, commits: 2, redLine: "" }, needBuild), true);
eq("fields/缺键不过", fieldsValid({ done: true, commits: 2 }, needBuild), false);
eq("fields/布尔写成字符串不过", fieldsValid({ done: "true", commits: 2, redLine: "" }, needBuild), false);
eq("fields/负整数不过", fieldsValid({ done: true, commits: -1, redLine: "" }, needBuild), false);
eq("fields/小数不过", fieldsValid({ done: true, commits: 1.5, redLine: "" }, needBuild), false);
eq("fields/整数写成字符串不过", fieldsValid({ done: true, commits: "2", redLine: "" }, needBuild), false);
eq("fields/字符串写成数字不过", fieldsValid({ done: true, commits: 2, redLine: 1 }, needBuild), false);
eq("fields/strlist混入非字符串不过", fieldsValid({ fixed: ["P1-1", 1], unfixed: [] }, [{ key: "fixed", kind: "strlist" }, { key: "unfixed", kind: "strlist" }]), false);
eq("fields/strlist空数组合法", fieldsValid({ fixed: [], unfixed: [] }, [{ key: "fixed", kind: "strlist" }, { key: "unfixed", kind: "strlist" }]), true);
eq("fields/多出的键不影响", fieldsValid({ done: true, commits: 0, redLine: "", note: "x" }, needBuild), true);
eq("kindName/四种类型的提示", [kindName("bool"), kindName("int"), kindName("str"), kindName("strlist")], ["true/false", "非负整数", "字符串（没有就写空串）", "字符串数组（没有就写 []）"]);
eq("parseTailFields/取到尾块字段", parseTailFields('正文\n<!--verdict\n{"acceptanceMet": true, "mergeable": true, "waived": []}\n-->'), {
  acceptanceMet: true,
  mergeable: true,
  waived: [],
});
eq("parseTailFields/无尾块返回null", parseTailFields("正文"), null);

// ────────────────────────── 第 3 组：正文清理与成对标记 ──────────────────────────
eq("clean/剥掉正文里的尾块", stripVerdictBlocks("结论。\n<!--verdict {\"p0\": 0}-->\n"), "结论。");
eq("clean/正文不含尾块时原样", stripVerdictBlocks("  结论。  "), "结论。");
eq("clean/剥尾块后压缩多余空行", stripVerdictBlocks("A\n\n\n\nB\n<!--verdict {}-->"), "A\n\nB");
eq("clean/剥掉末尾自写署名行", stripTrailingAgentFooter("正文\n\n---\nAI-Agent: zcode｜模型：X"), "正文");
eq("clean/署名行连续多行只剥署名", stripTrailingAgentFooter("正文\nAI-Agent: zcode"), "正文");
eq("clean/加粗署名行也剥", stripTrailingAgentFooter("正文\n**AI-Agent**: zcode"), "正文");
eq("clean/加粗连冒号的署名行也剥", stripTrailingAgentFooter("正文\n**AI-Agent:** zcode"), "正文");
eq("clean/正文中间提到AI-Agent不剥", stripTrailingAgentFooter("AI-Agent: zcode 接手（2026-12-13 10:00）。\n正文"), "AI-Agent: zcode 接手（2026-12-13 10:00）。\n正文");
eq("clean/没有署名行时不动正文", stripTrailingAgentFooter("正文\n最后一行"), "正文\n最后一行");
// 回归样例（实跑 essay-product #114 / PR #157 的自审评论）：模型把「AI-Agent: zcode ｜ 模型 …」写在第二行，
// 原实现只剥末尾的署名，结果评论里同时有自写署名和程序 footer。
eq("clean/写在开头的署名行也去掉", stripTrailingAgentFooter("基线：x@y\nAI-Agent: zcode ｜ 模型 xiaomi-mimo-token-plan/mimo-v2.6-pro\n\n**一、改了什么**\n正文"), "基线：x@y\n\n**一、改了什么**\n正文");
eq("clean/围栏里的署名行是被引用的原文要保留", stripTrailingAgentFooter("提交 trailer：\n```\nAI-Agent: zcode\n```\n尾"), "提交 trailer：\n```\nAI-Agent: zcode\n```\n尾");
eq("clean/转述接手事实的行不是署名", stripTrailingAgentFooter("AI-Agent: zcode 接手（2026-12-13 10:00）。\n正文"), "AI-Agent: zcode 接手（2026-12-13 10:00）。\n正文");
eq("clean/列表项里提到的AI-Agent不动", stripTrailingAgentFooter("- 核对：提交带 AI-Agent 行\n- `AI-Agent: zcode`\n尾"), "- 核对：提交带 AI-Agent 行\n- `AI-Agent: zcode`\n尾");
eq("clean/只去掉署名行本身不动相邻空行以外的内容", stripAgentSignatureLines(["甲", "  **AI-Agent:** zcode", "乙"]), ["甲", "乙"]);
eq("clean/首行重复的标签行剥掉", stripLeadingLabelLine("【执行处置】S9 施工规划\n\n正文"), "正文");
eq("clean/带标题井号的首行标签也剥", stripLeadingLabelLine("## 【情况说明】标题\n正文"), "正文");
eq("clean/首行不是标签行时原样", stripLeadingLabelLine("评审基线：x\n【拍板记录】只是提及"), "评审基线：x\n【拍板记录】只是提及");
const marked = extractMarked(`前${PLAN_BEGIN}正文A${PLAN_END}后`, PLAN_BEGIN, PLAN_END);
eq("marked/成对标记取中间", marked.text, "正文A");
eq("marked/标记外的文字拼合", marked.outside, "前 后");
eq("marked/缺结束标记", extractMarked(`前${PLAN_BEGIN}正文A`, PLAN_BEGIN, PLAN_END), { text: "", outside: `前${PLAN_BEGIN}正文A` });
eq("marked/结束在开始之前", extractMarked(`${PLAN_END} A ${PLAN_BEGIN}`, PLAN_BEGIN, PLAN_END), { text: "", outside: `${PLAN_END} A ${PLAN_BEGIN}` });
eq("marked/两组标记取第一组", extractMarked(`${PLAN_BEGIN}A${PLAN_END} ${PLAN_BEGIN}B${PLAN_END}`, PLAN_BEGIN, PLAN_END).text, "A");
eq("marked/标记内只有空白算没有", extractMarked(`${PLAN_BEGIN}  ${PLAN_END}`, PLAN_BEGIN, PLAN_END).text, "");
eq("stripMarked/去掉标记块并去首尾空白", stripMarked(`评审\n${FINDINGS_BEGIN}[{"id":"P1-1"}]${FINDINGS_END}\n`, FINDINGS_BEGIN, FINDINGS_END), "评审");
eq("stripMarked/没有标记时原样", stripMarked("评审正文", FINDINGS_BEGIN, FINDINGS_END), "评审正文");
eq("fitText/不超长原样", fitText("短", 10), "短");
isTrue("fitText/超长截断并注明", fitText("x".repeat(20), 10) === "xxxxxxxxxx\n\n（正文超出长度上限，已由程序截断）", "截断只作用于模型正文");
eq("briefOf/取折叠块之前并去隐藏注释", briefOf("摘要\n<!--verdict {}-->\n<details><summary>原始输出</summary>很长", 100), "摘要");
eq("briefOf/没有折叠块取全文", briefOf("全文", 100), "全文");
isTrue("briefOf/超长限长", briefOf("y".repeat(20), 10) === "yyyyyyyyyy\n…（以下从略）", "长评论只喂摘要");
eq("normalize/压缩空白", normalize("  a   b \n c "), "a b c");
eq("firstLineOf/取第一个非空行", firstLineOf("\n\n  第一行  \n第二行"), "第一行");
eq("firstLineOf/全空返回空串", firstLineOf(" \n "), "");

// ────────────────────────── 第 4 组：内容指纹 ──────────────────────────
const fpA = contentFingerprint("标题\n正文\n尾块");
eq("fp/同一内容同一指纹", fpA, contentFingerprint("标题\n正文\n尾块"));
isTrue("fp/差一个字符指纹不同", fpA !== contentFingerprint("标题\n正文\n尾块 "), "重试前查重靠指纹区分不同内容");
isTrue("fp/16位十六进制", /^[0-9a-f]{16}$/.test(fpA), `实际 ${fpA}`);
eq("fnv1a/两组初值不同", fnv1a("abc", 0x811c9dc5) === fnv1a("abc", 0x01000193), false);

// ────────────────────────── 第 5 组：字段兜底与标签读取 ──────────────────────────
eq("field/非数组返回空", readStringArray("x"), []);
eq("field/过滤非字符串与空白项", readStringArray(["a", 1, "  ", null, "b"]), ["a", "b"]);
eq("field/布尔兜底", [fieldBoolOr({}, "x", true), fieldBoolOr({ x: "true" }, "x", true), fieldBoolOr({ x: false }, "x", true)], [true, true, false]);
eq("field/整数兜底", [fieldIntOr({}, "n", 7), fieldIntOr({ n: "3" }, "n", 7), fieldIntOr({ n: 3 }, "n", 7)], [7, 7, 3]);
eq("field/字符串兜底", [fieldStrOr({}, "s", "d"), fieldStrOr({ s: 3 }, "s", "d"), fieldStrOr({ s: "v" }, "s", "d")], ["d", "d", "v"]);
eq("label/取status标签", statusOf(["type:bug", "status:ready"]), "ready");
eq("label/没有status标签返回空串", statusOf(["type:bug"]), "");
eq("label/取type标签", typeOf(["type:bug", "status:ready"]), "bug");
eq("label/没有type标签返回空串", typeOf(["status:ready"]), "");
eq("label/列出全部status标签", statusLabelsOf(["status:ready", "type:bug", "status:in-progress"]), ["status:ready", "status:in-progress"]);

// ────────────────────────── 第 6 组：gh / git 输出解析 ──────────────────────────
eq("parse/JSON数组只留对象", parseJsonObjectArray('[{"number":1},2,"x",null,[3]]'), [{ number: 1 }]);
eq("parse/非法JSON返回空数组", parseJsonObjectArray("nope"), []);
eq("parse/顶层不是数组返回空数组", parseJsonObjectArray('{"a":1}'), []);
const issueView = parseIssueView(
  '{"number":21,"title":"t","state":"OPEN","body":"b","labels":[{"name":"type:task"},{"name":"status:ready"}],"comments":[{"body":"c1","url":"u1"},{"body":"c2","url":"u2"}]}',
);
eq("parse/issue的state归一成小写", issueView === null ? "null" : issueView.state, "open");
eq("parse/issue的标签与评论", issueView === null ? "null" : [issueView.labels, issueView.comments.length], [["type:task", "status:ready"], 2]);
eq("parse/issue非法JSON返回null", parseIssueView("nope"), null);
eq("parse/issue标签里的非对象项跳过", parseIssueView('{"state":"open","labels":[{"name":"a"},"str"]}')?.labels, ["a"]);
const prList = parsePrList('[{"number":9,"state":"OPEN","isDraft":true,"headRefName":"feat/21-x","headRefOid":"abc","url":"u"},{"number":10}]');
eq("parse/PR列表的state归一与缺省值", prList, [
  { number: 9, state: "open", isDraft: true, headRefName: "feat/21-x", headRefOid: "abc", url: "u" },
  { number: 10, state: "", isDraft: false, headRefName: "", headRefOid: "", url: "" },
]);
prNumber = 9;
const prView = parsePrView('{"state":"MERGED","isDraft":false,"headRefOid":"abc","comments":[{"body":"c","url":"u"}]}');
eq("parse/PR详情缺number时沿用运行期PR号", prView === null ? "null" : [prView.number, prView.state, prView.mergedAt], [9, "merged", ""]);
prNumber = 0;
eq("parse/PR详情非法JSON返回null", parsePrView("{"), null);
const runsJson = JSON.stringify({
  workflow_runs: [
    { id: 11, name: "quality", event: "pull_request", status: "completed", conclusion: "success", head_sha: "abc" },
    { id: 12, name: "extra", event: "pull_request", status: "in_progress", conclusion: "", head_sha: "abc" },
  ],
});
eq("parse/Actions的run列表", parseWorkflowRuns(runsJson), [
  { id: 11, name: "quality", event: "pull_request", status: "completed", conclusion: "success", headSha: "abc" },
  { id: 12, name: "extra", event: "pull_request", status: "in_progress", conclusion: "", headSha: "abc" },
]);
eq("parse/Actions返回空run列表", parseWorkflowRuns('{"workflow_runs":[]}'), []);
eq("parse/Actions输出不是JSON返回空", parseWorkflowRuns("err"), []);
eq("parse/Actions输出缺workflow_runs返回空", parseWorkflowRuns('{"total_count":0}'), []);
eq("parse/标签名按行", parseLabelNames("status:ready\n\n type:bug \n"), ["status:ready", "type:bug"]);
eq(
  "parse/worktree的porcelain",
  parseWorktreeList("worktree /a/main\nHEAD abc\nbranch refs/heads/main\n\nworktree /a/wt\nHEAD def\nbranch refs/heads/feat/21-x\ndetached\n"),
  [
    { path: "/a/main", branch: "main" },
    { path: "/a/wt", branch: "feat/21-x" },
  ],
);
eq("parse/worktree没有分支行为空串", parseWorktreeList("worktree /a/x\nHEAD abc\ndetached\n"), [{ path: "/a/x", branch: "" }]);
eq("parse/diff的状态与路径", parseDiffNames("A\tsrc/a.ts\nD\told.ts\nM\tpkg/b.ts"), [
  { status: "A", path: "src/a.ts" },
  { status: "D", path: "old.ts" },
  { status: "M", path: "pkg/b.ts" },
]);
eq("parse/diff缺制表符时整行当路径", parseDiffNames("?? weird"), [{ status: "?? weird", path: "?? weird" }]);
eq("parse/按行并去空行", parseLines(" a \n\n b\n"), ["a", "b"]);
eq(
  "parse/评论链接",
  commentUrlOfOutput("已发：https://github.com/wujiren/essay-product/pull/9#issuecomment-123 结束"),
  "https://github.com/wujiren/essay-product/pull/9#issuecomment-123",
);
eq("parse/讨论链接", commentUrlOfOutput("https://github.com/wujiren/essay-common/discussions/65#discussioncomment-9"), "https://github.com/wujiren/essay-common/discussions/65#discussioncomment-9");
eq("parse/没有评论链接返回空串", commentUrlOfOutput("https://github.com/wujiren/essay-product/pull/9"), "");
eq("parse/PR链接", prUrlOfOutput("https://github.com/wujiren/essay-product/pull/9\n"), "https://github.com/wujiren/essay-product/pull/9");
eq("parse/issue链接", issueUrlOfOutput("https://github.com/wujiren/essay-product/issues/21\n"), "https://github.com/wujiren/essay-product/issues/21");
eq("parse/issue链接不会被PR输出匹配", issueUrlOfOutput("https://github.com/wujiren/essay-product/pull/9"), "");
eq("parse/从PR链接取PR号", [prNumberOfUrl("https://github.com/wujiren/essay-product/pull/9"), prNumberOfUrl("nope")], [9, 0]);
const clockOk: CmdOutcome = { exitCode: 0, stdout: "2026-12-13T23:50:00+0800 1797503400\n", stderr: "", rejected: false, cmd: "date" };
const clockBad: CmdOutcome = { exitCode: 1, stdout: "", stderr: "x", rejected: false, cmd: "date" };
eq("parse/时间文本与epoch", [clockText(clockOk), clockEpoch(clockOk)], ["2026-12-13T23:50:00+0800", "1797503400"]);
eq("parse/date失败时给未知与0", [clockText(clockBad), clockEpoch(clockBad)], ["未知", "0"]);

// ────────────────────────── 第 7 组：world.run 被拒的合成结果 ──────────────────────────
const rej = cmdRejected("S11", "sh", new Error("timed out"));
eq("rejected/合成失败结果", [rej.exitCode, rej.stdout, rej.rejected, rej.cmd], [-1, "", true, "sh"]);
isTrue("rejected/原因里写明阶段与命令", rej.stderr.includes("S11") && rej.stderr.includes("world.run(sh") && rej.stderr.includes("timed out"), `实际 ${rej.stderr}`);
isTrue("rejected/合成结果按瞬时处理（进重试）", isTransientFailure(rej), "P1-1：rejection 走既有的非零退出码路径");

// ────────────────────────── 第 8 组：禁入库路径与契约锁清单 ──────────────────────────
isTrue("path/.env不得入库", forbiddenPathReason(".env").includes(".env"), "环境文件不得入库");
isTrue("path/.env.local不得入库", forbiddenPathReason(".env.local") !== "", "非模板后缀不放行");
isTrue("path/子目录里的.env不得入库", forbiddenPathReason("config/.env") !== "", "任意目录下的 .env");
isTrue("path/.env.backup不得入库", forbiddenPathReason(".env.backup") !== "", "备份不是模板");
eq("path/.env.example是模板放行", forbiddenPathReason(".env.example"), "");
eq("path/.env.sample是模板放行", forbiddenPathReason(".env.sample"), "");
eq("path/子目录里的.env.template放行", forbiddenPathReason("config/.env.template"), "");
eq("path/文件名里带env但不是.env文件", [forbiddenPathReason("src/env.ts"), forbiddenPathReason(".envrc"), forbiddenPathReason("foo.env.ts")], ["", "", ""]);
eq(
  "path/密钥与数据文件",
  ["a.pem", "keys/b.key", "c.p12", "d.db", "e.sqlite", "f.sqlite3", "ssh/id_rsa", "ssh/id_ed25519", "g/credentials.json", ".npmrc", "data/x.json"].map((p) => forbiddenPathReason(p) !== ""),
  new Array(11).fill(true),
);
eq(
  "path/普通文件放行",
  ["package.json", "pnpm-lock.yaml", "src/data/x.ts", "docs/data.md", "src/credentials.json.test.ts".replace(".test.ts", "x.ts"), "id_rsa.pub", "npmrc"].map((p) => forbiddenPathReason(p)),
  new Array(7).fill(""),
);
eq("contract/契约锁清单里的路径", contractPaths('{"entries":[{"path":"contract/a.ts","hash":"x"},{"path":"contract/b.ts"},{"hash":"y"}]}'), ["contract/a.ts", "contract/b.ts"]);
eq("contract/清单非法或没有entries返回空", [contractPaths("nope"), contractPaths('{"version":1}'), contractPaths('{"entries":"x"}')], [[], [], []]);

// ────────────────────────── 第 9 组：分支名、提交标题与 bug 先红后绿 ──────────────────────────
eq("branch/从分支名取type", [branchTypeOf("feat/21-x"), branchTypeOf("fix/21-x"), branchTypeOf("docs/21-x"), branchTypeOf("chore/21-x"), branchTypeOf("release/v1"), branchTypeOf("main")], ["feat", "fix", "docs", "chore", "", ""]);
eq("branch/取slug", [branchSlugOf("feat/21-ready-to-merge"), branchSlugOf("bad")], ["ready-to-merge", ""]);
eq("branch/本issue的任务分支", branchProblemForIssue("feat/21-ready-to-merge"), "");
eq("branch/fix分支同样合规", branchProblemForIssue("fix/21-null-crash"), "");
isTrue("branch/type不在四种之内不合规", branchProblemForIssue("feature/21-x").includes("不符合 type/N-slug"), "feature 不是分支前缀");
isTrue("branch/别的issue的分支不合规", branchProblemForIssue("feat/22-x").includes("不是 issue #21"), "不得在别人的任务分支上施工");
isTrue("branch/没有slug不合规", branchProblemForIssue("feat/21-").includes("不符合"), "分支名要带 slug");
eq("commit/合规标题", [commitSubjectProblem("feat(parser): 支持空输入——避免崩溃"), commitSubjectProblem("fix: 修正空结果"), commitSubjectProblem("docs: 补充说明"), commitSubjectProblem("test(a): 加用例"), commitSubjectProblem("refactor: 拆函数"), commitSubjectProblem("chore(ci): 加步骤")], new Array(6).fill(""));
isTrue("commit/标题type大写不合规", commitSubjectProblem("Feat: 做了什么").includes("Conventional Commits"), "type 必须小写");
isTrue("commit/标题没有type不合规", commitSubjectProblem("更新了登录逻辑") !== "", "更新了……不是规范标题");
isTrue("commit/冒号后没有空格不合规", commitSubjectProblem("feat:做了什么") !== "", "冒号后要有空格");
isTrue("commit/标题只有一个字不合规", commitSubjectProblem("feat: a") !== "", "至少两个字");
isTrue("commit/scope里带空格不合规", commitSubjectProblem("feat(a b): 做了什么") !== "", "scope 不含空白");
// 提交署名（协作规范 §11）：入参是 git log --format=@@C@@%h %s%n%b 的输出，每段一个提交。
const trailerLog = (commits: [string, string][]): string => commits.map(([s, b]) => `@@C@@${s}${b === "" ? "" : `\n${b}`}`).join("\n\n");
eq("commit/每个提交都带署名trailer", commitTrailerProblems(trailerLog([["1111111 fix(a): 修了什么——为什么", "AI-Agent: zcode"], ["2222222 test(a): 加复现测试", "说明\n\nAI-Agent: zcode"]])), []);
eq(
  "commit/缺trailer的提交按标题点名",
  commitTrailerProblems(trailerLog([["1111111 fix(a): 修了什么——为什么", "AI-Agent: zcode"], ["2222222 test(a): 加复现测试", ""]])),
  ["提交「2222222 test(a): 加复现测试」末尾缺少 trailer「AI-Agent: zcode」"],
);
eq(
  "commit/标题行里顺带提到AI-Agent不算署名",
  commitTrailerProblems(trailerLog([["1111111 fix: 文里提到 AI-Agent: zcode 不是署名行", ""]])),
  ["提交「1111111 fix: 文里提到 AI-Agent: zcode 不是署名行」末尾缺少 trailer「AI-Agent: zcode」"],
);
// 回归样例（提交 9a7ec23）：git log 的补丁是「新提交在前」，先红后绿不能依赖顺序，只看净增减。
const redGreenNewFirst = "@@C@@\n-  it.fails(\"crashes on empty\", () => {\n+  it(\"crashes on empty\", () => {\n@@C@@\n+  it.fails(\"crashes on empty\", () => {\n";
const redGreenOldFirst = "@@C@@\n+  it.fails(\"crashes on empty\", () => {\n@@C@@\n-  it.fails(\"crashes on empty\", () => {\n+  it(\"crashes on empty\", () => {\n";
eq("redgreen/新提交在前的先红后绿合规", bugRedGreenProblems(redGreenNewFirst), []);
eq("redgreen/旧提交在前的先红后绿合规", bugRedGreenProblems(redGreenOldFirst), []);
eq("redgreen/没有复现测试", bugRedGreenProblems(""), ["没找到新增 it.fails( 的提交——bug 必须先单独提交标 it.fails 的复现测试"]);
eq("redgreen/修复提交没把it.fails翻回去", bugRedGreenProblems("+  it.fails(\"x\", () => {"), ["复现测试仍标着 it.fails——修复提交应把它翻回 it"]);
eq("redgreen/两处复现测试只翻回一处", bugRedGreenProblems("+  it.fails(\"a\", () => {\n+  it.fails(\"b\", () => {\n-  it.fails(\"a\", () => {"), ["复现测试仍标着 it.fails——修复提交应把它翻回 it"]);
eq("redgreen/新增行里的it.fails不论缩进与引号", bugRedGreenProblems("+\tit.fails('x', () => {\n-\tit.fails('x', () => {"), []);
eq("template/取二级标题", templateHeadings("## 关联\n正文\n## 变更  摘要 \n### 三级不算\n##无空格不算"), ["关联", "变更 摘要"]);
eq("template/没有模板返回空", templateHeadings(""), []);

// ────────────────────────── 第 10 组：PR 标题 / 正文 / 自审的程序校验 ──────────────────────────
const tplHeadings = ["关联", "变更摘要", "验证"];
const goodBody = "## 关联\nCloses #21\n\n## 变更摘要\n改了 a\n\n## 验证\npnpm test 通过\n\nAI-Agent: zcode";
eq("prbody/合规正文", prBodyProblems(goodBody, tplHeadings), []);
isTrue("prbody/Closes指向别的issue不过", prBodyProblems(goodBody.replace("Closes #21", "Closes #22"), tplHeadings).length === 1, "只能 Closes 本任务 issue");
isTrue("prbody/多出一个Fixes不过", prBodyProblems(goodBody.replace("Closes #21", "Closes #21\nFixes #5"), tplHeadings).length === 1, "不得出现其他 Closes / Fixes / Resolves");
isTrue("prbody/没有Closes不过", prBodyProblems(goodBody.replace("Closes #21", "Refs #21"), tplHeadings)[0].includes("必须且只能有一行 Closes #21"), "关联节必须关联本 issue");
isTrue("prbody/正文提到修复某issue也会被当成关联", prBodyProblems(goodBody.replace("改了 a", "顺带 fixes #7"), tplHeadings).length === 1, "小写的 fixes #N 同样计入");
eq("prbody/缺模板节逐项点名", prBodyProblems("## 关联\nCloses #21\nAI-Agent: zcode", tplHeadings), ["正文缺少模板节标题「## 变更摘要」（模板标题须原样保留）", "正文缺少模板节标题「## 验证」（模板标题须原样保留）"]);
isTrue("prbody/缺少署名行不过", prBodyProblems(goodBody.replace("AI-Agent: zcode", ""), tplHeadings)[0].includes("AI-Agent"), "署名是区分谁做的的唯一手段");
isTrue("prbody/留着模板占位注释不过", prBodyProblems(`${goodBody}\n<!-- 必填：写清 -->`, tplHeadings)[0].includes("占位注释"), "模板提示注释要删干净");
eq("prbody/没有模板时不查节标题", prBodyProblems("Closes #21\nAI-Agent: zcode", []), []);
// prDraftProblems：issue 是 bug → 标题 type 必须是 fix
issueType = "bug";
const reviewText = "改了什么；怎么验证；哪里没把握；验收对照";
eq("prdraft/bug的PR标题用fix合规", prDraftProblems("fix(parser): 修正空输入崩溃——避免 500", goodBody, reviewText, tplHeadings), []);
isTrue("prdraft/bug的PR标题用feat不过", prDraftProblems("feat(parser): 修正空输入崩溃", goodBody, reviewText, tplHeadings)[0].includes("type 应为 fix"), "PR 标题 type 跟随 issue 的 type");
isTrue("prdraft/PR标题不是规范标题不过", prDraftProblems("修正空输入崩溃", goodBody, reviewText, tplHeadings)[0].includes("PR 标题"), "标题会成为合并提交的信息");
isTrue("prdraft/三段缺一不过", prDraftProblems("fix: x", goodBody, "", tplHeadings)[0].includes("三段都要有"), "自审不能为空");
issueType = "feature";
eq("prdraft/feature的PR标题用feat合规", prDraftProblems("feat(parser): 支持空输入", goodBody, reviewText, tplHeadings), []);
issueType = "question";
eq("prdraft/不可施工的type不限定标题type", prDraftProblems("chore: 杂项", goodBody, reviewText, tplHeadings), []);
issueType = "bug";

// ────────────────────────── 第 11 组：评审条目与尾块对账 ──────────────────────────
const clean = [mkFinding({ id: "P1-1" }), mkFinding({ id: "P2-1", level: "P2", fix: "改法", acceptance: "验收" })];
eq("review/计数与清单一致", findingsProblems(clean, 0, 1, 1), []);
eq("review/计数全为零的空清单", findingsProblems([], 0, 0, 0), []);
isTrue("review/p0对不上", findingsProblems(clean, 1, 1, 1)[0].includes("尾块 p0=1 与清单里 P0 条数 0 不一致"), "以隐藏清单逐条计数为准");
isTrue("review/p1对不上", findingsProblems(clean, 0, 0, 1)[0].includes("p1=0"), "P1 计数必须相等");
isTrue("review/p2对不上", findingsProblems(clean, 0, 1, 0)[0].includes("p2=0"), "P2 计数必须相等");
eq(
  "review/条目自身的问题逐条列出",
  findingsProblems([mkFinding({ id: "P1-1", fix: "" }), mkFinding({ id: "P1-1", level: "P3", scope: "x", title: "", where: "", why: "" })], 0, 1, 0),
  [
    "P1-1：P0 / P1 必须给可执行的修法",
    "条目 id 缺失或重复：P1-1",
    "P1-1：level 只能是 P0 / P1 / P2",
    "P1-1：scope 只能是 in / out",
    "P1-1：title / where / why 不能为空",
  ],
);
eq("review/P2不带修法不报错", findingsProblems([mkFinding({ id: "P2-1", level: "P2", fix: "" })], 0, 0, 1), []);
isTrue("review/id为空不过", findingsProblems([mkFinding({ id: "" })], 0, 1, 0)[0].includes("id 缺失或重复"), "id 是对账的键");
// 首行裁决 ↔ 尾块
eq("verdict/首行与尾块一致", verdictLineProblems("零 P0、P1 ×2 → 退回修一次", 0, 2), []);
eq("verdict/写零P0但尾块p0不是0", verdictLineProblems("零 P0、P1 ×1 → 退回修一次", 1, 1).length, 1);
eq("verdict/首行P1条数与尾块不符", verdictLineProblems("零 P0、P1 ×2 → 退回修一次", 0, 1).length, 1);
eq("verdict/首行没写条数时只查零P0", verdictLineProblems("P0 ×1、P1 ×2", 1, 2), []);
eq("verdict/写P1全闭但尾块p1不是0", verdictLineProblems("零 P0、P1 全闭", 0, 1), ["首行写「P1 全闭」但尾块 p1=1"]);
eq("verdict/P1全闭且尾块p1为0", verdictLineProblems("零 P0、P1 全闭", 0, 0), []);
eq("verdict/从评审正文取裁决行", verdictLineOf("\n\n核对无误。\n零 P0、P1 全闭\nP1-1 …"), "零 P0、P1 全闭");
eq("verdict/前几行没有同时提到P0与P1的行", verdictLineOf("只有 P1\n只有 P0"), "");
// 隐藏清单
const findingsBlock = (items: unknown[]): string => `${FINDINGS_BEGIN}\n${JSON.stringify(items)}\n${FINDINGS_END}`;
eq("findings/解析隐藏清单", parseFindings(`评审\n${findingsBlock([{ id: "P1-1", level: "P1", scope: "in", title: "t", where: "w", why: "h", fix: "f", acceptance: "" }])}`), [mkFinding({ title: "t", where: "w", why: "h", fix: "f" })]);
eq("findings/空数组合法", parseFindings(`评审\n${findingsBlock([])}`), []);
eq("findings/缺字段按空串补", parseFindings(`评审\n${findingsBlock([{ id: "P2-1", level: "P2" }])}`), [{ id: "P2-1", of: "", level: "P2", scope: "", title: "", where: "", why: "", fix: "", acceptance: "" }]);
eq("findings/没有标记返回null", parseFindings("评审"), null);
eq("findings/标记里不是数组返回null", parseFindings(`评审\n${FINDINGS_BEGIN}{"id":"P1-1"}${FINDINGS_END}`), null);
eq("findings/元素不是对象返回null", parseFindings(`评审\n${findingsBlock(["P1-1"])}`), null);
eq("findings/标记里不是JSON返回null", parseFindings(`评审\n${FINDINGS_BEGIN}[oops${FINDINGS_END}`), null);
eq("findings/序列化再解析等价", parseFindings(findingsBlock(JSON.parse(findingsJson(clean)))), clean);
eq("findings/序列化只留九个字段", Object.keys(JSON.parse(findingsJson(clean))[0]), ["id", "of", "level", "scope", "title", "where", "why", "fix", "acceptance"]);
eq("level/计数与是否挡合并", [countLevel(clean, "P1"), countLevel(clean, "P0"), isBlocking(clean[0]), isBlocking(clean[1])], [1, 0, true, false]);
// 禁止升格回锅：回归样例（提交 9a7ec23）——带新事实的升格用新 id、of 填旧 id，原判定把 of 也算命中会丢掉它。
const knownP2 = ["P2-1", "旧条目标题"]; // 名单里的标题是归一化后的
eq("upgrade/原id升格重提被拦", upgradeViolations([mkFinding({ id: "P2-1", level: "P0" })], knownP2).map((it) => it.id), ["P2-1"]);
eq("upgrade/同标题换id重提被拦", upgradeViolations([mkFinding({ id: "P1-9", title: " 旧条目标题 " })], knownP2).map((it) => it.id), ["P1-9"]);
eq("upgrade/新id带of的合规升格放行", upgradeViolations([mkFinding({ id: "P1-9", of: "P2-1", title: "新事实" })], knownP2), []);
eq("upgrade/仍是P2的条目不算升格", upgradeViolations([mkFinding({ id: "P2-1", level: "P2" })], knownP2), []);
// 回归样例：knownP2 由 findingKey 生成——of 不能进 knownP2，否则被 P2 的 of 指到的旧 P1 下轮会被误判成升格回锅而从必修清单里消失。
eq("upgrade/findingKey只收id与标题", findingKey(mkFinding({ id: "P1-3", of: "P2-1", title: "新事实" })), ["P1-3", "新事实"]);
const knownFromP2 = [mkFinding({ id: "P2-5", level: "P2", of: "P1-2", title: "降级" })].flatMap(findingKey);
eq("upgrade/被P2的of指到的P1下轮仍在必修清单", upgradeViolations([mkFinding({ id: "P1-2" })], knownFromP2), []);
eq("review/缺隐藏清单", reviewProblems(null, { p0: 0, p1: 0, p2: 0 }, "零 P0、P1 全闭"), ["回答里没有成对的 findings 标记（隐藏清单）——没有发现也要给空数组"]);
eq("review/清单与首行都一致", reviewProblems(clean, { p0: 0, p1: 1, p2: 1 }, "零 P0、P1 ×1 → 退回修一次"), []);
eq("review/清单一致但首行写全闭", reviewProblems(clean, { p0: 0, p1: 1, p2: 1 }, "零 P0、P1 全闭"), ["首行写「P1 全闭」但尾块 p1=1"]);
eq("review/清单一致但首行条数不符", reviewProblems(clean, { p0: 0, p1: 1, p2: 1 }, "零 P0、P1 ×2 → 退回修一次").length, 1);
eq("review/清单与尾块都不一致", reviewProblems(clean, { p0: 0, p1: 0, p2: 0 }, "零 P0、P1 全闭").length, 2);

// ────────────────────────── 第 12 组：独立验收的清单校验与分流 ──────────────────────────
const none = { acceptanceMet: true, mergeable: true, waived: [] };
eq("judge/验收全满足且无条目", judgeProblems([], none), []);
eq("judge/缺隐藏清单", judgeProblems(null, none).length, 1);
eq("judge/范围内P2不挡合并", judgeProblems([mkFinding({ id: "S15-1", level: "P2" })], none), []);
eq("judge/范围外的P1不挡合并", judgeProblems([mkFinding({ id: "S15-1", scope: "out", fix: "" })], none), []);
eq("judge/豁免的条目不挡合并", judgeProblems([mkFinding({ id: "S15-1" })], { acceptanceMet: true, mergeable: true, waived: ["S15-1"] }), []);
isTrue("judge/范围内有P1却说可合并不一致", judgeProblems([mkFinding({ id: "S15-1" })], none)[0].includes("mergeable=true"), "mergeable 由清单推出，不能自报");
isTrue("judge/验收未满足却没有范围内P0P1条目不过", judgeProblems([], { acceptanceMet: false, mergeable: false, waived: [] })[0].includes("acceptanceMet=false"), "验收未满足必须落到条目上");
eq("judge/验收未满足且有范围内P1一致", judgeProblems([mkFinding({ id: "S15-1" })], { acceptanceMet: false, mergeable: false, waived: [] }), []);
isTrue("judge/验收未满足却报可合并不一致", judgeProblems([mkFinding({ id: "S15-1" })], { acceptanceMet: false, mergeable: true, waived: [] })[0].includes("推出的结论"), "两个字段要自洽");
isTrue("judge/范围内的P1必须给修法", judgeProblems([mkFinding({ id: "S15-1", fix: "" })], { acceptanceMet: false, mergeable: false, waived: [] })[0].includes("必须给修法"), "退回施工要带修法");
eq("judge/条目字段校验", judgeProblems([mkFinding({ id: "S15-1", level: "P3", scope: "both" })], none).length, 2);
eq("judge/豁免了条目但验收未满足时尾块与清单不一致", judgeProblems([mkFinding({ id: "S15-1" })], { acceptanceMet: false, mergeable: false, waived: ["S15-1"] }).length, 1);
eq("judge/分流只看范围内且未豁免的P0P1", blockingOf([mkFinding({ id: "S15-1" }), mkFinding({ id: "S15-2", scope: "out" }), mkFinding({ id: "S15-3", level: "P2" }), mkFinding({ id: "S15-4" })], ["S15-4"]).map((it) => it.id), ["S15-1"]);

// ────────────────────────── 第 13 组：留痕回填（规划、清单、证据） ──────────────────────────
const s13Comments: PrCommentData[] = [
  vc("S13", { round: 1, p0: 0, p1: 1, p2: 1 }, `第 1 轮\n${findingsBlock([mkFinding({ id: "P1-1", title: "甲" }), mkFinding({ id: "P2-1", level: "P2" })])}`),
  vc("S14", { round: 1 }, "修订说明"),
  vc("S13", { round: 2, p0: 0, p1: 0, p2: 0 }, `第 2 轮\n${findingsBlock([])}`),
  vc("S15", { mergeable: true }, `验收\n${findingsBlock([mkFinding({ id: "S15-1", scope: "out" })])}`),
];
eq("s13list/只取内容审查的P0P1并去重", s13ListText(s13Comments), "- P1-1（第 1 轮提出，内容审查后续轮次已判闭合）甲｜位置：src/a.ts:1｜当时的修法：修法");
eq("s13list/没有提过P0P1", s13ListText([vc("S13", { round: 1 }, findingsBlock([]))]), "");
eq("stage/评论的阶段", [stageOf(s13Comments[1].body), stageOf("没有尾块")], ["S14", ""]);
eq("mergeableVerdict/同一HEAD的可合并结论", mergeableVerdictFor([vc("S15", { mergeable: false, head: "h1" }), vc("S15", { mergeable: true, head: "h2" })], "h2")?.body.includes('"mergeable":true'), true);
eq("mergeableVerdict/HEAD不同不取", mergeableVerdictFor([vc("S15", { mergeable: true, head: "h1" })], "h2"), null);
eq("mergeableVerdict/退回施工的结论不取", mergeableVerdictFor([vc("S15", { mergeable: false, head: "h1" })], "h1"), null);
const evComments: PrCommentData[] = [
  vc("S11", { gate: "PASS", head: "h1", cmds: ["pnpm typecheck:all", "pnpm check"] }, "证据一\n<details>x</details>"),
  vc("S11", { gate: "FAIL", head: "h2" }, "证据二"),
  vc("S15g", { gate: "PASS", head: "h2", cmds: ["pnpm check", "pnpm knip"] }, "替代证据"),
];
eq("evidence/取对应HEAD的通过证据", [evidenceCommentFor(evComments, "h1")?.body.slice(0, 3), evidenceCommentFor(evComments, "h2")?.body.slice(0, 4), evidenceCommentFor(evComments, "h3")], ["证据一", "替代证据", null]);
// 回归样例（实跑 #114 的续跑）：同一 HEAD 上 S11 证据与 CI 替代证据都在时，原实现取了后发的 S15g——
// 喂给独立验收的门禁摘要与出口的 verified 行只剩补跑的 knip。
eq(
  "evidence/同一HEAD上S11与替代证据都在时取S11",
  evidenceCommentFor([vc("S11", { gate: "PASS", head: "h2", cmds: ["pnpm check"] }, "门禁证据"), vc("S15g", { gate: "PASS", head: "h2", cmds: ["pnpm check", "pnpm knip"] }, "替代证据")], "h2")?.body.slice(0, 4),
  "门禁证据",
);
eq("evidence/失败的门禁证据不取", evidenceCommentFor(evComments.slice(1, 2), "h2"), null);
eq("evidence/CI替代证据按HEAD取", [substituteCommentFor(evComments, "h2")?.body.slice(0, 4), substituteCommentFor(evComments, "h1")], ["替代证据", null]);
eq("evidence/证据摘要不含原始输出与隐藏块", evidenceSummaryOf("摘要行\n<!--verdict {}-->\n<details><summary>原始输出</summary>\n```\n很长\n```"), "摘要行");
eq(
  "report/条目转成汇报字段",
  findingsForReport([mkFinding({ id: "S15-1", level: "P0" }), mkFinding({ id: "S15-2", level: "P2", scope: "out" })]),
  [
    { where: "src/a.ts:1", what: "P0（issue 范围内）：标题", evidence: "为什么", status: "unconfirmed", severity: "high" },
    { where: "src/a.ts:1", what: "P2（issue 范围外）：标题", evidence: "为什么", status: "unconfirmed", severity: "low" },
  ],
);
const planComments: IssueCommentData[] = [
  { body: "旧\n<!--plan-begin-->\n旧规划\n<!--plan-end-->", url: "" },
  { body: `新\n${PLAN_BEGIN}\n新规划\n${PLAN_END}\n`, url: "" },
  { body: "没有标记", url: "" },
];
eq("plan/取最新一份施工规划", planFromComments(planComments), "新规划");
eq("plan/没有规划返回空串", planFromComments([{ body: "x", url: "" }]), "");

// ────────────────────────── 第 14 组：CI 三态与替代口径 ──────────────────────────
eq("ci/有run在进行中", ciStateOf([mkRun("completed", "success"), mkRun("in_progress", "", 2)]), "RUNNING");
eq("ci/排队中也算进行中", ciStateOf([mkRun("queued", "")]), "RUNNING");
eq("ci/有失败", ciStateOf([mkRun("completed", "success"), mkRun("completed", "failure", 2)]), "FAIL");
eq("ci/超时算失败", ciStateOf([mkRun("completed", "timed_out")]), "FAIL");
eq("ci/全部成功", ciStateOf([mkRun("completed", "success")]), "PASS");
eq("ci/没有run", ciStateOf([]), "NOT_RUN");
eq("ci/全部跳过或取消", ciStateOf([mkRun("completed", "skipped"), mkRun("completed", "cancelled", 2)]), "NOT_RUN");
eq("ci/失败与取消并存算失败", ciStateOf([mkRun("completed", "cancelled"), mkRun("completed", "failure", 2)]), "FAIL");
eq("ci/失败的run号", failedRunIds([mkRun("completed", "failure", 7), mkRun("completed", "success", 8), mkRun("completed", "timed_out", 9)]), [7, 9]);
// 四种 CI 结论 × 基线 × 有无本地证据 → 下一步
eq("ci/进行中一律等待", [ciAction("RUNNING", "PASS", true), ciAction("RUNNING", "NONE", false)], ["wait", "wait"]);
eq("ci/通过放行", [ciAction("PASS", "FAIL", false), ciAction("PASS", "NONE", true)], ["go", "go"]);
eq("ci/未运行时有本地证据放行", ciAction("NOT_RUN", "NONE", true), "go");
eq("ci/未运行且没有本地证据要重跑门禁", ciAction("NOT_RUN", "NONE", false), "rerun-gate");
eq("ci/失败且基线同为红：有证据放行", ciAction("FAIL", "FAIL", true), "go");
eq("ci/失败且基线同为红：没有证据要重跑门禁", ciAction("FAIL", "FAIL", false), "rerun-gate");
eq("ci/失败且基线为绿：回修订", ciAction("FAIL", "PASS", true), "revise");
eq("ci/失败且基线没有结论：按本PR引入处理", ciAction("FAIL", "NONE", true), "revise");
eq("ci/基线结论只认通过与失败", [ciBaselineOf([mkRun("completed", "success")]), ciBaselineOf([mkRun("completed", "failure")]), ciBaselineOf([]), ciBaselineOf([mkRun("in_progress", "")])], ["PASS", "FAIL", "NONE", "NONE"]);

// ────────────────────────── 第 15 组：续跑起点与接手署名 ──────────────────────────
eq("resume/PR上没有尾块从门禁重跑", resumeStart([], "h1"), { start: "S11", note: "PR 上没有 verdict 尾块，从本地门禁重跑" });
eq("resume/最新一轮审查零P0且P1全闭进验收", resumeStart([vc("S13", { p0: 0, p1: 0 })], "h1").start, "S15");
eq("resume/最新一轮审查有未闭合条目先进修订", [resumeStart([vc("S13", { p0: 0, p1: 2 })], "h1").start, resumeStart([vc("S13", { p0: 1, p1: 0 })], "h1").start], ["S14", "S14"]);
eq("resume/修订说明已发则重跑门禁", resumeStart([vc("S14", { round: 2 })], "h1").start, "S11");
eq("resume/门禁证据对应的是当前头则进审查", [resumeStart([vc("S11", { gate: "PASS", head: "h1" })], "h1").start, resumeStart([vc("S12", { head: "h1" })], "h1").start], ["S13", "S13"]);
eq("resume/CI替代证据已登记则续做验收收尾", resumeStart([vc("S15g", { head: "h1" })], "h1").start, "S15");
eq("resume/上一轮验收判可合并则续做收尾", resumeStart([vc("S15", { mergeable: true, head: "h1" })], "h1"), { start: "S15", note: "上一轮独立验收已判可合并，续做收尾" });
eq("resume/上一轮验收退回则回施工", resumeStart([vc("S15", { mergeable: false, head: "h1" })], "h1").start, "S10");
eq("resume/最新尾块记录的头与PR头不同则从门禁重跑", resumeStart([vc("S13", { p0: 0, p1: 0, head: "h0" })], "h1").start, "S11");
isTrue("resume/头不同的说明里带上两个头的短sha", resumeStart([vc("S14", { round: 1, head: "aaaa1111" })], "bbbb2222").note.includes("aaaa1111") && resumeStart([vc("S14", { round: 1, head: "aaaa1111" })], "bbbb2222").note.includes("bbbb2222"), "要让人一眼看出是哪两个提交");
eq("resume/尾块没记头时不比对", resumeStart([vc("S13", { p0: 0, p1: 0 })], "h1").start, "S15");
eq("resume/最新一条是转出登记时按它之前的路由尾块定起点", resumeStart([vc("S13", { p0: 0, p1: 0 }), vc("transfer", { ids: ["P2-1"] })], "h1").start, "S15");
eq("resume/不认识的阶段从门禁重跑", resumeStart([vc("S99")], "h1").start, "S11");
eq("resume/按时间序取参与路由的尾块", tailsOf([vc("S13", { p0: 0 }), vc("transfer", {}), vc("S14", { round: 1 }), { body: "没有尾块", url: "" }]).map((t) => t["stage"]), ["S13", "S14"]);
eq("resume/按阶段取评论", commentsOfStage(s13Comments, "S13").length, 2);
// 续跑补登记不重复转出（实跑 #114 续跑后对着脚本复核发现）：转出登记的留痕与 S15 尾块回填已闭环的 P2，
// 上一程开过讨论的条目不再开。
eq(
  "resume/从转出登记留痕与S15尾块回填已闭环的条目id",
  transferredFromComments([
    vc("S13", { round: 1 }),
    vc("transfer", { round: 1, ids: ["P2-1", "P2-2"] }),
    vc("S15", { mergeable: true, discussed: ["S15-1"], transferred: ["P2-2", "P2-3"] }),
    vc("transfer", { ids: [] }),
    { body: "没有尾块", url: "" },
  ]),
  ["P2-1", "P2-2", "P2-3"],
);
eq("resume/没有转出留痕则不回填", transferredFromComments([vc("S13", { round: 1, p2: 2 }), vc("S15", { mergeable: true, in_p2: 1 })]), []);
eq(
  "resume/上一程开过讨论的条目不再开",
  undiscussedOutliers([mkFinding({ id: "S15-1", scope: "out", fix: "" }), mkFinding({ id: "S15-2", scope: "out", fix: "" })], ["S15-1"]).map((it) => it.id),
  ["S15-2"],
);
// 修订累计（#21 配套规则 2、4）：S14 修订与独立验收退回施工各算一轮，跨出环累计；满 REVISE_CAP 后还要再修就停。
// 回归样例（独立检查 P1）：原实现「S15 退回不计上限」，S15 ⇄ S10 可以无限退回。
eq(
  "revise/累计=S14数+退回数",
  fixRoundsFromTails(tailsOf([vc("S13", { p1: 2 }), vc("S14", { round: 1 }), vc("S11", { gate: "PASS" }), vc("S13", { p0: 0, p1: 0 }), vc("S15", { mergeable: false }), vc("S11", { gate: "PASS" }), vc("S13", { p0: 0, p1: 0 }), vc("S15", { mergeable: true }), vc("S14", { round: 2 })])),
  3,
);
eq("revise/可合并的验收与CI替代证据不算修订", fixRoundsFromTails(tailsOf([vc("S11", { gate: "PASS" }), vc("S12", {}), vc("S13", { p0: 0, p1: 0 }), vc("S15g", { gate: "PASS" }), vc("S15", { mergeable: true })])), 0);
eq("revise/没有尾块是0轮", fixRoundsFromTails([]), 0);
eq(
  "revise/出环后CI红回修订接着累计",
  fixRoundsFromTails(tailsOf([vc("S13", { p1: 2 }), vc("S14", { round: 1 }), vc("S11", { gate: "PASS" }), vc("S13", { p0: 0, p1: 0 }), vc("S15g", { gate: "PASS" }), vc("S14", { round: 2 }), vc("S11", { gate: "PASS" }), vc("S13", { p1: 1 }), vc("S14", { round: 3 })])),
  3,
);
eq("revise/累计不到上限不停", [reviseCapReached(0, 0), reviseCapReached(2, 0), reviseCapReached(2, 1)], [false, false, false]);
eq("revise/累计满3轮还要再修就停", [reviseCapReached(3, 0), reviseCapReached(4, 0), reviseCapReached(3, 1)], [true, true, true]);
eq("revise/人工解除blocked后重跑每次再给一轮", [reviseCapReached(3, 3), reviseCapReached(3, 2), reviseCapReached(4, 3), reviseCapReached(4, 4)], [false, true, true, false]);
eq("revise/入口折算：起点S10时那次退回算本程的一轮", [fixRoundsAtStartOf("S10", 3), fixRoundsAtStartOf("S14", 3), fixRoundsAtStartOf("S11", 3), fixRoundsAtStartOf("S10", 0)], [2, 3, 3, 0]);
const handoffs: IssueCommentData[] = [
  { body: "AI-Agent: zcode 接手（2026-12-12 09:00）。流程：…", url: "" },
  { body: "AI-Agent: ZCode（ready-to-merged workflow） 接手（2026-12-13 10:00）。流程：…", url: "" },
];
eq("handoff/取最新一条接手评论的署名", handoffOwnerOf(handoffs), "ZCode（ready-to-merged workflow）");
eq("handoff/只有别的工具接手", handoffOwnerOf(handoffs.slice(0, 1)), "zcode");
eq("handoff/没有接手评论", handoffOwnerOf([{ body: "【情况说明】x", url: "" }]), "");

// ────────────────────────── 第 16 组：转办 task 与讨论的正文 ──────────────────────────
const tb = transferBody(mkFinding({ id: "P2-1", level: "P2", title: "补测试", where: "src/a.ts:9", why: "缺用例", fix: "加一条用例", acceptance: "该分支有测试覆盖" }), "https://github.com/wujiren/essay-product/pull/9 第 1 轮内容审查");
const tbLines = tb.split("\n");
isTrue("transfer/出处带链接与条目", tbLines[0].startsWith("- 出处：https://github.com/wujiren/essay-product/pull/9 第 1 轮内容审查，条目 P2-1「补测试」（位置：src/a.ts:9；为什么是问题：缺用例）"), `实际 ${tbLines[0]}`);
eq("transfer/改法取条目的fix", tbLines[1], "- 改法：加一条用例");
eq("transfer/验收取条目的acceptance", tbLines[2], "- 验收：该分支有测试覆盖");
const tbDefault = transferBody(mkFinding({ id: "P2-2", level: "P2", fix: "加一条用例" }), "出处").split("\n");
eq("transfer/没有验收口径时按改法与位置生成", tbDefault[2], "- 验收：按「改法」完成后，src/a.ts:1不再出现「为什么」所述问题，并有测试覆盖该改动。");
isTrue("transfer/三字段冒号后都非空（issue-to-ready 按行首识别）", tbDefault.slice(0, 3).every((l) => /^- (出处|改法|验收)：\S/.test(l)), `实际 ${tbDefault.slice(0, 3).join(" / ")}`);
isTrue("transfer/正文带本workflow署名", tb.endsWith(`AI-Agent: ${AGENT_LABEL}`), "转办 issue 要能回溯是谁开的");
const db = discussionBody(mkFinding({ id: "S15-1", scope: "out", fix: "" }), "https://github.com/wujiren/essay-product/issues/21", "https://github.com/wujiren/essay-product/pull/9", {
  model: "xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled",
  base: "fix-21-demo@aaaa1111",
}).split("\n");
isTrue("discuss/首行写明来源与不回退", db[0] === "来自 https://github.com/wujiren/essay-product/issues/21 的施工验收（PR：https://github.com/wujiren/essay-product/pull/9），范围外发现，按「只开讨论、不回退 PR」处理。", `实际 ${db[0]}`);
eq("discuss/没有建议时如实写未给", db[5], "- 建议：（未给）");
// 回归样例（实跑 #114 自动开的 essay-common #79）：署名只有工具名，没有模型、基线与出处。
eq(
  "discuss/署名带工具、模型、基线与出处",
  db[db.length - 1],
  `AI-Agent: ${AGENT_LABEL}｜模型：xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled｜基线：fix-21-demo@aaaa1111｜证据出处：https://github.com/wujiren/essay-product/pull/9 的【方案审核】独立验收评论`,
);

// ────────────────────────── 第 17 组：标签迁移的参数与终检 ──────────────────────────
eq("label/路径段里的冒号要编码", encodeLabelPath("status:proposal"), "status%3Aproposal");
eq("label/加标签走REST表单值不编码", addLabelArgv(148, "status:ready"), ["api", "-X", "POST", "repos/wujiren/essay-product/issues/148/labels", "-f", "labels[]=status:ready"]);
eq("label/摘标签走DELETE路径段", removeLabelArgv(148, "status:in-progress"), ["api", "-X", "DELETE", "repos/wujiren/essay-product/issues/148/labels/status%3Ain-progress"]);
eq("label/读回标签走issue本体", issueLabelsArgv(148), ["api", "repos/wujiren/essay-product/issues/148", "--jq", ".labels[].name"]);
eq("label/恰好一个且是目标才算成功", finalStatusCheck(["status:blocked", "type:bug"], "blocked"), true);
eq("label/新旧并存不算成功", finalStatusCheck(["status:blocked", "status:in-progress"], "blocked"), false);
eq("label/没有status标签不算成功", finalStatusCheck(["type:bug"], "blocked"), false);
eq("label/只有别的status标签不算成功", finalStatusCheck(["status:in-progress"], "blocked"), false);
eq("label/加成功才摘旧标签", [shouldRemoveOldLabel("", "x"), shouldRemoveOldLabel("a", "a"), shouldRemoveOldLabel("a", "b")], [false, false, true]);
eq("label/摘标签遇404按已摘掉", [removedLabelAbsent("HTTP 404: Not Found"), removedLabelAbsent("gh: Not Found (HTTP 404)"), removedLabelAbsent("HTTP 422")], [true, true, false]);
eq("label/读不回时如实说", realStatusLabel({ ok: false, from: "a", to: "b", failedStep: "", stderrTail: "", labels: [], labelsRead: false }), "读不到真实标签（读回失败）");
eq("label/读回为空", realStatusLabel({ ok: false, from: "a", to: "b", failedStep: "", stderrTail: "", labels: ["type:bug"], labelsRead: true }), "没有 status 标签（读回为空）");
eq("label/多个并存逐个点名", realStatusLabel({ ok: false, from: "a", to: "b", failedStep: "", stderrTail: "", labels: ["status:a", "status:b"], labelsRead: true }), "多个 status 标签并存（status:a、status:b）");
eq("label/恰一个时取它", realStatusLabel({ ok: true, from: "a", to: "b", failedStep: "", stderrTail: "", labels: ["status:b"], labelsRead: true }), "status:b");

// ────────────────────────── 第 18 组：调度队列形态 ──────────────────────────
eq("queue/全新接手从施工规划起", queueFrom("S9", false), ["S9", "S10", "S11", "S12", "S13", "S15"]);
eq("queue/分支上已有内容且没有PR", queueFrom("S11", false), ["S11", "S12", "S13", "S15"]);
eq("queue/已有PR不重复开PR", queueFrom("S11", true), ["S11", "S13", "S15"]);
eq("queue/验收退回施工", queueFrom("S10", true), ["S10", "S11", "S13", "S15"]);
eq("queue/修订后重跑门禁", queueFrom("S14", true), ["S14", "S11", "S13", "S15"]);
eq("queue/直接进审查", queueFrom("S13", false), ["S13", "S15"]);
eq("queue/只做验收收尾", queueFrom("S15", false), ["S15"]);
eq("queue/不认识的起点从门禁起", queueFrom("S8" as Step, false), ["S11", "S12", "S13", "S15"]);
eq("queue/去重且保持先后", uniqSteps(["S10", "S11", "S10", "S13", "S11"]), ["S10", "S11", "S13"]);
const allQueues: Step[][] = (["S9", "S10", "S11", "S13", "S14", "S15"] as Step[]).flatMap((s) => [queueFrom(s, true), queueFrom(s, false)]);
eq("queue/每个队列都恰好一个S15且在末位", allQueues.map((q) => q.filter((s) => s === "S15").length === 1 && q[q.length - 1] === "S15"), new Array(allQueues.length).fill(true));
eq("queue/每个队列都没有重复步骤", allQueues.map((q) => uniqSteps(q).length === q.length), new Array(allQueues.length).fill(true));
eq("queue/S9与S10不排在已有PR的队列首位之后", allQueues.every((q) => q[0] !== "S9" || q.length === 6), true);

// ────────────────────────── 第 19 组：模型三档（正常 / Flash 不可用 / MiMo 不可用） ──────────────────────────
const START = "account:bigmodel-start-plan";
const CODING = "account:bigmodel-individual-coding-plan";
const MIMO = "xiaomi-mimo-token-plan";
const TEAM = "account:bigmodel-team-coding-plan";
const IDLE = "account:bigmodel-idle";
const FLASH_ID = `${CODING}/GLM-5.3-Flash$high`;
const MIMO_ID = `${MIMO}/mimo-v2.6-pro$enabled`;
const GLM_HIGH_ID = `${START}/GLM-5.4$high`;
const GLM_MAX_ID = `${START}/GLM-5.4$max`;
const invNormal: GenModelRow[] = [
  mrow(START, "GLM-5.4", "Start Plan", ["high", "max"]),
  mrow(CODING, "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["high"]),
  mrow(MIMO, "mimo-v2.6-pro", "MiMo Token Plan", ["enabled"]),
  mrow(CODING, "GLM-5.4", "BigModel Individual Coding Plan", ["high"]),
];
const tierNormal = selectTier(invNormal);
isTrue("tier/清单齐全走正常档", tierNormal.ok && tierNormal.sel.tier === "normal", "Flash + MiMo + GLM-5.4 都在");
if (tierNormal.ok) {
  const s = tierNormal.sel;
  // #21 降级表「正常」列：S10 / S11 / S14 Flash，S9 / S12 / S13 MiMo，S15 GLM-5.4
  eq("tier/正常档的四个角色", [s.build.id, s.planner.id, s.reviewer.id, s.judge.id], [FLASH_ID, MIMO_ID, MIMO_ID, GLM_MAX_ID]);
  eq("tier/正常档没有备注", s.notes, []);
  eq("tier/角色的档位", [s.build.level, s.planner.level, s.reviewer.level, s.judge.level], ["high", "enabled", "enabled", "max"]);
}
const invNoFlash: GenModelRow[] = [invNormal[0], invNormal[2], invNormal[3]];
const tierNoFlash = selectTier(invNoFlash);
isTrue("tier/缺Flash走Flash不可用档", tierNoFlash.ok && tierNoFlash.sel.tier === "flashMissing", "施工改 MiMo、审查改 GLM-5.4");
if (tierNoFlash.ok) {
  const s = tierNoFlash.sel;
  // 「Flash 不可用」列：S10 / S11 / S14 MiMo，S9 / S12 MiMo，S13 GLM-5.4（施工者 ≠ 审查者）
  eq("tier/缺Flash时施工与修订用MiMo、审查用GLM-5.4（施工者≠审查者）", [s.build.id, s.planner.id, s.reviewer.id, s.judge.id], [MIMO_ID, MIMO_ID, GLM_HIGH_ID, GLM_MAX_ID]);
  isTrue("tier/缺Flash的备注写明替代去向", s.notes[0].includes("Flash 不可用") && s.notes[0].includes(MIMO_ID) && s.notes[0].includes(GLM_HIGH_ID), `实际 ${s.notes[0]}`);
}
const invNoMimo: GenModelRow[] = [invNormal[0], invNormal[1], invNormal[3]];
const tierNoMimo = selectTier(invNoMimo);
isTrue("tier/缺MiMo走MiMo不可用档", tierNoMimo.ok && tierNoMimo.sel.tier === "mimoMissing", "S9 / S12 / S13 改 GLM-5.4，独立性靠输入隔离");
if (tierNoMimo.ok) {
  const s = tierNoMimo.sel;
  // 「MiMo 不可用」列：S9 / S12 / S13 GLM-5.4，S10 / S11 / S14 仍 Flash，S15 仍 GLM-5.4
  eq("tier/缺MiMo时施工仍是Flash、规划与审查用GLM-5.4", [s.build.id, s.planner.id, s.reviewer.id, s.judge.id], [FLASH_ID, GLM_HIGH_ID, GLM_HIGH_ID, GLM_MAX_ID]);
}
const tierNeither = selectTier([invNormal[0]]);
isTrue("tier/Flash与MiMo同时不可用则入口即停", !tierNeither.ok, "只剩一个模型时独立审查在结构上不可能存在");
if (!tierNeither.ok) isTrue("tier/同时不可用的说明写明不硬跑", tierNeither.problems.some((p) => p.includes("同时不可用") && p.includes("入口即停")), "降级表 §五");
const tierNoJudge = selectTier([mrow(START, "GLM-5.4", "Start Plan", ["high"]), invNormal[1], invNormal[2]]);
isTrue("tier/缺GLM-5.4的max档则入口即停", !tierNoJudge.ok, "S15 恒为 GLM-5.4，不可替代");
if (!tierNoJudge.ok) isTrue("tier/缺S15模型的说明点名不可替代", tierNoJudge.problems[0].includes("S15 独立验收恒为 GLM-5.4"), `实际 ${tierNoJudge.problems[0]}`);
const tierEmpty = selectTier([]);
eq("tier/未嵌入清单时指路生成器", tierEmpty.ok ? "" : tierEmpty.problems.length, 1);
if (!tierEmpty.ok) isTrue("tier/未嵌入清单的说明写明先生成", tierEmpty.problems[0].includes("未嵌入模型清单") && tierEmpty.problems[0].includes("gen-models.mjs"), `实际 ${tierEmpty.problems[0]}`);
const tierDisabledFlash = selectTier([invNormal[0], invNormal[2], invNormal[3], mrow(CODING, "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["high"], "额度用尽")]);
isTrue("tier/disabled的行不可用并落Flash不可用档", tierDisabledFlash.ok && tierDisabledFlash.sel.tier === "flashMissing" && tierDisabledFlash.sel.notes[0].includes("disabled"), "disabled 行不算在场");
const tierNoGlmHigh = selectTier([mrow(START, "GLM-5.4", "Start Plan", ["max"]), invNormal[1], invNormal[2]]);
isTrue("tier/正常档缺GLM-5.4的high档仍可开工", tierNoGlmHigh.ok && tierNoGlmHigh.sel.tier === "normal" && tierNoGlmHigh.ok && tierNoGlmHigh.sel.notes.length === 0, "GLM-5.4$high 只在两个降级档用得到");
const tierNoMimoNoHigh = selectTier([mrow(START, "GLM-5.4", "Start Plan", ["max"]), invNormal[1]]);
isTrue("tier/缺MiMo又缺GLM-5.4的high档则入口即停", !tierNoMimoNoHigh.ok && tierNoMimoNoHigh.problems.some((p) => p.includes("顶替的 GLM-5.4$high 也不可用")), "MiMo 不可用档要求 S9 / S12 / S13 有 GLM-5.4 顶上");
const tierTeamFlash = selectTier([invNormal[0], invNormal[2], mrow(TEAM, "GLM-5.3-Flash", "BigModel Team Coding Plan", ["high"])]);
isTrue("tier/Flash只在没点名的提供方时按缺Flash处理", tierTeamFlash.ok && tierTeamFlash.sel.tier === "flashMissing", "没点名的提供方永不自动选；有 GLM-5.4$high 顶替就落降级档");
{
  const flashPick = selectAccountFor("build", [mrow(TEAM, "GLM-5.3-Flash", "BigModel Team Coding Plan", ["high"])]);
  isTrue("tier/说明写明哪些账号不是替代账号", !flashPick.ok && flashPick.problem.includes("Team Coding Plan") && flashPick.problem.includes("不是替代账号") && flashPick.problem.includes("只认 Start Plan / Individual Coding Plan"), `实际 ${pickProblem(flashPick)}`);
}
const flashLow = selectAccountFor("build", [mrow(CODING, "GLM-5.3-Flash", "BigModel Individual Coding Plan", ["low"])]);
isTrue("tier/有模型但没有high档时点名档位", !flashLow.ok && flashLow.problem.includes("GLM-5.3-Flash") && flashLow.problem.includes("没有 high 档"), `实际 ${pickProblem(flashLow)}`);
const mimoOnTeam = selectAccountFor("mimo", [mrow(TEAM, "mimo-v2.6-pro", "BigModel Team Coding Plan", ["enabled"])]);
isTrue("tier/MiMo角色只认MiMo Token Plan", !mimoOnTeam.ok && mimoOnTeam.problem.includes("只认 MiMo Token Plan"), `实际 ${pickProblem(mimoOnTeam)}`);
eq("tier/账号分类", [accountKindOf(invNormal[0]), accountKindOf(invNormal[1]), accountKindOf(invNormal[2]), accountKindOf(mrow(TEAM, "m", "BigModel Team Coding Plan", [])), accountKindOf(mrow(IDLE, "m", "BigModel Idle Plan", []))], ["start", "coding", "mimo", "other", "excluded"]);
const twoAccounts = selectAccountFor("judge", [invNormal[0], invNormal[3], mrow(CODING, "GLM-5.4", "BigModel Individual Coding Plan", ["max"])]);
eq("tier/多个账号都有时Start Plan优先", twoAccounts.ok ? twoAccounts.row.providerId : "", START);
eq("tier/选中后的模型标识", chosenOf(invNormal[0], "glmHigh").id, GLM_HIGH_ID);
eq("tier/提供方名称为空时用id", [accountLabelOf(invNormal[0]), accountLabelOf(mrow("p", "m", "", []))], ["Start Plan", "p"]);
eq("tier/选中与未选中时的问题描述", [pickProblem(twoAccounts), pickProblem(flashLow) === ""], ["", false]);

// ────────────────────────── 第 20 组：任务分支的 worktree 与 task.sh 命令 ──────────────────────────
eq("wt/任务worktree建在主检出旁边的wt目录", wtDirFor("feat/21-ready-to-merge"), "/Users/u/workspace/essay-product-wt/feat-21-ready-to-merge");
eq("wt/分支名type不在四种之内时目录按chore", wtDirFor("release/21-x"), "/Users/u/workspace/essay-product-wt/chore-21-x");
const tsPlain = taskShScript(false);
isTrue("tasksh/命令在主检出里执行并带署名", tsPlain.includes(`cd '${checkout}'`) && tsPlain.includes(`AGENT_NAME='${AGENT_LABEL}'`) && tsPlain.includes(`scripts/collab/task.sh new ${issueRef}`), `实际 ${tsPlain}`);
isFalse("tasksh/全新接手不带force", tsPlain.includes("--force"), "force 只用于确认是本 workflow 接手的续做");
isTrue("tasksh/续做时带force", taskShScript(true).includes(`task.sh new ${issueRef} --force`), "只建 worktree，不改标签、不留评论");
isTrue("tasksh/先补PATH再执行", tsPlain.startsWith(SH_PATH_PREFIX), "GUI 启动的工具 PATH 常缺 pnpm");
eq("tasksh/接手用的新workflow署名", AGENT_LABEL, "ZCode（ready-to-merged workflow）");

// ────────────────────────── 第 21 组：S11 门禁证据的 ask 与对账 ──────────────────────────
const evPass: GateEvidence = {
  head: "aaaa1111bbbb2222cccc3333",
  branch,
  startedAt: "2026-12-14T10:00:00+0800",
  endedAt: "2026-12-14T10:10:00+0800",
  passed: true,
  cmds: [{ name: "pnpm check", exitCode: 0, seconds: "600", tail: "x".repeat(5000), rejected: false }],
};
const evFail: GateEvidence = {
  ...evPass,
  passed: false,
  cmds: [{ name: "pnpm check", exitCode: 1, seconds: "120", tail: "y".repeat(20000), rejected: false }],
};
const gaPass = gateAskText(evPass, gateBaseSha);
isTrue("gate/ask带issue、分支、头的短sha与基线", gaPass.includes(`${repo}#${issueRef} 的任务分支 ${branch}（HEAD aaaa1111，基线 main@0dd38e8e）`), `实际 ${gaPass.split("\n")[0]}`);
isTrue("gate/ask逐命令给出退出码与耗时", gaPass.includes("### pnpm check（退出码 0，耗时 600s）"), "模型要能看到每条命令的退出码");
eq("gate/通过的命令只给输出结尾", [gaPass.includes("x".repeat(GATE_ASK_PASS_CHARS)), gaPass.includes("x".repeat(GATE_ASK_PASS_CHARS + 1))], [true, false]);
const gaFail = gateAskText(evFail, gateBaseSha);
eq("gate/失败的命令给足失败现场", [gaFail.includes("y".repeat(GATE_ASK_FAIL_CHARS)), gaFail.includes("y".repeat(GATE_ASK_FAIL_CHARS + 1))], [true, false]);
isTrue("gate/命令被拒时ask里点明", gateAskText({ ...evPass, cmds: [{ name: "pnpm check", exitCode: -1, seconds: "0", tail: "", rejected: true }] }, gateBaseSha).includes("命令超时或被拒"), "被拒的命令没有可信输出");
eq("gate/尾块与退出码一致没有问题", [gateNarrativeProblems({ gate: "PASS" }, evPass), gateNarrativeProblems({ gate: "FAIL" }, evFail)], [[], []]);
isTrue("gate/退出码全0却写FAIL要对账出来", gateNarrativeProblems({ gate: "FAIL" }, evPass).length === 1 && gateNarrativeProblems({ gate: "FAIL" }, evPass)[0].includes("结论以退出码为准"), "路由只认退出码");
isTrue("gate/有失败却写PASS要对账出来", gateNarrativeProblems({ gate: "PASS" }, evFail).length === 1, "模型放水不生效");
isTrue("gate/gate不是PASS或FAIL不过", gateNarrativeProblems({ gate: "pass" }, evPass).length === 1 && gateNarrativeProblems({ gate: "" }, evPass)[0].includes("只能是 PASS 或 FAIL"), "枚举值不放宽大小写");

// ────────────────────────── 汇总 ──────────────────────────
log(`selftest：${passed + failed} 个断言，${passed} 过，${failed} 败`);
return { passed, failed, failures };
