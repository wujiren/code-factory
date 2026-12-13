#!/usr/bin/env node
// 按当次 ListModels 清单生成 issue-to-ready 的可启动脚本副本（essay-common 讨论 49「D14」/
// code-factory#13）。zcode 启动校验只认清单内的模型字面量，所以模型表不能写全候选组合——
// 清单里少一个，启动就被拒；本脚本只把清单里存在的「账号 × 模型 × 档位」写进模型表。
//
// 用法（在 code-factory 仓库根目录）：
//   node zcode/workflow/issue-to-ready/gen-models.mjs --inventory <清单文件> [--out <副本路径>]
//
// 输入：ZCode ListModels 工具输出原文（<models count="N"> … </models>），或同形状 JSON
// （{ models: [...] } 或数组；条目取 id / providerLabel / reasoningLevels 或 levels /
// disabledReason）。输出：一份可启动的脚本副本（默认 .scratch/issue-to-ready.gen.dwf.ts），
// 模型表区块整段重写，脚本其余部分不动。
//
// 启动固定三步：ListModels 取清单 → 本脚本产出副本 → CreateWorkflow 以 path 启动副本。
// 选账号规则不在这里——在脚本入口的 selectModels 纯函数（Start Plan 优先），本脚本只负责
// 把清单里存在的组合写进去。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SCRIPT = join(HERE, "issue-to-ready.dwf.ts");
const BEGIN_MARK = "// <generated-models v=\"1\">";
const END_MARK = "// </generated-models>";

// ---- 参数 ----
function parseArgs(argv) {
  const out = { inventory: "", script: DEFAULT_SCRIPT, out: ".scratch/issue-to-ready.gen.dwf.ts" };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--inventory" && v !== undefined) out.inventory = v;
    else if (a === "--script" && v !== undefined) out.script = v;
    else if (a === "--out" && v !== undefined) out.out = v;
    else return { error: `不认识的参数：${a}` };
    i += 1;
  }
  if (out.inventory === "") return { error: "缺 --inventory <清单文件>（ListModels 输出原文或 JSON）" };
  return out;
}

// ---- 清单解析 ----
// ListModels 文本行格式（zcode 渲染器）：
//   <id>[ — <providerLabel>][; levels: a,b,c[ (default x)]][ [current]][ [disabled: 原因]]
function parseListModelsLine(line) {
  let s = line.trim();
  let disabledReason = "";
  const dis = /\s\[disabled: ([^\]]*)\]\s*$/.exec(s);
  if (dis !== null) {
    disabledReason = dis[1] ?? "";
    s = s.slice(0, dis.index).trimEnd();
  }
  const cur = /\s\[current\]\s*$/.exec(s);
  if (cur !== null) s = s.slice(0, cur.index).trimEnd();
  let levels = [];
  const li = s.indexOf("; levels: ");
  let head = s;
  if (li >= 0) {
    head = s.slice(0, li).trimEnd();
    let rest = s.slice(li + "; levels: ".length).trim();
    const def = /\s*\(default [^)]*\)$/.exec(rest);
    if (def !== null) rest = rest.slice(0, def.index).trim();
    if (rest !== "") levels = rest.split(",").map((x) => x.trim()).filter((x) => x !== "");
  }
  let providerLabel = "";
  const dash = head.indexOf(" — ");
  let id = head;
  if (dash >= 0) {
    id = head.slice(0, dash).trim();
    providerLabel = head.slice(dash + " — ".length).trim();
  }
  const slash = id.indexOf("/");
  if (slash <= 0 || slash === id.length - 1) return { error: `清单行解析不了（id 需为 providerId/modelId）：${line}` };
  return {
    row: {
      providerId: id.slice(0, slash),
      modelId: id.slice(slash + 1),
      providerLabel,
      levels,
      disabledReason,
    },
  };
}

function parseInventoryText(text) {
  const t = text.trim();
  if (t === "") return { error: "清单文件是空的" };
  if (t.startsWith("{") || t.startsWith("[")) {
    let data;
    try {
      data = JSON.parse(t);
    } catch (e) {
      return { error: `清单 JSON 解析失败：${e.message}` };
    }
    const list = Array.isArray(data) ? data : Array.isArray(data.models) ? data.models : null;
    if (list === null) return { error: "清单 JSON 需要是数组或 { models: [...] }" };
    const rows = [];
    for (const m of list) {
      if (typeof m !== "object" || m === null) return { error: "清单 JSON 条目需要是对象" };
      const id = typeof m.id === "string" ? m.id : "";
      const slash = id.indexOf("/");
      if (slash <= 0) return { error: `清单 JSON 条目缺 id（providerId/modelId）：${JSON.stringify(m)}` };
      const levelsRaw = m.reasoningLevels ?? m.levels ?? [];
      if (!Array.isArray(levelsRaw)) return { error: `清单 JSON 条目 levels 需要是数组：${JSON.stringify(m)}` };
      rows.push({
        providerId: id.slice(0, slash),
        modelId: id.slice(slash + 1),
        providerLabel: typeof m.providerLabel === "string" ? m.providerLabel : "",
        levels: levelsRaw.filter((x) => typeof x === "string"),
        disabledReason: typeof m.disabledReason === "string" ? m.disabledReason : "",
      });
    }
    return { rows };
  }
  const rows = [];
  const lines = text.split(/\r?\n/);
  let inBody = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.startsWith("<models")) {
      inBody = true;
      continue;
    }
    if (line === "</models>") {
      inBody = false;
      continue;
    }
    if (line.startsWith("<")) continue;
    if (line.startsWith("No models are configured")) continue;
    if (!inBody) continue;
    const parsed = parseListModelsLine(raw);
    if ("error" in parsed) return parsed;
    rows.push(parsed.row);
  }
  return { rows };
}

// ---- 模板里的 ROLE_SPECS：决定写入哪些「模型 × 档位」组合 ----
function extractRoleSpecs(scriptText) {
  const specs = new Map();
  const re = /^\s*(\w+):\s*\{\s*modelId:\s*"([^"]+)",\s*level:\s*"([^"]+)",/gm;
  for (const m of scriptText.matchAll(re)) {
    specs.set(m[1], { modelId: m[2], level: m[3] });
  }
  if (specs.size === 0) return { error: "模板里找不到 ROLE_SPECS（script 是否指到了 issue-to-ready.dwf.ts？）" };
  return { specs };
}

// ---- 生成区块 ----
function buildBlock(rows, specs) {
  const invLines = rows.map((r) => {
    const levels = r.levels.map((l) => JSON.stringify(l)).join(", ");
    return `  { providerId: ${JSON.stringify(r.providerId)}, modelId: ${JSON.stringify(r.modelId)}, providerLabel: ${JSON.stringify(r.providerLabel)}, levels: [${levels}], disabledReason: ${JSON.stringify(r.disabledReason)} },`;
  });
  const invDecl = rows.length === 0 ? `const GEN_INVENTORY: GenModelRow[] = [];` : [`const GEN_INVENTORY: GenModelRow[] = [`, ...invLines, `];`].join("\n");
  const refGroups = [];
  const emitted = new Map();
  for (const [role, spec] of specs) {
    const entries = [];
    const ids = [];
    for (const r of rows) {
      if (r.disabledReason !== "") continue;
      if (r.modelId !== spec.modelId || !r.levels.includes(spec.level)) continue;
      const id = `${r.providerId}/${r.modelId}$${spec.level}`;
      ids.push(id);
      entries.push(`    ${JSON.stringify(id)}: model(${JSON.stringify(id)}),`);
    }
    emitted.set(role, ids);
    refGroups.push(entries.length === 0 ? `  ${role}: {},` : [`  ${role}: {`, ...entries, `  },`].join("\n"));
  }
  const lines = [
    BEGIN_MARK,
    "// 由 zcode/workflow/issue-to-ready/gen-models.mjs 按当次 ListModels 清单生成——手改无效，重新生成即覆盖。",
    invDecl,
    `const GEN_REFS: Record<ModelRole, Record<string, ModelRef | undefined>> = {`,
    ...refGroups,
    `};`,
    END_MARK,
  ];
  return { block: lines.join("\n"), emitted };
}

function applyBlock(scriptText, block) {
  const b = scriptText.indexOf(BEGIN_MARK);
  const e = scriptText.indexOf(END_MARK);
  if (b < 0 || e < 0 || e < b) return { error: "模板里找不到 generated-models 区块标记（// <generated-models v=\"1\"> … // </generated-models>）" };
  const second = scriptText.indexOf(BEGIN_MARK, b + 1);
  if (second >= 0) return { error: "模板里有多个 generated-models 开始标记" };
  return { text: scriptText.slice(0, b) + block + scriptText.slice(e + END_MARK.length) };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if ("error" in opts) {
    console.error(`gen-models：${opts.error}`);
    process.exit(1);
  }
  const invText = readFileSync(resolve(opts.inventory), "utf8");
  const parsed = parseInventoryText(invText);
  if ("error" in parsed) {
    console.error(`gen-models：${parsed.error}`);
    process.exit(1);
  }
  const scriptText = readFileSync(resolve(opts.script), "utf8");
  const specsRes = extractRoleSpecs(scriptText);
  if ("error" in specsRes) {
    console.error(`gen-models：${specsRes.error}`);
    process.exit(1);
  }
  const built = buildBlock(parsed.rows, specsRes.specs);
  const applied = applyBlock(scriptText, built.block);
  if ("error" in applied) {
    console.error(`gen-models：${applied.error}`);
    process.exit(1);
  }
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, applied.text);

  const disabled = parsed.rows.filter((r) => r.disabledReason !== "");
  console.log(`gen-models：清单 ${parsed.rows.length} 行（disabled ${disabled.length} 行不用），写出副本 ${outPath}`);
  for (const r of disabled) {
    console.log(`  跳过 disabled：${r.providerId}/${r.modelId}（${r.disabledReason}）`);
  }
  for (const [role, ids] of built.emitted) {
    const spec = specsRes.specs.get(role);
    if (ids.length === 0) {
      console.log(`  ${role}（${spec.modelId}$${spec.level}）：清单里没有可用组合——运行入口按替代规则处置（可能自动替代或停），无路可走即停并写明缺口（README「模型分配」）`);
    } else {
      console.log(`  ${role}（${spec.modelId}$${spec.level}）：${ids.join("、")}`);
    }
  }
  console.log("选账号规则在脚本入口执行（Start Plan 优先）；启动副本：CreateWorkflow { path: <副本>, args: … }。");
}

main();
