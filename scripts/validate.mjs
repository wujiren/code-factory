#!/usr/bin/env node
// 校验 skills/ 下的技能是否符合 Agent Skills 规范与本仓库约定
// 用法: node scripts/validate.mjs [--quiet]

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS = join(ROOT, "skills");
const QUIET = process.argv.includes("--quiet");

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_NAME = 64;
const MAX_DESC = 1024;
const MAX_LINES = 500;
const TEMPLATE_HINT = "一句话说明做什么";

let errors = 0;
let warns = 0;

function err(file, msg) {
  errors += 1;
  console.log(`  ✗ ${file}: ${msg}`);
}
function warn(file, msg) {
  warns += 1;
  if (!QUIET) console.log(`  ! ${file}: ${msg}`);
}
function ok(file, msg) {
  if (!QUIET) console.log(`  ✓ ${file}${msg ? ` — ${msg}` : ""}`);
}

function parseFrontmatter(text) {
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return null;
  const raw = text.slice(3, end).replace(/^\r?\n/, "");
  const data = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const i = line.indexOf(":");
    if (i === -1) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    data[key] = value;
  }
  return { data, body: text.slice(end + 4) };
}

const readme = existsSync(join(ROOT, "README.md"))
  ? readFileSync(join(ROOT, "README.md"), "utf8")
  : "";

const dirs = readdirSync(SKILLS).filter((d) =>
  statSync(join(SKILLS, d)).isDirectory(),
);

if (dirs.length === 0) {
  console.log("skills/ 下没有技能");
  process.exit(0);
}

console.log(`校验 ${dirs.length} 个技能\n`);

for (const dir of dirs.sort()) {
  const file = join(SKILLS, dir, "SKILL.md");
  if (!existsSync(file)) {
    err(dir, "缺少 SKILL.md");
    continue;
  }
  const text = readFileSync(file, "utf8");
  const parsed = parseFrontmatter(text);

  if (!parsed) {
    err(dir, "frontmatter 缺失或未闭合（文件必须以 --- 开头，并有结束的 ---）");
    continue;
  }

  const { data, body } = parsed;
  let bad = false;

  if (!data.name) {
    err(dir, "缺少 name 字段");
    bad = true;
  } else {
    if (data.name !== dir) {
      err(dir, `name "${data.name}" 与目录名不一致（必须完全相同）`);
      bad = true;
    }
    if (!NAME_RE.test(data.name)) {
      err(dir, `name "${data.name}" 不合规：只能 a-z 0-9 与单个连字符，不能首尾连字符`);
      bad = true;
    }
    if (data.name.length > MAX_NAME) {
      err(dir, `name 超过 ${MAX_NAME} 字符`);
      bad = true;
    }
  }

  if (!data.description) {
    err(dir, "缺少 description 字段");
    bad = true;
  } else {
    if (data.description.includes(TEMPLATE_HINT)) {
      err(dir, "description 还是模板占位，没改");
      bad = true;
    }
    if (data.description.length > MAX_DESC) {
      err(dir, `description 超过 ${MAX_DESC} 字符（当前 ${data.description.length}）`);
      bad = true;
    }
    if (data.description.length < 30) {
      warn(dir, `description 只有 ${data.description.length} 字符，触发词大概率不够`);
    }
    if (!/当|使用|用于|when/i.test(data.description)) {
      warn(dir, "description 里没有「何时用」的表述，模型可能不会激活它");
    }
  }

  const lines = text.split(/\r?\n/).length;
  if (lines > MAX_LINES) {
    warn(dir, `SKILL.md ${lines} 行，建议拆到 references/（上限 ${MAX_LINES} 行）`);
  }
  if (body.trim().length < 100) {
    warn(dir, "正文过短，步骤可能不够执行");
  }
  if (/\/(Users|home)\/[^\s`)]+/.test(text)) {
    warn(dir, "正文含本机绝对路径，换机器会失效");
  }
  if (readme && !readme.includes(dir)) {
    warn(dir, "README.md 技能表里没有登记");
  }

  if (!bad) ok(dir, `${lines} 行`);
}

console.log(
  `\n${errors === 0 ? "通过" : "未通过"}：${errors} 个错误，${warns} 个警告`,
);
process.exit(errors === 0 ? 0 : 1);
