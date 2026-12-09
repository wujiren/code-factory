# code-factory

个人 Agent Skill 工厂：**一个仓库维护所有自用技能**，一条命令装到 Claude Code / Trae / Trae CN / ZCode / CodeBuddy / WorkBuddy。

格式遵循 [Agent Skills 开放规范](https://agentskills.io/specification)：一个技能 = `skills/<name>/` + 一个 `SKILL.md`，frontmatter 只有 `name` 和 `description` 两个必填字段。

## 快速开始

```bash
git clone <this-repo> ~/repos/code-factory
cd ~/repos/code-factory
./install.sh                 # 软链到所有已安装的 agent
./install.sh -a claude-code  # 只装一个
./install.sh --list          # 看支持哪些 agent 和目录
```

默认**软链**安装：改仓库里的 `SKILL.md` 立刻生效，不用重装。agent 不跟随符号链接时改用 `./install.sh --copy`。

装完重开一次会话（多数 agent 只在启动时扫描技能目录）。

## 目录结构

```
code-factory/
├── skills/
│   ├── skill-forge/            # 元技能：怎么在本仓库造技能
│   │   ├── SKILL.md
│   │   ├── references/spec.md
│   │   └── scripts/new-skill.sh
│   └── commit-convention/
│       └── SKILL.md
├── templates/SKILL.md          # 新技能骨架
├── scripts/
│   ├── validate.mjs            # 校验 frontmatter / 命名 / 行数
│   └── build-marketplace.mjs   # 生成 Claude Code 插件市场清单
├── zcode/workflow/             # ZCode 工作流脚本（.dwf.ts，非技能，不受技能规范约束）
├── install.sh
├── plugins/                    # 由 build-marketplace 生成，勿手改
└── .claude-plugin/marketplace.json
```

## 技能清单

| 技能 | 用途 |
| --- | --- |
| `skill-forge` | 新增 / 改写 / 校验技能：判断值不值得做、写 description 触发词、生成骨架 |
| `commit-convention` | Conventional Commits + 中文描述，含 type 取值、示例、反例、拆分原则 |
| `task-ready-scan` | 扫 open 的 task：判哪些真能开工、核阻塞项是否完工、查标签是否挂错（只读，不改标签） |
| `issue-plan` | 为 issue 编制方案并在评审后修订（S3 / S5）：问清验收口径、逐条核实事实、定边界、写【方案编制】评论、发布前自审 |
| `issue-plan-review` | issue 方案分级评审（P0/P1/P2 + 裁决 + 逐条回应表）、复审与客观终止、S6 gate 流程检查 |

新增技能后记得在这张表里加一行（`validate.mjs` 会对漏登记给警告）。

## 新增一个技能

```bash
./skills/skill-forge/scripts/new-skill.sh my-skill   # 1. 生成骨架
$EDITOR skills/my-skill/SKILL.md                     # 2. 改 description + 写正文
node scripts/validate.mjs                            # 3. 校验
./install.sh                                         # 4. 装上去
```

想省事可以直接对 agent 说"用 skill-forge 帮我加一个 XXX 技能"，它会按仓库约定走完流程。

## 安装矩阵

| Agent | 全局目录 | 命令 |
| --- | --- | --- |
| Claude Code | `~/.claude/skills/` | `./install.sh -a claude-code` |
| Trae | `~/.trae/skills/` | `./install.sh -a trae` |
| Trae CN | `~/.trae-cn/skills/` | `./install.sh -a trae-cn` |
| ZCode | `~/.zcode/skills/` | `./install.sh -a zcode` |
| CodeBuddy | `~/.codebuddy/skills/` | `./install.sh -a codebuddy` |
| WorkBuddy | `~/.workbuddy-ai/skills/` | `./install.sh -a workbuddy` |
| 通用目标 | `~/.config/agents/skills/` | `./install.sh -a universal` |

### 另一种装法（仅 Claude Code）

仓库自带 `.claude-plugin/marketplace.json`，可以在 `/plugin` 面板里图形化逐个勾选：

```bash
claude plugin marketplace add <owner>/code-factory
claude plugin install skill-forge@code-factory
```

> **两种方式不要叠加。** 插件装过的技能已经在 `~/.claude/skills/` 里注册，再用 `install.sh` 软链一份会出现重复条目。改完技能后记得跑 `node scripts/build-marketplace.mjs` 重新生成清单。

### 远程安装（npx skills）

`npx skills` 支持 79 个 agent，本项目也在覆盖范围内：

```bash
npx skills add <owner>/code-factory -g -a claude-code -a trae -a trae-cn -a zcode
npx skills update
```

它不认 WorkBuddy 目录，WorkBuddy 用 `./install.sh -a workbuddy` 单独补。

## 跨工具规则

- **只依赖 `name` + `description` + 正文**。`allowed-tools` 支持参差，`context: fork` 只有 Claude Code，`hooks` 只有部分工具 —— 想四端通吃就别硬依赖。
- **`name` 必须等于目录名**，只能 `a-z0-9-`，不超过 64 字符。不一致时有的工具静默跳过。
- **`SKILL.md` 控制在 500 行内**，细节拆到 `references/`。技能是渐进加载的，正文一次全进上下文。
- **别写本机绝对路径**，换机器就废（`validate.mjs` 会警告）。
- **密钥、token 不进仓库**。技能里只写"从哪读凭据"，不写凭据本身。

## 维护

```bash
node scripts/validate.mjs           # 校验全部技能
./install.sh --uninstall            # 只移除指向本仓库的软链，别人的技能不动
node scripts/build-marketplace.mjs  # 改完技能后重建插件清单
git add -A && git commit -m "feat: 新增 xxx 技能——..."
```

提交信息用本仓库的 `commit-convention` 技能规范。
