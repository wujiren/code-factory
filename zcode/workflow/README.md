# zcode/workflow — ZCode 工作流脚本

存放 ZCode CreateWorkflow 的工作流脚本（`.dwf.ts`）。

这里**不是技能（skill）**：

- 不遵守 `skills/` 的 Agent Skills frontmatter 规范；
- 不受 `scripts/validate.mjs` 校验，也不在 CI 三个 job（validate / manifest-sync / shell-check）的检查范围内；
- 脚本元数据写在文件头的 `/* zcode-workflow` YAML 块里，编译与类型检查由 ZCode 的 workflow 编译器在实跑前完成。

## 当前工作流

| workflow | 用途 | 状态 |
| --- | --- | --- |
| [`issue-to-ready`](./issue-to-ready/README.md) | 把 GitHub issue 按仓库协作规范的状态机从任意合法状态推进到 `status:ready` | v0.1 首版，尚未经 workflow 编译器与实跑验证 |
