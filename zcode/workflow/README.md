# zcode/workflow — ZCode 工作流脚本

存放 ZCode CreateWorkflow 的工作流脚本（`.dwf.ts`）。

这里**不是技能（skill）**：

- 不遵守 `skills/` 的 Agent Skills frontmatter 规范；
- 不受 `scripts/validate.mjs` 校验，也不在 CI 三个 job（validate / manifest-sync / shell-check）的检查范围内；
- 脚本元数据写在文件头的 `/* zcode-workflow` YAML 块里，编译与类型检查由 ZCode 的 workflow 编译器在实跑前完成。

## 当前工作流

| workflow | 用途 | 状态 |
| --- | --- | --- |
| [`issue-to-ready`](./issue-to-ready/README.md) | 把 GitHub issue 按仓库协作规范的状态机从任意合法状态推进到 `status:ready` | v0.3（按第 1 轮独立检查第 2 次尝试修订；v0.2 已编译通过并实跑一次，v0.3 待编译实跑；实跑前自测见其 [selftest/](./issue-to-ready/selftest/README.md)） |
| [`ready-to-merged`](./ready-to-merged/README.md) | 把一个 `status:ready` 的 issue 从施工推进到「可合并」（S8–S15；合并由维护者执行） | v0.1（脚本与自测已入库；已经工作流编译器编译，三档模型副本各编译一次；task 样本实跑一遍，独立检查零 P0、P1 全部处置，按实跑与检查暴露的问题回修；feature / bug 样本与另外两档未实跑；实跑记录见其 README「当前状态与版本记录」，自测见其 [selftest/](./ready-to-merged/selftest/README.md)） |

## 记录放哪

过程记录分四类、各归各位，便于后期维护：

1. **脚本缺陷与改法**：记在本仓库 PR 的逐条回应表和提交信息里（每条发现一行：编号 / 等级 / 处置 / 理由）。
2. **长期有效的结论**（设计取舍、契约踩坑）：记在本 README 的「编写契约与踩坑（实测）」小节——下一版编写脚本前先读它，不要靠回忆重踩。
3. **每轮实施记录、独立检查的分级发现、达标结论**：记在 wujiren/essay-common 的 [discussion #18](https://github.com/wujiren/essay-common/discussions/18)（实施→独立检查→修订的循环协议见帖内第 2 条评论）。
   - 2026-12-10 起正本在 essay-common #18：由维护者将 essay-product #126 转移而来，评论 id 全部不变；essay-product 侧原条目已不存在（旧链接 404、不重定向），本仓引用已全部指向新位置。
   - `ready-to-merged` 的对应记录在 essay-common [#65](https://github.com/wujiren/essay-common/discussions/65)（PR 阶段主贴）：运行复盘、独立检查汇编、设计子议题都开成它的子贴，索引在首帖「子讨论目录」。
4. **版本脉络**：各脚本 README 的版本记录表逐版写「改了什么 / 为什么 / 对应 PR / 对应检查评论链接」，与本目录的记录互链。

## 编写契约与踩坑（实测）

以下均为本仓库 workflow 实测确认的事实，编写与修订脚本前逐条对照（契约全文以 ZCode bundled skill `dynamic-workflows` 的 SKILL.md §8 / §13 / §16 为准）：

1. **文件头元数据块**：以 `path` 提交的脚本文件，头部 `/* zcode-workflow` 块不认 `name` 和 `scope`（报 `invalid_metadata: Unrecognized keys`）。文件块里只留 `description`、`whenToUse`、`args`。
2. **修订带参数的脚本**：`AmendWorkflow` 不带参数——修订后新运行的 `args` 是空的。带参数的脚本重跑必须用 `CreateWorkflow` 的 `path` + `args`（每次要用户确认）。
3. **`world.run` 的第一个参数必须是编译期字面量**：每个命令一个包装器（如 `runGh` / `runGit` / `runRm`）；接收命令名参数的通用包装器（`world.run(cmd, argv)`）会让首编译被拒。
4. **`agent()` 的 `model` 只能是模型 id 字面量，或 `model("…")` 表产生的 ModelRef**；用普通字符串常量表间接引用不行。若同时维护「评论署名用的字符串表」和「agent() 用的引用表」，两张表的 id 必须同步。
5. **`gh issue view --json` 返回的 `state` 是大写**（`OPEN`），REST 接口才是小写。比较前先归一化（`toLowerCase`），否则入口校验直接拒绝合法 issue。
6. **GitHub GraphQL 连接会间歇性 `EOF`**：读取和幂等写入（标签迁移、正文写入）要按错误类别重试（幂等命令退避重试、非瞬时 4xx 不重试）；发评论非幂等，重试前先按评论正文末尾的隐藏内容指纹取回评论查重，防止重复发（issue-to-ready v0.2 的修法，见其 README「瞬时网络错误」护栏行）。
7. **workflow 工具的注册时机**：只有用户发送以 `/workflow` 开头的消息后才注册；子 agent 不能启动 workflow（CreateWorkflow 等），只能由主会话启动。
8. **排查成本和耗时看运行记录**（`GetWorkflowRun`）：里面有每个 subagent 的 token 数、步数和各阶段耗时，不用另加埋点。
9. **瞬时错误判定必须先看退出码、只看 stderr**：退出码 0 的 stdout 是合法业务数据，不是错误证据——读 issue 全文会含「Network」、提交号十六进制会含「429」，v0.2 对 stderr＋stdout 拼串做子串匹配又不看退出码，成功的命令被当成瞬时失败反复重试（每次白等 7 秒、多发请求、日志留下假失败证据）。数字型标记（429 / 5xx）还要加词边界，否则提交号、端口号的偶然子串照样命中（issue-to-ready v0.3 的修法，见其 README「瞬时网络错误」护栏行）。
10. **提示词协议不能让同一个字段既表示「缺失」又表示「备注」**：「不算缺失却写进 missing」这类自相矛盾的文字，两种读法都合规，模型会作出两种都合规的输出，程序按该字段路由就会走错分支——v0.2 实跑把要素齐备的 issue 误判成 `status:blocked`。互斥语义必须拆成不同字段（缺失 / 备注 / 总裁决），且「首行明文结论 ↔ 尾块字段」要做一致性校验（复用 gate 的 acceptGate 模式：不一致定向重问一次，仍不一致走降级链），对账一致后才允许路由，不得只凭单一信号。
11. **模型侧的确定性错误直接终止运行，脚本里的停点逻辑不会执行**（ready-to-merged 首次实跑，2026-12-14）：独立验收调用上 Start Plan 额度耗尽（`ProviderStop`，code 1005），运行立即停止，脚本里「停下来发一条情况说明」的代码没有机会跑，PR 上没有停止说明。断点信息必须在每一步完成时就已经落到脚本之外（ready-to-merged 的做法是每个阶段的结论都发成带 verdict 尾块的 PR 评论，续跑入口按最新尾块定起点），不能依赖停止前的收尾代码。同一实跑还确认：`AmendWorkflow` 改了模型表之后新运行的 `args` 是空的（见第 2 条），换账号续跑只能重新 `CreateWorkflow`。
