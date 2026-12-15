# code-factory

> ⚠️ **本仓库已并入 [wujiren/essay-common](https://github.com/wujiren/essay-common)**（2026-12-15 整仓合仓，保历史合并：方案见 [essay-common 讨论 #35](https://github.com/wujiren/essay-common/discussions/35)，跟踪 [issue #127](https://github.com/wujiren/essay-common/issues/127)）。技能与工作流在新仓 `skills/` `zcode/` 继续维护；安装入口改指新仓（`claude plugin marketplace add wujiren/essay-common`，marketplace 名仍为 `code-factory`，`claude plugin install <skill>@code-factory` 不变）；全部 open issue 已跨仓转移（essay-common #131–#138）。本仓即将归档（只读不删除）——历史提交、PR 与 issue 引用归档后仍可读。

公共 Agent Skill 与 ZCode Workflow 仓库：一个地方维护可复用的技能和自动化工作流，供各 agent 与工作流共用。

- **Skill**：遵循 Agent Skills 开放规范，一个技能 = `skills/<name>/` + `SKILL.md`。
- **Workflow**：ZCode 的 `.dwf.ts` 脚本，与技能分开存放，不受技能规范约束。

## 目录结构

```
code-factory/
├── skills/                     # 公共技能，每个子目录一个 SKILL.md
│   ├── skill-forge/            # 新增 / 改写 / 校验技能
│   ├── commit-convention/      # Conventional Commits + 中文描述规范
│   ├── task-ready-scan/        # 扫描 open task，判断能否开工、核对阻塞项
│   ├── issue-plan/             # issue 方案编制与修订（S3 / S5）
│   └── issue-plan-review/      # 方案分级评审、复审与 S6 gate 检查
├── zcode/workflow/             # ZCode 工作流脚本（.dwf.ts）
│   ├── issue-to-ready/         # 把 issue 按状态机推进到 status:ready
│   └── ready-to-merged/        # issue ready 之后的施工到合并阶段
├── templates/SKILL.md          # 新技能骨架
├── scripts/                    # 校验与插件清单生成脚本
├── install.sh                  # 把技能软链到已安装的各 agent
└── plugins/                    # 由脚本生成的插件清单，勿手改
```
