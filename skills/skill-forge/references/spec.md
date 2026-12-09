# Agent Skills 规范要点（跨工具）

来源：<https://agentskills.io/specification>，2026-12 核对。

## 目录

```
<skill-name>/
├── SKILL.md          # 必需
├── scripts/          # 可选，可执行代码
├── references/       # 可选，按需读取的文档
└── assets/           # 可选，模板 / 图片 / 数据
```

## frontmatter

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `name` | 是 | ≤64 字符，`a-z0-9-`，不能首尾连字符、不能连续连字符，**必须等于父目录名** |
| `description` | 是 | ≤1024 字符，非空，写清"做什么 + 何时用" |
| `license` | 否 | 许可证名或指向 LICENSE 文件 |
| `compatibility` | 否 | ≤500 字符，环境要求（依赖的二进制、网络） |
| `metadata` | 否 | 字符串键值对，可放 author / version |
| `allowed-tools` | 否 | 空格分隔的预授权工具，实验性 |

## 渐进加载

1. 启动时只加载 `name` + `description`（约 100 token）
2. 技能被激活时加载整个 `SKILL.md`（建议 <5000 token，正文 <500 行）
3. `scripts/` `references/` `assets/` 只在被引用时读取

这条决定了写法：**正文放"必须每次都看"的步骤，长细节一律外置到 references/**。

## 跨工具差异（重要）

| 能力 | 支持情况 |
| --- | --- |
| 基础技能（name + description + 正文） | 全平台支持，可放心用 |
| `allowed-tools` | 多数支持，Kiro CLI / Zencoder 不支持 |
| `context: fork` | 仅 Claude Code |
| `hooks` | 仅 Claude Code / Cline / Kiro CLI |

结论：想四端通吃，就只依赖基础技能能力，其余写进 `compatibility` 说明，不做硬依赖。

## 各工具全局目录

| 工具 | 全局目录 |
| --- | --- |
| Claude Code | `~/.claude/skills/` |
| Trae | `~/.trae/skills/` |
| Trae CN | `~/.trae-cn/skills/` |
| ZCode | `~/.zcode/skills/` |
| CodeBuddy | `~/.codebuddy/skills/` |
| WorkBuddy | `~/.workbuddy-ai/skills/` |
| 通用（Amp / Replit / OpenCode 等） | `~/.config/agents/skills/` |

项目级安装统一在仓库内 `.xxx/skills/`，不要写死绝对路径。
