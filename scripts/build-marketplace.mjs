#!/usr/bin/env node
// 生成 Claude Code 插件市场清单，并创建 plugins/ 包装目录
// 每个技能被包装成 plugins/<name>/skills/<name>（软链回 skills/<name>），
// 这样 Claude Code 的 /plugin 面板里可以逐个勾选安装。
// 用法: node scripts/build-marketplace.mjs

import {
  readdirSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  symlinkSync,
  lstatSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS = join(ROOT, "skills");
const PLUGINS = join(ROOT, "plugins");
const MANIFEST_DIR = join(ROOT, ".claude-plugin");

function readDescription(file) {
  const text = readFileSync(file, "utf8");
  const end = text.indexOf("\n---", 3);
  if (!text.startsWith("---") || end === -1) return "";
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    if (!line.startsWith("description:")) continue;
    let v = line.slice("description:".length).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    return v;
  }
  return "";
}

if (existsSync(PLUGINS)) rmSync(PLUGINS, { recursive: true, force: true });
mkdirSync(MANIFEST_DIR, { recursive: true });

const names = readdirSync(SKILLS)
  .filter((d) => existsSync(join(SKILLS, d, "SKILL.md")))
  .sort();

const plugins = [];
for (const name of names) {
  const wrapper = join(PLUGINS, name, "skills");
  mkdirSync(wrapper, { recursive: true });
  const target = join(wrapper, name);
  if (existsSync(target) || isLink(target)) rmSync(target, { force: true });
  symlinkSync(join("..", "..", "..", "skills", name), target);
  plugins.push({
    name,
    source: `./plugins/${name}`,
    description: readDescription(join(SKILLS, name, "SKILL.md")),
  });
}

function isLink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

const manifest = {
  name: "code-factory",
  description: "个人 Agent 技能工厂：一个仓库维护所有自用技能",
  owner: { name: "code-factory" },
  plugins,
};

writeFileSync(
  join(MANIFEST_DIR, "marketplace.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

console.log(`已生成 .claude-plugin/marketplace.json（${plugins.length} 个插件）`);
for (const p of plugins) console.log(`  · ${p.name}`);
console.log("\n验证: claude plugin validate .");
console.log("安装: claude plugin marketplace add <owner>/code-factory");
