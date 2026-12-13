#!/usr/bin/env node
// 本地断言实跑（不依赖 EvalWorkflowSnippet）：先跑 gen.mjs 产出 .scratch/r2m-selftest.check.ts，
// 再给它补上 log 垫片与调用，用 node 直接跑（node ≥ 22.18 原生剥类型）。期望 failed === 0。
// 机制照搬 ../../issue-to-ready/selftest/run.mjs。
//
// 用法（在 code-factory 仓库根目录）：
//   node zcode/workflow/ready-to-merged/selftest/run.mjs

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const gen = spawnSync(process.execPath, [join(HERE, "gen.mjs")], { encoding: "utf8", cwd: process.cwd() });
process.stdout.write(gen.stdout ?? "");
if (gen.status !== 0) {
  process.stderr.write(gen.stderr ?? "");
  process.exit(gen.status ?? 1);
}
const checkPath = join(process.cwd(), ".scratch", "r2m-selftest.check.ts");
const runPath = join(process.cwd(), ".scratch", "r2m-selftest.run.mts");
mkdirSync(dirname(checkPath), { recursive: true });
const body = readFileSync(checkPath, "utf8");
// log 静音：snippet 里被测函数的日志不是断言结果，只留汇总行与未过的断言。
writeFileSync(
  runPath,
  `function log(message: string): void {\n  void message;\n}\n${body}\nconst r = await __t();\nconsole.log(\`本地 node 断言实跑：\${r.passed} 过，\${r.failed} 败\`);\nif (r.failed > 0) {\n  for (const f of r.failures) console.log(\`  ✗ \${f}\`);\n  process.exit(1);\n}\n`,
);
const run = spawnSync(process.execPath, [runPath], { encoding: "utf8" });
process.stdout.write(run.stdout ?? "");
process.stderr.write(run.stderr ?? "");
process.exit(run.status ?? 1);
