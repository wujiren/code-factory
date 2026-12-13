#!/usr/bin/env node
// gen-models.mjs 的本地自测（纯 node，不走 EvalWorkflowSnippet）：清单解析、区块生成、
// 字面量只写清单内组合、模板空清单幂等、标记与脚本其余部分不动。用法（仓库根目录）：
//   node zcode/workflow/issue-to-ready/selftest/gen-test.mjs
// 期望 failed === 0。选账号规则的样例在 cases.ts 第 17/18 组（脚本入口纯函数）。

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const GEN = join(HERE, "..", "gen-models.mjs");
const TEMPLATE = join(HERE, "..", "issue-to-ready.dwf.ts");

let passed = 0;
let failed = 0;
const failures = [];
function isTrue(name, cond, detail) {
  if (cond) passed += 1;
  else {
    failed += 1;
    failures.push(`${name}：${detail}`);
  }
}
function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else {
    failed += 1;
    failures.push(`${name}：期望 ${e}，实际 ${a}`);
  }
}

const work = (() => {
  const root = join(process.cwd(), ".scratch");
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, "gen-test-"));
})();
function runGen(inventoryText, opts = {}) {
  const inv = join(work, `inv-${Math.random().toString(36).slice(2)}.txt`);
  const out = join(work, `out-${Math.random().toString(36).slice(2)}.dwf.ts`);
  writeFileSync(inv, inventoryText);
  const args = [GEN, "--inventory", inv, "--out", out];
  if (opts.script !== undefined) args.push("--script", opts.script);
  const res = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { code: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", out, outText: safeRead(out) };
}
function safeRead(p) {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}
function literalsOf(text) {
  const block = text.slice(text.indexOf("// <generated-models"), text.indexOf("// </generated-models>"));
  return [...block.matchAll(/model\("([^"]+)"\)/g)].map((m) => m[1]);
}
function parseLit(id) {
  const dollar = id.indexOf("$");
  const ref = dollar >= 0 ? id.slice(0, dollar) : id;
  const level = dollar >= 0 ? id.slice(dollar + 1) : "";
  const slash = ref.indexOf("/");
  return { providerId: ref.slice(0, slash), modelId: ref.slice(slash + 1), level };
}

// ---- 样例清单（ListModels 文本形态，2026-12-13 十行清单）----
const L1213_LINES = [
  '<models count="10">',
  "account:bigmodel-start-plan/GLM-5.4 — zcode Start Plan; levels: low,high,max (default max)",
  "account:bigmodel-individual-coding-plan/GLM-5.4 — BigModel Individual Coding Plan; levels: low,high,max (default max)",
  "account:bigmodel-individual-coding-plan/GLM-5.3 — BigModel Individual Coding Plan; levels: low,high,max (default max)",
  "account:bigmodel-individual-coding-plan/GLM-5.3-Flash — BigModel Individual Coding Plan; levels: low,high (default high)",
  "xiaomi-mimo-token-plan/mimo-v2.6-pro — MiMo Token Plan; levels: disabled,enabled (default enabled)",
  "xiaomi-mimo-token-plan/mimo-v2.6-flash — MiMo Token Plan; levels: disabled,enabled (default enabled)",
  "account:bigmodel-idle-plan/GLM-5.3 — BigModel Idle plan; levels: low,high,max (default max)",
  "account:bigmodel-idle-plan/GLM-5.3-Flash — BigModel Idle plan; levels: low,high (default high)",
  "account:bigmodel-highspeed-card/GLM-5.3 — BigModel Highspeed card; levels: low,high,max (default max)",
  "account:bigmodel-highspeed-card/GLM-5.3-Flash — BigModel Highspeed card; levels: low,high (default high)",
  "</models>",
];
const L1213 = L1213_LINES.join("\n");

// ── 1. 空清单：生成副本与模板逐字节一致（模板就是空清单的形态） ──
{
  const r = runGen('<models count="0">\nNo models are configured on this host. Omit `subagent_model`: the workflow\'s subagents run on the session model.\n</models>');
  isTrue("空清单/退出码 0", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  eq("空清单/副本等于模板", r.outText, readFileSync(TEMPLATE, "utf8"));
}

// ── 2. 2026-12-13 清单：只写清单内的组合，五个角色齐全 ──
{
  const r = runGen(L1213);
  isTrue("清单1213/退出码 0", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  const lits = literalsOf(r.outText);
  eq(
    "清单1213/字面量集合（含 Idle/Highspeed 的行——生成器不做账号取舍）",
    [...lits].sort(),
    [
      "account:bigmodel-highspeed-card/GLM-5.3-Flash$high",
      "account:bigmodel-highspeed-card/GLM-5.3-Flash$low",
      "account:bigmodel-idle-plan/GLM-5.3-Flash$high",
      "account:bigmodel-idle-plan/GLM-5.3-Flash$low",
      "account:bigmodel-individual-coding-plan/GLM-5.3-Flash$high",
      "account:bigmodel-individual-coding-plan/GLM-5.3-Flash$low",
      "account:bigmodel-individual-coding-plan/GLM-5.4$high",
      "account:bigmodel-individual-coding-plan/GLM-5.4$max",
      "account:bigmodel-start-plan/GLM-5.4$high",
      "account:bigmodel-start-plan/GLM-5.4$max",
      "xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled",
    ].sort(),
  );
  // 关键不变量：产出的每个 model() 字面量都在输入清单里（启动校验只认清单内字面量）
  const ok = lits.every((id) => {
    const p = parseLit(id);
    return L1213_LINES.some((line) => {
      if (!line.startsWith(`${p.providerId}/${p.modelId} `)) return false;
      const at = line.indexOf("levels: ");
      return at >= 0 && line.slice(at + "levels: ".length).includes(p.level);
    });
  });
  isTrue("清单1213/字面量全部在清单内（启动校验不变量）", ok, `越界字面量：${lits.filter((id) => !ok).join("、")}`);
  isTrue("清单1213/GEN_INVENTORY 嵌入 10 行", (r.outText.match(/\{ providerId: "/g) ?? []).length === 10, "清单要同时写进区块");
  isTrue("清单1213/报告列出五个角色", ["planMimo", "planGlm", "compose", "flash", "extract"].every((role) => r.stdout.includes(role)), `报告缺角色：${r.stdout}`);
}

// ── 3. Start Plan 也有 Flash：两账号的组合都写入（选账号在脚本入口） ──
{
  const r = runGen(
    [
      '<models count="3">',
      "account:bigmodel-start-plan/GLM-5.3-Flash — Start Plan; levels: low,high (default high)",
      "account:bigmodel-start-plan/GLM-5.4 — Start Plan; levels: low,high,max (default max)",
      "xiaomi-mimo-token-plan/mimo-v2.6-pro — Xiaomi MiMo Token Plan; levels: disabled,enabled (default enabled) [current]",
      "</models>",
    ].join("\n"),
  );
  isTrue("Start Plan 有 Flash/退出码 0", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  const lits = literalsOf(r.outText);
  isTrue("Start Plan 有 Flash/start 的 Flash$high 在表里", lits.includes("account:bigmodel-start-plan/GLM-5.3-Flash$high"), "两账号组合都写入");
  isTrue("Start Plan 有 Flash/start 的 Flash$low 在表里", lits.includes("account:bigmodel-start-plan/GLM-5.3-Flash$low"), "两账号组合都写入");
  isTrue("Start Plan 有 Flash/标记 [current] 不混进 id", lits.every((id) => !id.includes("current")), "[current] 只是清单标记");
}

// ── 4. 没有 Flash：flash/extract 空对象，报告写明缺口 ──
{
  const r = runGen(
    [
      '<models count="2">',
      "account:bigmodel-start-plan/GLM-5.4 — Start Plan; levels: low,high,max (default max)",
      "xiaomi-mimo-token-plan/mimo-v2.6-pro — MiMo Token Plan; levels: disabled,enabled (default enabled)",
      "</models>",
    ].join("\n"),
  );
  isTrue("缺 Flash/退出码 0（副本照常产出，缺口由入口处置）", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  const lits = literalsOf(r.outText);
  isTrue("缺 Flash/表里没有 Flash 字面量", lits.every((id) => !id.includes("GLM-5.3-Flash")), `不该出现：${lits.join("、")}`);
  isTrue("缺 Flash/flash 组是空对象", /flash: \{\},/.test(r.outText), "空角色也要写键（类型齐全）");
  isTrue("缺 Flash/extract 组是空对象", /extract: \{\},/.test(r.outText), "空角色也要写键");
  isTrue("缺 Flash/报告写明替代规则与缺口", r.stdout.includes("替代规则") && r.stdout.includes("缺口"), `报告没提缺口：${r.stdout}`);
}

// ── 5. disabled 行不写字面量、报告点名 ──
{
  const r = runGen(
    [
      '<models count="2">',
      "account:bigmodel-individual-coding-plan/GLM-5.3-Flash — BigModel Individual Coding Plan; levels: low,high (default high) [disabled: quota exhausted]",
      "xiaomi-mimo-token-plan/mimo-v2.6-pro — MiMo Token Plan; levels: disabled,enabled (default enabled)",
      "</models>",
    ].join("\n"),
  );
  isTrue("disabled 行/退出码 0", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  const lits = literalsOf(r.outText);
  isTrue("disabled 行/字面量不写", lits.every((id) => !id.includes("GLM-5.3-Flash")), `不该出现：${lits.join("、")}`);
  isTrue("disabled 行/报告点名跳过", r.stdout.includes("跳过 disabled") && r.stdout.includes("quota exhausted"), `报告没点名：${r.stdout}`);
  isTrue("disabled 行/GEN_INVENTORY 照记 disabledReason", r.outText.includes('disabledReason: "quota exhausted"'), "清单事实要留痕");
}

// ── 6. JSON 输入 ──
{
  const r = runGen(
    JSON.stringify({
      models: [
        { id: "account:bigmodel-start-plan/GLM-5.4", providerLabel: "Start Plan", reasoningLevels: ["low", "high", "max"] },
        { id: "xiaomi-mimo-token-plan/mimo-v2.6-pro", providerLabel: "Xiaomi MiMo Token Plan", levels: ["disabled", "enabled"] },
      ],
    }),
  );
  isTrue("JSON 输入/退出码 0", r.code === 0, `退出码 ${r.code}：${r.stderr}`);
  const lits = literalsOf(r.outText);
  isTrue("JSON 输入/解析出组合", lits.includes("account:bigmodel-start-plan/GLM-5.4$high") && lits.includes("xiaomi-mimo-token-plan/mimo-v2.6-pro$enabled"), `实际：${lits.join("、")}`);
}

// ── 7. 解析不了的清单行 → 退出码 1（不静默跳过） ──
{
  const r = runGen(['<models count="1">', "这不是清单行", "</models>"].join("\n"));
  isTrue("坏清单行/退出码 1", r.code === 1, `退出码 ${r.code}`);
  isTrue("坏清单行/报错点明原因", r.stderr.includes("解析不了"), `stderr：${r.stderr}`);
}

// ── 8. 模板没有区块标记 → 退出码 1 ──
{
  const bad = join(work, "no-markers.dwf.ts");
  writeFileSync(
    bad,
    [
      'type ModelRole = "planMimo";',
      'const ROLE_SPECS: Record<ModelRole, { modelId: string; level: string; purpose: string }> = {',
      '  planMimo: { modelId: "mimo-v2.6-pro", level: "enabled", purpose: "x" },',
      "};",
      "",
    ].join("\n"),
  );
  const r = runGen('<models count="0">\n</models>', { script: bad });
  isTrue("无标记模板/退出码 1", r.code === 1, `退出码 ${r.code}`);
  isTrue("无标记模板/报错点明标记", r.stderr.includes("generated-models"), `stderr：${r.stderr}`);
}
// ── 8b. 模板不是 issue-to-ready（找不到 ROLE_SPECS）→ 退出码 1 ──
{
  const bad = join(work, "other.dwf.ts");
  writeFileSync(bad, "const x = 1;\n");
  const r = runGen('<models count="0">\n</models>', { script: bad });
  isTrue("非本模板/退出码 1", r.code === 1, `退出码 ${r.code}`);
  isTrue("非本模板/报错点明 ROLE_SPECS", r.stderr.includes("ROLE_SPECS"), `stderr：${r.stderr}`);
}

// ── 9. 区块之外不动 ──
{
  const r = runGen(L1213);
  const tpl = readFileSync(TEMPLATE, "utf8");
  const cut = (t) => {
    const b = t.indexOf("// <generated-models");
    const e = t.indexOf("// </generated-models>");
    return t.slice(0, b) + t.slice(e);
  };
  eq("区块外逐字节不变", cut(r.outText), cut(tpl));
}

// ── 10. 结构断言（2026-12-13 评审 P0-1 防回归）：校验函数读的取值常量必须在调用之前初始化──
// 函数声明会提升、const 有暂时性死区：常量声明在调用之后，显式传参就 ReferenceError 崩溃，
// tsc 与 snippet 自测都看不见。本断言盯脚本文本里的行序。
{
  const lines = readFileSync(TEMPLATE, "utf8").split("\n");
  const lineOf = (re) => lines.findIndex((l) => re.test(l));
  const planConst = lineOf(/^\s*const PLAN_MODEL_VALUES\b/);
  const accountConst = lineOf(/^\s*const ACCOUNT_VALUES\b/);
  const flashModelConst = lineOf(/^\s*const FLASH_MODEL_VALUES\b/);
  const planCall = lineOf(/planModelArgCheck\(args\./);
  const accountCall = lineOf(/accountArgCheck\(args\./);
  const flashModelCall = lineOf(/flashModelArgCheck\(args\./);
  isTrue("结构/PLAN_MODEL_VALUES 初始化在 planModelArgCheck 调用之前", planConst >= 0 && planConst < planCall, `常量行 ${planConst}，调用行 ${planCall}`);
  isTrue("结构/ACCOUNT_VALUES 初始化在 accountArgCheck 调用之前", accountConst >= 0 && accountConst < accountCall, `常量行 ${accountConst}，调用行 ${accountCall}`);
  isTrue("结构/FLASH_MODEL_VALUES 初始化在 flashModelArgCheck 调用之前", flashModelConst >= 0 && flashModelConst < flashModelCall, `常量行 ${flashModelConst}，调用行 ${flashModelCall}`);
}

rmSync(work, { recursive: true, force: true });
console.log(`gen-test：${passed + failed} 个断言，${passed} 过，${failed} 败`);
if (failed > 0) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
