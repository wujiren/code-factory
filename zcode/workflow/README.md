# zcode/workflow — ZCode 工作流脚本

存放 ZCode CreateWorkflow 的工作流脚本（`.dwf.ts`）。

这里**不是技能（skill）**：

- 不遵守 `skills/` 的 Agent Skills frontmatter 规范；
- 不受 `scripts/validate.mjs` 校验，也不在 CI 三个 job（validate / manifest-sync / shell-check）的检查范围内；
- 脚本元数据写在文件头的 `/* zcode-workflow` YAML 块里，编译与类型检查由 ZCode 的 workflow 编译器在实跑前完成。

## 当前工作流

| workflow | 用途 | 状态 |
| --- | --- | --- |
| `issue-to-ready` | 把 GitHub issue 按仓库协作规范的状态机从任意合法状态推进到 `status:ready` | v0.8（模型表按当次清单生成，支持跨模型替代；18 组自测 399 断言；实跑记录见其 README「当前状态与版本记录」） |
| `ready-to-merged` | 把一个 `status:ready` 的 issue 从施工推进到「可合并」（S8–S15；合并由维护者执行） | v0.1（已编译，task 样本实跑一遍并回修，独立检查零 P0、P1 全部处置；feature / bug 样本未实跑；实跑记录见其 README「当前状态与版本记录」） |

每个工作流有各自的 README（用法、阶段、护栏、版本记录）和 selftest/（实跑前自测）。

## 记录放哪

过程记录分三类、各归各位，便于后期维护：

1. **脚本缺陷与改法**：记在本仓库 PR 的逐条回应表和提交信息里（每条发现一行：编号 / 等级 / 处置 / 理由）。
2. **长期有效的结论（设计取舍、编写契约与踩坑）、每轮实施记录、独立检查的分级发现、达标结论**：统一记在 wujiren/essay-common 的 discussion #18（总入口，含编写契约与踩坑、实施→独立检查→修订的循环协议），本 README 不再重复。
   - `ready-to-merged` 的对应记录在 essay-common #65（PR 阶段主贴）：运行复盘、独立检查汇编、设计子议题都开成它的子贴，索引在首帖「子讨论目录」。
3. **版本脉络**：各脚本 README 的版本记录表逐版写「改了什么 / 为什么 / 对应 PR / 对应检查评论」，与本目录的记录相对应。
