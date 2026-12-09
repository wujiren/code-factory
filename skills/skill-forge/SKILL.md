---
name: skill-forge
description: 在 code-factory 仓库新增、改写或校验 Agent Skill。当用户说"把这个流程沉淀成技能""加一个 skill""每次都要重复这套操作""技能好像没被触发""改一下某个技能"时使用。
---

# skill-forge

本仓库是个人技能工厂：一个技能 = `skills/<name>/` 目录 + 一个 `SKILL.md`。
这个技能负责让"积累技能"这件事本身变便宜：判断值不值得做、生成骨架、校验、装上去。

## 何时使用

- 用户描述了一套反复出现的操作流程，想以后自动复用
- 用户要新增 / 改名 / 重写某个技能
- 某个技能装了但模型不激活它（description 触发词不足）
- 提交前需要校验仓库里的技能是否合规

## 何时不要用

- 只是这次要做一件事，不打算复用 → 直接做，别造技能
- 想沉淀的是"项目规则"（目录约定、红线）→ 写进该项目的 `AGENTS.md`，技能是跨项目的
- 想封装的是外部系统的连接（API 鉴权、MCP）→ 那是 connector/plugin，不是 skill

## 第一步：判断值不值得做成技能

三个问题都答"是"才做：

1. 这套流程**已经重复过 3 次以上**，或明确会反复发生？
2. 它有**固定步骤 / 固定命令 / 固定判断标准**，不是每次自由发挥？
3. 写成技能后，**不读正文的人也能照着执行**？

只要有一条是"否"，先别做。技能的维护成本是长期的，一次性任务写进对话就够了。

## 第二步：命名

- 小写字母、数字、连字符，`^[a-z0-9]+(-[a-z0-9]+)*$`，不超过 64 字符
- **必须与目录名完全一致**（`skills/skill-forge/` 里只能写 `name: skill-forge`）
- 用动词或"领域-动作"命名：`commit-convention`、`pdf-extract`、`skill-forge`
- 不要用 `helper`、`utils`、`tool` 这类无信息量的名字

## 第三步：写 description（决定技能会不会被激活）

格式固定为三段，用中文，控制在一句话内：

> **做什么** + **输入/输出** + **什么时候用（列出用户原话里的关键词）**

正例：

```yaml
description: 按 Conventional Commits 生成中文提交信息，type 限 feat/fix/docs/test/refactor/chore。当用户要求写 commit message、整理提交历史、拆分提交或检查提交信息格式时使用。
```

反例：

```yaml
description: 帮助处理提交信息。          # 没有触发词，模型匹配不到
description: 一个非常好的 git 工具。      # 只描述价值，不描述场景
```

自检：把 description 单独拿给一个不了解上下文的人看，他能不能判断"我什么时候该用它"。不能就重写。

## 第四步：生成骨架

```bash
./skills/skill-forge/scripts/new-skill.sh <name>
```

脚本会从 `templates/SKILL.md` 复制骨架、替换 name，并建好 `skills/<name>/` 目录。

## 第五步：写正文

- 结构按模板：何时使用 / 何时不要用 / 步骤 / 边界与坑 / 相关文件
- **正文控制在 500 行以内**，超出就把细节拆到 `references/`
- 步骤里写**可执行的命令和绝对路径**，不要写"适当处理"这种空话
- 需要跑代码的放 `scripts/`，用 `bash` / `node`，不引入额外依赖
- 只依赖 `name` + `description` 两个字段。`allowed-tools`、`hooks`、`context: fork` 各工具支持参差，用了就不再跨端通用

## 第六步：校验并安装

```bash
node scripts/validate.mjs     # 校验 frontmatter、命名、行数、README 索引
./install.sh                  # 软链到各 agent 全局目录
```

校验不通过不要提交。安装后让用户重开一次会话（多数 agent 只在启动时扫技能目录）。

## 第七步：登记

在 `README.md` 的技能表里加一行：名称、一句话说明、状态。`validate.mjs` 会对未登记的技能给出警告。

## 反模式

| 反模式 | 后果 |
| --- | --- |
| 把项目专属路径/密钥写进技能 | 换项目就废，还可能泄露 |
| 一个技能干五件事 | description 无法写准，永远不触发 |
| 正文写成教程长文 | 一次加载吃满上下文，挤掉真正的任务 |
| 复制粘贴别人的技能不改 description | 触发词是别人的使用习惯，你不会命中 |
| 技能里写"参考 XX 文档" | 模型不会去读，等于没写 |

## 相关文件

- `templates/SKILL.md`：骨架模板
- `references/spec.md`：Agent Skills 规范要点与跨工具差异
- `scripts/validate.mjs`：校验器
- `scripts/new-skill.sh`：骨架生成
