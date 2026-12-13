/* zcode-workflow
description: 把 GitHub issue 按仓库协作规范的状态机从任意合法状态推进到 status:ready——意图整理与独立核对（S0）、正文补全与要素核对（S1）、bug 复现实跑（S2）、方案编制（S3）、分级评审与修订循环（S4⇄S5）、gate 流程检查（S6），全程留痕于 issue 评论与标签；判断节点只产「丰富正文＋机器尾块」，状态迁移全部由程序执行。维护者【拍板记录】带出的越界内容按协作规范 §7 档二转出（每运行 ≤2 个，程序校验出处与原话）；workflow 仍绝不发【拍板记录】。适用于共用该状态机的仓库（essay-product / essay-bulk / essay_to_video）。
whenToUse: 当用户要求「把某个 issue 推进到 ready」「跑 issue-to-ready」「按状态机自动推进 issue」并给出仓库与 issue 编号时使用；只做 issue 阶段（S0–S7），不施工、不开 PR、不改代码、绝不发【拍板记录】。
args:
  repo:
    type: string
    required: true
    description: 目标仓库，形如 owner/name（例如 wujiren/essay-product）。
  issue:
    type: number
    required: true
    description: 目标 issue 编号。
  checkout:
    type: string
    required: false
    description: 本机该仓库的检出路径（可选）。提供后 S2 复现与 S3/S4/S6 读代码使用它（全程只读，阶段前后做 git status 守卫）；未提供则用一次性浅克隆或 gh api 读远端。
  allowDataRoots:
    type: json
    required: false
    description: 字符串数组（绝对路径）。S2 复现默认拒绝连用检出之外的数据根（.env 数据键经解析与 realpath 落在检出之外的都算——含相对路径、经符号链接指到检出外的与当前不存在的路径；未授权时一律覆盖到程序创建的临时沙箱才能起服：沙箱里只能放拷贝，禁硬链接/符号链接充当可写库，总体积上限 1 GiB，数据搬不进沙箱就如实报 reproduced=false）；把某个数据根列入本参数，即视为本次运行显式授权复现服务连用它（如实落点）；.env 读不了（权限等）时拒绝起服复现。程序在复现返回后与运行终态各做一次有界改动核查并在报告/结论里公布改动清单。默认 []。
  planModel:
    type: string
    required: false
    description: 方案编制（S3）与方案修订（S5）用的模型。mimo 等于 mimo-v2.6-pro$enabled，是默认；glm 等于 GLM-5.4$max（走哪个账号见 glm54Account）。只认这两个值且区分大小写，其余值入口即停、不写 issue；不传或传空串按 mimo。当次模型清单里没有 MiMo 时，入口自动改走 GLM-5.4$max 并在日志写明（不再二次替代，GLM-5.4$max 也没有就入口即停）。
  glm54Account:
    type: string
    required: false
    description: GLM-5.4 走哪个账号。作用于要素核对、方案评审、bug/feature 的正文编制，以及 planModel 为 glm 时的方案编制与修订。start 等于 Start Plan；coding 等于 Individual Coding Plan。只认这两个值且区分大小写，其余值入口即停、不写 issue；不传或传空串按当次模型清单自动选（Start Plan 优先，其次 Individual Coding Plan）。显式指定的组合不在清单里，照样入口即停。作人工后备：停跑后换账号重启用。
  flashAccount:
    type: string
    required: false
    description: GLM-5.3-Flash 各行走哪个账号。作用于 S0 意图整理与核对、task/chore/docs 的正文编制、S2 复现、S6 gate 与 verdict 降级提取。start 等于 Start Plan；coding 等于 Individual Coding Plan。只认这两个值且区分大小写，其余值入口即停、不写 issue；不传或传空串按当次模型清单自动选（Start Plan 优先，其次 Individual Coding Plan）。显式指定的组合不在清单里，照样入口即停。作人工后备：停跑后换账号重启用。
  flashModel:
    type: string
    required: false
    description: GLM-5.3-Flash 各行用什么模型。flash 等于 GLM-5.3-Flash 且显式钉住（清单缺 Flash 即停，不替代）；mimo 等于强制全部 Flash 行（含 verdict 降级提取）走 mimo-v2.6-pro$enabled。只认这两个值且区分大小写，其余值入口即停、不写 issue；不传或传空串＝自动：当次模型清单有 GLM-5.3-Flash 就用它，缺 Flash 时 Flash 全行自动改走 mimo-v2.6-pro$enabled 并在日志写明（Flash 与 MiMo 双缺入口即停；替代后不再二次替代）。
*/

// ============================================================================
// issue-to-ready v0.8 —— 把一个 GitHub issue 按状态机推进到 status:ready
// 设计源：wujiren/essay-common discussion #18（方案与详细配置，10 节）
//
// v0.8 增量（跨模型替代 Flash→MiMo，essay-common 讨论 49「D14」拍板评论 20359628 /
// code-factory#17）：
// - 新增启动参数 flashModel（flash／mimo；不传＝自动）：清单缺 GLM-5.3-Flash 时 Flash 全行
//   （含 verdict 降级提取）自动改走 mimo-v2.6-pro$enabled 并留痕；flashModel=mimo 强制走
//   MiMo（应急与对照实测）；flashModel=flash 显式钉住不换，缺 Flash 即停；Flash 与 MiMo
//   双缺入口即停。替代后不再二次替代。与 v0.7 的「清单无 MiMo → S3/S5 走 GLM-5.4$max」
//   同构（替代矩阵：Flash 全部换 MiMo；GLM-5.4 无替代，裁决位停跑等人不降档）。
// - 档位映射：Flash$high 与 Flash$low 都映射 MiMo$enabled（MiMo 无 low 档，verdict 提取
//   升档、成本与时延上升，署名与日志如实标注）。
// - 显式账号参数落空（显式 flashAccount 的组合不在清单里）仍入口即停，不做替代——显式
//   指定是人工后备，落空要人看一眼。
//
// v0.7 增量（模型表按当次清单生成，essay-common 讨论 49「D14」/ code-factory#13）：
// - 模型字面量不再写死：gen-models.mjs 按当次 ListModels 清单生成脚本副本的模型表区块
//   （只写清单里存在的「账号 × 模型」组合——写全候选反而启动即拒）；启动固定三步：ListModels
//   取清单 → 生成器产出副本 → 以 path 启动副本。
// - 选账号（入口纯函数 selectModels）：每个用到的「模型 × 档位」按 Start Plan → Individual
//   Coding Plan 取清单里第一个有的；MiMo 角色只认 MiMo Token Plan，其余提供方（含 Idle
//   plan / Highspeed card）不是替代账号、永不自动选上。清单缺口入口即停、写明缺什么、不写
//   issue（v0.8 起 Flash 缺口默认自动改走 MiMo、不再一律停——见 v0.8 段；GLM 缺口或钉住才停）；
//   清单无 MiMo 时 S3/S5 自动改走 GLM-5.4$max 并留痕（不再二次替代）。
// - 三个启动参数：planModel（默认 mimo）、glm54Account、flashAccount（GLM-5.3-Flash 各行）。
//   账号不传＝按当次清单自动选（Start Plan 优先），显式指定作人工后备，指定的组合不在清单里
//   照样入口即停。（v0.8 起另有 flashModel，见上。）
//
// v0.6 增量（模型分配，essay-common 讨论 44「D12」；默认值由维护者 2026-12-12 定）：
// - S3 方案编制与 S5 方案修订默认改用 MiMo（mimo-v2.6-pro$enabled）。评审位的错没有下游
//   兜底，所以未经验证的模型放在「错了有人接」的编制位；评审位本身不动。参数 planModel
//   可切回 glm（GLM-5.4$max）。
// - GLM-5.4 的各处（要素核对、方案评审、bug/feature 的正文编制，以及 planModel 为 glm 时的
//   方案编制与修订）在 v0.6 默认固定走 Start Plan 账号、参数 glm54Account 可切回 coding
//   （Individual Coding Plan）；GLM-5.3-Flash 各环节 v0.6 固定 Individual Coding Plan——
//   v0.7 起两者都按当次清单自动选（Start Plan 优先），glm54Account / flashAccount 变显式后备。
// - 参数都只认约定的取值（区分大小写），其余值入口即停——不静默回落，回落会让运行记录
//   标错模型。模型引用与评论署名由同一处选出，署名不可能与实际模型对不上。
// - 正文编制不换模型：要素核对只查齐备性，转办 task 更是没有方案评审（讨论 44 评审意见 P1-1）。
//
// v0.6（按第 1 轮独立检查第 5 次尝试修订，essay-common #18#discussioncomment-20298136；
// 另落 essay-common#26 的两条缺口，规则出处 #18#discussioncomment-20294033）：
// - P1-1 拍板闭合升级为「时序守卫（程序面）＋评审对照义务（ask 面）＋decisionsChecked 自洽
//   校验」三道。原检查只查「issue 上存在【拍板记录】首行评论」就放行——#120 反事实链路里
//   写着「900 过泛跳过」的方案（与维护者拍板直接冲突）会一路走到 ready。v0.6：
//   ① 时序守卫——issue 上最新的【拍板记录】晚于最新一条【方案审核】（或评审还不存在）时，
//   说明拍板之后还没有人对照它核过方案，不放行回 S4（S4 0/0 放行点与 gate pass 放行点都查；
//   独立检查原文写「拍板晚于方案则回 S4」，改按「晚于最近一次评审」——「纯选项式拍板、方案
//   不用改」的情形若按「晚于方案」判会卡死在回 S4 的循环里）；gate pass 面命中时按协作规范
//   §8「补环节」的程序化形态打回 proposal-review，发【情况说明】留痕。
//   ② 评审义务——reviewAsk 加拍板对照项：对照 issue 上全部【拍板记录】逐条核方案一致性，
//   与拍板记录冲突按协作规范 §5 属方案侧 P0；正文单独一行「拍板对照：<一致|冲突（列条目）|
//   无【拍板记录】>」，尾块加 decisionsChecked（bool）；程序校验明文行与尾块与拍板记录事实
//   的自洽（无拍板记录↔「无【拍板记录】」+true、一致↔true、冲突↔false 且冲突必须进 P0
//   计数），不一致定向重问一次，仍不过正文留痕发布（不带尾块）并停止。
//   ③ 直达 S6 的条件：0/0 且时序守卫通过且 decisionsChecked=true（#26 的「纯选项式拍板、
//   方案与拍板一致才直达」）。原有的「方案有挡施工条目且无【拍板记录】→ blocked」不变。
//   ④ 拍板相关 blocked 的解除说明统一改「改回 status:proposal-review 重跑」——拍板后先让
//   评审员对着拍板记录核一遍（原 #120 的说明写「改回 status:gate」，靠 gate 检查员语义兜底）。
// - P1-2 S2 复现失败退回 S1 后 S2 从队列丢失：queue.unshift("S1") 改 unshift("S1", "S2")——
//   补全信息后重跑复现，走 clarifying → reproducing 合法边（原缺陷：S1 完成后直迁 proposal，
//   clarifying → proposal 不是 §4.1 合法边，且复现步骤未经验证就编方案）；s2Fails 累计与
//   3 败护栏不变；差异说明补「补全后将重跑复现」。其余「退回上游」的 unshift 已逐条核对
//   （见 PR 说明的入口队列与 unshift 关系表）。
// - essay-common#26 缺口 2（维护者拍板带出越界内容的转出）：方案编制与修订尾块加 spillover
//   数组（{title, type, decisionCommentId, quote, body}），只允许声明「维护者【拍板记录】里
//   带出来的越界内容」——程序校验评论 id 存在、该评论首行是【拍板记录】、quote 逐字在评论里
//   （includesNorm）、正文含拍板原话与回链/出处链接/边界节、§11 占位符在案；任何一项不满足
//   定向重问一次，仍不过停止并指明原因（不开 issue）。新增 createSpilloverIssue（gh issue
//   create，命令名字面量），标签 type:<bug|feature> + status:new + source:agent（先 gh label
//   list 确认目标仓有这些标签，缺的不带并在说明里写明）；护栏：每运行上限 2 个（常量），
//   同主题已有 open issue 不开新、降级为【情况说明】指向它（gh issue list --search 标题去重），
//   开 issue 失败 stopWithNotice 不静默；开出后原 issue 发【情况说明】登记去向，方案/修订稿
//   「范围外事项及去处」节的 {{spill:N}} 占位符由程序回填新 issue 链接。v0.6 只做协作规范 §7
//   档二（正式 issue 走完整流程），不做档一转办 task。workflow 仍然不写【拍板记录】。
// - P2-1 从 status:proposal-revising 续跑多跑一轮评审：buildQueue 该分支 [S5,S4,S6] 与 S5
//   末尾 unshift("S4") 叠加成双 S4（#130 续跑白跑一轮评审约 840 万 token）——入口队列改
//   [S5,S6]，S5 的 unshift 不动（运行内 S4→S5 路径正确）。
// - P2-2 非拆分场景的重编不注入既有方案：splitRerunRef 只认拆分型通报，其余中断重跑按
//   「首次编制」从零重写、旧方案评论成孤儿——放宽为 issue 上存在【方案编制】方案评论即注入
//   （函数更名 planRerunRef），非拆分注入「在旧方案与拍板记录基础上编制、写明重编原因」。
// - P2-3 迁移失败的停止说明补人工补救命令模板（按读回标签的三种形态：并存→逐个 DELETE 多余、
//   零标签→POST 目标、读不回→先 GET 核对）；transition/blocked/ready 等 report 事件补带
//   读回标签（labels/labelsRead），复盘不再靠时间线考古。
// - P2-4 评审「每条事实断言自己复现」无上限：改分级——P0/P1 候选意见涉及的事实断言必须
//   自己复现，其余与上轮已核且本轮未碰的面抽查至多 5 处（对齐 S1 核对的「至多 5 处」先例；
//   独立性取舍见 PR 说明）；数值写进两个评审 SYSTEM 与 reviewAsk。
// - 成本：S5 修订换全新 agent（常量 REVISE_FRESH_AGENT，默认开启），材料由程序注入——基线
//   方案评论链接 + 整篇评审正文 + 拍板记录链接，不再沿用 S3 的持久上下文；原设计「S3 与 S5
//   同人」是为了「记得当初取舍」，改为外包给 issue 留痕，下一轮拿实跑数据对比。
//
// v0.5（按第 1 轮独立检查第 4 次尝试修订，essay-common #18#discussioncomment-20292908）：
// - P0-1 复现红线不覆盖服务进程写库（已实际发生：复现员起 dev 服务经检出 .env 的数据键
//   写动部署库 412 行）。默认拒绝、显式授权：S2 前程序只读解析检出 .env，把值为「检出之
//   外已存在目录」的键列为外部数据根；新参数 allowDataRoots（默认空）列出的数据根才允许
//   复现服务连用（启动确认窗口可见）。未授权 → 程序创建临时沙箱、ask 要求全部数据键覆盖
//   到沙箱再起服，且必须给阳性对照（证明沙箱里有复现所需数据——#120 的现象是「返回空」，
//   空沙箱同样返回空，不得当复现成功），给不出就如实 reproduced=false。授权 → 如实落点。
//   两种模式的报告都必须带「数据根落点表」（每键：原值→实际生效值），程序解析校验：缺表、
//   或连到未授权数据根的结论不被接受（定向重问一次，仍不过停止并指明原因——不能只靠提示
//   词）。程序在 S2 前后对全部外部数据根做有界改动核查（时间戳文件 + find -newer，带超时），
//   改动清单写进复现评论；未授权数据根出现改动按数据安全事件停止并发醒目情况说明。
//
// v0.5 复核补丁（调度方复核 PR #8 发现 4 处缺口，评论 7591042015）：
// - 缺口 1 沙箱从不清理：S2 主体包进 try/finally 单点收尾——每条退出路径（正常结束、
//   stopWithNotice、securityStop、复现后继续往下走）都先经 finally 清理复现沙箱与一次性
//   克隆再返回。删除经 safeSandboxRmArg 校验：只删系统临时目录之下、带 i2r-sandbox- 前缀
//   的一级路径；rm -rf 不带尾斜杠——路径本身是符号链接时只删链接不进目标，沙箱内指向
//   别处的链接也不跟随；删除失败只记日志，不影响主流程。
// - 缺口 2 沙箱无体积上限、不禁链接充当可写库：ask 与 REPRO_SYSTEM 数据安全红线写明
//   沙箱里只能放拷贝（禁 cp -al/ln 硬链接、禁指向真实数据根的符号链接充当库或数据目录
//   ——写会穿透到真实文件）、总体积上限 SANDBOX_MAX_BYTES（1 GiB）；复现所需数据超过
//   上限或搬不进沙箱就如实报 reproduced=false 并写明缺什么数据，不得用链接绕过。
// - 缺口 3 .env 解析漏判不出声、不看符号链接：parseEnvEntries 支持 export 前缀与行内
//   注释；值含路径分隔符即按「绝对或相对检出目录」解析并求 realpath——落在检出 realpath
//   之外的一律算外部数据根（不管当前是否存在；经检出内符号链接指到检出外的也算），
//   不存在的根也进落点表与改动核查（find 失败按「未能核查」写）；落点表仍按 env 键名
//   对账、「原值」写 .env 原值；runNodeReadTextFile 用 JSON 区分文件不存在（浅克隆正常，
//   照旧不设防）与其他读错（读不了就拒绝起服复现，发情况说明停止并写明原因）。
// - 缺口 4 改动核查只做一次：运行的终态补一次核查（stopWithNotice / enterBlocked /
//   到达 ready 的返回点）——复现员忘停服务时的后续写入也查得到；发现未授权根有改动在
//   最终情况说明/结论里醒目列出文件清单（程序不回滚），授权根的改动如实附上；核查超时/
//   失败沿用「未能核查」口径，不算致命。
// - P1-1 gate ✅ 引用校验与 gateAsk 口径不一致（复合引用必然校验失败，#120 两败停机 6→16）：
//   ask 收紧为「括号里放且只放一个引用——正文章节名原文或一条评论完整链接」；checkGateRefs
//   放宽为拆段匹配（按「；」拆段，段内「……」章节名或评论数字 id 都可命中）；重问写明匹配
//   规则并要求不要回显格式说明；✅ 只允许出现在「清单：」节的行里（清单外用文字表述，
//   程序校验 ticksOutsideChecklist——本次留底第一次回答被点名的 6 行里就有 1 行清单外 ✅）。
// - P1-2 gate 校验失败丢弃检查员正文、停止说明不指明原因：acceptGate 失败改返回
//   {kind:"unvalidated", body, json, reasons}，调用点先把正文以「程序校验未过，结论仅供
//   参考」为题发布（不带尾块——未过校验的 verdict 不得在后续运行被当成有效裁决解析），
//   再停止；停止说明写明实际没过的哪道校验；「pass 的 ✅ 引用」措辞去掉「pass 的」。
// - P1-3 「挡施工的拍板」没有程序化放行条件：planAsk/reviseAsk 尾块加 pendingDecision
//   （§14 是否有自标「必须先拍板/挡施工/硬前置」的条目）；S4→S6 与 gate pass 前程序检查
//   「pendingDecision≠false 且 issue 无【拍板记录】首行评论」→ enterBlocked 等拍板（协作
//   规范 §15「【拍板记录】后推进到 S6/S7」、§4.1 S11 等拍板）。续跑回填：最新【方案编制】
//   方案评论有尾块字段用字段，没有就从 §14 文本程序判定（planPendingDecisionFromComment），
//   判定不了保守按「有待拍板」处理，不得默认「无待拍板」放行。gateAsk 清单补第 4 查项。
// - P2-1 缺拍板无直达 blocked：GATE_TARGETS 加 blocked，gate 裁决「补环节」指向等拍板类
//   缺项时 backTo 目标写 blocked，命中即 enterBlocked，不再空转一轮 S4+S6（明文三选一措辞
//   不变，§8 口径）。
// - P2-2 评审评论首行重复【方案审核】标签行：reviewAsk 输出格式明确「正文第一行直接写裁决
//   行，不要再写标签行」（ask 层解决；程序不在评审发布点剥行——评审第二行带裁决摘要）。
// - P2-3 方案版本号与评审轮次跨运行不续号：入口扫评论取既有最大号初始化 planVersion /
//   reviewRound（maxPatternNumber）；全新评审员阈值随续号口径。
// - P2-4 「只能回问提报人/维护者」的缺口不进 missing：checklistAsk 加边界——答案只在提报
//   人/维护者手里、正文评论都读不出的缺口直接以「必要要素：」前缀进 unfixableNotes。
// - P2-5 入口不查检出落后远端 main：分支 main 且 HEAD≠远端 main 且远端 main 包含 HEAD
//   （branch -r --contains 已在手）→ entryProblem。
// - P2-6 续跑首轮评审按初审口径写：entryStatus∈{proposal-review, proposal-revising} 时
//   round 1 也走复审分支（reviewAsk 加 resumed 参数，注入续号语境、沿用意见编号）。
// - P2-7 checklistAsk 裁决行模板措辞与 S1 实际动作不一致：改「不成立——可补的打回修订，
//   补不了的置 blocked 等提报人/维护者补料」（与路由一致，对齐 v0.4 给 S0 改措辞的理由）。
// - P2-8 S4 评审每次全量扫 issue 评论找最新方案：S3/S5 发布点改 postCommentCapture 存
//   latestPlanUrl，reviewAsk 注入「评审对象：〈评论链接〉」（取不到再自行扫描）。
//
// v0.5 调度方热修（2026-12-11，标签迁移非原子事故——essay-product #148/#130 一度没有
// 任何 status 标签，调度方已用 REST 手动修复）：
// - 事故根因：gh issue edit 的 --add-label/--remove-label 在 gh 2.106 服务端是两个并发的
//   GraphQL mutation（pkg/cmd/pr/shared/editable.go / editable_http.go 的 UpdateIssue，
//   源码注释「Labels are updated through discrete mutations…」），当晚加标签侧撞 GitHub
//   服务端错误（「GraphQL: Something went wrong while executing…」）、摘标签侧已成功。
// - 迁移改「先加、确认、再摘、终检」全走 REST（POST labels 幂等 → 读回确认新标签在 →
//   DELETE labels/<URL 编码旧名>〔404 按已摘掉〕→ 读回终检恰好一个 status:* 且为目标），
//   失败不回滚、返回结构化结果（失败步 / stderr 尾部 / 读回标签）——最坏也是新旧标签并存。
// - TRANSIENT_MARKERS 补「something went wrong」（GitHub 通用服务端错误措辞，今晚的报错
//   进入重试而非直接停）；4xx 参数错误（422 / 404 / 标签不存在）不放宽。
// - 迁移失败的停止说明统一走 stopOnMoveFailure：失败步、stderr 尾部、读回的真实标签；
//   「当前停在」只取读回结果，读不回就写「读不到真实标签」。enterBlocked 与 S3 拆分通报
//   改先迁移后发说明、按读回结果措辞。
// - 入口：issue 上同时存在 ≥2 个 status:* 标签（迁移中断的中间态）整批列出并停；
//   ready 短路只在恰好一个 status 标签且为 ready 时生效。
//
// v0.4（按第 1 轮独立检查第 3 次尝试修订，essay-common #18#discussioncomment-20280720）：
// - P1-1 S1 三字段协议的互斥整体落进程序：elementsComplete=true 而 unfixableNotes 含
//   「必要要素：」前缀的自相矛盾尾块（v0.3 的对账只看首行↔complete↔missing，该形态会被
//   当通过放行）由 checklistConsistent 判不一致，走定向重问（文案写明两种改法：确属补不了
//   的必要要素 → elementsComplete 改 false、首行相应改写；不属于必要要素 → 去掉前缀），
//   仍不一致走停止路径。
// - P2-1 S0 核对判不一致 → 打回重整一次（同一整理员带核对评论正文重整，标题 S0·重整，
//   程序写明取代上一条摘要评论含其 id），再由全新核对员复核（S0·复核）；复核仍不一致 →
//   指针进 S1＋复核评论末尾程序备注。裁决行模板措辞改为与程序路由一致（不再写「P0 挡
//   下游」这类程序并不执行的断言）。
// - P2-2 拆分路径拆两条评论：方案全文挂【方案编制】（含 verdict 尾块留痕），另发简短
//   【情况说明】通报 blocked（口径对齐 enterBlocked；重跑说明如实——S3 会重新编制）；
//   重跑时若 issue 上已有拆分通报与对应方案评论，planAsk 注入方案评论指针与拍板记录
//   优先级，不再写「首次编制」；方案正文首行的重复标签行由程序剥掉（一条评论一个标签）。
// - P2-3 S5 方案修订评论标签改【方案编制】（原【执行处置】与 §6 语义不符）；
//   reviewAsk 的双匹配保留一个版本期。
// - P2-4 发布前剥掉正文末尾 subagent 自写的 AI-Agent 署名行（可连续多行，连同紧邻其上的
//   --- 分隔线；正文中间提到 AI-Agent 的行不碰），程序追加的权威 footer 保持唯一。
// - P2-5 行数标尺不再评价：删「偏离标尺」判断与评论备注（softRange 一并删），行数只进
//   运行日志——超出部分主要是把折叠块证据照录进结构化节，标尺对证据型 bug / task 无区分力。
// - P2-6 文档同步：README「本版状态」改按版本滚动；selftest 期望以 failed === 0 为准。
// - N7① 续跑回填的 S0 gaps 加口径提示（早先轮次的结论，按现行口径自行判断是否仍属缺口）。
// - 不修、记入 PR「未做与后续」：N4（task 类 14 节模板可选化，等维护者定）；N5（S1 核对
//   的 token 构成未查）；评论发布单 argv（调度方实测 gh api -F body=@file 可直接从文件读参，
//   v0.3「world.run 没有标准输入」的不修理由不完整，但换发布命令会牵动瞬时错误的分类，
//   本轮不动）；N6（外部停止留下「标签已迁、动作没做」的中间态，非脚本缺陷）。
//
// v0.3（按第 1 轮独立检查第 2 次尝试修订，essay-common #18#discussioncomment-20278758）：
// - P0-1 S1 要素核对协议改三字段互斥（elementsComplete / missing / unfixableNotes），
//   首行裁决与尾块做一致性校验（复用 gate acceptGate 模式：不一致定向重问一次，仍不一致
//   停），程序三支路由：齐备→通过（notes 留痕不拦）、有可补缺失→打回循环、真缺→blocked。
//   修掉 v0.2 P2-5 引入的误判：要素齐备、missing 全为待补备注的 issue 被置为 blocked。
// - P1-1 瞬时错误判定先看退出码（退出码 0 一律不算失败）、只看 stderr、数字标记加词边界
//   ——修掉「stdout 含 Network / 提交号十六进制含 429 的成功命令被反复重试」。
// - P1-2 要素核对范围上限写进 persona 与 ask：只核必要要素、锚点抽查至多 5 处、不实跑
//   构建或工具链（实跑取证是复现环节的事）；模型保持 GLM-5.4$high 不降档。
// - P1-3 正文编制范围上限写进 persona 与 ask：只按类型要素模板重排补全、不新增模板外
//   章节、不编造提报人原文没有的事实；补充事实必须给出出处，给不出就标待补。
// - P2-1 发布前剥掉 subagent 自带的 verdict 尾块，每条评论只保留程序追加的权威尾块。
// - P2-2 enterBlocked 与 stopWithNotice 口径对齐（状态行 / 谁解除 / 从哪个状态续跑），
//   列表标记统一由 enterBlocked 负责；真缺与备注分开表述，备注不再写成「信息真缺」。
// - P2-3 S0 gaps 收紧为「会挡住下游开工的必要要素缺口」，非要素表要求的佐证不再列为待补
//   （上一轮它被回填进 S1，最终喂出 P0-1 的误判）。
// - 新增 selftest/（实跑前自测）：gen.mjs 从本脚本抽取纯声明与 cases.ts 拼成 snippet，
//   实跑前用 EvalWorkflowSnippet 先跑样例（覆盖两轮事故的直接样例），见 selftest/README.md。
// - P2-4 不修：评论发布仍走单个 argv——world.run 没有标准输入，保留 --body-file +
//   临时文件保险带的做法；正文写入本身已是 --body-file。（v0.4 注：调度方实测
//   `gh api -F body=@file` 能直接从文件读参数，上述不修理由不完整；换发布命令会牵动
//   瞬时错误的分类，本轮不动，记为后续。）
//
// 边界：
// - 只做 issue 阶段（S0–S7）。施工（S8 起）不碰：不建分支、不开 PR、不改代码。
// - 所有 issue 写操作（评论 / 标签 / 正文）只由本脚本的 world.run("gh", …) 执行；
//   subagent 的 prompt 一律禁止它自己执行 gh 写命令、禁止改任何文件。
// - 绝不发【拍板记录】；绝不打 status:review / status:approved。
// - 判断节点一律 ask<string>：丰富正文 + 末尾隐藏尾块（<!--verdict {...}-->），
//   程序只解析尾块做路由；尾块缺失/非法走四层降级链，任何一层不产生新判断。
//
// v0.2（按第 1 轮独立检查修订，essay-common #18#discussioncomment-20277644）：
// - P1-1 命令层分类重试：读取 / 标签迁移 / 正文写入等幂等命令遇瞬时网络错误
//   （EOF / timeout / connection reset / HTTP 5xx / 429…）退避重试（最多 3 次尝试）；
//   发评论非幂等——正文末尾埋隐藏内容指纹标记，重试前取回评论查重，命中不再重发；
//   非瞬时错误（标签不存在、422、404）不重试，保持既有停点路径。
// - P1-2 S1 行数标尺降为非阻断备注：只写日志和评论说明，不再触发整篇重写。
// - P1-3 行数标尺改程序度量：先校验「提报人原文折叠块」存在且原文逐字在内
//   （缺失做一次只补折叠结构的定点小修，仍缺失按「原文未保留」处理——拒绝写入
//   issue，不静默计数），程序自己剥掉折叠块再计数。
// - P1-4 正文编制员限成本：persona 加读取白名单（规则两件 + issue 本体 + 注入材料 +
//   正文点名文件 ≤ 5 个，禁止全仓搜索与漫游）；task/chore/docs 的编制降档为 Flash$high。
// - P2-1 停止评论统一写明「当前停在哪个状态、修好后怎么续跑」。
// - P2-2 从 clarifying 及之后续跑时，把 issue 上已有的 S0 结论（gaps、核对不一致）
//   从评论尾块解析回填给正文编制员。
// - P2-5 「待补」不再三轮活锁：核对员把编制员声明无法补齐且理由成立的待补项单列，
//   全部缺失都是这类时直接转 blocked 等补料。
// ============================================================================

// ────────────────────────── 参数收窄 ──────────────────────────
const repoArg = args.repo;
if (typeof repoArg !== "string" || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoArg) === false) {
  return {
    conclusion: "参数不合法：repo 需要形如 owner/name 的字符串。",
    issue: -1,
    repo: String(args.repo ?? ""),
    stopped: true,
    reason: `args.repo 不合法（应为 owner/name）：${String(args.repo)}`,
    verified: [],
    notCovered: [],
  };
}
const repo = repoArg;

let issueNum = -1;
if (typeof args.issue === "number" && Number.isInteger(args.issue) && args.issue > 0) {
  issueNum = args.issue;
} else if (typeof args.issue === "string" && /^\d+$/.test(args.issue)) {
  issueNum = Number(args.issue);
}
if (issueNum <= 0) {
  return {
    conclusion: "参数不合法：issue 需要正整数编号。",
    issue: -1,
    repo,
    stopped: true,
    reason: `args.issue 不合法：${String(args.issue)}`,
    verified: [],
    notCovered: [],
  };
}
const issueRef = String(issueNum);

// 模型分配的四个参数（essay-common 讨论 44「D12」常态分配 + 讨论 49「D14」/ code-factory#13
// 清单驱动选账号 + code-factory#17 跨模型替代）：方案编制/修订用哪个模型、GLM-5.4 与
// GLM-5.3-Flash 各走哪个账号、GLM-5.3-Flash 各行用什么模型（缺 Flash 时换不换 MiMo）。都只认
// 约定的取值；非法值入口即停——不静默回落到默认，回落会让运行记录标错模型。账号不传时按当次
// 模型清单自动选（Start Plan 优先）；模型清单本身的缺口与替代在下面 selectModels 处理，同样
// 入口即停、不写 issue。
// 取值常量必须在下面的校验调用之前初始化（校验函数读它们；函数声明提升但 const 有暂时性
// 死区——2026-12-13 评审 P0-1：显式传参即 ReferenceError 崩溃）。selftest/gen-test.mjs 有结构
// 断言盯这个顺序。
const PLAN_MODEL_VALUES: string[] = ["mimo", "glm"];
const ACCOUNT_VALUES: string[] = ["start", "coding"];
const ACCOUNT_PRIORITY: string[] = ["start", "coding", "mimo"];
const FLASH_MODEL_VALUES: string[] = ["flash", "mimo"];
const planModelProblem = planModelArgCheck(args.planModel);
if (planModelProblem !== "") {
  return {
    conclusion: `参数不合法：planModel ${planModelProblem}。`,
    issue: -1,
    repo,
    stopped: true,
    reason: `args.planModel 不合法：${String(args.planModel)}（只认 mimo / glm，区分大小写）`,
    verified: [],
    notCovered: [],
  };
}
const planModelKey = planModelKeyOf(args.planModel);
const glm54Problem = accountArgCheck(args.glm54Account);
if (glm54Problem !== "") {
  return {
    conclusion: `参数不合法：glm54Account ${glm54Problem}。`,
    issue: -1,
    repo,
    stopped: true,
    reason: `args.glm54Account 不合法：${String(args.glm54Account)}（只认 start / coding，区分大小写）`,
    verified: [],
    notCovered: [],
  };
}
const flashProblem = accountArgCheck(args.flashAccount);
if (flashProblem !== "") {
  return {
    conclusion: `参数不合法：flashAccount ${flashProblem}。`,
    issue: -1,
    repo,
    stopped: true,
    reason: `args.flashAccount 不合法：${String(args.flashAccount)}（只认 start / coding，区分大小写）`,
    verified: [],
    notCovered: [],
  };
}
const flashModelProblem = flashModelArgCheck(args.flashModel);
if (flashModelProblem !== "") {
  return {
    conclusion: `参数不合法：flashModel ${flashModelProblem}。`,
    issue: -1,
    repo,
    stopped: true,
    reason: `args.flashModel 不合法：${String(args.flashModel)}（只认 flash / mimo，区分大小写）`,
    verified: [],
    notCovered: [],
  };
}
const flashModelKey = flashModelKeyOf(args.flashModel);

const checkoutArg = args.checkout;
const checkout = typeof checkoutArg === "string" && checkoutArg.trim() !== "" ? checkoutArg.trim() : "";

// v0.5（P0-1）：显式授权白名单——只有列在这里的数据根，S2 复现的服务才允许连用；未列入的
// 外部数据根一律沙箱化。启动确认窗口会把本参数展示给用户（授权是本次运行级别的明示动作）。
const allowRoots: string[] = Array.isArray(args.allowDataRoots)
  ? (args.allowDataRoots as unknown[])
      .filter((x): x is string => typeof x === "string" && x.trim() !== "")
      .map((x) => x.trim().replace(/\/+$/, ""))
  : [];
if (allowRoots.length > 0) log(`P0-1 数据根授权白名单（本次运行明示授权）：${allowRoots.join("、")}`);

// ────────────────── 常量：路由表、标签集合、模型、阈值 ──────────────────
// 阈值只放在脚本控制流里，绝不插进 ask 文本（§13：改阈值不重写 prompt、不冲缓存）。
const ALL_TYPES: string[] = ["bug", "feature", "task", "chore", "docs"];
const ENTRY_STATUSES: string[] = ["new", "clarifying", "reproducing", "proposal", "proposal-review", "proposal-revising", "gate"];
const OLD_LABELS: string[] = ["needs-info", "needs-decision"];
// v0.5（P2-1）：backTo 目标加 blocked——gate「补环节」缺的是等拍板类环节（如【拍板记录】
// 缺失）时直达 blocked（§4.1 S11），不再经 proposal-review 空转一轮 S4+S6。
const GATE_TARGETS: string[] = ["clarifying", "reproducing", "proposal", "proposal-review", "blocked"];

// ────────────────── 模型：当次清单（生成块）+ 选账号纯函数 + 运行期解析 ──────────────────
// 模型字面量只存在于下方 generated-models 区块，由 gen-models.mjs 按当次 ListModels 清单写入；
// 清单里没有的「账号 × 模型」组合不写——zcode 启动校验只认清单内的模型字面量，把候选组合全
// 写进脚本反而启动即拒（essay-common 讨论 49「D14」/ code-factory#13 实测）。启动固定三步：
// ListModels 取清单 → gen-models.mjs 产出脚本副本 → 以 path 启动；不要直接启动本仓模板。

// <generated-models v="1">
// 由 zcode/workflow/issue-to-ready/gen-models.mjs 按当次 ListModels 清单生成——手改无效，重新生成即覆盖。
const GEN_INVENTORY: GenModelRow[] = [];
const GEN_REFS: Record<ModelRole, Record<string, ModelRef | undefined>> = {
  planMimo: {},
  planGlm: {},
  compose: {},
  flash: {},
  extract: {},
};
// </generated-models>

// GenModelRow＝ListModels 清单行的解析形态；disabledReason 非空即该行在清单里标了 disabled
// （不可用），选账号与字面量生成都不用它。
interface GenModelRow {
  providerId: string;
  modelId: string;
  providerLabel: string;
  levels: string[];
  disabledReason: string;
}
// 工作流用到的模型 × 档位（gen-models.mjs 从 ROLE_SPECS 读这份清单来决定写入哪些组合——
// 保持一行一个条目、字段顺序固定：modelId、level、purpose）。MiMo 的档位枚举是
// enabled/disabled（推理开关），不是 GLM 的 low/high/max，两者不可比。
type ModelRole = "planMimo" | "planGlm" | "compose" | "flash" | "extract";
const ROLE_SPECS: Record<ModelRole, { modelId: string; level: string; purpose: string }> = {
  planMimo: { modelId: "mimo-v2.6-pro", level: "enabled", purpose: "S3 方案编制 / S5 方案修订（默认）" },
  planGlm: { modelId: "GLM-5.4", level: "max", purpose: "S3/S5（planModel=glm，或清单无 MiMo 时的替代）" },
  compose: { modelId: "GLM-5.4", level: "high", purpose: "S1 要素核对 / S4 评审 / bug·feature 正文编制" },
  flash: { modelId: "GLM-5.3-Flash", level: "high", purpose: "S0 / task·chore·docs 正文编制 / S2 复现 / S6 gate" },
  extract: { modelId: "GLM-5.3-Flash", level: "low", purpose: "verdict 降级提取" },
};

// 模型分配（essay-common 讨论 44「D12」常态分配 ＋ 讨论 49「D14」/ code-factory#13 清单驱动
// 选账号）。选账号规则全在 selectModels 等纯函数（进自测）：对每个「模型 × 档位」按账号优先
// 序取清单里第一个有的（Start Plan → Individual Coding Plan；MiMo 角色只认 MiMo Token Plan；
// 其余提供方包括 Idle plan / Highspeed card 一律不是替代账号、永不选——换提供方是用户的决定）；
// 显式账号参数（glm54Account / flashAccount）是人工后备，指定的组合不在清单里照样入口即停。
// 清单里没有 MiMo 时 S3/S5 改走 GLM-5.4$max（讨论 49 待拍板第 1 条已拍板走 GLM-5.4；不再二次替代）。
// - 方案编制（S3）与方案修订（S5）：planModel=mimo（默认）或 glm。要素核对与方案评审是裁决
//   位（错了没有下游兜底），模型不换，只换账号。
// - 跨模型替代（v0.8，code-factory#17）：清单缺 GLM-5.3-Flash 时 Flash 全行（含 verdict 提取）
//   自动改走 mimo-v2.6-pro$enabled 并留痕（flashModel 可钉住不换或强制走 MiMo，见 selectFlashRows）；
//   GLM-5.4 无模型替代——裁决位不降档，停跑等人（替代矩阵见讨论 49 评论 20344151）。
// 可自动选的账号按角色收紧（2026-12-13 评审 P1-2）：GLM/Flash 各行只认 Start Plan 与
// Individual Coding Plan；MiMo 角色只认 MiMo Token Plan。没点名的提供方不会被自动选上。
const ROLE_ALLOWED_KINDS: Record<ModelRole, AccountKind[]> = {
  planMimo: ["mimo"],
  planGlm: ["start", "coding"],
  compose: ["start", "coding"],
  flash: ["start", "coding"],
  extract: ["start", "coding"],
};
type PlanModelKey = "mimo" | "glm";
type AccountKey = "start" | "coding";
// flashModel 的内部键（v0.8，code-factory#17）：auto＝不传时的默认——清单有 GLM-5.3-Flash
// 就用它、缺 Flash 自动改走 MiMo；flash＝显式钉住不换（缺 Flash 即停）；mimo＝强制走 MiMo。
// 参数面只收 flash / mimo 两值（auto 不是合法入参，它只是「不传」的内部形态）。
type FlashModelKey = "auto" | "flash" | "mimo";
function planModelArgCheck(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") return "需要是字符串（mimo 或 glm）";
  if (PLAN_MODEL_VALUES.includes(raw)) return "";
  return `不认识「${raw}」（只认 mimo / glm，区分大小写）`;
}
function planModelKeyOf(raw: unknown): PlanModelKey {
  return raw === "glm" ? "glm" : "mimo";
}
function flashModelArgCheck(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") return "需要是字符串（flash 或 mimo）";
  if (FLASH_MODEL_VALUES.includes(raw)) return "";
  return `不认识「${raw}」（只认 flash / mimo，区分大小写）`;
}
function flashModelKeyOf(raw: unknown): FlashModelKey {
  return raw === "mimo" ? "mimo" : raw === "flash" ? "flash" : "auto";
}
function accountArgCheck(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") return "需要是字符串（start 或 coding）";
  if (ACCOUNT_VALUES.includes(raw)) return "";
  return `不认识「${raw}」（只认 start / coding，区分大小写）`;
}
// 显式账号（null＝按当次清单自动选）。只在 accountArgCheck 通过后调用。
function explicitAccountOf(raw: unknown): AccountKey | null {
  if (raw === undefined || raw === null || raw === "") return null;
  return raw === "coding" ? "coding" : "start";
}
type AccountKind = "start" | "coding" | "mimo" | "other" | "excluded";
function accountKindOf(row: GenModelRow): AccountKind {
  const hay = `${row.providerId} ${row.providerLabel}`;
  if (/idle|highspeed/i.test(hay)) return "excluded";
  if (row.providerId === "account:bigmodel-start-plan" || /start plan/i.test(row.providerLabel)) return "start";
  if (row.providerId === "account:bigmodel-individual-coding-plan" || /individual coding plan/i.test(row.providerLabel)) return "coding";
  if (row.providerId === "xiaomi-mimo-token-plan" || /mimo/i.test(row.providerLabel)) return "mimo";
  return "other";
}
function chosenId(row: GenModelRow, role: ModelRole): string {
  return `${row.providerId}/${row.modelId}$${ROLE_SPECS[role].level}`;
}
function accountLabelOf(row: GenModelRow): string {
  return row.providerLabel === "" ? row.providerId : row.providerLabel;
}
// gap=true 的失败是「模型整体不可用」（清单没这模型／没这档／只有 disabled 行／只有非替代
// 账号）——auto 模式下可触发跨模型替代；gap=false 只有「显式指定的账号在清单里没有它」一种
// （显式 pin 落空要人看一眼，不做替代，v0.8）。
type AccountPick = { ok: true; row: GenModelRow } | { ok: false; problem: string; gap: boolean };
function selectAccountFor(role: ModelRole, rows: GenModelRow[], explicit: AccountKey | null): AccountPick {
  const spec = ROLE_SPECS[role];
  const what = `${spec.modelId}$${spec.level}（${spec.purpose}）`;
  const allowed = ROLE_ALLOWED_KINDS[role];
  const matching = rows.filter((r) => r.modelId === spec.modelId && r.levels.includes(spec.level));
  const usable = matching.filter((r) => r.disabledReason === "");
  const candidates = usable.filter((r) => allowed.includes(accountKindOf(r)));
  const levelGap = rows.some((r) => r.modelId === spec.modelId && !r.levels.includes(spec.level));
  const gapNote = levelGap ? `（清单里有 ${spec.modelId}，但没有 ${spec.level} 档）` : "";
  const allowedNote = role === "planMimo" ? "只认 MiMo Token Plan" : "只认 Start Plan / Individual Coding Plan";
  if (explicit !== null) {
    const hit = candidates.find((r) => accountKindOf(r) === explicit);
    if (hit !== undefined) return { ok: true, row: hit };
    if (matching.length === 0) return { ok: false, problem: `${what}：清单里没有账号提供它${gapNote}`, gap: true };
    if (usable.length === 0) return { ok: false, problem: `${what}：清单里只有 disabled 的行，不可用`, gap: true };
    return {
      ok: false,
      problem: `${what}：显式指定的账号（${explicit === "start" ? "Start Plan" : "Individual Coding Plan"}）在清单里没有它（显式指定的组合不在清单里，入口即停）`,
      gap: false,
    };
  }
  if (candidates.length === 0) {
    if (matching.length === 0) return { ok: false, problem: `${what}：清单里没有账号提供它${gapNote}`, gap: true };
    if (usable.length === 0) return { ok: false, problem: `${what}：清单里只有 disabled 的行，不可用`, gap: true };
    const only = usable.map(accountLabelOf);
    return { ok: false, problem: `${what}：只有 ${only.join("、")} 提供，它们不是替代账号（本工作流${allowedNote}）`, gap: true };
  }
  const sorted = [...candidates].sort((a, b) => ACCOUNT_PRIORITY.indexOf(accountKindOf(a)) - ACCOUNT_PRIORITY.indexOf(accountKindOf(b)));
  return { ok: true, row: sorted[0] };
}
interface ChosenModel {
  role: ModelRole;
  providerId: string;
  modelId: string;
  level: string;
  id: string;
}
interface ResolvedSelection {
  plan: ChosenModel & { kind: PlanModelKey };
  compose: ChosenModel;
  flash: ChosenModel;
  extract: ChosenModel;
  notes: string[];
}
interface SelectModelsOpts {
  plan: PlanModelKey;
  glm54Acct: AccountKey | null;
  flashAcct: AccountKey | null;
  flashModel: FlashModelKey;
}
type SelectModelsResult = { ok: true; sel: ResolvedSelection } | { ok: false; problems: string[] };
function chosenOf(row: GenModelRow, role: ModelRole): ChosenModel {
  return {
    role,
    providerId: row.providerId,
    modelId: row.modelId,
    level: ROLE_SPECS[role].level,
    id: chosenId(row, role),
  };
}
// Flash 全行（flash 与 extract 两个角色）的选取与跨模型替代（v0.8，code-factory#17，替代
// 矩阵「统一一个开关，全部 Flash 行同改」）：要么都在 GLM-5.3-Flash 上，要么一起改走
// mimo-v2.6-pro$enabled，不混着来。替代目标复用 planMimo 角色（同一字面量、同一生成表键），
// 档位映射 Flash$high／Flash$low 都映射 MiMo$enabled——MiMo 无 low 档，verdict 提取升档、
// 成本与时延上升，留痕与署名如实。替代后不再二次替代。
type FlashRowsPick = { ok: true; flash: ChosenModel; extract: ChosenModel; substituted: boolean; notes: string[] } | { ok: false; problems: string[] };
function selectFlashRows(rows: GenModelRow[], opts: SelectModelsOpts): FlashRowsPick {
  const subPick = selectAccountFor("planMimo", rows, null);
  const jumpNote = "verdict 降级提取档位从 Flash$low 升为 MiMo$enabled（MiMo 无 low 档），成本与时延上升";
  if (opts.flashModel === "mimo") {
    if (!subPick.ok) return { ok: false, problems: [`Flash 各行（flashModel=mimo 强制走 MiMo）：${subPick.problem}`] };
    const notes = [`flashModel=mimo：Flash 全行（含 verdict 降级提取）强制走 ${chosenId(subPick.row, "planMimo")}`, jumpNote];
    if (opts.flashAcct !== null) notes.push("flashModel=mimo 时 flashAccount 不生效（MiMo 角色只认 MiMo Token Plan）");
    return { ok: true, flash: chosenOf(subPick.row, "planMimo"), extract: chosenOf(subPick.row, "planMimo"), substituted: true, notes };
  }
  const flash = selectAccountFor("flash", rows, opts.flashAcct);
  const extract = selectAccountFor("extract", rows, opts.flashAcct);
  if (flash.ok && extract.ok) {
    return { ok: true, flash: chosenOf(flash.row, "flash"), extract: chosenOf(extract.row, "extract"), substituted: false, notes: [] };
  }
  const failures = [
    ...(flash.ok ? [] : [{ problem: flash.problem, gap: flash.gap }]),
    ...(extract.ok ? [] : [{ problem: extract.problem, gap: extract.gap }]),
  ];
  const pinOrFail = opts.flashModel === "flash" || failures.some((f) => !f.gap);
  if (pinOrFail) {
    const pinned = opts.flashModel === "flash" ? ["flashModel=flash 显式钉住不替代——缺 GLM-5.3-Flash 即停"] : [];
    return { ok: false, problems: [...pinned, ...failures.map((f) => f.problem)] };
  }
  if (!subPick.ok) {
    return {
      ok: false,
      problems: [...failures.map((f) => f.problem), `Flash 各行的替代模型 mimo-v2.6-pro$enabled 也不可用（${subPick.problem}）`],
    };
  }
  return {
    ok: true,
    flash: chosenOf(subPick.row, "planMimo"),
    extract: chosenOf(subPick.row, "planMimo"),
    substituted: true,
    notes: [`清单里没有可用的 GLM-5.3-Flash，Flash 全行（含 verdict 降级提取）改走 ${chosenId(subPick.row, "planMimo")}`, jumpNote],
  };
}
function selectModels(rows: GenModelRow[], opts: SelectModelsOpts): SelectModelsResult {
  if (rows.length === 0) {
    return {
      ok: false,
      problems: ["本脚本副本未嵌入模型清单——按 README「怎么运行」先用 gen-models.mjs 生成后再以 path 启动"],
    };
  }
  const problems: string[] = [];
  const notes: string[] = [];
  const compose = selectAccountFor("compose", rows, opts.glm54Acct);
  const flashRows = selectFlashRows(rows, opts);
  const planGlm = selectAccountFor("planGlm", rows, opts.glm54Acct);
  let planRow: GenModelRow | null = null;
  let planKind: PlanModelKey = "mimo";
  if (opts.plan === "glm") {
    if (planGlm.ok) {
      planRow = planGlm.row;
      planKind = "glm";
    } else {
      problems.push(planGlm.problem);
    }
  } else {
    const planMimo = selectAccountFor("planMimo", rows, null);
    if (planMimo.ok) {
      planRow = planMimo.row;
      planKind = "mimo";
    } else if (planGlm.ok) {
      planRow = planGlm.row;
      planKind = "glm";
      notes.push(`清单里没有可用的 mimo-v2.6-pro$enabled，S3/S5 改走 ${chosenId(planGlm.row, "planGlm")}`);
    } else {
      problems.push(`S3 方案编制 / S5 方案修订：清单里既没有 mimo-v2.6-pro$enabled，也没有 GLM-5.4$max（${planMimo.problem}；${planGlm.problem}）`);
    }
  }
  if (!compose.ok) problems.push(compose.problem);
  if (!flashRows.ok) problems.push(...flashRows.problems);
  if (problems.length > 0 || planRow === null || !compose.ok || !flashRows.ok) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    sel: {
      plan: { ...chosenOf(planRow, planKind === "mimo" ? "planMimo" : "planGlm"), kind: planKind },
      compose: chosenOf(compose.row, "compose"),
      flash: flashRows.flash,
      extract: flashRows.extract,
      notes: [...notes, ...flashRows.notes],
    },
  };
}

// 选账号结果落地为两张表：MODELS 只用于评论署名的「模型：」一行；MREF 是 agent() 用的模型
// 引用表（契约要求 persona.model 是「模型 id 字面量或 model() 产生的 ModelRef」，间接引用
// 只认 model() 表，patterns.md #13）。两张表由同一次 selectModels 选出，署名不可能与实际
// 模型对不上。清单缺口按替代规则处置，无路可走才在入口即停、不写 issue（v0.8，见 selectFlashRows）。
const picked = selectModels(GEN_INVENTORY, {
  plan: planModelKey,
  glm54Acct: explicitAccountOf(args.glm54Account),
  flashAcct: explicitAccountOf(args.flashAccount),
  flashModel: flashModelKey,
});
if (!picked.ok) {
  return {
    conclusion: `模型清单不满足本次运行，入口即停：${picked.problems.join("；")}`,
    issue: -1,
    repo,
    stopped: true,
    reason: picked.problems.join("；"),
    verified: [],
    notCovered: [],
  };
}
const SEL = picked.sel;
// 选型结果 → 两张表的接线（进自测）：genRefOf 从生成表取模型引用（缺键即抛，入口检查保证
// 走不到）；signatureIdsOf 是署名表，与选型结果同源——署名不可能与实际模型对不上。
function genRefOf<T>(table: Record<ModelRole, Record<string, T | undefined>>, role: ModelRole, id: string): T {
  const r = table[role][id];
  if (r === undefined) throw new Error(`generated-models 缺 ${role} / ${id}`);
  return r;
}
function signatureIdsOf(sel: ResolvedSelection): { plan: string; compose: string; flash: string; extract: string } {
  return { plan: sel.plan.id, compose: sel.compose.id, flash: sel.flash.id, extract: sel.extract.id };
}
const MODELS = signatureIdsOf(SEL);
const MREF = {
  plan: genRefOf(GEN_REFS, SEL.plan.role, SEL.plan.id),
  compose: genRefOf(GEN_REFS, "compose", SEL.compose.id),
  // flash/extract 走 SEL.*.role：跨模型替代（v0.8）时它们落在 planMimo 键上（同一字面量）
  flash: genRefOf(GEN_REFS, SEL.flash.role, SEL.flash.id),
  extract: genRefOf(GEN_REFS, SEL.extract.role, SEL.extract.id),
};

// 不带 For 后缀的是脚本里实际调用的包装，读上面解析好的两张表。
function planModelIdOf(): string {
  return MODELS.plan;
}
function planModelRefOf(): ModelRef {
  return MREF.plan;
}
function composeModelId(): string {
  return MODELS.compose;
}
function composeRef(): ModelRef {
  return MREF.compose;
}
// v0.2（P1-4）：正文编制员按 issue 类型分档——task/chore/docs 的正文编制本质是把既有文本
// 重新编排，用 GLM-5.3-Flash$high；bug/feature 用 GLM-5.4$high（独立检查 P1-4）。
function isLightComposeType(issueType: string): boolean {
  return issueType === "task" || issueType === "chore" || issueType === "docs";
}
function bodyWriterRef(issueType: string): ModelRef {
  return isLightComposeType(issueType) ? MREF.flash : MREF.compose;
}
function bodyWriterModelId(issueType: string): string {
  return isLightComposeType(issueType) ? MODELS.flash : MODELS.compose;
}
for (const note of SEL.notes) log(note);
log(`方案编制/修订模型：planModel=${planModelKey}${SEL.plan.kind !== planModelKey ? `（清单无 MiMo，实际 ${SEL.plan.kind}）` : ""} → ${MODELS.plan}`);
log(`要素核对/评审/正文编制模型：${MODELS.compose}`);
log(`Flash 各行（S0/S1轻/S2/S6）：flashModel=${flashModelKey}${SEL.flash.role === "planMimo" ? "（MiMo 替代）" : ""} → ${MODELS.flash}；verdict 提取：${MODELS.extract}`);

const REVIEW_CAP = 5;
const GATE_BACKTO_CAP = 2;
const HANDLER_FAIL_CAP = 3;
const STEP_CAP = 30;
// v0.6（essay-common#26 缺口 2）：拍板越界内容转出的护栏——每次运行最多开 2 个（对齐协作
// 规范 §7 档一「每轮 ≤2」的预算精神）；同主题已有 open issue 时不新开（spilloverDedupHit）。
const SPILLOVER_CAP = 2;
// v0.6（成本改法 2）：S5 修订换全新 agent（不再沿用 S3 的持久上下文，材料由程序注入——
// 基线方案链接 + 评审正文 + 拍板记录链接）。原设计让 S3 与 S5 同人是为了「记得当初取舍」，
// 改为外包给 issue 留痕；保留开关便于下一轮拿实跑数据对比（README 版本记录有取舍）。
const REVISE_FRESH_AGENT = true;

// v0.2（P1-1）：命令层重试与评论去重
const CMD_RETRY_CAP = 3; // 幂等命令（读取 / 标签迁移 / 正文写入 / 浅克隆）最多 3 次尝试
const COMMENT_RETRY_CAP = 3; // 发评论最多 3 次尝试（每次重试前先查指纹）
const RETRY_BACKOFF_SECONDS: string[] = ["2", "5"]; // 两次尝试之间的短暂退避
const FINGERPRINT_PREFIX = "<!--wf-fp:"; // 隐藏内容指纹标记前缀（GitHub 不渲染；不含 run.id）

const BODY_BEGIN = "<!--issue-body-begin-->";
const BODY_END = "<!--issue-body-end-->";
const PLAN_BEGIN = "<!--plan-begin-->";
const PLAN_END = "<!--plan-end-->";

// v0.3（P0-1）：unfixableNotes 的内部前缀——只用于标出「补不了的必要要素」（真缺，
// 路由进 blocked 的依据之一）；不带此前缀的 notes 是不影响开工的备注，永不作为 blocked
// 依据，也不得被写成「信息真缺」。不再进 missing（v0.2 的「不算缺失却写进 missing」
// 协议自相矛盾，是误判 blocked 的根因）。协议字面量与 checklistAsk 里的文字必须保持
// 一字不差（改一处就两处一起改）。
const UNFIXABLE_PREFIX = "必要要素：";
// v0.2（P1-3）：修订打回清单里的折叠块程序校验项（同上，与 fixFoldAsk / persona 口径一致）
const FOLD_MISSING_ITEM = "提报人原文折叠块——把完整提报人原文逐字放进新正文最开头的 <details> 折叠块，其余内容一字不改（程序校验项，非要素判断）";

type Step = "S0" | "S1" | "S2" | "S3" | "S4" | "S5" | "S6";

interface IssueCommentData {
  body: string;
  url: string;
}
interface IssueData {
  title: string;
  state: string;
  body: string;
  labels: string[];
  comments: IssueCommentData[];
}
interface FieldNeed {
  key: string;
  kind: "bool" | "int" | "str" | "strlist" | "spillist";
}
interface Obtained {
  fields: Record<string, unknown>;
  body: string;
  json: string;
  extracted: boolean;
}
interface MarkedPayload {
  text: string;
  outside: string;
}
// v0.2（P1-3）：S1 折叠块程序校验结果——原文必须逐字保留在开头的 <details> 折叠块里
interface FoldCheck {
  ok: boolean;
  reason: string;
  structured: string; // 折叠块之后的新增结构化部分（行数标尺只数它）
}
interface GateAccepted {
  kind: "pass" | "backTo" | "invalid";
  target: string;
  body: string;
  json: string;
}
// v0.5（P1-2）：gate 校验失败的返回——不再返回 null 丢正文。body 照发（标注「程序校验未过，
// 结论仅供参考」，不带尾块），reasons 列明实际没过的哪道校验。
interface GateUnvalidated {
  kind: "unvalidated";
  body: string;
  json: string | null;
  reasons: string[];
}
// v0.6（essay-common#26 缺口 2）：拍板越界内容的转出声明——方案编制（S3）与修订（S5）尾块
// 的 spillover 数组项。只允许声明「维护者【拍板记录】里带出来的越界内容」：decisionCommentId
// 必须指向已有【拍板记录】首行评论、quote 必须逐字在该评论里（includesNorm），body 是拟开
// issue 的正文（必须含拍板原话引用与回链、出处 issue 链接、边界节）。agent 自己发现的越界
// 问题不在此列——照旧写进方案「范围外事项及去处」等维护者定，不走转出。
interface SpilloverItem {
  title: string;
  type: string; // 程序校验取值：只允许 bug | feature（协作规范 §7 档二）
  decisionCommentId: string;
  quote: string;
  body: string;
}
// gh issue list --json title,number,url 的解析结果（标题去重用）。
interface IssueListHit {
  title: string;
  url: string;
}
// v0.5（P0-1）：.env 数据键与外部数据根——解析后落在检出之外的数据键是复现写库的风险面：
// 未授权（不在 allowDataRoots）必须沙箱化，授权才可如实连用并接受改动核查。
interface EnvEntry {
  key: string;
  value: string;
}
// 复核补丁（缺口 3）：外部数据根的判定对 realpath 结果做——path 是解析后的绝对路径
//（realpath 优先，求不了用解析出的字面值），raw 是 .env 原值（落点表「原值」按它写）；
// exists=false 的根也入列设防（服务可能在该处新建并写入）。
interface DataRoot {
  key: string;
  path: string; // 解析后的绝对路径（realpath 优先，求不了用字面值；去尾斜杠归一）
  raw: string; // .env 里的原值（去首尾空白）
  exists: boolean; // 解析路径当前是否存在
  authorized: boolean;
}
// 复核补丁（缺口 3）：读取 .env 的三种走向——ok（正常）/ missing（文件不存在，一次性浅
// 克隆的正常情况，不设防）/ error（权限等其他读错——无法判定数据根，拒绝起服复现）。
interface EnvReadResult {
  status: "ok" | "missing" | "error";
  text: string;
  code: string;
}
// v0.5（P0-1）：复现报告「数据根落点表」的一行：- 键名｜原值：<原值>｜实际：<实际生效值>
interface LandingRow {
  key: string;
  from: string;
  to: string;
}
interface LandingCheck {
  problems: string[]; // 格式类问题（缺行、沙箱模式落点违规、缺阳性对照）——定向重问一次
  unauthorizedHits: string[]; // 连到了未授权的既有数据根——不接受结论，按数据安全事件处理
}
// v0.3（P0-1）：S1 要素核对的已校验结果——首行裁决与尾块三字段对账一致后才交给路由
interface ChecklistAccepted {
  complete: boolean; // 尾块 elementsComplete
  missing: string[]; // 可打回编制员补的缺失（使要素不齐备且还能补上的）
  unfixableNotes: string[]; // 编制员声明补不了的待补项（必要要素带 UNFIXABLE_PREFIX）
  body: string;
  json: string;
}
// P1-1：world.run 的 rejection（超时 / spawn 失败 / 输出超 16MiB）必须被接住，
// 否则 run 以 errored 收场且 issue 上没有留痕。命令包装器把 rejection 合成为
// exitCode=-1 的失败结果，让既有的「exitCode≠0 → stopWithNotice / enterBlocked」
// 路径统一收场：能留言时在 issue 发【情况说明】（哪一步、哪条命令、什么原因）。
interface CmdOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
  rejected: boolean;
  cmd: string;
}

// ────────────────────────── 运行期状态 ──────────────────────────
let baseline = "main@未知";
let steps = 0;
let reviewRound = 0;
let planVersion = 0;
// v0.5（P1-3）：方案 §14 是否有自标「必须先拍板/挡施工/硬前置」的条目。true/false 来自
// S3/S5 尾块或续跑回填；null = 判定不了（保守按有待拍板处理，不得默认「无待拍板」放行）。
let pendingDecision: boolean | null = null;
// v0.5（P2-8）：最新方案评论的链接（S3/S5 发布点捕获），reviewAsk 注入评审对象，免全量扫。
let latestPlanUrl = "";
let lastP0 = -1;
let lastP1 = -1;
let lastReviewBody = "";
let s1Fails = 0;
let s2Fails = 0;
let s2DirtyRetries = 0;
// 复核补丁（缺口 4）：本次运行 S2 涉及的外部数据根——非空时，运行的终态（stopWithNotice /
// enterBlocked / 到达 ready 的返回点）补一次改动核查。S2 每次进入先清空、按解析结果回填，
// 同一运行经 gate backTo 重入 S2 不会带着上一轮的旧根。
let s2DataRoots: DataRoot[] = [];
let s1GapsText = "";
let lastCmdFailure = "";
let intentSeq = 0;
let intentCheckSeq = 0;
let bodySeq = 0;
let checkSeq = 0;
let reproSeq = 0;
let extractSeq = 0;
let gateSeq = 0;
let freshReviewSeq = 0;
const gateBackToCounts = new Map<string, number>();

// ────────────────────────── 纯函数工具 ──────────────────────────
function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
function includesNorm(hay: string, needle: string): boolean {
  const h = normalize(hay);
  const n = normalize(needle);
  return n.length > 0 && h.includes(n);
}
function statusOf(labels: string[]): string {
  const found = labels.find((l) => l.startsWith("status:"));
  return found === undefined ? "" : found.slice("status:".length);
}
function typeOf(labels: string[]): string {
  const found = labels.find((l) => l.startsWith("type:"));
  return found === undefined ? "" : found.slice("type:".length);
}
function readStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string") out.push(item);
  }
  return out;
}
function fieldBoolOr(fields: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = fields[key];
  return typeof v === "boolean" ? v : fallback;
}
function fieldIntOr(fields: Record<string, unknown>, key: string, fallback: number): number {
  const v = fields[key];
  return typeof v === "number" && Number.isInteger(v) ? v : fallback;
}
function fieldStrOr(fields: Record<string, unknown>, key: string, fallback: string): string {
  const v = fields[key];
  return typeof v === "string" ? v : fallback;
}
function transferFieldOk(body: string, re: RegExp): boolean {
  for (const line of body.split("\n")) {
    const m = line.match(re);
    if (m !== null && m.index !== undefined) {
      const rest = line.slice(m.index + m[0].length).trim();
      if (rest.length > 0) return true;
    }
  }
  return false;
}
function hasTransferFields(body: string): boolean {
  return (
    transferFieldOk(body, /出处(链接)?[:：]/) &&
    transferFieldOk(body, /改法[:：]/) &&
    transferFieldOk(body, /验收(口径)?[:：]/)
  );
}
// v0.2（P1-3）：只数传入文本的非空行（剔除隐藏注释）。提报人原文折叠块由程序先行剥离
// （verifyOriginalBlock → structured），这里不再自己剥 <details>——折叠块校验没过的正文
// 根本走不到计数，杜绝「折叠块缺失导致原文被计入、行数误判」。
// v0.4（P2-5）：软标尺区间（bug [5,12] / feature [12,60] / task [1,10] 的 softRange）与
// 「偏离标尺」备注已删——两次实跑全部超尺（#120 剥离折叠块后 67 行、#114 30 行、#121 31 行
// 界内），超出部分主要是把折叠块里的证据（边界对照表、复现步骤、期望实际）照录进结构化节
// 让结构化节自含，四节骨架本身是 §4.2 要求；标尺对证据型 bug / task 没有区分力，而备注按
// 设计永不触发动作，连续失真后已无信息量。行数只记运行日志，不评价。
function countSoftLines(structuredText: string): number {
  const stripped = structuredText.replace(/<!--[\s\S]*?-->/g, "");
  let n = 0;
  for (const l of stripped.split("\n")) {
    if (l.trim() !== "") n += 1;
  }
  return n;
}

// v0.2（P1-3）：程序侧校验「提报人原文完整保留」——新正文必须以 <details> 折叠块开头，
// 且原文（归一化空白后）逐字在折叠块里。不依赖编制员的格式自觉；校验不过按
// 「原文未保留」处理（调用方拒绝写入、不计数），structured 供行数标尺剥离后计数。
function verifyOriginalBlock(newBody: string, originalBody: string): FoldCheck {
  const trimmed = newBody.trim();
  const m = /^<details[\s\S]*?<\/details>/i.exec(trimmed);
  if (m === null) {
    return { ok: false, reason: "新正文未以 <details> 折叠块开头（提报人原文折叠块缺失）", structured: "" };
  }
  const structured = trimmed.slice(m[0].length).trim();
  if (normalize(originalBody) === "") {
    // 原文本来就为空：折叠块在即可
    return { ok: true, reason: "", structured };
  }
  if (!includesNorm(m[0], originalBody)) {
    return { ok: false, reason: "折叠块里找不到逐字的提报人原文（原文疑似被删改或转写）", structured };
  }
  return { ok: true, reason: "", structured };
}

// v0.2（P1-1）：确定性内容指纹——对不含标记的评论正文做 FNV-1a（两组不同初值拼 16 个
// 十六进制字符）。不使用 Math.random、不含 run.id（world.run 的参数是缓存键）；同一内容
// 得到同一指纹，供「重试前查重」判断该条评论是否已发出。
function fnv1a(text: string, basis: number): string {
  let h = basis >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
function contentFingerprint(core: string): string {
  return `${fnv1a(core, 0x811c9dc5)}${fnv1a(core, 0x01000193)}`;
}

// v0.3（P1-1）：瞬时网络错误识别。判定顺序是硬规则：① world.run 的 rejection（超时 /
// spawn 失败 / 输出超限）一律按瞬时；② 退出码 0 一律不算失败——成功命令的 stdout 是
// 合法业务数据（读 issue 全文可能含「Network」、提交号十六进制可能含「429」），是永久
// 性误报源，绝不进匹配；③ 真实失败只看 stderr（失败时 stdout 一般为空）。命中才重试；
// 4xx（标签不存在、422、404 等）不在列，不重试，保持既有停点路径。幂等命令重试无害，
// 发评论另有指纹查重兜底。
// v0.5 热修（2026-12-10 事故②）：GitHub 的通用服务端错误措辞「Something went wrong
// while executing …」也是瞬时——当晚 GraphQL 加标签接口报这句，gh 以退出码非 0 收场，
// 旧标记表认不出、直接判永久失败不重试，是迁移半途搁浅的诱因之一。措辞取 GitHub 服务
// 端错误的固定短语；4xx 参数错误（Validation Failed / Not Found / HTTP 422、404）不
// 含这些短语，不会被放宽成瞬时。
const TRANSIENT_MARKERS: string[] = [
  "eof",
  "timeout",
  "timed out",
  "connection reset",
  "connection refused",
  "broken pipe",
  "dial tcp",
  "tls handshake",
  "tls: failed",
  "network",
  "temporarily",
  "aborted",
  "rate limit",
  "internal server error",
  "bad gateway",
  "service unavailable",
  "gateway timeout",
  "server error",
  "something went wrong",
];
// v0.3（P1-1）：数字型标记用词边界匹配——「429」不得命中提交号十六进制（5ff7bb9429…）、
// 「5xx」不得命中端口 / 正文的偶然子串（\b 在字母数字两侧不成立，故 SHA 与端口号不命中）。
const TRANSIENT_NUMERIC: RegExp[] = [/\b429\b/, /\bhttp 5\d\d\b/, /\b5\d\d\b/];
function isTransientFailure(r: CmdOutcome): boolean {
  if (r.rejected) return true;
  if (r.exitCode === 0) return false; // 退出码 0 一律不算失败（v0.3 P1-1）
  const hay = r.stderr.toLowerCase(); // 只看 stderr（v0.3 P1-1）
  return TRANSIENT_MARKERS.some((m) => hay.includes(m)) || TRANSIENT_NUMERIC.some((re) => re.test(hay));
}
function rulesReadHint(): string {
  return checkout === ""
    ? `用只读命令读远端规则文件：gh api repos/${repo}/contents/AGENTS.md --jq '.content' | base64 -d；docs/实现手册/collaboration/协作规范.md 同理。`
    : `直接读本地文件 ${checkout}/AGENTS.md 与 ${checkout}/docs/实现手册/collaboration/协作规范.md（只读）。`;
}
function checkoutHint(): string {
  return checkout === ""
    ? "没有本地检出，用 gh api repos/<owner>/<repo>/contents/<路径> 读仓库文件核实断言。"
    : `可在本地检出 ${checkout} 里只读读代码核实断言（禁止改其中任何文件）。`;
}

function parseIssueView(stdout: string): IssueData | null {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const o = data as Record<string, unknown>;
  const labels: string[] = [];
  const labelsRaw = o["labels"];
  if (Array.isArray(labelsRaw)) {
    for (const item of labelsRaw) {
      if (typeof item === "object" && item !== null) {
        const name = (item as Record<string, unknown>)["name"];
        if (typeof name === "string") labels.push(name);
      }
    }
  }
  const comments: IssueCommentData[] = [];
  const commentsRaw = o["comments"];
  if (Array.isArray(commentsRaw)) {
    for (const item of commentsRaw) {
      if (typeof item === "object" && item !== null) {
        const c = item as Record<string, unknown>;
        const b = c["body"];
        const u = c["url"];
        comments.push({ body: typeof b === "string" ? b : "", url: typeof u === "string" ? u : "" });
      }
    }
  }
  const t = o["title"];
  const s = o["state"];
  const b = o["body"];
  return {
    title: typeof t === "string" ? t : "",
    // gh issue view --json 的 state 是大写（OPEN / CLOSED），统一归一成小写再比较
    state: typeof s === "string" ? s.toLowerCase() : "",
    body: typeof b === "string" ? b : "",
    labels,
    comments,
  };
}

// ────────────────────────── verdict 尾块解析 ──────────────────────────
function extractTail(raw: string): { body: string; json: string | null } {
  const marker = "<!--verdict";
  const idx = raw.lastIndexOf(marker);
  if (idx === -1) return { body: raw.trim(), json: null };
  const head = raw.slice(0, idx).trim();
  const tail = raw.slice(idx + marker.length);
  const end = tail.indexOf("-->");
  if (end === -1) return { body: head, json: null };
  const inner = tail.slice(0, end).trim();
  return { body: head, json: inner === "" ? null : inner };
}
function tryParseFields(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
    return v as Record<string, unknown>;
  } catch {
    return null;
  }
}
function fieldsValid(fields: Record<string, unknown>, need: FieldNeed[]): boolean {
  for (const n of need) {
    const v = fields[n.key];
    if (n.kind === "bool" && typeof v !== "boolean") return false;
    if (n.kind === "int" && (typeof v !== "number" || !Number.isInteger(v) || v < 0)) return false;
    if (n.kind === "str" && typeof v !== "string") return false;
    if (n.kind === "strlist") {
      if (!Array.isArray(v)) return false;
      for (const x of v) {
        if (typeof x !== "string") return false;
      }
    }
    if (n.kind === "spillist") {
      // v0.6（#26 缺口 2）：结构校验只查「对象数组且五键齐为字符串」；语义校验（type 取值、
      // 上限、拍板记录出处、原话逐字、正文要素、占位符）由 spilloverProblems 做——重问文案
      // 要能点名具体哪一项哪里不对，不能只说「结构不对」。
      if (!Array.isArray(v)) return false;
      for (const x of v) {
        if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
        const o = x as Record<string, unknown>;
        for (const k of ["title", "type", "decisionCommentId", "quote", "body"]) {
          if (typeof o[k] !== "string") return false;
        }
      }
    }
  }
  return true;
}
function kindName(kind: FieldNeed["kind"]): string {
  if (kind === "bool") return "true/false";
  if (kind === "int") return "非负整数";
  if (kind === "str") return "字符串";
  if (kind === "spillist") return "对象数组（每项 {title, type, decisionCommentId, quote, body}，五键均为字符串；无转出写 []）";
  return "字符串数组";
}

// v0.2（P2-2）：从已发布评论的原文解析隐藏尾块（尾块是留痕，程序可解析）——
// 续跑时回填 S0 结论用。
function parseTailFields(body: string): Record<string, unknown> | null {
  const t = extractTail(body);
  if (t.json === null) return null;
  return tryParseFields(t.json);
}

// v0.3（P2-1）：剥掉正文里全部 <!--verdict …--> 块。subagent 可能把尾块输出在正文中间
//（如编制员的改动说明之后），标记提取与 extractTail 只剥最后一个，剩下的会随评论发出，
// 造成「一评两尾块」；发布前统一剥掉，每条评论只保留 postComment 追加的权威尾块。
function stripVerdictBlocks(text: string): string {
  return text.replace(/<!--verdict[\s\S]*?-->/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

// v0.4（P2-4）：剥掉正文末尾 subagent 按自己习惯写出的 AI-Agent 署名行——程序在 postComment
// 末尾追加唯一权威 footer，双署名双模型名对「模型复盘」是噪音（v0.3 三次实跑每条评论双
// footer）。只剥末尾：从最后一个非空行起、可连续剥多行署名（**AI-Agent**: … / AI-Agent: …），
// 连同紧邻其上的 --- 分隔线；正文中间提到 AI-Agent 的行不是末尾署名，不碰。
function stripTrailingAgentFooter(text: string): string {
  const lines = text.split("\n");
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === "") end -= 1;
  let stripped = false;
  while (end > 0 && /^\*{0,2}AI-Agent\*{0,2}\s*[：:]/.test(lines[end - 1].trim())) {
    end -= 1;
    stripped = true;
  }
  if (stripped) {
    while (end > 0 && lines[end - 1].trim() === "") end -= 1;
    if (end > 0 && /^-{3,}\s*$/.test(lines[end - 1].trim())) end -= 1;
  }
  return lines.slice(0, end).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// v0.4（P2-2）：一条评论只留一个首行标签——subagent 爱在正文第一行再写一个标签行（#121
// 实跑：方案正文首行是「【方案编制】施工方案（S3）…」，程序加标题后成了重复标签）。发布
// 方案评论前剥掉正文开头的标签行：跳过开头空行后，第一行若以六个评论标签之一开头就整行
// 剥掉；只剥开头——正文中间的【…】行（如 gate 的「【流程检查】结论：…」）是内容，不碰，
// 所以本函数只在方案评论的发布点调用，不进 postComment。
function stripLeadingLabelLine(text: string): string {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i += 1;
  const first = i < lines.length ? lines[i] : "";
  if (/^【(方案编制|方案审核|执行处置|情况说明|流程检查|拍板记录)】/.test(first.trim())) {
    return lines.slice(i + 1).join("\n").trim();
  }
  return text.trim();
}

// v0.4（P2-1/P2-2）：从评论链接里取评论 id（「#issuecomment-<id>」的数字部分），取不到
// 返回空串。S0 重整评论的「取代上一条摘要声明」与拆分重跑注入都要写评论 id。
function commentIdOfUrl(text: string): string {
  const m = /#issuecomment-(\d+)/.exec(text);
  return m === null ? "" : m[1];
}
// v0.4（P2-1/P2-2）：gh issue comment 成功时 stdout 是所发评论的链接，取出来供需要评论
// 指针的场景；取不到返回空串。
function commentUrlOfOutput(stdout: string): string {
  const m = /https:\/\/github\.com\/\S*#issuecomment-\d+/.exec(stdout);
  return m === null ? "" : m[0];
}

// v0.5（P2-3）：在全部评论里取某捕获组的最大数字——入口用它给 planVersion / reviewRound
// 续号（跨运行不从头数：#114 本轮「修订 v1」实为第三版方案、第 3 次评审，程序标题没跟上，
// 评审员只能靠正文自纠）。正则带 g 逐条扫，无命中返回 0。
function maxPatternNumber(comments: IssueCommentData[], pattern: RegExp): number {
  let max = 0;
  const g = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (const c of comments) {
    let m: RegExpExecArray | null = g.exec(c.body);
    while (m !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > max) max = n;
      m = g.exec(c.body);
    }
  }
  return max;
}

// v0.5（P1-3）：最新一条【方案编制】方案评论（施工方案/方案修订；意图整理与 S1 正文评论
// 不算）。续跑回填 pendingDecision 用；找不到返回 null。
function latestPlanComment(comments: IssueCommentData[]): IssueCommentData | null {
  for (let i = comments.length - 1; i >= 0; i--) {
    if (/^【方案编制】(?:施工方案|方案修订)/.test(comments[i].body.trimStart())) return comments[i];
  }
  return null;
}
// v0.5（P1-3）：旧方案评论没有 pendingDecision 尾块字段时的程序判定——§14（待维护者决定）
// 文本里出现「必须先拍板 / 挡施工 / 硬前置」→ true；有该节但没有这些自标 → false；连节都
// 没有 → null（判定不了，调用方保守处理，不得默认「无待拍板」放行）。「不挡施工/非挡施工」
// 的否定表述不算自标。
function planPendingDecisionFromComment(body: string): boolean | null {
  if (/(必须先拍板|(?<![不非])挡施工|硬前置)/.test(body)) return true;
  if (/待维护者决定/.test(body)) return false;
  return null;
}

// ────────────────────────── v0.6：拍板闭合（时序守卫 + 评审对照自洽） ──────────────────────────
// v0.5 只查「issue 上存在【拍板记录】首行评论」就放行（:3526/:3668）——拍板之后有没有人
// 对照它核过方案完全没查（#120 反事实链路）。v0.6 两道闸：
// ① 时序守卫（本节，程序面，零语义解析）：最新的【拍板记录】晚于最新一条【方案审核】（或
//   评审还不存在）→ 拍板之后还没有任何评审对照过方案 → 不放行回 S4。独立检查原文写「拍板
//   晚于方案则回 S4」，v0.6 按「晚于最近一次评审」实现——若按「晚于方案」判，「纯选项式
//   拍板、方案不用改」的情形会永远满足「拍板晚于方案」（评审与修订都会再发方案评论之外，
//   拍板通常在方案之后）而卡死在回 S4 的循环里；「晚于最近一次评审」保证：只要最新一轮
//   评审在拍板之后做过（评审义务要求它对照拍板记录），即可放行。
// ② 评审对照义务（ask 面）：reviewAsk 要求逐条对照 + 明文「拍板对照：」行 + 尾块
//   decisionsChecked，decisionsConsistent 做三方自洽校验（见下）。
function decisionComments(comments: IssueCommentData[]): IssueCommentData[] {
  return comments.filter((c) => c.body.trimStart().startsWith("【拍板记录】"));
}
// 时序守卫：true = 最新【拍板记录】晚于最新【方案审核】（评审还不存在时 decisionIdx ≥ 0 恒
// 大于 -1，同样命中——拍板后没有任何评审）。没有拍板记录时恒 false（本守卫不触发；「挡施工
// 条目无拍板」的 blocked 检查另行处理）。
function decisionStaleAgainstReview(comments: IssueCommentData[]): boolean {
  let decisionIdx = -1;
  let reviewIdx = -1;
  for (let i = 0; i < comments.length; i++) {
    const head = comments[i].body.trimStart();
    if (head.startsWith("【拍板记录】")) decisionIdx = i;
    if (head.startsWith("【方案审核】")) reviewIdx = i;
  }
  return decisionIdx >= 0 && decisionIdx > reviewIdx;
}
// 评审正文里的「拍板对照：」明文行——取全文第一个命中（ask 要求单独一行，放在裁决行之后）。
// 明文值只有这四种写法：抽取与判定共用同一组字面量，两边写法再对不上时过不了类型检查。
type DecisionPlain = "一致" | "冲突" | "无【拍板记录】" | "";
function decisionCheckPlain(body: string): DecisionPlain {
  const m = body.match(/拍板对照：\s*(一致|冲突|无【拍板记录】)/);
  return m === null ? "" : (m[1] as DecisionPlain);
}
// 「拍板对照：」明文行 ↔ 尾块 decisionsChecked ↔ issue 上拍板记录事实的三方自洽：
// - 无拍板记录：行必须是「无【拍板记录】」且 decisionsChecked=true（没有可对照的，视为已核）；
// - 有拍板记录且对照后无冲突：「一致」+ true；
// - 有冲突：「冲突」+ false，且冲突按协作规范 §5 属方案侧 P0——必须进 P0 计数（p0 ≥ 1），
//   否则「冲突」不会推动修订（0/0 放行点只认计数）。
// 明文行缺失 → 不自洽（定向重问补行）。返回 true 才允许路由。
// 2026-12-12 热修：第一支原先写的是不带方括号的「无拍板记录」，与抽取值永不相等——issue 上
// 还没有拍板记录时（首次评审的常态）合规评审必判不自洽、重问仍不过而停机（essay_to_video #64
// 实跑）。自测的单项样例把字面量直接喂给判定函数，同样不带方括号，所以一直是绿的。
function decisionsConsistent(plain: DecisionPlain, checked: boolean, decisionCount: number, p0: number): boolean {
  if (plain === "无【拍板记录】") return decisionCount === 0 && checked;
  if (plain === "一致") return decisionCount >= 1 && checked;
  if (plain === "冲突") return decisionCount >= 1 && !checked && p0 >= 1;
  return false;
}
// 定向重问（沿用 gateRetryAsk / checklistRetryAsk 的做法）：只修拍板对照行、冲突定级与尾块
// 的一致性，不重新评审；确实尚未对照的，请它对照后再按规则输出。
function decisionCheckRetryAsk(plain: string, checked: boolean, decisionCount: number): string {
  return [
    "你上一条评审回答未通过「拍板对照」的程序一致性校验（明文行、尾块 decisionsChecked 与 issue 上的拍板记录事实对不上）：",
    `issue 上【拍板记录】首行评论共 ${decisionCount} 条；你的拍板对照行：${plain === "" ? "（缺行）" : `「拍板对照：${plain}」`}；尾块 decisionsChecked=${String(checked)}。`,
    "规则：issue 上没有【拍板记录】→ 行写「拍板对照：无【拍板记录】」且 decisionsChecked=true；有拍板记录且逐条对照后无冲突 → 「拍板对照：一致」且 decisionsChecked=true；发现冲突 → 「拍板对照：冲突（逐条列出）」且 decisionsChecked=false，冲突条目必须写成 P0 意见（协作规范 §5：与拍板记录冲突属方案侧 P0）。",
    "请只修正拍板对照行、冲突条目的定级与尾块的一致性：不要重新评审、不改变已核实的结论；若你确实尚未对照拍板记录，请现在对照后再按规则输出。重新完整输出一次（裁决行＋拍板对照行＋评审正文＋尾块）。不要回显本说明或输出格式说明本身。",
  ].join("\n");
}

// ────────────────────────── v0.6：spillover 转出（essay-common#26 缺口 2） ──────────────────────────
// 只限「维护者【拍板记录】里带出来的越界内容」（维护者 2026-12-10 规则，#18#discussioncomment-
// 20294033）；agent 自己在评审或编制中发现的越界问题不在此列——不声明 spillover，照旧登记进
// 方案「范围外事项及去处」等维护者定。v0.6 只做协作规范 §7 档二（正式 issue 走完整流程），
// 不做档一转办 task；workflow 仍然不写【拍板记录】。
function parseSpillover(fields: Record<string, unknown>): SpilloverItem[] {
  const v = fields["spillover"];
  if (!Array.isArray(v)) return [];
  const out: SpilloverItem[] = [];
  for (const x of v) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    const title = o["title"];
    const type = o["type"];
    const decisionCommentId = o["decisionCommentId"];
    const quote = o["quote"];
    const body = o["body"];
    if (typeof title === "string" && typeof type === "string" && typeof decisionCommentId === "string" && typeof quote === "string" && typeof body === "string") {
      out.push({ title, type, decisionCommentId, quote, body });
    }
  }
  return out;
}
// 程序校验（任何一项不满足就不开 issue，定向重问一次，仍不过停止并指明原因）：
// ① 上限 SPILLOVER_CAP；② type ∈ {bug, feature}；③ decisionCommentId 指向的评论存在且首行是
// 【拍板记录】；④ quote 逐字在该评论里（includesNorm）；⑤ body 含拍板原话引用、拍板记录回链、
// 出处 issue 完整链接、「边界（不做什么）」节；⑥ 方案/修订稿「范围外事项及去处」节的
// {{spill:N}} 占位符在案（程序开出 issue 后回填链接）。
function spilloverProblems(items: SpilloverItem[], comments: IssueCommentData[], planText: string, targetRepo: string, issueNo: number): string[] {
  const problems: string[] = [];
  if (items.length > SPILLOVER_CAP) {
    problems.push(`spillover 共 ${items.length} 项，超过每次运行上限 ${SPILLOVER_CAP} 个——只保留最需要转出的 ${SPILLOVER_CAP} 项（建议取维护者拍板里最影响边界的），其余在「范围外事项及去处」登记、等维护者定，不声明 spillover`);
  }
  for (let i = 0; i < items.length && i < SPILLOVER_CAP; i++) {
    const it = items[i];
    const tag = `spillover[${i}]`;
    if (it.type !== "bug" && it.type !== "feature") {
      problems.push(`${tag}.type 只允许 bug 或 feature（协作规范 §7 档二按问题性质定类型），当前「${it.type}」`);
    }
    const target = comments.find((c) => commentIdOfUrl(c.url) === it.decisionCommentId);
    if (target === undefined) {
      problems.push(`${tag}.decisionCommentId=${it.decisionCommentId} 在 issue 评论里找不到——必须是已有【拍板记录】评论的数字 id（转出只允许来自维护者拍板记录，essay-common#26 边界）`);
    } else {
      if (!target.body.trimStart().startsWith("【拍板记录】")) {
        problems.push(`${tag}.decisionCommentId 指向的评论（id ${it.decisionCommentId}）首行不是【拍板记录】——只允许转出维护者拍板记录里带出的越界内容`);
      }
      if (!includesNorm(target.body, it.quote)) {
        problems.push(`${tag}.quote 在该拍板记录里逐字找不到（空白归一后逐字比对）——引用必须逐字摘自评论 id ${it.decisionCommentId} 的原文`);
      }
      if (it.body !== "" && !it.body.includes(target.url)) {
        problems.push(`${tag}.body 缺拍板记录回链（应含该评论完整链接 ${target.url}）`);
      }
    }
    if (!includesNorm(it.body, it.quote)) {
      problems.push(`${tag}.body 未包含拍板原话引用（quote 要逐字出现在拟开 issue 的正文里）`);
    }
    if (!it.body.includes(`github.com/${targetRepo}/issues/${issueNo}`)) {
      problems.push(`${tag}.body 缺出处 issue 完整链接（应含 https://github.com/${targetRepo}/issues/${issueNo}）`);
    }
    if (!it.body.includes("边界") && !it.body.includes("不做什么")) {
      problems.push(`${tag}.body 缺「边界（不做什么）」节——转出 issue 必须写明不做什么`);
    }
    if (!planText.includes(`{{spill:${i + 1}}}`)) {
      problems.push(`方案正文缺占位符 {{spill:${i + 1}}}——「范围外事项及去处」节要为第 ${i + 1} 项转出写该占位符，程序开出 issue 后回填链接`);
    }
  }
  return problems;
}
// 校验不过的定向重问（只修声明与占位符，不重编方案）。
function spilloverRetryAsk(problems: string[]): string {
  return [
    "你上一条回答的 spillover 声明未通过程序校验：",
    ...problems.map((p, i) => `${i + 1}. ${p}`),
    "",
    "边界提醒：只允许转出「维护者【拍板记录】里带出来的越界内容」——decisionCommentId 必须指向已有【拍板记录】首行评论、quote 必须逐字摘自该评论；你在评审或编制中自己发现的越界问题不在此列，不声明 spillover，照旧写进「范围外事项及去处」等维护者定。",
    "请只修正上面列出的问题（声明字段、拟开 issue 正文、占位符），不重编方案其他部分、不改变已核实的结论。重新完整输出一次（plan 标记包裹的方案全文 + verdict 尾块，尾块字段不变）。不要回显本说明。",
  ].join("\n");
}
// gh 命令参数构造（纯函数，进自测名单；命令名 gh 是字面量，运行时值全在 args）。
function labelListArgv(targetRepo: string): string[] {
  return ["label", "list", "-R", targetRepo, "--json", "name", "--jq", ".[].name"];
}
function issueSearchArgv(targetRepo: string, title: string): string[] {
  return ["issue", "list", "-R", targetRepo, "--search", title, "--state", "open", "--json", "title,number,url", "--limit", "20"];
}
function spilloverCreateArgv(targetRepo: string, item: SpilloverItem, labels: string[]): string[] {
  const argv = ["issue", "create", "-R", targetRepo, "--title", item.title, "--body", item.body];
  for (const l of labels) argv.push("--label", l);
  return argv;
}
// 标签可用性：先确认目标仓有这些标签，没有就不带（missing 由【情况说明】写明）。
function spilloverLabelsFor(type: string, available: string[] | null): { labels: string[]; missing: string[] } {
  const wanted = [`type:${type}`, "status:new", "source:agent"];
  if (available === null) return { labels: [], missing: wanted };
  return {
    labels: wanted.filter((l) => available.includes(l)),
    missing: wanted.filter((l) => !available.includes(l)),
  };
}
function parseIssueList(stdout: string): IssueListHit[] {
  try {
    const v: unknown = JSON.parse(stdout);
    if (!Array.isArray(v)) return [];
    const out: IssueListHit[] = [];
    for (const x of v) {
      if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
      const o = x as Record<string, unknown>;
      const t = o["title"];
      const u = o["url"];
      if (typeof t === "string" && typeof u === "string") out.push({ title: t, url: u });
    }
    return out;
  } catch {
    return [];
  }
}
// 同主题去重：gh issue list --search 的结果里，标题归一后相等、或（长度 ≥ 8 时）互相包含即算
// 同主题——不开新 issue，降级为在原 issue 的【情况说明】里指向它。
function spilloverDedupHit(openTitles: string[], itemTitle: string): boolean {
  const t = normalize(itemTitle);
  if (t === "") return false;
  for (const raw of openTitles) {
    const o = normalize(raw);
    if (o === "") continue;
    if (o === t) return true;
    if (t.length >= 8 && o.includes(t)) return true;
    if (o.length >= 8 && t.includes(o)) return true;
  }
  return false;
}
// gh issue create 成功时 stdout 是新 issue 的链接。
function issueUrlOfOutput(stdout: string): string {
  const m = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/.exec(stdout);
  return m === null ? "" : m[0];
}

// ────────────────────────── v0.6：队列形态（自测锁定用，与循环内 unshift 一一对应） ──────────────────────────
// 调度循环里的队列操作是就地 unshift（队列被 moveToHead 等闭包共享，必须原地改）。本节两个
// 纯函数把「退回上游」的形态锁进自测：改循环里的队列操作时必须同步改这里（README 有入口
// 队列与 unshift 的关系表）。
// P1-2：S2 复现失败退回 S1——S1 与 S2 都要回到队首之后（S1 补全信息 → S2 重跑复现，走
// clarifying → reproducing 合法边）。v0.5 只 unshift("S1")，S2 被丢出队列，S1 完成后直接进 S3。
function queueShapeAfterS2Return(queueAtS2: Step[]): Step[] {
  const out = queueAtS2.slice();
  out.unshift("S1", "S2");
  return out;
}
// P2-1：S5 修订完成回 S4 再审（P1 必修必再审）。入口 proposal-revising 队列在 v0.6 改为
// [S5, S6]（v0.5 的 [S5, S4, S6] 与这里的 unshift 叠加成双 S4，续跑必多跑一轮评审）。
function queueShapeAfterRevise(queueAtS5: Step[]): Step[] {
  const out = queueAtS5.slice();
  out.unshift("S4");
  return out;
}

// ────────────────────────── v0.6（P2-3）：迁移失败的人工补救命令模板 ──────────────────────────
// 按读回标签的三种形态各给可照做的命令（README 停点约定节同步）。值全用实际 repo/issue/目标。
function moveRemedyCommands(res: MoveStatusResult, targetRepo: string, issueNo: number): string[] {
  const toLabel = `status:${res.to}`;
  if (!res.labelsRead) {
    return [
      `先读回真实标签核对现状：gh api repos/${targetRepo}/issues/${issueNo} --jq '.labels[].name'`,
      `按核对结果补打目标标签：gh api -X POST repos/${targetRepo}/issues/${issueNo}/labels -f 'labels[]=${toLabel}'`,
    ];
  }
  const sts = statusLabelsOf(res.labels);
  if (sts.length === 0) {
    return [`读回为空（没有任何 status 标签）——补打目标标签：gh api -X POST repos/${targetRepo}/issues/${issueNo}/labels -f 'labels[]=${toLabel}'`];
  }
  if (sts.length > 1) {
    const extra = sts.filter((l) => l !== toLabel);
    return [
      `读回到多个 status 标签并存——把多余的逐个摘掉（路径里冒号要 URL 编码），只留 ${toLabel}：`,
      ...extra.map((l) => `gh api -X DELETE repos/${targetRepo}/issues/${issueNo}/labels/${encodeLabelPath(l)}`),
    ];
  }
  const only = sts[0];
  if (only !== toLabel) {
    return [
      `读回到单个 status 标签但不是目标（${only}）——先补目标、再摘多余：`,
      `gh api -X POST repos/${targetRepo}/issues/${issueNo}/labels -f 'labels[]=${toLabel}'`,
      `gh api -X DELETE repos/${targetRepo}/issues/${issueNo}/labels/${encodeLabelPath(only)}`,
    ];
  }
  return [`读回标签已是 ${toLabel}（迁移可能实际已生效）——核对后无需补操作，可直接重跑。`];
}

// v0.3（P0-1）：把 unfixableNotes 按 UNFIXABLE_PREFIX 分成「真缺的必要要素」与「不影响
// 开工的备注」——blocked 文案据此表述：备注不得写成「信息真缺」（v0.3 P2-2）。
function splitChecklistNotes(notes: string[]): { necessary: string[]; plain: string[] } {
  return {
    necessary: notes.filter((n) => n.startsWith(UNFIXABLE_PREFIX)),
    plain: notes.filter((n) => !n.startsWith(UNFIXABLE_PREFIX)),
  };
}

// v0.3（P0-1）：S1 要素核对的首行裁决抽取——与尾块 elementsComplete 做一致性对账
//（复用 gate 的模式：明文结论 + 尾块冗余副本，程序校验一致后才路由，见 acceptGate）。
// 裁决行固定是回答第一行，故取全文第一个命中；「不齐备」在备选里排在「齐备」前，
// 避免「要素不齐备」被匹配成「要素齐备」。
function checklistPlainVerdict(body: string): string {
  const m = body.match(/要素(不齐备|齐备)/);
  return m === null ? "" : m[1];
}
// v0.3（P0-1）：首行裁决 ↔ 尾块字段的一致性——不一致不得路由（两个信号都不单独采信）；
// elementsComplete=true 而 missing 非空属尾块内部自相矛盾，同样视为不一致。
// v0.4（P1-1）：三字段协议的互斥整体落进程序——checklistAsk 声明「elementsComplete=true
// 当且仅当 missing 为空且没有以 UNFIXABLE_PREFIX 开头的 unfixableNotes」，v0.3 的对账只落了
// 前一半（首行↔complete↔missing），「true + missing 空 + notes 含必要要素前缀」的自相矛盾
// 尾块会被当通过放行、那一条还被写成非阻断备注。矛盾形态判不一致，走定向重问（改法见
// checklistRetryAsk），仍不一致走停止路径；complete=false + 前缀 notes 是「真缺」形态，
// 不是矛盾（路由进 blocked）。
function checklistConsistent(plain: string, complete: boolean, missing: string[], notes: string[]): boolean {
  if (complete && missing.length > 0) return false;
  if (complete && notes.some((n) => n.startsWith(UNFIXABLE_PREFIX))) return false;
  if (plain === "齐备") return complete && missing.length === 0;
  if (plain === "不齐备") return !complete;
  return false;
}
// v0.3（P0-1）：S1 三支路由，仅由已对账一致的 elementsComplete + missing 决定：
// 齐备且无可打回缺失 → 通过（unfixableNotes 只作备注留痕，不拦）；有可补缺失 → 打回循环；
// 不齐备且无可打回缺失（缺失全是补不了的必要要素，或核对列不出缺失）→ 真缺，blocked。
// notes 前缀的互斥对账在 checklistConsistent（v0.4 P1-1）——带矛盾形态的尾块到不了这里。
function routeChecklistVerdict(complete: boolean, missing: string[]): "pass" | "revise" | "blocked" {
  if (complete && missing.length === 0) return "pass";
  if (missing.length > 0) return "revise";
  return "blocked";
}

// 四层降级链（essay-common #18 §5）：正则解析 → 原 agent 重问一次 → Flash 提取兜底 → 停。
// 任何一层都不产生新判断：第 3 层只提取不重判，逐字段要原文引用，对「通过」向
// 结果（bool 为 true、非负整数）做程序对账（引用必须是原文子串），并标记 extracted。
async function obtainFields(
  holder: Agent,
  firstRaw: string,
  need: FieldNeed[],
  extractorName: string,
): Promise<Obtained | null> {
  // 第 1 层：正则解析
  const t1 = extractTail(firstRaw);
  if (t1.json !== null) {
    const f1 = tryParseFields(t1.json);
    if (f1 !== null && fieldsValid(f1, need)) {
      return { fields: f1, body: t1.body, json: JSON.stringify(f1), extracted: false };
    }
  }
  // 第 2 层：原 agent 重问一次（补格式，结论在其上下文里）
  const fieldList = need.map((n) => `${n.key}（${kindName(n.kind)}）`).join("、");
  const retryRaw = await holder.ask<string>(
    [
      "你上一条回答末尾缺少合格的 verdict 尾块（或字段不全）。不要重新做判断、不要改变结论，只在回答最末尾原样补一个尾块。",
      `需要的字段：${fieldList}`,
      "格式：",
      "<!--verdict",
      '{"<字段>": <值>, ...}',
      "-->",
    ].join("\n"),
  );
  const t2 = extractTail(retryRaw);
  if (t2.json !== null) {
    const f2 = tryParseFields(t2.json);
    if (f2 !== null && fieldsValid(f2, need)) {
      // 正文用第一轮的完整论述：重问那条通常只有尾块，直接拿它发评论会丢掉分析
      return { fields: f2, body: t1.body !== "" ? t1.body : t2.body, json: JSON.stringify(f2), extracted: false };
    }
  }
  // 第 3 层：Flash$low 只提取不重判（v0.8 替代后为 mimo-v2.6-pro$enabled）
  const extractor = agent(extractorName, { system: EXTRACT_SYSTEM, model: MREF.extract });
  const extRaw = await extractor.ask<string>(
    [
      "只做提取，不做判断。从下面这段回答原文中提取字段：" + need.map((n) => n.key).join("、") + "。",
      "",
      "【回答原文】",
      firstRaw,
      "",
      "规则：逐字段在原文里定位取值；每个取出的字段附一字不改的原文支持引用（放 quotes）；找不到的字段值置 null；禁止推断、改写、补全。",
      "回答最末尾原样输出尾块：",
      "<!--verdict",
      '{"fields": {"<字段>": <值或null>}, "quotes": {"<字段>": "<原文引用>"}}',
      "-->",
    ].join("\n"),
  );
  const t3 = extractTail(extRaw);
  if (t3.json !== null) {
    const f3 = tryParseFields(t3.json);
    if (f3 !== null) {
      const inner = f3["fields"];
      if (typeof inner === "object" && inner !== null && !Array.isArray(inner)) {
        const fields = inner as Record<string, unknown>;
        const quotesRaw = f3["quotes"];
        let quotes: Record<string, unknown> = {};
        if (typeof quotesRaw === "object" && quotesRaw !== null && !Array.isArray(quotesRaw)) {
          quotes = quotesRaw as Record<string, unknown>;
        }
        if (fieldsValid(fields, need)) {
          // 程序对账：bool 为 true 与非负整数字段必须有一字不改的原文引用
          let accountOk = true;
          const failed: string[] = [];
          for (const n of need) {
            const v = fields[n.key];
            const q = quotes[n.key];
            const needQuote = (n.kind === "bool" && v === true) || n.kind === "int";
            if (needQuote && (typeof q !== "string" || !includesNorm(firstRaw, q))) {
              accountOk = false;
              failed.push(n.key);
            }
          }
          if (accountOk) {
            log(`verdict 由第 3 层提取兜底获得（extracted 标记留痕；对账通过：${need.map((n) => n.key).join("、")}）`);
            return { fields, body: t1.body, json: JSON.stringify(fields), extracted: true };
          }
          log(`verdict 提取对账失败（引用对不上原文：${failed.join("、")}），按降级链停止`);
        }
      }
    }
  }
  // 第 4 层：停 + 上报（由调用方执行）
  return null;
}

// ────────────────── 成对标记提取（S1 新正文 / S3·S5 方案全文） ──────────────────
function extractMarked(raw: string, begin: string, end: string): MarkedPayload {
  const bi = raw.indexOf(begin);
  const ei = raw.indexOf(end);
  if (bi === -1 || ei === -1 || ei < bi) {
    return { text: "", outside: raw.trim() };
  }
  return {
    text: raw.slice(bi + begin.length, ei).trim(),
    outside: (raw.slice(0, bi) + " " + raw.slice(ei + end.length)).trim(),
  };
}
async function obtainMarked(
  holder: Agent,
  firstRaw: string,
  begin: string,
  end: string,
  extractorName: string,
): Promise<MarkedPayload | null> {
  // 第 1 层：标记定位
  const m1 = extractMarked(firstRaw, begin, end);
  if (m1.text.length > 0) return m1;
  // 第 2 层：原 agent 重问一次
  const retryRaw = await holder.ask<string>(
    [
      `你上一条回答缺少成对的 ${begin} / ${end} 标记（或标记内为空）。不要改变结论，重新按格式完整输出：说明文字、${begin} 与 ${end} 包裹的完整内容、verdict 尾块。`,
    ].join("\n"),
  );
  const m2 = extractMarked(retryRaw, begin, end);
  if (m2.text.length > 0) return m2;
  // 第 3 层：Flash$low 原样抄写（只提取不重判；v0.8 替代后为 mimo-v2.6-pro$enabled）
  const extractor = agent(extractorName, { system: MARKER_EXTRACT_SYSTEM, model: MREF.extract });
  const extRaw = await extractor.ask<string>(
    [
      `下面这段原文里应当有一段被 ${begin} 与 ${end} 两个标记包裹的内容。请把「从 ${begin} 开始到 ${end} 结束」的整个片段（含两个标记本身）原样完整重抄一遍，不增删改任何字符。`,
      "",
      "【原文】",
      firstRaw,
      "",
      "找不到成对标记时，只回答：未找到",
    ].join("\n"),
  );
  const m3 = extractMarked(extRaw, begin, end);
  if (m3.text.length > 0) {
    log("标记内容由第 3 层提取兜底抄写获得（extracted 标记留痕）");
    const base = extractMarked(firstRaw, begin, end);
    return { text: m3.text, outside: base.outside };
  }
  return null;
}

// ────────────────────────── world 侧工具 ──────────────────────────
// P1-1（v0.1）：所有命令统一经命令包装器执行；rejection 被合成 exitCode=-1 的失败结果，
// 由调用方既有的非零退出码路径收场（stopWithNotice / enterBlocked / 结构化 return）。
// 命令名在每个包装器里都是字面量（契约 §16.3：world.run 的第一个参数必须是编译期字面量；
// 接收命令名参数的通用包装器会让首编译被拒——实测踩坑，见 zcode/workflow/README.md）。
// P1-1（v0.2）：幂等命令的瞬时网络错误经 withRetry 退避重试；发评论非幂等，在
// postComment 里单做「指纹查重后再重试」。
type CmdName = "gh" | "git" | "rm" | "node" | "find";
function cmdRejected(step: string, cmd: CmdName, e: unknown): CmdOutcome {
  const reason = `${step}：world.run(${cmd}, …) 被拒（超时 / spawn 失败 / 输出超限）——${String(e)}`;
  lastCmdFailure = reason;
  log(`world.run 被拒：${reason}`);
  return { exitCode: -1, stdout: "", stderr: reason, rejected: true, cmd };
}
async function runGh(step: string, argv: string[]): Promise<CmdOutcome> {
  try {
    const r = await world.run("gh", argv);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "gh" };
  } catch (e) {
    return cmdRejected(step, "gh", e);
  }
}
async function runGit(step: string, argv: string[]): Promise<CmdOutcome> {
  try {
    const r = await world.run("git", argv);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "git" };
  } catch (e) {
    return cmdRejected(step, "git", e);
  }
}
async function runRm(step: string, argv: string[]): Promise<CmdOutcome> {
  try {
    const r = await world.run("rm", argv);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "rm" };
  } catch (e) {
    return cmdRejected(step, "rm", e);
  }
}

// v0.2（P1-1）：把正文 payload 落临时文件（保险带）——S1 正文写入失败时【情况说明】给出
// 路径，人工可从该文件恢复；同时 S1 写入改用 --body-file（设计 §8 的命令面），避免大正文
// 走单 argv。world.run 无写文件原语，按 facade 用 node -e（命令名是字面量 "node"）。
async function runNodeWriteFile(step: string, filePath: string, content: string): Promise<CmdOutcome> {
  const code =
    "const fs=require('fs');const path=require('path');fs.mkdirSync(path.dirname(process.argv[1]),{recursive:true});fs.writeFileSync(process.argv[1],process.argv[2]);";
  try {
    const r = await world.run("node", ["-e", code, filePath, content]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "node" };
  } catch (e) {
    return cmdRejected(step, "node", e);
  }
}

// v0.5（P0-1）：S2 数据根守卫的三个只读/建目录原语与一个有界 find。
// 复核补丁（缺口 3）：读取结果用 JSON 输出 {ok:true,text}|{ok:false,code}——纯解析在
// parseEnvReadResult 里区分「文件不存在」（ENOENT/ENOTDIR，一次性浅克隆的正常情况）与
// 「其他读错」（权限等——读不了就无法判定数据根，调用方拒绝起服复现），不再把读错读成空串。
async function runNodeReadTextFile(step: string, filePath: string): Promise<CmdOutcome> {
  const code =
    "const fs=require('fs');let r;try{r={ok:true,text:fs.readFileSync(process.argv[1],'utf8')}}catch(e){r={ok:false,code:e.code||'ERR'}}process.stdout.write(JSON.stringify(r))";
  try {
    const r = await world.run("node", ["-e", code, filePath]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "node" };
  } catch (e) {
    return cmdRejected(step, "node", e);
  }
}
// 复核补丁（缺口 3）：批量 stat/realpath——每个候选路径返回 realpath（不存在为空串）与
// 是否目录（在 realpath 上 stat，符号链接在 realpath 这一步就被解开）。检出目录本身也
// 作为候选传入，取它的 realpath 供「检出内/外」判定对账。
async function runNodePathStats(step: string, paths: string[]): Promise<CmdOutcome> {
  const code =
    "const fs=require('fs');const out={};for(const p of process.argv.slice(1)){let real='',isDir=false;try{real=fs.realpathSync(p);isDir=fs.statSync(real).isDirectory()}catch(e){}out[p]={real:real,isDir:isDir}}process.stdout.write(JSON.stringify(out))";
  try {
    const r = await world.run("node", ["-e", code, ...paths]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "node" };
  } catch (e) {
    return cmdRejected(step, "node", e);
  }
}
async function runNodeMkdirTemp(step: string): Promise<CmdOutcome> {
  const code =
    "const os=require('os'),fs=require('fs'),path=require('path');process.stdout.write(fs.mkdtempSync(path.join(os.tmpdir(),'i2r-sandbox-')))";
  try {
    const r = await world.run("node", ["-e", code]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "node" };
  } catch (e) {
    return cmdRejected(step, "node", e);
  }
}
// 复核补丁（缺口 1）：沙箱统一收尾——拿系统临时目录（判定用的根）与安全删除。
async function runNodeTmpDir(step: string): Promise<CmdOutcome> {
  const code = "const os=require('os');process.stdout.write(os.tmpdir())";
  try {
    const r = await world.run("node", ["-e", code]);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "node" };
  } catch (e) {
    return cmdRejected(step, "node", e);
  }
}
// 复核补丁（缺口 1）：沙箱删除的统一入口——先经 safeSandboxRmArg 校验路径（只删系统临时
// 目录之下、带 i2r-sandbox- 前缀的一级路径），rm -rf 不带尾斜杠（路径本身是符号链接时
// 只删链接不进目标，沙箱内指向别处的链接 rm -rf 也不跟随）。删除失败只记日志，不影响
// 主流程（宁可留着不删，也不误删）。
async function removeSandboxDir(step: string, sandboxPath: string): Promise<void> {
  const t = await runNodeTmpDir(step);
  if (t.exitCode !== 0 || t.stdout.trim() === "") {
    log(`${step}：拿不到系统临时目录（node 退出码 ${t.exitCode}${t.rejected ? "，world.run 被拒" : ""}），沙箱留待人工清理：${sandboxPath}`);
    return;
  }
  const argv = safeSandboxRmArg(sandboxPath, t.stdout.trim());
  if (argv === null) {
    log(`${step}：路径不满足安全删除条件（须为系统临时目录下一级的 i2r-sandbox- 前缀目录），跳过删除：${sandboxPath}`);
    return;
  }
  const r = await runRm(step, argv);
  if (r.exitCode !== 0) log(`${step}：沙箱删除失败（rm 退出码 ${r.exitCode}${r.rejected ? "，world.run 被拒" : ""}），留待人工清理：${sandboxPath}`);
  else log(`${step}：复现沙箱已清理：${sandboxPath}`);
}
// 有界改动核查（授权与未授权的外部数据根都查）：find -newer 时间戳文件，2 分钟超时，
// 输出只留尾部（数据根可能很大）。核查失败/超时不致命——写「未能核查」，不虚判。
async function runFind(step: string, root: string, newerThan: string): Promise<CmdOutcome> {
  try {
    const r = await world.run("find", [root, "-type", "f", "-newer", newerThan], { timeoutMs: 120_000, output: { tail: 16_384 } });
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, rejected: false, cmd: "find" };
  } catch (e) {
    return cmdRejected(step, "find", e);
  }
}
// v0.5（P0-1）：对全部外部数据根做有界改动核查——返回逐根结论行（写进复现评论）与
// 「未授权根在复现窗口内出现改动」清单（数据安全事件信号）。授权根的改动是如实披露，
// 未授权根的改动就是事故。
async function auditDataRootChanges(roots: DataRoot[], stampPath: string): Promise<{ lines: string[]; unauthorizedChanged: string[] }> {
  const lines: string[] = [];
  const unauthorizedChanged: string[] = [];
  for (const r of roots) {
    // 复核补丁（缺口 3）：标签带 .env 原值与解析结果（不一致时都列出）；不存在的根 find
    // 必失败，沿用「未能核查」口径（服务可能新建并写入，落点表照样要求有行）。
    const tag = `${r.key}（原值 ${r.raw}${r.path !== r.raw ? `，解析为 ${r.path}` : ""}${r.exists ? "" : "，当前不存在"}，${r.authorized ? "已授权" : "未授权"}）`;
    const f = await runFind("S2 数据根改动核查", r.path, stampPath);
    if (f.exitCode !== 0) {
      lines.push(`- ${tag}：未能核查（find 失败或超时，不致命但未核实）`);
      continue;
    }
    const files = f.stdout.split("\n").map((s) => s.trim()).filter((s) => s !== "");
    if (files.length === 0) {
      lines.push(`- ${tag}：复现窗口内无改动`);
    } else {
      lines.push(`- ${tag}：${files.length} 个文件有改动：${files.slice(0, 10).join("；")}${files.length > 10 ? `…（共 ${files.length} 个）` : ""}`);
      if (!r.authorized) {
        unauthorizedChanged.push(`${tag}：${files.length} 个文件（示例：${files.slice(0, 5).join("；")}）`);
      }
    }
  }
  return { lines, unauthorizedChanged };
}
// 复核补丁（缺口 4）：运行的终态补一次数据根改动核查——复现 ask 返回后立刻做的那次核查
// 查不到「复现员忘停服务」的后续写入（#114 本身就是忘停 pnpm dev）。stopWithNotice /
// enterBlocked 与到达 ready 的返回点经这里兜住；本次运行 S2 未涉及外部数据根时是空操作。
// 超时/失败沿用「未能核查」口径，不算致命；发现未授权根有改动只在情况说明/结论里醒目
// 列出文件清单——程序不回滚（回滚同样是对该数据根的写操作）。
async function finalDataRootAudit(): Promise<{ lines: string[]; unauthorizedChanged: string[] }> {
  if (s2DataRoots.length === 0) return { lines: [], unauthorizedChanged: [] };
  const stampPath = `.scratch/issue-${issueRef}-repro-stamp.md`;
  return await auditDataRootChanges(s2DataRoots, stampPath);
}

// v0.2（P1-1）：两次重试尝试之间的短暂退避。命令名是字面量 "sleep"；sleep 失败或被拒
// 不致命（忽略后继续重试）。
async function runSleep(seconds: string): Promise<void> {
  try {
    await world.run("sleep", [seconds]);
  } catch (e) {
    log(`重试退避 sleep 被拒（忽略，直接进入下一次尝试）：${String(e)}`);
  }
}

// v0.2（P1-1）：幂等命令的命令层重试——瞬时错误最多 CMD_RETRY_CAP 次尝试，两次之间按
// RETRY_BACKOFF_SECONDS 短暂退避；非瞬时错误（标签不存在、422、404 等）原样返回首个
// 失败结果，由调用方既有的停点路径收场。命令名仍在各包装器里保持字面量。
async function withRetry(step: string, once: (label: string) => Promise<CmdOutcome>): Promise<CmdOutcome> {
  let result = await once(step);
  for (let attempt = 2; attempt <= CMD_RETRY_CAP; attempt++) {
    if (!isTransientFailure(result)) break;
    const backoff = RETRY_BACKOFF_SECONDS[attempt - 2];
    log(`${step}：失败属瞬时错误（退出码 ${result.exitCode}，stderr 尾部：${result.stderr.slice(-160)}），退避 ${backoff} 秒后重试（第 ${attempt - 1}/${CMD_RETRY_CAP - 1} 次重试）`);
    await runSleep(backoff);
    result = await once(`${step}（第 ${attempt - 1} 次重试）`);
  }
  return result;
}
async function fetchIssue(): Promise<IssueData | null> {
  // v0.2（P1-1）：读取幂等，瞬时网络错误按命令层重试（最多 3 次尝试）
  const r = await withRetry("读取 issue", (label) =>
    runGh(label, ["issue", "view", issueRef, "-R", repo, "--json", "number,title,state,labels,body,comments"]),
  );
  if (r.exitCode !== 0) return null;
  return parseIssueView(r.stdout);
}
// v0.4（P2-1/P2-2）：postComment 的指针版——返回所发评论的链接（gh issue comment 成功时
// stdout 是评论链接；指纹查重命中时返回已发评论的链接），失败返回空串。供需要评论指针的
// 场景：S0 重整评论的「取代上一条摘要声明」、拆分通报引用方案评论。postComment 保留布尔
// 接口，既有调用点不变。
async function postCommentCapture(titleLine: string, bodyText: string, modelId: string, tailJson: string | null): Promise<string> {
  // v0.3（P2-1）：发布前剥掉 subagent 原样输出、留在正文里的 verdict 尾块——每条评论只
  // 保留本函数在末尾追加的权威尾块，杜绝「一评两尾块」（机器解析取最后一块虽无功能错，
  // 但人读混乱、协议污染）。
  // v0.4（P2-4）：再剥掉正文末尾 subagent 自写的 AI-Agent 署名行——程序追加的权威 footer
  // 保持唯一（连续两轮实跑每条评论双署名双模型名）。
  const clean = stripTrailingAgentFooter(stripVerdictBlocks(bodyText));
  const lines: string[] = [
    titleLine,
    "",
    clean,
    "",
    // P2-10：补齐 §6 三件套的「证据出处」位——本 workflow 的评论正文由判断节点
    // 只读取证后产出、程序原样发布，证据即评论正文本身。
    `AI-Agent: ZCode（issue-to-ready workflow）｜模型：${modelId}｜基线：${baseline}｜证据出处：见本评论正文（判断节点只读取证，程序原样发布）`,
  ];
  if (tailJson !== null) lines.push("", "<!--verdict", tailJson, "-->");
  // v0.2（P1-1）：发评论非幂等——正文末尾附隐藏内容指纹标记（对不含标记的正文做确定性
  // 哈希；标记不含 run.id，GitHub 不渲染）。每次重试前先取回该 issue 的评论，发现带同一
  // 指纹的评论即视为已发出、不再重发，避免瞬时网络错误重试导致重复发评论。
  const core = lines.join("\n");
  const fp = contentFingerprint(core);
  const text = `${core}\n${FINGERPRINT_PREFIX}${fp}-->`;
  const fingerprintMark = `${FINGERPRINT_PREFIX}${fp}-->`;
  const send = (label: string) => runGh(label, ["issue", "comment", issueRef, "-R", repo, "--body", text]);
  let r = await send("发布 issue 评论");
  for (let attempt = 2; attempt <= COMMENT_RETRY_CAP; attempt++) {
    if (r.exitCode === 0) return commentUrlOfOutput(r.stdout);
    if (!isTransientFailure(r)) break; // 非瞬时错误不重试，交既有停点路径
    await runSleep(RETRY_BACKOFF_SECONDS[attempt - 2]);
    const seen = await fetchIssue();
    const hit = seen !== null ? seen.comments.find((c) => c.body.includes(fingerprintMark)) : undefined;
    if (hit !== undefined) {
      log(`评论已带同一内容指纹（${fp}）发出，视为发布成功，不再重发`);
      return hit.url;
    }
    log(`评论发布失败且属瞬时错误（退出码 ${r.exitCode}${r.rejected ? "，world.run 被拒" : ""}），查重后重试（第 ${attempt - 1}/${COMMENT_RETRY_CAP - 1} 次重试）`);
    r = await send(`发布 issue 评论（第 ${attempt - 1} 次重试）`);
  }
  if (r.exitCode !== 0) {
    log(`评论发布失败（gh 退出码 ${r.exitCode}${r.rejected ? "，world.run 被拒" : ""}）：${r.stderr.slice(-500)}`);
    return "";
  }
  // 退出码 0 但 stdout 里取不到评论链接（极少见）：按指纹取回一次，取到用取回的链接
  const seenOnce = await fetchIssue();
  const hitOnce = seenOnce !== null ? seenOnce.comments.find((c) => c.body.includes(fingerprintMark)) : undefined;
  if (hitOnce !== undefined) return hitOnce.url;
  return "";
}
async function postComment(titleLine: string, bodyText: string, modelId: string, tailJson: string | null): Promise<boolean> {
  return (await postCommentCapture(titleLine, bodyText, modelId, tailJson)) !== "";
}

// ────────────────────────── v0.6（#26 缺口 2）：spillover 转出的执行面 ──────────────────────────
// 开 issue 用 gh issue create（命令名字面量，满足契约 §16.3）。gh issue create 非幂等
//（失败重试可能开出重复 issue），故不做命令层重试：失败即停，停止说明提醒人工先核对是否
// 已被开出、确认未开出再重跑。
async function createSpilloverIssue(item: SpilloverItem, labels: string[]): Promise<{ ok: boolean; url: string; stderrTail: string }> {
  const argv = spilloverCreateArgv(repo, item, labels);
  const r = await runGh(`开转出 issue（${item.title.slice(0, 40)}）`, argv);
  if (r.exitCode !== 0) return { ok: false, url: "", stderrTail: r.stderr.slice(-500) };
  const url = issueUrlOfOutput(r.stdout);
  if (url === "") return { ok: false, url: "", stderrTail: `gh 退出码 0 但 stdout 里取不到新 issue 链接（stdout 尾部：${r.stdout.slice(-200)}）` };
  return { ok: true, url, stderrTail: "" };
}
// S3/S5 共用的 spillover 处理：校验（定向重问一次）→ 去重 → 开 issue（≤SPILLOVER_CAP 个）
// → 占位符回填 → 原 issue 发【情况说明】登记去向。校验不过（重问后仍不过）或开 issue 失败
// 返回 stop——方案/修订稿尚未发布（占位符不能带出去），调用点停止并指明原因。
// 返回的 fields 供调用点覆盖 got.fields/got.json（重问可能修正了 spillover 声明，留痕尾块要一致）。
type SpilloverOutcome =
  | { kind: "none"; text: string }
  | { kind: "done"; text: string; fields: Record<string, unknown> | null; created: SpilloverCreated[]; degraded: SpilloverDegraded[] }
  | { kind: "stop"; title: string; lines: string[] };
interface SpilloverCreated {
  title: string;
  url: string;
  decisionCommentId: string;
}
interface SpilloverDegraded {
  title: string;
  existingUrl: string;
  decisionCommentId: string;
}
let spilloverRepoLabels: string[] | null = null; // 运行级 memo：目标仓标签清单（null = 查不到）
async function handleSpillover(
  holder: Agent,
  raw: string,
  fields: Record<string, unknown>,
  payloadText: string,
  comments: IssueCommentData[],
  modelId: string,
): Promise<SpilloverOutcome> {
  let items = parseSpillover(fields);
  let text = payloadText;
  if (items.length === 0) return { kind: "none", text };
  let problems = spilloverProblems(items, comments, text, repo, issueNum);
  if (problems.length > 0) {
    log(`spillover 声明程序校验未过（${problems.length} 项）——定向重问一次`);
    const retryRaw = await holder.ask<string>(spilloverRetryAsk(problems));
    const t2 = extractTail(retryRaw);
    const f2 = t2.json === null ? null : tryParseFields(t2.json);
    const m2 = extractMarked(retryRaw, PLAN_BEGIN, PLAN_END);
    const text2 = m2.text.length > 0 ? m2.text : text;
    const items2 = f2 === null ? [] : parseSpillover(f2);
    const problems2 = f2 === null ? ["重问回答没有合格的 verdict 尾块"] : spilloverProblems(items2, comments, text2, repo, issueNum);
    if (problems2.length > 0) {
      return {
        kind: "stop",
        title: "【情况说明】issue-to-ready 停止：spillover 声明未通过程序校验，未开任何 issue",
        lines: [
          ...problems2,
          "",
          "按 essay-common#26 的边界，程序只允许转出「维护者【拍板记录】里带出来的越界内容」——评论 id 存在、首行是【拍板记录】、原话逐字在评论里，三项齐全才开。校验不过不开 issue；方案/修订稿未发布（避免把占位符发上 issue），可直接重跑。",
        ],
      };
    }
    items = items2;
    text = text2;
    fields = { ...fields, spillover: items2 };
  }
  // 标签可用性（每次运行查一次；查不到就不带标签并在说明里写明）
  if (spilloverRepoLabels === null) {
    const lr = await runGh("读目标仓标签清单（spillover）", labelListArgv(repo));
    spilloverRepoLabels = lr.exitCode === 0 ? parseLabelNames(lr.stdout) : null;
    if (spilloverRepoLabels === null) log("目标仓标签清单读不到——spillover 不带标签开出，去向说明里写明");
  }
  const created: SpilloverCreated[] = [];
  const degraded: SpilloverDegraded[] = [];
  const missingLabels: string[] = [];
  for (let i = 0; i < items.length && i < SPILLOVER_CAP; i++) {
    const it = items[i];
    // 去重：gh issue list --search 做标题去重；同主题已有 open issue 不开新，降级为指向它。
    // 检索失败不拦（按无已知重复处理，去向说明里如实写）。
    let existing: IssueListHit[] = [];
    const sr = await runGh(`转出去重检索（${it.title.slice(0, 30)}）`, issueSearchArgv(repo, it.title));
    if (sr.exitCode === 0) existing = parseIssueList(sr.stdout);
    else log(`去重检索失败（stderr 尾部：${sr.stderr.slice(-200)}）——按无已知重复继续`);
    const dup = existing.find((e) => spilloverDedupHit([e.title], it.title));
    if (dup !== undefined) {
      degraded.push({ title: it.title, existingUrl: dup.url, decisionCommentId: it.decisionCommentId });
      text = text.replace(`{{spill:${i + 1}}}`, dup.url);
      continue;
    }
    const picked = spilloverLabelsFor(it.type, spilloverRepoLabels);
    for (const m of picked.missing) {
      if (!missingLabels.includes(m)) missingLabels.push(m);
    }
    const createdRes = await createSpilloverIssue(it, picked.labels);
    if (!createdRes.ok) {
      return {
        kind: "stop",
        title: "【情况说明】issue-to-ready 停止：转出 issue 创建失败（不静默跳过）",
        lines: [
          `第 ${i + 1} 项（${it.title}）gh issue create 失败；gh stderr 尾部：${createdRes.stderrTail === "" ? "（空）" : createdRes.stderrTail}`,
          `gh issue create 非幂等，程序不做失败重试——请先人工核对该标题是否已被开出（gh issue list -R ${repo} --search "${it.title}" --state open），确认未开出再重跑。`,
          "方案/修订稿未发布（占位符未回填），可直接重跑。",
        ],
      };
    }
    created.push({ title: it.title, url: createdRes.url, decisionCommentId: it.decisionCommentId });
    text = text.replace(`{{spill:${i + 1}}}`, createdRes.url);
    log(`spillover 已开出：${createdRes.url}`);
  }
  // 留痕：原 issue 发【情况说明】登记去向（转出即脱钩：发出后不跟踪后续，协作规范 §6）
  const noticeLines: string[] = [
    "workflow 按维护者 2026-12-10 规则（essay-common #18#discussioncomment-20294033）与协作规范 §7 档二，把维护者【拍板记录】里带出的越界内容转出：",
    "",
  ];
  for (const c of created) {
    noticeLines.push(`- 已开出 ${c.url}（${c.title}）——出处：【拍板记录】评论 id ${c.decisionCommentId}；拍板原话引用与边界见新 issue 正文`);
  }
  for (const d of degraded) {
    noticeLines.push(`- ${d.title}：已有同主题 open issue（${d.existingUrl}），不开新——本项以该 issue 为准（出处：【拍板记录】评论 id ${d.decisionCommentId}）`);
  }
  if (missingLabels.length > 0) {
    noticeLines.push(`- 程序备注：目标仓缺以下标签，开出时未带上（请维护者按需补标）：${missingLabels.join("、")}`);
  }
  noticeLines.push("", "方案/修订稿的「范围外事项及去处」节已登记对应条目。本条为情况说明，不请求动作；转出即脱钩，发出后不跟踪后续（协作规范 §6）。");
  const noticePosted = await postComment("【情况说明】issue-to-ready：拍板越界内容转出登记", noticeLines.join("\n"), modelId, null);
  if (!noticePosted) log("spillover 去向情况说明发布失败（转出 issue 已开出，不受影响）");
  report({ event: "spillover", issue: issueNum, repo, created: created.length, degraded: degraded.length, missingLabels });
  return { kind: "done", text, fields, created, degraded };
}
// ────────────────────────── 标签迁移（v0.5 热修：先加、确认、再摘，全走 REST） ──────────────────────────
// 事故（2026-12-10，essay-product #148/#130）：gh issue edit 用一条命令同时加新标签、摘旧
// 标签，但 gh 2.106 在服务端把两者作为两个并发的 GraphQL mutation 发出
//（pkg/cmd/pr/shared/editable.go / editable_http.go 的 UpdateIssue，源码注释：「Labels are
// updated through discrete mutations to avoid having to replace the entire list of labels」）。
// 当晚加标签侧撞上 GitHub 服务端错误、摘标签侧已成功——issue 落进「没有任何 status 标签」
// 的非法态。迁移改为 REST 四步：加（幂等）→ 确认读回 → 摘（仅确认通过后）→ 终检读回；
// 失败不回滚（回滚同样是写），最坏也只是新旧两个 status 标签并存，绝不再出现「一个都没有」。
interface MoveStatusResult {
  ok: boolean;
  from: string;
  to: string;
  failedStep: string; // ok 时为空串；形如「加 status:ready（POST labels）」
  stderrTail: string; // 失败那一步的 gh stderr 尾部（约 500 字符）
  labels: string[]; // 最近一次成功读回的 issue 真实标签（从未读到时为 []）
  labelsRead: boolean; // 是否成功读回过真实标签
}
// REST 路径与参数的构造是纯函数（进自测名单）：标签名里的冒号等字符在 URL 路径段里必须
// 编码（status:proposal → status%3Aproposal）；POST 的标签值走表单字段，不编码。
function encodeLabelPath(label: string): string {
  return encodeURIComponent(label);
}
function addLabelArgv(repo: string, num: number, label: string): string[] {
  return ["api", "-X", "POST", `repos/${repo}/issues/${num}/labels`, "-f", `labels[]=${label}`];
}
// 读回走 issue 本体的 labels 字段（--jq 每行一个名字）——专用 /labels 端点默认每页 30 条，
// issue 本体带全量标签，不漏页。
function issueLabelsArgv(repo: string, num: number): string[] {
  return ["api", `repos/${repo}/issues/${num}`, "--jq", ".labels[].name"];
}
function removeLabelArgv(repo: string, num: number, label: string): string[] {
  return ["api", "-X", "DELETE", `repos/${repo}/issues/${num}/labels/${encodeLabelPath(label)}`];
}
function parseLabelNames(stdout: string): string[] {
  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}
// issue 上全部 status:* 标签（按序）——入口用它判「零个 / 恰一个 / 多个并存」。
function statusLabelsOf(labels: string[]): string[] {
  return labels.filter((l) => l.startsWith("status:"));
}
// 终检：恰好一个 status:* 标签且就是目标，才算迁移成功。
function finalStatusCheck(labels: string[], toStatus: string): boolean {
  const sts = statusLabelsOf(labels);
  return sts.length === 1 && sts[0] === `status:${toStatus}`;
}
// 「加成功才摘」的决策：from 为空（首次打标签）或 from 等于 to（重打同一标签）都不摘。
function shouldRemoveOldLabel(fromStatus: string, toStatus: string): boolean {
  return fromStatus !== "" && fromStatus !== toStatus;
}
// 摘旧标签时旧标签本就不在（已被人工摘掉 / 上次中断残留），REST 返回 404——按「已经摘掉」
// 处理，不算失败。只豁免 404 / Not Found，422 等参数错误不豁免。
function removedLabelAbsent(stderr: string): boolean {
  const hay = stderr.toLowerCase();
  return hay.includes("404") || hay.includes("not found");
}
// 「当前停在」的如实表述——只按读回的真实标签说话，读不回就明说（v0.5 热修：迁移失败的
// 停止说明不再用脚本自己的认知冒充现状）。
function realStatusLabel(res: MoveStatusResult): string {
  if (!res.labelsRead) return "读不到真实标签（读回失败）";
  const sts = statusLabelsOf(res.labels);
  if (sts.length === 0) return "没有 status 标签（读回为空）";
  if (sts.length > 1) return `多个 status 标签并存（${sts.join("、")}）`;
  return sts[0];
}
async function readIssueLabelsStep(purpose: string): Promise<{ readOk: boolean; labels: string[]; stderrTail: string }> {
  const argv = issueLabelsArgv(repo, issueNum);
  const r = await withRetry(`读回 issue 标签（${purpose}）`, (label) => runGh(label, argv));
  if (r.exitCode !== 0) return { readOk: false, labels: [], stderrTail: r.stderr.slice(-500) };
  return { readOk: true, labels: parseLabelNames(r.stdout), stderrTail: "" };
}
// v0.5 热修：迁移四步走。①加（REST POST labels；对已存在的标签幂等）；②确认——读回真实
// 标签，新标签必须在；③摘（REST DELETE labels/<URL 编码旧名>；仅当 from 非空、≠to 且上一步
// 确认通过；404 按已摘掉处理）；④终检——再读回，恰好一个 status:* 且就是目标才算成功。
// 每步经 withRetry（瞬时错误退避重试，GitHub 服务端错误「Something went wrong」在列）；
// 任何一步最终失败不回滚，返回结构化结果（失败步、stderr 尾部、读回的真实标签）。
async function moveStatus(fromStatus: string, toStatus: string): Promise<MoveStatusResult> {
  const toLabel = `status:${toStatus}`;
  const fromLabel = `status:${fromStatus}`;
  // ① 加
  const addArgv = addLabelArgv(repo, issueNum, toLabel);
  const add = await withRetry(`迁移状态标签·加 ${toLabel}`, (label) => runGh(label, addArgv));
  if (add.exitCode !== 0) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `加 ${toLabel}（POST labels）`, stderrTail: add.stderr.slice(-500), labels: [], labelsRead: false };
  }
  // ② 确认：读回真实标签，新标签必须在
  const confirmR = await readIssueLabelsStep(`确认 ${toLabel} 已在`);
  if (!confirmR.readOk || !confirmR.labels.includes(toLabel)) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `确认 ${toLabel} 已在（读回）`, stderrTail: confirmR.stderrTail, labels: confirmR.labels, labelsRead: confirmR.readOk };
  }
  // ③ 摘：只有 from 非空、≠to、且确认通过才摘
  if (shouldRemoveOldLabel(fromStatus, toStatus)) {
    const rmArgv = removeLabelArgv(repo, issueNum, fromLabel);
    const rm = await withRetry(`迁移状态标签·摘 ${fromLabel}`, (label) => runGh(label, rmArgv));
    if (rm.exitCode !== 0 && !removedLabelAbsent(rm.stderr)) {
      return { ok: false, from: fromStatus, to: toStatus, failedStep: `摘 ${fromLabel}（DELETE labels/<名>）`, stderrTail: rm.stderr.slice(-500), labels: confirmR.labels, labelsRead: true };
    }
  }
  // ④ 终检：恰好一个 status:* 标签且就是目标
  const finalR = await readIssueLabelsStep("终检");
  if (!finalR.readOk) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: "终检读回", stderrTail: finalR.stderrTail, labels: confirmR.labels, labelsRead: true };
  }
  if (!finalStatusCheck(finalR.labels, toStatus)) {
    return { ok: false, from: fromStatus, to: toStatus, failedStep: `终检（issue 上应恰好一个 status:* 标签且为 ${toLabel}）`, stderrTail: "", labels: finalR.labels, labelsRead: true };
  }
  return { ok: true, from: fromStatus, to: toStatus, failedStep: "", stderrTail: "", labels: finalR.labels, labelsRead: true };
}
// v0.2（P1-1）：S1 正文写入（幂等）——先落临时文件（保险带：失败时【情况说明】给出路径，
// 人工可从该文件恢复），再用 --body-file 写入；瞬时网络错误按命令层重试。
async function writeIssueBody(text: string): Promise<{ ok: boolean; exitCode: number; backupPath: string; stderrTail: string; rejected: boolean }> {
  const backupPath = `.scratch/issue-${issueRef}-body.md`;
  const backup = await runNodeWriteFile("S1 新正文落临时文件", backupPath, text);
  if (backup.exitCode !== 0) {
    return { ok: false, exitCode: backup.exitCode, backupPath, stderrTail: backup.stderr.slice(-300), rejected: backup.rejected };
  }
  const r = await withRetry("写入 issue 正文", (label) => runGh(label, ["issue", "edit", issueRef, "-R", repo, "--body-file", backupPath]));
  return { ok: r.exitCode === 0, exitCode: r.exitCode, backupPath, stderrTail: r.stderr.slice(-300), rejected: r.rejected };
}
async function snapshotCheckout(): Promise<string | null> {
  if (checkout === "") return null;
  const r = await runGit("checkout 只读守卫快照", ["-C", checkout, "status", "--porcelain"]);
  if (r.exitCode !== 0) return null;
  return r.stdout;
}
function diffLinesOf(statusOut: string): string {
  const files: string[] = [];
  for (const line of statusOut.split("\n")) {
    const t = line.trim();
    if (t !== "") files.push(t);
  }
  return files.length === 0 ? "（列不出差异文件）" : files.slice(0, 20).join("；");
}

// ────────────────── S2 数据根落点守卫（v0.5 P0-1：默认拒绝、显式授权） ──────────────────
// 事故（第 4 次尝试）：REPRO_SYSTEM 红线只禁 agent 自己执行写操作，复现员起的 dev 服务经
// 检出 .env 的数据键写动了部署库（412 行）——「提示词写了红线、agent 自认为没写、服务写了」。
// 程序守卫三层：① 只读解析检出 .env，把解析后落在检出 realpath 之外的键列为外部数据根
//（含经检出内符号链接指到检出外的、与当前不存在的——服务可能新建后写入）；② 未授权 →
// 强制沙箱 + 阳性对照，授权 → 如实落点；③ 报告落点表程序解析校验 + 复现后与运行终态
// 两轮有界改动核查（时间戳文件 + find -newer）。
// 只解析 KEY=VALUE 行（跳过注释与空行；支持 `export ` 前缀与行内注释；去引号）；解析不了
// 的输入返回空数组——调用方把「未解析」如实写进 ask 与日志，不虚构解析结果。
// 复核补丁（缺口 3）：export 前缀与行内注释都会让键漏判，漏判时守卫整体无声——全部纳入解析。
function stripInlineComment(value: string): string {
  // 行内注释：引号外、空白之后的 # 起到行尾（引号内的 # 与紧贴值的 # 属于值本身）
  let quote: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i] ?? "";
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && i > 0 && /\s/.test(value[i - 1] ?? "")) return value.slice(0, i).trim();
  }
  return value.trim();
}
function parseEnvEntries(envText: string): EnvEntry[] {
  const out: EnvEntry[] = [];
  for (const lineRaw of envText.split("\n")) {
    let line = lineRaw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (/^export\s+/.test(line)) line = line.replace(/^export\s+/, "").trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = stripInlineComment(line.slice(eq + 1));
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1);
    }
    if (key === "" || value === "") continue;
    out.push({ key, value });
  }
  return out;
}
// 复核补丁（缺口 2）：沙箱总体积上限（1 GiB）——复现所需数据超过上限或搬不进沙箱时如实报
// reproduced=false 并写明缺什么数据，不得用硬链接/符号链接凑体积绕过（契约写进 ask 文本与
// REPRO_SYSTEM；REPRO_SYSTEM 里的「1 GB」措辞与本常量保持一致）。
const SANDBOX_MAX_BYTES = 1_073_741_824;
// 复核补丁（缺口 3）：值「像路径」——以 /、./、../ 开头或含路径分隔符。相对检出目录的
// 数据键（如 ./corpus、../out）同样按数据根候选解析，不再只认绝对路径。
function looksLikePathValue(v: string): boolean {
  return v.startsWith("/") || v.startsWith("./") || v.startsWith("../") || v.includes("/");
}
// POSIX 路径的字面归一（纯函数，不碰文件系统）：叠斜杠折叠、解析 . 与 ..。供「不存在的
// 路径求不了 realpath」时按解析出的绝对路径参与判定——../ 穿越检出目录不会误判成检出内。
function normalizePosixPath(p: string): string {
  const abs = p.startsWith("/");
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!abs) out.push("..");
      continue;
    }
    out.push(seg);
  }
  const joined = out.join("/");
  return abs ? `/${joined}` : joined === "" ? "." : joined;
}
// .env 值 → 候选绝对路径：绝对路径原样归一；相对值相对检出目录解析。
function envPathCandidate(value: string, workDir: string): string {
  const v = value.trim().replace(/\/+$/, "");
  if (v === "") return "";
  if (v.startsWith("/")) return normalizePosixPath(v);
  if (workDir === "") return "";
  return normalizePosixPath(`${workDir.replace(/\/+$/, "")}/${v}`);
}
// 全部候选（去重、只留绝对路径）——作为传给 runNodePathStats 批量 stat/realpath 的键序；
// externalDataRoots 用同一套函数取候选，保证 stats 的键与查找键一一对应。
function envPathCandidates(entries: EnvEntry[], workDir: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (!looksLikePathValue(e.value)) continue;
    const cand = envPathCandidate(e.value, workDir);
    if (cand === "" || !cand.startsWith("/") || seen.has(cand)) continue;
    seen.add(cand);
    out.push(cand);
  }
  return out;
}
// 外部数据根 = 解析（含 realpath）后落在检出 realpath 之外的键——不管它当前是否存在。
// 复核补丁（缺口 3）：检出里确有符号链接指到检出外的数据目录，按字符串比较会被当成检出
// 内部而不设防——判定一律对 realpath 结果做（realpath 由程序经 runNodePathStats 批量求出，
// 纯函数不做 IO；求不了 realpath 的用解析出的绝对路径）；不存在的根也入列（服务可能新建）。
// authorized = 命中 allowDataRoots（前缀匹配，路径去尾斜杠归一；解析后路径与 .env 原值任一
// 命中即可——原值是用户在参数里亲手写的路径）。
function externalDataRoots(entries: EnvEntry[], workDir: string, workDirReal: string, stats: Record<string, { real: string; isDir: boolean }>, allowRoots: string[]): DataRoot[] {
  const out: DataRoot[] = [];
  const seenKeys = new Set<string>();
  const insideBase = (workDirReal !== "" ? workDirReal : workDir).replace(/\/+$/, "");
  for (const e of entries) {
    if (seenKeys.has(e.key)) continue;
    if (!looksLikePathValue(e.value)) continue;
    const cand = envPathCandidate(e.value, workDir);
    if (cand === "" || !cand.startsWith("/")) continue;
    const st = stats[cand];
    const real = st !== undefined && st.real !== "" ? normalizePosixPath(st.real) : "";
    const resolved = real !== "" ? real : cand;
    if (insideBase !== "" && (resolved === insideBase || resolved.startsWith(`${insideBase}/`))) continue;
    seenKeys.add(e.key);
    const hit = (p: string): boolean => allowRoots.some((a) => a !== "" && (p === a || p.startsWith(`${a}/`)));
    const authorized = hit(resolved) || hit(e.value.trim().replace(/\/+$/, ""));
    out.push({ key: e.key, path: resolved, raw: e.value.trim(), exists: real !== "", authorized });
  }
  return out;
}
// 复核补丁（缺口 1）：沙箱删除的纯判定——只允许「系统临时目录之下、单层、i2r-sandbox-
// 前缀、前缀后缀非空」的路径，返回 rm 的 argv。rm -rf 不带尾斜杠：路径本身是符号链接时
// 只删链接不进目标，沙箱内指向别处的链接 rm -rf 同样不跟随；尾斜杠在判定前剥掉，保证进
// argv 的路径不带尾斜杠。不满足条件返回 null——宁可留着不删，也不误删。
function safeSandboxRmArg(sandboxPath: string, tmpRoot: string): string[] | null {
  const p = sandboxPath.trim().replace(/\/+$/, "");
  const root = tmpRoot.trim().replace(/\/+$/, "");
  if (p === "" || root === "" || p === root) return null;
  if (!p.startsWith(`${root}/`)) return null;
  const base = p.slice(root.length + 1);
  const prefix = "i2r-sandbox-";
  if (base.includes("/") || !base.startsWith(prefix) || base.length <= prefix.length) return null;
  return ["-rf", p];
}
// 复核补丁（缺口 3）：runNodeReadTextFile 的 JSON 结果解析——三种走向由纯函数判定：
// ok（正常解析）/ missing（ENOENT/ENOTDIR＝文件不存在，一次性浅克隆的正常情况，不设防）/
// error（权限等其他读错——读不了就无法判定数据根，调用方拒绝起服复现）。stdout 不是合法
// JSON（node 本身失败）也按 error 处理。
function parseEnvReadResult(stdout: string): EnvReadResult {
  try {
    const j = JSON.parse(stdout) as { ok?: unknown; text?: unknown; code?: unknown };
    if (j.ok === true && typeof j.text === "string") return { status: "ok", text: j.text, code: "" };
    if (j.ok === false && typeof j.code === "string") {
      if (j.code === "ENOENT" || j.code === "ENOTDIR") return { status: "missing", text: "", code: j.code };
      return { status: "error", text: "", code: j.code };
    }
    return { status: "error", text: "", code: "ERR" };
  } catch {
    return { status: "error", text: "", code: "ERR" };
  }
}
// 解析复现报告里的落点表行（格式在 reproAsk 固定声明）：- 键名｜原值：<from>｜实际：<to>
function parseLandingTable(body: string): LandingRow[] {
  const rows: LandingRow[] = [];
  for (const line of body.split("\n")) {
    const m = /^\s*[-*]\s*([^｜\n]+)｜原值：(.+?)｜实际：(.+?)\s*$/.exec(line);
    if (m !== null) rows.push({ key: m[1].trim(), from: m[2].trim(), to: m[3].trim() });
  }
  return rows;
}
// 落点表的程序校验（「不能只靠提示词」）：unauthorizedHits = 连到了未授权的既有数据根
//（不接受结论、按数据安全事件处理）；problems = 缺行 / 沙箱模式落点违规 / 缺阳性对照
//（定向重问一次）。授权模式只拦未授权连用，其余落点如实记录即可。
function landingTableProblems(body: string, roots: DataRoot[], sandboxDir: string, reproduced: boolean): LandingCheck {
  const problems: string[] = [];
  const unauthorizedHits: string[] = [];
  const byKey = new Map<string, LandingRow>();
  for (const r of parseLandingTable(body)) byKey.set(r.key, r);
  const sandboxMode = sandboxDir !== "";
  for (const root of roots) {
    const row = byKey.get(root.key);
    if (row === undefined) {
      // 复核补丁（缺口 3）：「原值」按 .env 里的原值写（root.raw），不再是解析后的路径
      problems.push(`落点表缺少数据键 ${root.key}（原值 ${root.raw}）`);
      continue;
    }
    const to = row.to.trim().replace(/\/+$/, "");
    const inRoot = to === root.path || to.startsWith(`${root.path}/`);
    if (inRoot && !root.authorized) {
      unauthorizedHits.push(`数据键 ${root.key} 的实际落点（${to}）在其未授权数据根（${root.path}）内——服务连到了未授权的既有数据根`);
      continue;
    }
    if (sandboxMode) {
      const inSandbox = to === sandboxDir || to.startsWith(`${sandboxDir}/`);
      if (!inSandbox && !(root.authorized && inRoot)) {
        problems.push(`数据键 ${root.key} 的实际落点（${to}）不在程序沙箱（${sandboxDir}）下——沙箱模式必须把数据键覆盖到沙箱内${root.authorized ? "，或写明按授权数据根原值连用" : ""}`);
      }
    }
  }
  // 假复现防线：#120 的现象是「返回空」，空沙箱同样返回空。沙箱模式报 reproduced=true 必须
  // 给阳性对照——一个「沙箱里已有数据、已知能返回非空结果」的对照查询及其结果。
  if (sandboxMode && reproduced && /阳性对照：\S/.test(body) === false) {
    problems.push("沙箱模式下 reproduced=true，但报告缺少「阳性对照：」一行——须给出沙箱内已知能返回非空结果的对照查询及其结果；给不出对照或数据无法在沙箱内具备时，reproduced 必须如实报 false");
  }
  return { problems, unauthorizedHits };
}
// S2 复现 ask 的「数据根落点」注入块（步骤 0）。parseNote 是程序对 .env 解析情况的如实说明
//（解析不了写「未解析」，不虚构）；external 为空时也保留落点表要求（报告须声明无外部键）。
function dataRootsAskBlock(parseNote: string, external: DataRoot[], sandboxDir: string): string {
  const lines: string[] = [`步骤 0（数据根落点——程序已只读解析工作目录的 .env；${parseNote}）：`];
  if (external.length === 0) {
    lines.push("   - 未检出指向检出之外的数据键（含经符号链接指向检出外的与当前不存在的路径）。");
  } else {
    for (const r of external) {
      lines.push(
        `   - ${r.key} → 原值 ${r.raw}${r.path !== r.raw ? `（解析为 ${r.path}）` : ""}（检出之外的${r.exists ? "已存在目录" : "路径，当前不存在——服务可能在该处新建并写入，同样设防"}；${r.authorized ? "本次已列入授权白名单，可按原值连用" : "未授权——禁止让服务连接或写入，必须覆盖为下方沙箱内路径"}）`,
      );
    }
  }
  if (sandboxDir !== "") {
    const gb = Math.round(SANDBOX_MAX_BYTES / (1024 * 1024 * 1024));
    lines.push(`   - 沙箱目录（程序已创建）：${sandboxDir}。起服前必须把上列每个数据键（以及配置链里其他会写数据根的键）导出覆盖到该沙箱下的子目录，再启动服务。`);
    // 复核补丁（缺口 2）：沙箱契约——只能放拷贝、禁链接充当可写库、总体积上限。
    lines.push("   - 沙箱里的数据只能是拷贝：禁止用硬链接（如 cp -al、不带 -s 的 ln）或指向真实数据根/检出外路径的符号链接充当沙箱里的库或数据目录——链接上的写会穿透到真实文件；用链接冒充拷贝按连用未授权数据根处理。");
    lines.push(`   - 沙箱总体积上限 ${gb} GB：复现所需数据超过上限或搬不进沙箱时，不要拷贝、不要用链接绕过，reproduced 如实报 false 并写明缺什么数据。`);
    lines.push("   - 阳性对照（沙箱模式必做）：给出一个「沙箱里已有数据、已知能返回非空结果」的对照查询及其结果（写成「阳性对照：<查询> → <结果>」）；给不出对照、或复现所需数据无法在沙箱内具备，就如实报 reproduced=false 并写明差异——沙箱空数据下的「返回空」与被复现 bug 的现象相同，不得当作复现成功。");
  }
  return lines.join("\n");
}
// P0-1 定向重问：只修落点表/阳性对照的格式问题，不重跑复现、不改已核实的事实。
function reproRetryAsk(problems: string[], sandboxMode: boolean): string {
  return [
    "你上一条复现回答未通过程序的数据根落点校验：",
    ...problems.map((p, i) => `${i + 1}. ${p}`),
    "",
    "落点表格式（每键一行，程序逐行解析）：`- 键名｜原值：<原值>｜实际：<实际生效值>`；实际生效值以真实发生的为准。",
    ...(sandboxMode
      ? [
          "沙箱模式：reproduced=true 必须有「阳性对照：<查询> → <结果>」一行；若复现所需数据无法在沙箱内具备、或你实际没能完成沙箱化，把 reproduced 如实改报 false 并写明差异。",
        ]
      : []),
    "请只修正落点表与阳性对照的如实记载，不重跑服务、不改变已核实的现象与结论；若实际连用了未授权数据根，必须如实写出。保持尾块格式（字段不变）。",
  ].join("\n");
}

// 每步开工前重读 issue 真实状态（黑板：可续跑、外部改动即停）。返回 IssueData 或错误说明。
async function precheck(expected: string): Promise<IssueData | string> {
  const d = await fetchIssue();
  if (d === null) return "读取 issue 失败（gh 调用失败或返回不可解析）";
  if (d.state !== "open") return `issue 已不是 open（state=${d.state}）`;
  const s = statusOf(d.labels);
  if (s !== expected) {
    return `status 标签被外部改动：期望 status:${expected}，实际 ${s === "" ? "（无 status 标签）" : `status:${s}`}，停止以免和别人打架`;
  }
  return d;
}

// ────────────────────────── 路由表（程序硬编码，essay-common #18 §3） ──────────────────────────
function statusOfStep(s: Step): string {
  switch (s) {
    case "S0":
      return "new";
    case "S1":
      return "clarifying";
    case "S2":
      return "reproducing";
    case "S3":
      return "proposal";
    case "S4":
      return "proposal-review";
    case "S5":
      return "proposal-revising";
    case "S6":
      return "gate";
  }
  return "gate";
}
function buildQueue(status: string, isBug: boolean, transfer: boolean): Step[] {
  // P1-2：转办 task 只在 new/clarifying 走轻流程队列；中间状态切入的由入口直通 ready，不进循环
  if (transfer) {
    return status === "new" ? ["S0", "S1"] : status === "clarifying" ? ["S1"] : [];
  }
  const review: Step[] = ["S4", "S6"];
  const plan: Step[] = transfer ? [] : ["S3", "S4", "S6"];
  const repro: Step[] = isBug && !transfer ? ["S2", "S3", "S4", "S6"] : plan;
  switch (status) {
    case "new":
      return ["S0", "S1", ...repro];
    case "clarifying":
      return ["S1", ...repro];
    case "reproducing":
      return [...repro];
    case "proposal":
      return [...plan];
    case "proposal-review":
      return [...review];
    case "proposal-revising":
      // v0.6（P2-1）：v0.5 的 ["S5","S4","S6"] 与 S5 末尾的 queue.unshift("S4") 叠加成两个 S4，
      // 从修订状态续跑必多跑一轮评审（#130 实测白跑约 840 万 token）。S5 完成时的 unshift 恰好
      // 补上唯一一次 S4，入口只排 S5；运行内 S4→S5 路径不受影响（[S4,S6] → shift S4 → [S6]
      // → unshift S5 → [S5,S6] → unshift S4 → [S4,S6]）。S5 的 unshift 不改（从评审走进 S5
      // 的路径是对的）。
      return ["S5", "S6"];
    case "gate":
      return ["S6"];
    default:
      return ["S6"];
  }
}
function queueForTarget(target: string, isBug: boolean): Step[] {
  switch (target) {
    case "clarifying":
      return isBug ? ["S1", "S2", "S3", "S4", "S6"] : ["S1", "S3", "S4", "S6"];
    case "reproducing":
      return ["S2", "S3", "S4", "S6"];
    case "proposal":
      return ["S3", "S4", "S6"];
    case "proposal-review":
      return ["S4", "S6"];
    default:
      return ["S4", "S6"];
  }
}

// ────────────────────────── subagent persona（角色＋判断标准＋只读约束＋尾块义务） ──────────────────────────
const INTENT_SYSTEM = [
  "你是 issue 意图整理员。把提报内容整理成下游能用的意图摘要：只整理，不补写，不替提报人发明需求，不替维护者拍板。",
  // v0.3（P2-3）：gaps 口径收紧——宽口径 gap 会被回填进 S1 生成无谓的「待补」节，
  // 最终喂出误判（v0.2 实跑：拍板出处回链被当 gap，最终触发误判 blocked）。
  "gaps 只列会挡住下游开工的缺口（协作规范 §4.2 本类型必要要素的缺口）；本类型要素表不要求的佐证（如 task 不要求拍板出处回链、非 discussion 转化件的拍板出处）不是缺口，不列进 gaps。",
  "只读工作：可以用只读命令（gh 读接口、git、cat 等），禁止执行任何 gh 写命令（评论/编辑/打标签），禁止创建、修改、删除任何文件。",
  "你的每次回答末尾必须有 <!--verdict ...--> 尾块，没有尾块视为未完成。如果任务无法完成或指令互相矛盾，如实说明并停下，不要编造。",
].join("");

const INTENT_CHECK_SYSTEM = [
  "你是意图核对员，与整理者互不通气、独立判断。只做一件事：比对「意图摘要」与「提报原文」是否一致——摘要有没有歪曲、遗漏或添加提报人没写的内容。",
  "只读工作：禁止执行任何 gh 写命令，禁止改任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。拿不准就如实报 consistent=false，不要放行。",
].join("");

const BODY_WRITER_SYSTEM = [
  "你是 issue 正文编制员。把 issue 正文改写成「下游拿着就能开工、不回头问提报人」的版本。",
  "铁律：提报人原文必须完整保留——原样放入新正文最开头的 <details><summary>提报人原文（完整保留）</summary>……</details> 折叠块，不得删改、不得转写；你只在其后追加结构化章节。缺的信息如实标「待补」，绝不虚构；确实补不了的待补项，写明「无法从现有材料补齐」及具体理由。",
  // v0.3（P1-3）：范围上限——v0.2 实跑里编制员给 task 新增了 bug 型才有的「验收口径
  //（红转绿）」节并编造了原文没有的红基线断言（其核实材料根本不在读取白名单内）；
  // ask 有禁令但没有可核查的边界，上游收紧比下游拦截便宜。
  "范围上限：只按本类型的要素模板重排和补全——不新增模板以外的章节，不新增提报人原文没有的事实陈述；确需补充的可核事实必须给出出处（issue 原文、评论，或文件行号），给不出出处的删掉或如实标「待补」，绝不编造。",
  // v0.2（P1-4）：读取白名单——编制是重排既有文本，读取范围必须收敛，禁止全仓探索
  //（首版实跑里编制员烧掉 310 万 token 的另一半根因就是读取无界）。
  "读取白名单（只准读下列材料，其余一律不读）：① 两份规则文件（AGENTS.md 与协作规范.md）；② issue 本体（gh issue view 的正文与标签）；③ 任务指令里程序注入的材料；④ 仅当 issue 正文点名了具体文件路径时才可打开那些文件，至多 5 个。禁止全仓搜索（grep / rg / 目录漫游），禁止打开未点名的文件，禁止浏览目录结构。",
  "只读工作：禁止执行任何 gh 写命令（issue 正文由程序代写），禁止创建、修改、删除任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const CHECKLIST_SYSTEM = [
  "你是要素清单核对员，与编制者互不通气，只看给到的这份正文本身，不读 issue 的其他内容。",
  "逐项对照协作规范 §4.2 里该类型的必要要素，判定「下游拿着它开工是否还要回头问人」。宁可报缺，不可放水。",
  // v0.3（P1-2）：范围上限——第 1 次要素核对实跑 vite＋全量锚点＋全仓 grep 烧掉 143 万
  // token（占整轮约 68%）。核对员是唯一的质量闸，模型不降档（与编制员同档会共享盲区），
  // 省钱从范围上省：默认只读静态核验。
  "范围上限：只核必要要素是否齐备、能否让施工者不问人开工；对要素判定直接引用的行号锚点做抽查（至多 5 处，不逐条全核）；不实跑构建或工具链（实跑取证是复现环节的事）；发现编制员新增了提报人原文没有的事实陈述时，如实核验，核不实的判 ❌ 打回。",
  "只读工作：禁止执行任何 gh 写命令，禁止改任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const REPRO_SYSTEM = [
  "你是 bug 复现员。严格按 issue 正文里的复现步骤实跑取证，判定 bug 是否真实存在。零代码改动是硬约束。",
  "红线：禁止对任何数据根或数据库执行写操作；禁止 migration、sweep、docker compose 变更；禁止改任何已有检出、worktree 或工作目录里的文件（运行产生的临时产物放系统临时目录或用后删除，不得留在工作目录）；禁止执行任何 gh 写命令。",
  // v0.5（P0-1）：服务进程写库等同于你写库——第 4 次尝试里复现员起的 dev 服务经检出 .env
  // 的数据键写动了部署库，红线只禁 agent 自己动手拦不住它起的服务。
  "数据安全红线：服务进程写库等同于你写库。起服前必须确认服务会写哪个数据根：凡会让服务写数据库/备份/语料/模型目录的 env 键，一律先按任务指令里的「数据根落点」覆盖为程序指定的沙箱路径再起服；未获本次授权的既有数据根，禁止让服务连接或写入；无法沙箱化就如实报 reproduced=false 并停，不得对着既有数据根起服。",
  // 复核补丁（缺口 2）：沙箱里只能放拷贝，禁用链接充当可写库（写会穿透到真实文件）；
  // 体积上限 1 GB（与 SANDBOX_MAX_BYTES 常量保持一致）——数据搬不进沙箱就如实报 false，
  // 不得用链接绕过。
  "沙箱契约：沙箱里的数据只能是拷贝——禁止用硬链接（如 cp -al、不带 -s 的 ln）或指向真实数据根/检出外路径的符号链接充当沙箱里的库或数据目录，链接上的写会穿透到真实文件，用链接冒充拷贝按连用未授权数据根处理；沙箱总体积上限 1 GB，复现所需数据超过上限或搬不进沙箱时，不要拷贝、不要用链接绕过，如实报 reproduced=false 并写明缺什么数据。",
  "可以按复现步骤启动本地 dev 服务，但只许监听回环地址（127.0.0.1/localhost）。",
  "步骤跑不通就如实报 reproduced=false 并写清差异（版本/环境/数据），不得即兴换路。返回前必须终止你启动的所有进程，并在报告里列出（PID、端口）与清理结果。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。如果指令互相矛盾或环境无法满足红线，如实说明并停下。",
].join("");

const PLANNER_SYSTEM = [
  "你是方案编制者，为 issue 编制施工方案：取舍点＋验收映射，写到评审者能逐条核验、施工者拿到就能开工的程度。",
  "只出方案：不写代码、不打标签、不拍板、不评审自己的方案。每条事实断言必须自己用只读命令核实过才能写进方案；issue 里的描述和别人评论里的结论都不算已核实。",
  "只读工作：禁止执行任何 gh 写命令（评论与正文由程序代发），禁止改任何文件；对检出与代码只读。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。方案做不出来或指令矛盾时如实说明，不要硬编。",
].join("");

const LEAD_REVIEWER_SYSTEM = [
  "你是方案评审员，跨轮保持同一把评级标尺。对 issue 里的最新方案做分级评审：P0＝挡方案、必修再审；P1＝必修必再审（无维持、无转出）；P2＝知会补充、不进终止计数。级别锚点以目标仓库现行协作规范 §5 为准，动笔前先读文件，不凭记忆。",
  "纪律：定级由动作定义、不由形容词；宁可错放 P2 不虚标 P0；上轮定 P2 的条目不得升格回锅，除非出现够到锚点的新事实；复现纪律：P0 / P1 候选意见涉及的事实断言必须自己用只读命令复现，其余与上轮已核且本轮未碰的面抽查至多 5 处（不逐条全核），禁止引用编制者的核验结论；每条意见四件套：级别＋漏洞断言＋为什么＋可执行改法。",
  "只读工作：禁止执行任何 gh 写命令，禁止改任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const FRESH_REVIEWER_SYSTEM = [
  "你是全新评审员，没有见过之前的评审轮次，独立判断、不受此前意见影响。对 issue 里的最新方案做分级评审：P0＝挡方案、必修再审；P1＝必修必再审（无维持、无转出）；P2＝知会补充、不进终止计数。级别锚点以目标仓库现行协作规范 §5 为准，动笔前先读文件，不凭记忆。",
  "纪律：定级由动作定义、不由形容词；宁可错放 P2 不虚标 P0；复现纪律：P0 / P1 候选意见涉及的事实断言必须自己用只读命令复现，其余面抽查至多 5 处（不逐条全核），禁止引用编制者的核验结论；每条意见四件套：级别＋漏洞断言＋为什么＋可执行改法。",
  "只读工作：禁止执行任何 gh 写命令，禁止改任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const GATE_SYSTEM = [
  "你是 gate 流程检查员：独立只读会话，不是方案编制者，与评审员是两顶帽子。只查流程是否闭合——意图要素、验收映射、未闭合的 P0/P1、待拍板条目的【拍板记录】闭合；不评价方案优劣，不提新意见。",
  // v0.5（P1-1）：口径与程序校验一致——清单行一个括号一个引用；✅ 只出现在清单行。
  "检查清单以目标仓库现行协作规范 §8 与 §4.2 为准，动笔前先读文件。「清单：」节里以 ✅ 开头的行，行末括号里放且只放一个引用——issue 正文的章节名原文，或一条评论的完整链接；✅ 只允许出现在清单行里，清单之外的叙述（实跑记录、结论、欠账）不用 ✅，核实过的事实用文字表述（如「属实」）；引用必须真实存在，引用不存在的 ✅ 视为假 ✅。",
  "只读工作：禁止执行任何 gh 写命令，禁止改任何文件。",
  "回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const EXTRACT_SYSTEM = [
  "你只做信息提取，不做任何判断、不重写结论、不补全内容。从给定的回答原文中逐字段定位取值，每个取出的值都必须附上一字不改的原文支持引用；找不到的字段值置 null。",
  "禁止执行任何命令，禁止改任何文件。回答末尾必须有 <!--verdict ...--> 尾块，没有视为未完成。",
].join("");

const MARKER_EXTRACT_SYSTEM = [
  "你只做原文抄写，不做任何判断、不增删改任何字符。按指示把给定原文中的指定片段原样完整重抄。",
  "禁止执行任何命令，禁止改任何文件。找不到指定片段时，只回答：未找到",
].join("");

// 持久 subagent：仅两处刻意保留上下文（essay-common #18 §6）
// - P1：S3 编制 = S5 修订同人（修订要记得当初取舍）
// - V1：评审环前两轮同一评审员（评级标尺一致）；第 3 轮起换全新评审员
const persistentPlanner = agent("方案编制者", { system: PLANNER_SYSTEM, model: planModelRefOf() });
const leadReviewer = agent("方案评审员", { system: LEAD_REVIEWER_SYSTEM, model: composeRef() });

// ────────────────────────── ask 文本构造 ──────────────────────────
function intentAsk(issueType: string): string {
  return [
    `整理 ${repo}#${issueRef} 的提报意图。`,
    "",
    `1. 读现行规则（与本题相关的条目以其为准）：${rulesReadHint()}`,
    `2. 读提报原文与评论：gh issue view ${issueRef} -R ${repo} --json body,labels,comments`,
    "3. 输出意图摘要：提报人想要什么、动机缘由、验收口径（若正文有）、边界（若正文有）、当前缺什么。",
    // v0.3（P2-3）：gaps 口径收紧——只列会挡住下游开工的必要要素缺口；本类型要素表
    // 不要求的佐证不是缺口（v0.2 实跑：task 被喂了「拍板出处回链」gap → 生成无谓的
    // 「待补」节 → 两次核对处理它 → 最终触发 P0-1 误判 blocked）。
    `4. 不发明提报人没写的内容；gaps 只列会挡住下游开工的缺口——协作规范 §4.2 里 ${issueType} 对应行的必要要素缺口，且缺了下游开工就得回头问人；本类型要素表不要求的佐证（例如 task 不要求拍板出处回链）不是缺口，不列进 gaps。没有就空数组。`,
    "",
    "回答结构：先给摘要正文（Markdown），最末尾原样输出尾块（尖括号替换为实际值）：",
    "<!--verdict",
    '{"intentClear": <true|false>, "gaps": ["<缺失项>", "..."]}',
    "-->",
  ].join("\n");
}
function intentCheckAsk(originalBody: string, summaryBody: string): string {
  return [
    "比对下面两份材料的一致性。",
    "",
    "【提报原文】",
    originalBody,
    "",
    "【整理出的意图摘要】",
    summaryBody,
    "",
    "判定标准：摘要里每一句意图表述都能在原文找到依据；原文里影响下游开工的关键信息没有被丢掉。",
    // v0.4（P2-1）：裁决行措辞与程序实际路由一致——判「有出入」时程序打回重整一次再复核
    //（复核仍不一致才把指针交 S1 按提报原文改正），不是「不开工挡下游」；v0.3 模板里写了
    // 程序并不执行的断言，#120 实跑核对员照模板写「P0/挡下游」，流程却照走，口径打架。
    "回答第一行必须是裁决行：意图一致（成立）或 意图有出入（不成立——将打回重整一次并复核，复核仍有出入则交下一环节按提报原文改正）。",
    "回答结构：裁决行之后先给比对说明（哪里一致、哪里有出入），最末尾原样输出尾块：",
    "<!--verdict",
    '{"consistent": <true|false>}',
    "-->",
  ].join("\n");
}
// v0.4（P2-1）：S0 核对判不一致后的定向重整（只一次）——由同一个整理员带着核对评论正文
// 重整摘要；复核由全新核对员做（复用 intentCheckAsk）。只重整，不重新核对；重整后的摘要
// 由程序写明取代上一条摘要评论。
function intentReviseAsk(originalBody: string, checkCommentBody: string): string {
  return [
    "你上一条整理的意图摘要被独立核对员判定与提报原文有出入。请带着下面的核对意见重整摘要。",
    "",
    "【提报原文】",
    originalBody,
    "",
    "【核对意见（全文）】",
    checkCommentBody,
    "",
    "重整要求：仍然只整理、不补写、不替提报人发明需求；核对意见指认的每一处出入，以提报原文为准改写摘要；重整后的摘要里每一句意图表述都要能在提报原文找到依据，原文里影响下游开工的关键信息不丢。",
    "输出格式与上次相同：先给重整后的摘要正文（Markdown），最末尾原样输出尾块：",
    "<!--verdict",
    '{"intentClear": <true|false>, "gaps": ["<缺失项>", "..."]}',
    "-->",
  ].join("\n");
}
function bodyWriteAsk(gapsText: string): string {
  return [
    `重写 ${repo}#${issueRef} 的 issue 正文。`,
    "",
    `1. 读现行规则，重点是协作规范 §4.2 里本 issue 类型对应的必要要素：${rulesReadHint()}`,
    `2. 读当前正文与类型标签：gh issue view ${issueRef} -R ${repo} --json body,labels`,
    "3. 程序注入的待补信息（上一环节交下来的 gaps / 复现差异；没有则视为无）：",
    gapsText === "" ? "（无）" : gapsText,
    "4. 新正文结构：",
    "   a) 最开头放 <details><summary>提报人原文（完整保留）</summary>……</details>，当前正文逐字放入，不得删改；",
    "   b) 其后按 §4.2 该类型必要要素逐节写：bug 要有「期望 vs 实际」「复现步骤」（S2 会照它实跑，步骤要能直接开跑）「测试先行策略」「验收口径（红转绿）」；feature 要有「目标与缘由」「逐条可判定的验收标准」「边界（不做什么）」「取舍点预告」；task 要有「做什么＋一句验收」；",
    "   c) 范围上限（P1-3）：只按本类型的要素模板重排和补全，不新增模板以外的章节；不新增提报人原文没有的事实陈述；确需补充的可核事实必须给出出处（issue 原文、评论，或文件行号）——给不出出处的删掉或如实标「待补」，绝不编造；",
    "5. 输出格式（顺序固定）：先给一段改动说明（将随评论发出：补了什么、哪些待补）；然后单独一行输出 " +
      BODY_BEGIN +
      "，紧接完整新正文，再单独一行输出 " +
      BODY_END +
      "；最末尾原样输出尾块：",
    "<!--verdict",
    '{"done": <true|false>}',
    "-->",
  ].join("\n");
}
function bodyReviseAsk(missing: string[]): string {
  return [
    "要素清单核对没有通过，缺失或不合格的要素：",
    ...missing.map((m, i) => `${i + 1}. ${m}`),
    "",
    "请修订新正文逐条解决（提报人原文折叠块保持完整保留；确实能从 issue 评论与注入信息里补齐的「待补」要素就补齐；确实补不了的保持「待补」，并写明「无法从现有材料补齐」及具体理由——核对员据此判定是否真缺，理由要具体到缺的是什么材料）。",
    `输出格式与上次相同：改动说明、${BODY_BEGIN}……${BODY_END}、尾块 {"done": <true|false>}。`,
  ].join("\n");
}
// v0.2（P1-3）：折叠块校验不过时的定点小修——只补折叠结构、内容一字不改，成本近零；
// 取代 v0.1 的软提示全量重写（softHintAsk 已随 P1-2 一并删除）。
function fixFoldAsk(problem: string): string {
  return [
    `程序校验未过：${problem}。`,
    "请做定点小修：把完整提报人原文逐字（不增删改）放进新正文最开头的 <details><summary>提报人原文（完整保留）</summary>……</details> 折叠块；折叠块之后的结构化章节与改动说明保持一字不改，不要新增或重写任何内容。",
    `只需重新完整输出一次：改动说明（可原样）、${BODY_BEGIN}、完整新正文（折叠块在最开头）、${BODY_END}。不要输出尾块。`,
  ].join("\n");
}
function checklistAsk(newBody: string, issueType: string): string {
  return [
    "对照下面这份 issue 新正文（类型：" + issueType + "）逐项检查要素齐备性。",
    "",
    "【新正文】",
    newBody,
    "",
    `1. 先读现行规则，取协作规范 §4.2 中 ${issueType} 对应行的必要要素：${rulesReadHint()}`,
    // v0.3（P1-2）：核对范围上限——第 1 次要素核对实跑 vite＋全量锚点＋全仓 grep 烧掉
    // 143 万 token（占整轮约 68%）；模型保持 GLM-5.4$high 不降档，省钱从范围上省。
    "2. 核对范围上限：只核必要要素是否齐备、能否让施工者不问人开工；对要素判定直接引用的行号锚点做抽查（至多 5 处，不逐条全核）；不实跑构建或工具链（实跑取证是复现环节 S2 的事）；发现编制员新增了提报人原文没有的事实陈述时，如实核验，核不实的把该要素判 ❌ 进 missing。",
    // v0.3（P0-1）：三字段含义互斥——旧协议「不算缺失却写进 missing」自相矛盾，同一份
    // 正文两次核对能作出两种都合规的裁决，程序按 missing 路由就会走错分支。只有「使
    // 要素不齐备、且编制员还能补上」的才进 missing；补不了的进 unfixableNotes（必要
    // 要素加 UNFIXABLE_PREFIX 前缀「必要要素：」，字面量与该常量保持一字不差）。
    "3. 三个尾块字段含义互斥，不得混用：",
    "   - missing：使本类型必要要素不齐备、且编制员还能从 issue 评论或程序注入材料补上的缺失——每条写清缺什么、建议从哪补。只有这些进 missing；必要要素全部齐备时为 []。",
    // v0.5（P2-4）：#128 实跑——答案只在提报人/维护者手里的 T5 被放进 missing，走满两轮
    // 打回修订（约 205 万 token）才以真缺到 blocked；协议字面留了「边界未声明＝可补」的误用空间。
    "   - 边界：答案只可能来自提报人/维护者、且从 issue 正文、评论与程序注入材料都读不出的缺口，不进 missing——直接以「必要要素：」开头进 unfixableNotes（补不了即真缺，程序会置 blocked 等补料），不要为它打回修订空转。",
    "   - unfixableNotes：编制员已在该要素处写明「无法从现有材料补齐」及具体理由、且你判断理由成立（所需信息确实不在 issue 正文、评论与程序注入材料里）的待补项——只进这里，不算缺失、不进 missing。其中属于必要要素的（补不了即真缺）以「必要要素：」开头；不属于必要要素、不影响开工的（如佐证回链）直接写。",
    "   - elementsComplete：本类型必要要素是否齐备。true 当且仅当 missing 为 [] 且没有以「必要要素：」开头的 unfixableNotes。",
    "4. 提报人原文折叠块不算要素正文，只算保留的原始材料。",
    // v0.5（P2-7）：裁决行措辞与 S1 实际路由一致（可补→打回修订循环；补不了→blocked 等补料）
    //——v0.4 修了 S0 同类措辞，S1 漏网（v0.3 模板里「P0/必修再审」是程序并不执行的断言）。
    "回答第一行必须是裁决行，且必须与 elementsComplete 一致：要素齐备（成立）或 要素不齐备（不成立——可补的缺失打回修订循环，补不了的必要要素置 blocked 等提报人/维护者补料）。",
    "回答结构：裁决行之后先给逐项核对说明，最末尾原样输出尾块：",
    "<!--verdict",
    '{"elementsComplete": <true|false>, "missing": ["<缺失要素及一句话说明>", "..."], "unfixableNotes": ["<必要要素：…｜备注内容>", "..."]}',
    "-->",
    "没有对应内容时数组为 []。",
  ].join("\n");
}
// v0.3（P0-1）：首行裁决与尾块不一致时的定向重问（与 gateRetryAsk 同型）——只改一致
// 性问题，不重新核对、不改变结论；仍不一致则由 acceptChecklist 返回 null 走停止路径。
// v0.4（P1-1）：补矛盾形态（elementsComplete=true 而 notes 含「必要要素：」前缀）的改法：
// 该条确属补不了的必要要素 → elementsComplete 就该是 false，首行裁决相应改写；不属于
// 必要要素 → 去掉前缀、当普通待补备注。
function checklistRetryAsk(problem: string): string {
  return [
    "你上一条要素核对回答未通过程序一致性校验：",
    problem,
    "",
    "请只修正首行裁决与尾块的一致性：不要重新核对、不改变你已核实的结论，按核对的真实结论把首行裁决行与尾块改成一致——首行「要素齐备（成立）」当且仅当 elementsComplete=true 且 missing 为空、且 unfixableNotes 里没有以「必要要素：」开头的条目；首行「要素不齐备（不成立——…）」当且仅当 elementsComplete=false。",
    "若矛盾出在「必要要素：」前缀上，按真实结论二选一改法：该条确属补不了的必要要素——elementsComplete 就该是 false，首行裁决相应改写为「要素不齐备（不成立——…）」；该条不属于必要要素、不影响开工——去掉「必要要素：」前缀，作为普通待补备注保留在 unfixableNotes 里。重新完整输出一次（裁决行 + 核对说明 + 尾块三字段）。",
  ].join("\n");
}
// v0.5（P0-1）：ask 加 dataRootsBlock（步骤 0：数据根落点 + 沙箱/阳性对照要求）；报告格式
// 加「数据根落点表」（程序逐行解析校验，缺表或连到未授权数据根的结论不被接受）。
function reproAsk(workDir: string, usedCheckout: boolean, dataRootsBlock: string): string {
  return [
    `复现 ${repo}#${issueRef}。`,
    "",
    `工作目录：${workDir}（${usedCheckout ? "本机提供的检出，只许读和运行，禁止改其中任何文件" : "为本运行创建的一次性浅克隆"}）。`,
    "",
    dataRootsBlock,
    "",
    `1. 读 issue 正文里的「复现步骤」：gh issue view ${issueRef} -R ${repo} --json body`,
    "2. 在工作目录里逐步执行复现步骤（装依赖、起本地服务都只许监听回环 127.0.0.1/localhost）。起服前先完成步骤 0 的数据键覆盖；服务进程写库等同于你写库。",
    "3. 取证：现象、日志要点、与正文「期望 vs 实际」的对照。",
    "4. 步骤依赖的数据或环境不存在时，如实报 reproduced=false 并写清差异（版本/环境/数据），不得即兴换路。",
    "回答结构：复现报告（步骤→现象→证据→结论）＋「数据根落点表」节（每键一行，格式固定，程序逐行解析：`- 键名｜原值：<原值>｜实际：<实际生效值>`；没有外部数据键时写一行 `- 无｜原值：-｜实际：-`）＋末尾附你启动并已终止的进程清单（PID、端口、清理结果），最末尾原样输出尾块：",
    "<!--verdict",
    '{"reproduced": <true|false>}',
    "-->",
  ].join("\n");
}
// v0.4（P2-2）：rerunRef 非空表示重编——issue 上已有方案评论（planRerunRef 检出，v0.6 起非
// 拆分场景同样注入），planAsk 不再写「首次编制」，改为注入方案评论指针与拍板记录优先级：
// 拍板后重跑时编制在旧方案与拍板记录的基础上进行，不要从零重写（v0.3 拍板后重跑全量重编，
// #121 一次 497 万 token 大概率白花）。
function planAsk(rerunRef: string): string {
  return [
    `为 ${repo}#${issueRef} 编制施工方案${rerunRef === "" ? "（首次编制）。" : "（重编：issue 上已有一版方案，见下）。"}`,
    ...(rerunRef === "" ? [] : ["", rerunRef]),
    "",
    `1. 读现行规则，摘出与本方案相关的条目作为「流程依据」：${rulesReadHint()}`,
    `2. 通读 issue：gh issue view ${issueRef} -R ${repo} --json title,body,labels,comments；引用到的 issue/PR/Discussion 现状用只读命令核实。`,
    `3. ${checkoutHint()}`,
    "4. 方案按要素写全：验收口径、流程依据、现状（断言→证据表）、成因与修复层、选项与取舍（含未采纳理由）、变更与检查位置、执行方式、判定与输出、安全前提、依赖与顺序、范围外事项及去处、完成标准（逐条可勾选＋验证方式）、实施划分、待维护者决定事项。不适用的节写「不适用」并说明原因。",
    "5. 判断工作量：一个 PR 能否做完？做不完就如实置 splitNeeded=true 并给出拆分建议，不要硬塞进一个方案。",
    "6. 方案只写到「怎么做、做到什么程度」，不展开实施。",
    // v0.5（P1-3）：「挡施工的拍板」有了程序化放行条件——编制者对自己的 §14 措辞可直接判；
    // 评审 0/0 后程序查「pendingDecision 且无【拍板记录】」→ blocked 等拍板（协作规范 §15）。
    "7. 尾块 pendingDecision：方案的「待维护者决定事项」节（§14）是否存在自标「必须先拍板 / 挡施工 / 硬前置」的条目——有就 true（评审通过后程序会停在等拍板，不进 gate），没有就 false；拿不准就 true。",
    // v0.6（#26 缺口 2）：拍板越界内容转出——只限维护者拍板记录里带出的越界内容，程序校验出处。
    "8. 尾块 spillover：仅当维护者【拍板记录】里带出了越出本 issue 意图边界的内容时（协作规范 §7 档二另开正式 issue；essay-common#26 规则），才为每一项转出声明一个对象 {title, type, decisionCommentId, quote, body}——title 是拟开 issue 的标题；type 只能是 bug 或 feature；decisionCommentId 是该【拍板记录】评论的数字 id；quote 是逐字摘自该评论的原话；body 是拟开 issue 的完整正文（必须含：拍板原话引用与该拍板记录评论链接、出处 issue 完整链接、「边界（不做什么）」节）。同时在方案「范围外事项及去处」节为第 N 项转出写占位符 {{spill:N}}（程序开出 issue 后回填链接）。你在编制中自己发现的越界问题不在此列——不声明 spillover，照旧写进「范围外事项及去处」等维护者定。每次运行最多转出 2 项，程序校验出处与原话，校验不过不会开出 issue。没有转出就写空数组 []。",
    "输出格式（顺序固定）：不要在正文第一行再写评论标题或标签行（标题由程序加）；单独一行输出 " +
      PLAN_BEGIN +
      "，紧接方案全文（Markdown，将作为 issue 评论原文发出），再单独一行输出 " +
      PLAN_END +
      "；最末尾原样输出尾块：",
    "<!--verdict",
    '{"done": <true|false>, "splitNeeded": <true|false>, "pendingDecision": <true|false>, "spillover": []}',
    "-->",
  ].join("\n");
}
// v0.4（P2-2）：重编注入的检出——issue 上有拆分型【情况说明】（标题前缀固定）且它之前
// 存在方案评论（「对应的方案评论」＝拆分通报里引用的上一条【方案编制】施工方案评论）时，
// 返回注入文本（含方案评论链接与 id）。
// v0.6（P2-2）：注入条件放宽——非拆分场景的重编（方案已发布后从 status:proposal 续跑等）
// 同样注入既有方案评论指针与拍板记录，不再按「首次编制」从零重写（旧方案评论不再成孤儿，
// 版本谱系由正文衔接）。issue 上没有任何方案评论时返回空串（首次编制，不注入）。
function planRerunRef(comments: IssueCommentData[]): string {
  let noticeIdx = -1;
  for (let i = 0; i < comments.length; i++) {
    if (comments[i].body.startsWith("【情况说明】issue-to-ready：方案检出需拆分")) noticeIdx = i;
  }
  if (noticeIdx >= 0) {
    let planUrl = "";
    for (let i = 0; i < noticeIdx; i++) {
      if (comments[i].body.startsWith("【方案编制】施工方案")) planUrl = comments[i].url;
    }
    const planId = commentIdOfUrl(planUrl);
    if (planId !== "") {
      return `（重跑注入）issue 上已有一版方案：${planUrl}（评论 id ${planId}），以及它之后维护者的拍板记录（如已拍板）。请先通读该方案与拍板记录，在它们的基础上编制：拍板记录优先于旧方案，不要从零重写。`;
    }
  }
  // v0.6（P2-2）：非拆分重编——issue 上已有【方案编制】方案评论即注入。
  const planComment = latestPlanComment(comments);
  if (planComment === null) return "";
  const planId = commentIdOfUrl(planComment.url);
  const decisions = decisionComments(comments);
  const decisionPart = decisions.length === 0 ? "" : `，以及它之后的拍板记录（${decisions.map((d) => d.url).join("、")}）`;
  return `（重编注入）issue 上已有一版方案：${planComment.url}${planId === "" ? "" : `（评论 id ${planId}）`}${decisionPart}。请先通读该方案${decisions.length === 0 ? "" : "与拍板记录"}，在它们的基础上编制：拍板记录优先于旧方案；如无根本性变化不要从零重写，并在正文写明重编原因。`;
}
// v0.6（成本改法 2）：修订换全新 agent——本 ask 必须自含修订所需材料：基线方案评论链接、
// 整篇评审正文、拍板记录链接，全部由程序注入（不再依赖 S3 的持久上下文）。
function reviseAsk(reviewText: string, baselineRef: string, decisionsRef: string): string {
  return [
    "评审退回，请修订方案。你没有此前编制的上下文，修订所需材料由本指令注入：基线方案（上一版全文，在 issue 上）、本轮评审正文（下方）、拍板记录（如有）。逐条核实每条意见后决定采纳/部分采纳/不采纳（不因对方是评审就照单全收），再修订方案。",
    "",
    `【基线方案（上一版）】${baselineRef}`,
    `【拍板记录】${decisionsRef}`,
    "",
    "【评审正文】",
    reviewText,
    "",
    "修订要求：以基线方案为基础修订（不要从零重写）；写明改了哪些节、哪些节未变；附逐条回应表（每条意见一行：级别/意见摘要/处置/落点）；修订稿仍满足要素要求；P1 级意见必须全部处置；不违背提报人原文与既有拍板。",
    // v0.5（P1-3）：修订碰过 §14 时（新增/删除挡施工条目）pendingDecision 如实更新。
    // v0.6（#26 缺口 2）：spillover 转出声明与 planAsk 同协议（出处程序校验；占位符 {{spill:N}}）。
    "尾块 pendingDecision：修订稿「待维护者决定事项」节（§14）存在自标「必须先拍板 / 挡施工 / 硬前置」条目就 true，没有就 false。尾块 spillover：仅当维护者【拍板记录】带出越界内容时按 {title, type, decisionCommentId, quote, body} 逐项声明（type 只能 bug/feature；quote 逐字摘自该拍板记录评论；body 含拍板原话与回链、出处 issue 完整链接、「边界（不做什么）」节），并在「范围外事项及去处」节为第 N 项写 {{spill:N}} 占位符；自己发现的越界问题不声明，最多 2 项；没有就 []。",
    "输出格式（顺序固定）：单独一行输出 " +
      PLAN_BEGIN +
      "，紧接修订后的方案全文，再单独一行输出 " +
      PLAN_END +
      "；最末尾原样输出尾块：",
    "<!--verdict",
    '{"done": <true|false>, "pendingDecision": <true|false>, "spillover": []}',
    "-->",
  ].join("\n");
}
// v0.5：round/isFresh 之外加 resumed（续跑切入 proposal-review / proposal-revising 时，
// round 1 也按复审口径——P2-6：本轮 #114 靠评审员自觉改为「对 v2 的再审」，无程序保证就
// 会对已关闭意见重开，与 §5 禁止升格回锅抵触）；planRef 注入评审对象（P2-8：程序已捕获
// 最新方案评论链接，免全量扫 issue 评论，取不到时评审员仍自行扫描）。续号语境随 round
// 传入（P2-3：round 已按 issue 上既有评论续号）。
function reviewAsk(round: number, isFresh: boolean, resumed: boolean, planRef: string): string {
  const isReReview = round >= 2 || resumed;
  const head = isFresh
    ? `你是全新评审员（此前轮次由别的评审员做，你没有他们的上下文）。评审 ${repo}#${issueRef} 的方案（第 ${round} 轮${isReReview ? "，复审" : ""}）。`
    : `评审 ${repo}#${issueRef} 的方案（第 ${round} 轮${isReReview ? "，复审：先核销上一轮意见" : ""}）。`;
  return [
    head,
    ...(resumed
      ? ["（续跑语境：本次运行从评审/修订状态切入，issue 上已有此前的方案与评审记录；轮次已按既有评论续号，先通读评论再动手，沿用既有意见编号。）"]
      : []),
    "",
    `1. 读现行规则（级别锚点见协作规范 §5）：${rulesReadHint()}`,
    `2. 通读 issue：gh issue view ${issueRef} -R ${repo} --json title,body,labels,comments，找出最新一条【方案编制】/【执行处置】方案或修订稿。${planRef === "" ? "" : `\n   评审对象（程序注入的最新方案评论，直接读它即可）：${planRef}`}`,
    `3. ${checkoutHint()}`,
    isReReview
      ? "4. 复审要求：先把上一轮评审的每条意见标「实质回应 / 文字敷衍 / 未回应」，再扫新缺口；增量评审，只重开修订碰过的面，不得对已关闭意见重开（协作规范 §5：禁止升格回锅）。"
      : "4. 初审要求：对方案做独立核验（证据核验表）＋分级意见。",
    // v0.6（P1-1）：拍板对照义务（评审义务的 ask 面）——对照全部拍板记录逐条核方案一致性；
    // 与拍板记录冲突按协作规范 §5 属方案侧 P0。程序校验明文行与尾块 decisionsChecked 的自洽。
    "5. 拍板对照：找出 issue 上全部以【拍板记录】为首行的评论，逐条对照最新方案的一致性；与拍板记录冲突按协作规范 §5 属方案侧 P0（必须写成 P0 意见，不得降级为 P1/P2 或只写进叙述）。在正文里单独一行写「拍板对照：<一致 | 冲突（列出冲突条目） | 无【拍板记录】>」——issue 上没有【拍板记录】就写「拍板对照：无【拍板记录】」。尾块 decisionsChecked：已逐条对照且无冲突（含 issue 上没有拍板记录的情形）→ true；发现冲突或未能对照 → false。",
    // v0.6（P2-4）：评审产出补分级复现纪律——P0/P1 候选必核，其余抽查（对齐 S1 核对的
    // 「至多 5 处」先例；独立性取舍见 README/PR）。
    "6. 评审产出：裁决（成立可实施 / 有条件成立 / 不成立）＋证据核验表＋分级意见（每条一条：级别＋漏洞断言＋为什么＋可执行改法）。复现纪律：P0 / P1 候选意见涉及的事实断言必须自己用只读命令复现；其余与上轮已核且本轮未碰的面抽查至多 5 处，不逐条全核；编制者的核验结论仍不采信。",
    // v0.5（P2-2）：#114/#120 四条评审评论首行都重复了 agent 自写的【方案审核】行——标题
    // 由程序加，正文第一行直接写裁决行；不在发布点剥行（第二行带裁决摘要，剥了丢信息）。
    "输出格式：正文第一行直接写裁决行（如「裁决：有条件成立——P0 0 · P1 2」；不要写「【方案审核】」开头的标签行，评论标题由程序加），随后单独一行输出拍板对照行，其后是评审正文（将作为 issue 评论原文发出），最末尾原样输出尾块：",
    "<!--verdict",
    '{"p0": <非负整数>, "p1": <非负整数>, "decisionsChecked": <true|false>}',
    "-->",
  ].join("\n");
}
function gateAsk(countsRef: string): string {
  return [
    `对 ${repo}#${issueRef} 做 gate 流程检查（S6）。`,
    "",
    `1. 读现行规则（§4.2 要素表与 §8 gate 清单）：${rulesReadHint()}`,
    // v0.5（P1-3）：清单补第 4 查项——对齐协作规范 §15「方案已成待拍板的条目【拍板记录】后
    // 推进到 S6 / S7」（#120 靠检查员越权读 §15 才拦住，照 §8 三查项办事的模型会漏）。
    `2. 通读 issue 全部材料：gh issue view ${issueRef} -R ${repo} --json title,body,labels,comments；按 §8 清单逐项对照：S1 退出项（§4.2 要素）＋验收映射是否齐全＋是否还有未闭合的 P0/P1＋方案「待维护者决定事项」节（§14）里自标「必须先拍板 / 挡施工 / 硬前置」的条目是否已有【拍板记录】首行评论（协作规范 §15；没有就属「补环节」，打回目标写 blocked 等拍板）＋已有【拍板记录】的，拍板之后是否已有【方案审核】对照核过方案（拍板晚于最近一次评审而无人对照的，同属「补环节」，打回目标写 proposal-review）。`,
    `3. ${checkoutHint()}`,
    `4. 程序注入：最近一轮评审计数——${countsRef}`,
    // v0.5（P2-1）：明文保持 §8「三选一」措辞；等拍板类缺项的打回状态直达 blocked（尾块表达）。
    "5. 三选一裁决：可施工 / 补环节 X（指明缺哪一项、打回哪个状态）/ 不成立。缺的环节是「等拍板」类（如挡施工条目还没有【拍板记录】）时，补环节的打回状态写 blocked（等拍板），不必绕回 proposal-review 空转一轮评审。",
    // v0.5（P1-1）：口径与程序校验一致——一个括号一个引用（复合引用整段逐字比对必然失败，
    // #120 两败停机的直接原因）；✅ 只在清单行；不要回显格式说明（上次实跑回显的 2 行也被校验）。
    "输出格式（固定，第一行必须是结论行；不要在回答里复述本输出格式说明）：",
    "【流程检查】结论：<可施工 | 补环节 X | 不成立>",
    "清单：逐项 ✅ 或 ❌（✅ 行以 ✅ 开头，行末用一对全角括号附引用——括号里放且只放一个引用：issue 正文的章节名原文，或一条评论的完整链接；不要拼多个引用、不要写概述性文字）",
    "欠账：无 / 列项（谁欠、缺什么）",
    "（✅ 只允许出现在「清单：」节的行里；清单之外的叙述——实跑记录、结论、欠账——不用 ✅，核实过的事实用文字表述，如「属实」。）",
    "",
    "最末尾原样输出尾块：",
    "<!--verdict",
    '{"verdict": "<pass|backTo|invalid>", "backTo": "<仅 verdict=backTo 时输出：合法回退目标状态（等拍板类缺项写 blocked）>"}',
    "-->",
  ].join("\n");
}
// v0.5（P1-1）：重问写明匹配规则（程序怎么比对），并列出两类违规行：引用找不到的清单行、
// 清单外含 ✅ 的行；要求不要回显格式说明（#120 第二次回答把格式说明也回显，行数 6→16）。
function gateRetryAsk(problem: string, badRefs: string[], outsideTicks: string[]): string {
  return [
    "你上一条 gate 回答未通过程序校验：",
    problem,
    ...(badRefs.length > 0
      ? [
          "",
          "以下清单行的括号引用在 issue 正文与评论里都找不到：",
          ...badRefs.map((b, i) => `${i + 1}. ${b}`),
        ]
      : []),
    ...(outsideTicks.length > 0
      ? [
          "",
          "以下「清单：」节之外的行含 ✅（✅ 只允许出现在清单行里）：",
          ...outsideTicks.map((b, i) => `${i + 1}. ${b}`),
        ]
      : []),
    "",
    "匹配规则：程序取清单行 ✅ 之后最近的一对括号（嵌套括号按一层处理），括号里的文字按「；」拆段后逐段与 issue 正文及每条评论做空白归一的逐字包含比对——概述、转述、拼凑的表述都过不了；能命中的只有两种：正文里的章节名原文（如「复现步骤」），或评论链接（含其中的评论数字 id）。",
    "请只修正这些问题，不做新的评审、不改变已核实的事实：引用给不出真实存在的，把该项改判 ❌ 并写进欠账；清单外的行去掉 ✅、改用文字表述（如「属实」）。",
    "不要在回答里回显这些格式说明或上次的输出格式说明本身（回显的行同样会被校验）。保持固定输出格式与尾块（字段不变）。",
  ].join("\n");
}
// P2-2：可调常量（GATE_TARGETS 等枚举）不进 ask 文本（§13）——改枚举时不冲掉
// 这条重问 ask 及其下游缓存，只说「合法回退目标状态」。
function gateEnumProblem(v: string, bt: string): string {
  return `verdict 尾块取值不合法（verdict=${v}，backTo=${bt === "" ? "（缺）" : bt}；backTo 必须是合法回退目标状态之一，且 reproducing 只用于 bug）。`;
}

// ────────────────────────── S1 折叠块校验与行数标尺（v0.2） ──────────────────────────
// P1-3：程序侧校验「提报人原文完整保留」——编制产出必须以 <details> 折叠块开头且原文
// 逐字在内；校验不过先做一次「只补折叠结构、内容一字不改」的定点小修（成本近零），小修
// 后仍不过返回 null（原文未保留）。调用方拿到 null 必须拒绝把该正文写上 issue（写入会
// 丢提报人原文），也不得对它做行数计数（不静默计数）。
async function ensureOriginalFold(composer: Agent, text: string, originalBody: string): Promise<{ text: string; structured: string } | null> {
  let check = verifyOriginalBlock(text, originalBody);
  if (check.ok) {
    log("S1 折叠块校验通过：提报人原文在开头折叠块逐字保留");
    return { text, structured: check.structured };
  }
  log(`S1 折叠块校验未过（${check.reason}）——先做一次只补折叠结构的定点小修`);
  const fixRaw = await composer.ask<string>(fixFoldAsk(check.reason));
  const fixed = extractMarked(fixRaw, BODY_BEGIN, BODY_END);
  if (fixed.text.length > 0) {
    const check2 = verifyOriginalBlock(fixed.text, originalBody);
    if (check2.ok) {
      log("S1 定点小修后折叠块校验通过（提报人原文逐字保留）");
      return { text: fixed.text, structured: check2.structured };
    }
  }
  log(`S1 折叠块校验最终未过（${check.reason}，定点小修无效）——按「原文未保留」处理：不写入 issue、不做行数计数`);
  return null;
}

// v0.4（P2-5）：行数只记日志、不评价——structured = 程序剥掉提报人原文折叠块后的部分
//（折叠块校验已通过才走到这里）。v0.2 的「偏离标尺」判断与随评论发出的程序备注已删
//（原 lineRulerNote / softRange），理由见 countSoftLines 处注释：标尺对证据型 bug / task
// 没有区分力，备注永不触发动作、连续两轮实跑全部超尺已无信息量。
function logS1LineCount(structured: string, issueType: string): void {
  log(`S1 行数（仅记录，不评价）：type:${issueType} 新正文剥离提报人原文折叠块后 ${countSoftLines(structured)} 行非空行`);
}

// ────────────────────────── gate 结果的程序校验 ──────────────────────────
function gatePlainVerdict(body: string): string {
  const m = body.match(/【流程检查】结论：\s*(可施工|补环节|不成立)/);
  return m === null ? "" : m[1];
}
// v0.5（P1-1）：一个引用段的命中判定。ask 已收紧为「一个括号一个引用」，拆段匹配是宽容面：
// 检查员仍写出「A；B」复合引用时，逐段各自能命中即可——每段可命中三种形态之一：
// ① 段落文字（空白归一）逐字在正文或评论里；② 段内「……」引用的章节名原文命中；③ 段内
// 的评论数字 id（≥6 位）命中某条评论链接。概述/转述/拼凑依然过不了（#120 停机的教训保留）。
function refSegmentHits(segRaw: string, issueBody: string, comments: IssueCommentData[]): boolean {
  const raw = segRaw.trim();
  if (raw === "") return false;
  const trimmed = raw.replace(/[。，、；,.;;!！?？]+$/, "").trim();
  if (includesNorm(issueBody, raw) || (trimmed !== "" && includesNorm(issueBody, trimmed))) return true;
  if (
    comments.some(
      (c) =>
        includesNorm(c.body, raw) ||
        (trimmed !== "" && includesNorm(c.body, trimmed)) ||
        (c.url !== "" && (c.url.includes(raw) || (trimmed !== "" && c.url.includes(trimmed)))),
    )
  ) {
    return true;
  }
  const quoted = /「([^」]+)」/.exec(raw);
  if (quoted !== null) {
    const q = quoted[1].trim();
    if (
      q !== "" &&
      (includesNorm(issueBody, q) || comments.some((c) => includesNorm(c.body, q) || (c.url !== "" && c.url.includes(q))))
    ) {
      return true;
    }
  }
  const idm = /(\d{6,})/.exec(raw);
  if (idm !== null && comments.some((c) => c.url.includes(idm[1]))) return true;
  return false;
}
function checkGateRefs(body: string, issueBody: string, comments: IssueCommentData[]): string[] {
  const bad: string[] = [];
  for (const line of body.split("\n")) {
    // v0.5（P1-1）：只校验清单行——固定格式里 ✅/❌ 在行首（允许「- 」前缀）；行中提到 ✅
    //（如引用里带「同判 ✅」）的行不是清单行，交 ticksOutsideChecklist 按位置处置。
    const tick = line.indexOf("✅");
    if (tick === -1 || !/^\s*(?:[-*]\s*)?✅/.test(line)) continue;
    // P2-4：兼容全角/半角括号，允许一层嵌套（章节名「验收口径（红转绿）」）；优先取 ✅ 之后
    //（离它最近的那段）括号引用，没有则取行内最后一个。
    const parens: { ref: string; index: number }[] = [];
    const re = /[（(]((?:[^（）()]|[（(][^（）()]*[）)])+)[）)]/g;
    let mm = re.exec(line);
    while (mm !== null) {
      parens.push({ ref: mm[1], index: mm.index });
      mm = re.exec(line);
    }
    if (parens.length === 0) {
      bad.push(line.trim());
      continue;
    }
    let chosen = parens[parens.length - 1];
    for (const cand of parens) {
      if (cand.index > tick) chosen = cand;
    }
    // v0.5（P1-1）：拆段匹配——按「；/;」拆段，每段单独过命中判定；复合引用里每一段都真实
    // 存在即通过（#120 第一次回答被点名的 5 行清单引用都是这种形态）。
    const segments = chosen.ref.split(/[；;]/).map((s) => s.trim()).filter((s) => s !== "");
    if (segments.length === 0 || !segments.every((s) => refSegmentHits(s, issueBody, comments))) {
      bad.push(line.trim());
    }
  }
  return bad;
}
// v0.5（P1-1）：清单外 ✅ 的程序处置——固定输出格式里 ✅ 只允许出现在「清单：」节；清单外
//（实跑记录、结论、欠账）含 ✅ 的行是格式违规（#120 第一次回答被点名的第 6 行就是清单外的
// 本地代码抽查行，行内 ✅ 只是「属实」记号）。返回违规行，与引用校验一起进定向重问。
function ticksOutsideChecklist(body: string): string[] {
  const out: string[] = [];
  let inList = false;
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (/^清单[:：]/.test(line)) {
      inList = true;
      continue;
    }
    if (/^欠账[:：]/.test(line)) {
      inList = false;
      continue;
    }
    if (!inList && line.includes("✅")) out.push(line);
  }
  return out;
}
async function acceptGate(
  holder: Agent,
  firstRaw: string,
  issue: IssueData,
  issueType: string,
  extractorName: string,
): Promise<GateAccepted | GateUnvalidated> {
  let raw = firstRaw;
  let lastGot: { body: string; json: string } | null = null;
  let lastReasons: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    // 提取兜底 agent 名带 attempt 序号：同一 gate 执行内两次 obtainFields 各自降级到第 3 层时不会重名
    const got = await obtainFields(holder, raw, [{ key: "verdict", kind: "str" }], `${extractorName}-第${attempt}次`);
    if (got === null) {
      // v0.5（P1-2）：尾块四层降级链走完仍拿不到——正文照发（unvalidated），不再静默丢弃。
      const t = extractTail(raw);
      return {
        kind: "unvalidated",
        body: t.body !== "" ? t.body : raw.trim(),
        json: null,
        reasons: ["verdict 尾块经四层降级链仍无法解析"],
      };
    }
    lastGot = { body: got.body, json: got.json };
    const v = fieldStrOr(got.fields, "verdict", "");
    const bt = fieldStrOr(got.fields, "backTo", "");
    const plain = gatePlainVerdict(got.body);
    const enumOk =
      (v === "pass" || v === "invalid") ||
      (v === "backTo" && GATE_TARGETS.includes(bt) && !(bt === "reproducing" && issueType !== "bug"));
    const consistent =
      (v === "pass" && plain === "可施工") ||
      (v === "backTo" && plain === "补环节") ||
      (v === "invalid" && plain === "不成立");
    // P1-4：凡带 ✅ 项的裁决都做引用校验——backTo 同样可能由假 ✅ 驱动（#18 §4 护栏不限于 pass）。
    // v0.5（P1-1）：引用校验改拆段匹配；清单外 ✅ 单独校验。
    const badRefs = checkGateRefs(got.body, issue.body, issue.comments);
    const outside = ticksOutsideChecklist(got.body);
    if (enumOk && consistent && badRefs.length === 0 && outside.length === 0) {
      return { kind: v as GateAccepted["kind"], target: bt, body: got.body, json: got.json };
    }
    // v0.5（P1-2）：如实记下没过的哪道校验——两败后停止说明按它指明原因，不再三条并列含糊。
    lastReasons = [
      ...(!enumOk ? [`verdict 尾块取值不合法（verdict=${v}，backTo=${bt === "" ? "（缺）" : bt}）`] : []),
      ...(!consistent ? [`明文结论（${plain === "" ? "没有读到【流程检查】结论行" : plain}）与尾块（verdict=${v}）不一致`] : []),
      ...(badRefs.length > 0 ? [`${badRefs.length} 处清单行的 ✅ 引用经重试仍在正文与评论里找不到`] : []),
      ...(outside.length > 0 ? [`${outside.length} 行清单外 ✅ 经重试仍未清除（✅ 只允许出现在「清单：」节）`] : []),
    ];
    if (attempt === 0) {
      const problem = !enumOk
        ? gateEnumProblem(v, bt)
        : !consistent
          ? `明文结论（${plain === "" ? "没有读到【流程检查】结论行" : plain}）与尾块（verdict=${v}）不一致。`
          : [
              ...(badRefs.length > 0 ? [`有 ${badRefs.length} 处清单行的 ✅ 引用在正文与评论里找不到。`] : []),
              ...(outside.length > 0 ? [`「清单：」节之外有 ${outside.length} 行含 ✅。`] : []),
            ].join("");
      raw = await holder.ask<string>(gateRetryAsk(problem, badRefs, outside));
    }
  }
  // v0.5（P1-2）：两败——返回 unvalidated（正文与没过的原因），由调用点发布正文并指明原因停止。
  return {
    kind: "unvalidated",
    body: lastGot === null ? "" : lastGot.body,
    json: lastGot === null ? null : lastGot.json,
    reasons: lastReasons.length > 0 ? lastReasons : ["gate 回答经定向重问仍未通过程序校验"],
  };
}

// v0.3（P0-1）：S1 要素核对结果的程序校验——镜像 acceptGate：先经 obtainFields 拿三字段
// 尾块（内部已含四层降级链），再对「首行裁决 ↔ elementsComplete（及 missing 为空、notes
// 无必要要素前缀，v0.4 P1-1）」做一致性校验；不一致（含三字段互斥的自相矛盾形态）定向
// 重问一次，仍不一致返回 null（由调用方停止上报），不得只凭首行或尾块单一信号路由——
// 这正是 v0.2 误判 blocked 事故本可拦住的最后一道闸。
async function acceptChecklist(
  holder: Agent,
  firstRaw: string,
  extractorName: string,
): Promise<ChecklistAccepted | null> {
  let raw = firstRaw;
  for (let attempt = 0; attempt < 2; attempt++) {
    // 提取兜底 agent 名带 attempt 序号：两次 obtainFields 各自降级到第 3 层时不会重名
    const got = await obtainFields(
      holder,
      raw,
      [
        { key: "elementsComplete", kind: "bool" },
        { key: "missing", kind: "strlist" },
        { key: "unfixableNotes", kind: "strlist" },
      ],
      `${extractorName}-第${attempt}次`,
    );
    if (got === null) return null;
    const complete = fieldBoolOr(got.fields, "elementsComplete", true);
    const missing = readStringArray(got.fields["missing"]);
    const notes = readStringArray(got.fields["unfixableNotes"]);
    const plain = checklistPlainVerdict(got.body);
    if (checklistConsistent(plain, complete, missing, notes)) {
      return { complete, missing, unfixableNotes: notes, body: got.body, json: got.json };
    }
    if (attempt === 0) {
      const problem =
        plain === ""
          ? "没有读到首行裁决行（回答第一行必须是「要素齐备（成立）」或「要素不齐备（不成立——…）」）。"
          : complete && notes.some((n) => n.startsWith(UNFIXABLE_PREFIX))
            ? `尾块自相矛盾：elementsComplete=true 但 unfixableNotes 里有以「${UNFIXABLE_PREFIX}」开头的条目——elementsComplete=true 当且仅当 missing 为空且没有这类条目。`
            : `首行裁决（${plain}）与尾块对不上：elementsComplete=${complete}，missing ${missing.length === 0 ? "为空" : `${missing.length} 条`}——「齐备」当且仅当 elementsComplete=true 且 missing 为空、且没有以「必要要素：」开头的 unfixableNotes。`;
      raw = await holder.ask<string>(checklistRetryAsk(problem));
    }
  }
  return null;
}

// ────────────────────────── 停点与出口 ──────────────────────────
function attemptsSummary(): string {
  const backParts: string[] = [];
  for (const [k, v] of gateBackToCounts.entries()) {
    backParts.push(`${k}×${v}`);
  }
  return `steps=${steps}，reviewRounds=${reviewRound}，s1Fails=${s1Fails}，s2Fails=${s2Fails}，gateBackTo=${backParts.length === 0 ? "无" : backParts.join(",")}`;
}
function verifiedLines(): string[] {
  return [
    "入口校验与全部状态迁移由 gh 命令程序化执行，迁移严格按协作规范 §4.1 的合法边",
    "每个判断节点的 verdict 尾块经程序解析（缺失走四层降级链），gate 的 ✅ 引用做了存在性校验",
    "复现/读代码阶段对工作目录做了 git status 前后逐字节守卫",
    // v0.5（P0-1）：复现数据根守卫——默认拒绝、显式授权、落点表程序校验、有界改动核查
    "复现阶段只读解析检出 .env 的数据键：未授权的外部数据根强制沙箱化（缺阳性对照不接受复现成功），授权数据根如实落点并做改动核查，落点表经程序解析校验",
  ];
}
function notCoveredLines(): string[] {
  return [
    "施工阶段（S8 起）不在本 workflow 范围内",
    "评审与方案内容的判断质量由各节点的独立上下文与 live 规则文件保证，脚本不做二次事实复核",
  ];
}
async function stopWithNotice(title: string, lines: string[], activeModel: string, realStatusNote: string = ""): Promise<Record<string, unknown>> {
  // v0.2（P2-1）：每条停止说明统一写明「当前停在哪个状态、修好后怎么续跑」——
  // 与 capStop / enterBlocked 口径一致，不再只有命令与 stderr。
  // v0.5 热修：realStatusNote 非空时（标签迁移失败路径）「当前停在」只按读回的 issue
  // 真实标签说话（2026-12-10 事故③：迁移失败后「当前停在」取自脚本自己的认知，与
  // issue 真实标签不符）；读不回真实标签时如实写「读不到真实标签」。
  // 复核补丁（缺口 4）：停点是运行的终态——对本次运行 S2 涉及过的外部数据根补一次改动
  // 核查（复现 ask 返回后立刻做的那次查不到「复现员忘停服务」的后续写入）。未授权根有
  // 改动在停止说明里醒目列出文件清单（程序不回滚）；授权根的改动如实附上；核查超时/
  // 失败沿用「未能核查」口径，不算致命。
  const finAudit = await finalDataRootAudit();
  const auditNoteLines =
    finAudit.lines.length === 0
      ? []
      : ["程序备注（运行终态·数据根改动核查）：", ...finAudit.lines];
  const unauthWarnLines =
    finAudit.unauthorizedChanged.length === 0
      ? []
      : [
          `数据安全警告：下列未授权数据根在复现窗口内出现改动（共 ${finAudit.unauthorizedChanged.length} 项）——程序不回滚，请人工核查文件清单（见上）并评估是否需要恢复：`,
          ...finAudit.unauthorizedChanged.map((s) => `- ${s}`),
        ];
  const statusLine =
    realStatusNote === ""
      ? `当前停在：status:${currentLabel}（本次运行止于该状态，标签未再变动）。`
      : `当前停在（读自 issue 真实标签）：${realStatusNote}——标签迁移未完成，以读回为准。`;
  const resumeLine =
    realStatusNote === ""
      ? `续跑方式：修复后直接重跑本 workflow 即可——入口按 issue 真实标签（status:${currentLabel}）断点切入，已完成的环节不会重做；本次失败丢弃的中间产物（若有）会按该状态的处理流程重新生成。`
      : `续跑方式：先按上面读回的真实标签人工核对/归一（如需要），再直接重跑本 workflow——入口按 issue 真实标签断点切入，已完成的环节不会重做。`;
  const body = [
    "issue-to-ready workflow 在此停止。原因与证据：",
    "",
    ...lines.map((l) => `- ${l}`),
    ...(auditNoteLines.length > 0 ? ["", ...auditNoteLines] : []),
    ...(unauthWarnLines.length > 0 ? ["", ...unauthWarnLines] : []),
    "",
    statusLine,
    resumeLine,
    "本条为情况说明，不请求动作；后续由维护者决定。",
  ].join("\n");
  const posted = await postComment(title, body, activeModel, null);
  if (!posted) log("停止说明评论发布失败");
  const reason = lines.join("；");
  const warnSuffix =
    finAudit.unauthorizedChanged.length === 0
      ? ""
      : `；数据安全警告：未授权数据根在复现窗口内出现改动（${finAudit.unauthorizedChanged.length} 项，文件清单见情况说明评论，程序不回滚）`;
  report({ event: "stopped", issue: issueNum, repo, reason });
  return {
    conclusion: `${repo}#${issueNum} 推进停止：${reason}${warnSuffix}`,
    issue: issueNum,
    repo,
    stopped: true,
    reason,
    attempts: attemptsSummary(),
    verified: verifiedLines(),
    notCovered: notCoveredLines(),
  };
}
// v0.5 热修：标签迁移失败的停止说明统一出口（原先十来处各写一句「迁移被 gh 拒绝」，且
// 「当前停在」取自脚本自己的认知）。如实写明：失败在哪一步、stderr 尾部、读回的真实标签；
// 「当前停在」只取读回结果，读不回来就写「读不到真实标签」。程序不回滚（回滚同样是写）。
// v0.6（P2-3）：补人工补救命令模板——按读回标签的三种形态各给可照做的命令（moveRemedyCommands）。
async function stopOnMoveFailure(res: MoveStatusResult, activeModel: string): Promise<Record<string, unknown>> {
  return await stopWithNotice(
    "【情况说明】issue-to-ready 停止：标签迁移失败",
    [
      `status:${res.from} → status:${res.to} 在「${res.failedStep}」一步最终失败（含重试）。程序不回滚（回滚同样是写操作）：迁移为「先加、确认、再摘」，失败最坏是新旧两个 status 标签并存，不会出现没有 status 标签的中间态。`,
      `gh stderr 尾部：${res.stderrTail === "" ? "（空）" : res.stderrTail}`,
      `读回的 issue 真实标签：${res.labelsRead ? (res.labels.length === 0 ? "（空，无任何标签）" : res.labels.join("、")) : "读不到真实标签（读回失败）"}`,
      "",
      "人工补救（可照做；动手前先按上面读回结果确认现状）：",
      ...moveRemedyCommands(res, repo, issueNum),
      "",
      "补好后直接重跑本 workflow——入口按 issue 真实标签断点切入，已完成的环节不会重做。",
    ],
    activeModel,
    realStatusLabel(res),
  );
}
function stopExternal(reason: string): Record<string, unknown> {
  log(`外部状态变化，停止：${reason}`);
  report({ event: "stopped", issue: issueNum, repo, reason, byExternal: true });
  return {
    conclusion: `${repo}#${issueNum} 在推进过程中被外部改动，已停止：${reason}`,
    issue: issueNum,
    repo,
    stopped: true,
    reason,
    byExternal: true,
    verified: verifiedLines(),
    notCovered: notCoveredLines(),
  };
}
async function enterBlocked(reason: string, lines: string[], activeModel: string, currentLabel: string): Promise<Record<string, unknown>> {
  // v0.3（P2-2）：与 stopWithNotice 统一口径——写明 issue 现停在 status:blocked、谁来
  // 解除、解除后从哪个状态续跑。列表标记（- 前缀）统一由本函数负责，调用方传裸文本行
  //（此前调用方自带缩进前缀、本函数再加一层，渲染成「-   - 」双重前缀）。
  // 复核补丁（缺口 4）：blocked 同样是运行的终态——补一次数据根改动核查（口径同
  // stopWithNotice；本次运行 S2 未涉及外部数据根时是空操作）。
  const finAudit = await finalDataRootAudit();
  const auditNoteLines =
    finAudit.lines.length === 0
      ? []
      : ["程序备注（运行终态·数据根改动核查）：", ...finAudit.lines];
  const unauthWarnLines =
    finAudit.unauthorizedChanged.length === 0
      ? []
      : [
          `数据安全警告：下列未授权数据根在复现窗口内出现改动（共 ${finAudit.unauthorizedChanged.length} 项）——程序不回滚，请人工核查文件清单（见上）并评估是否需要恢复：`,
          ...finAudit.unauthorizedChanged.map((s) => `- ${s}`),
        ];
  // v0.5 热修：先迁移、后发说明——迁移结果按读回的真实标签说话，评论不再先斩后奏地
  // 声称「已置为 blocked」。迁移失败时说明里写明失败步、stderr 尾部与读回标签，请人工补。
  const movedRes = await moveStatus(currentLabel, "blocked");
  const blockedSet = movedRes.ok;
  if (blockedSet) log(`${repo}#${issueRef}：status:${currentLabel} → status:blocked`);
  else
    log(
      `打 status:blocked 失败——失败在「${movedRes.failedStep}」；stderr 尾部：${movedRes.stderrTail}；读回标签：${movedRes.labelsRead ? movedRes.labels.join("、") : "读不到真实标签"}。issue 未置成 blocked，请人工处理`,
    );
  const headLine = blockedSet
    ? "issue-to-ready workflow 触发护栏，已把 issue 置为 status:blocked。原因与证据："
    : `issue-to-ready workflow 触发护栏，但打 status:blocked 失败——issue 仍在真实标签上，需人工补打。原因与证据：`;
  const statusLine = blockedSet
    ? "当前停在：status:blocked（本次运行止于该状态）。"
    : `当前停在（读自 issue 真实标签）：${realStatusLabel(movedRes)}——打 blocked 未完成。`;
  const releaseLine = blockedSet
    ? `解除方式：由维护者或提报人解除——按上述回退点处理完后，把标签改回 status:${currentLabel}。`
    : "解除方式：无需解除（blocked 未打上）——请人工把标签补成 status:blocked 或确认现状后，按上述回退点处理。";
  const body = [
    headLine,
    "",
    ...lines.map((l) => `- ${l}`),
    ...(blockedSet ? [] : [`- 打 blocked 失败在「${movedRes.failedStep}」；gh stderr 尾部：${movedRes.stderrTail === "" ? "（空）" : movedRes.stderrTail}`]),
    ...(auditNoteLines.length > 0 ? ["", ...auditNoteLines] : []),
    ...(unauthWarnLines.length > 0 ? ["", ...unauthWarnLines] : []),
    "",
    statusLine,
    releaseLine,
    `续跑方式：确认真实标签后重跑本 workflow——入口按 issue 真实标签断点切入，已完成的环节不会重做。`,
    "本条为情况说明，不请求动作；blocked 仅用于工作单元卡死（协作规范 §4.1），解除是外部事件。",
  ].join("\n");
  const posted = await postComment("【情况说明】issue-to-ready 置为 blocked", body, activeModel, null);
  if (!posted) log("blocked 说明评论发布失败");
  const warnSuffix =
    finAudit.unauthorizedChanged.length === 0
      ? ""
      : `；数据安全警告：未授权数据根在复现窗口内出现改动（${finAudit.unauthorizedChanged.length} 项，文件清单见 blocked 说明评论，程序不回滚）`;
  const trueStatus = blockedSet ? "blocked" : movedRes.labelsRead && statusLabelsOf(movedRes.labels).length === 1 ? statusOf(movedRes.labels) : "";
  // v0.6（P2-3）：blocked 事件带读回标签。
  report({ event: "blocked", issue: issueNum, repo, reason, labels: movedRes.labels, labelsRead: movedRes.labelsRead });
  return {
    conclusion: blockedSet
      ? `${repo}#${issueNum} 已按护栏置为 status:blocked：${reason}${warnSuffix}`
      : `${repo}#${issueNum} 触发护栏，但打 status:blocked 失败（${movedRes.failedStep}），标签现状见情况说明评论：${reason}${warnSuffix}`,
    issue: issueNum,
    repo,
    finalStatus: blockedSet ? "blocked" : trueStatus === "" ? "标签现状不明（见情况说明）" : trueStatus,
    reason,
    attempts: attemptsSummary(),
    verified: verifiedLines(),
    notCovered: notCoveredLines(),
  };
}

// ────────────────────────── 阶段一：读取 issue 并做入口校验 ──────────────────────────
phase("读取 issue 并做入口校验");
const first = await fetchIssue();
if (first === null) {
  return {
    conclusion: `${repo}#${issueRef} 读取失败，未做任何写入。`,
    issue: issueNum,
    repo,
    stopped: true,
    reason: `gh issue view 失败或返回不可解析（编号不存在、无权限，或它是 PR/Discussion）${lastCmdFailure === "" ? "" : `；最近一次命令异常：${lastCmdFailure}`}`,
    verified: [],
    notCovered: ["全部——入口即失败"],
  };
}

const entryStatus = statusOf(first.labels);
// v0.5 热修（2026-12-10 事故后遗）：issue 上同时存在两个及以上 status:* 标签是迁移被中断
// 的中间态——必须整批列出并停（取「碰巧排第一」的那个会把中间态当正常切入）。
const entryStatusLabels = statusLabelsOf(first.labels);
const issueType = typeOf(first.labels);
const isBug = issueType === "bug";
const entryProblems: string[] = [];
if (first.state !== "open") entryProblems.push(`issue 状态是 ${first.state}（非 open）`);
if (issueType === "") entryProblems.push("缺少 type:* 标签");
else if (!ALL_TYPES.includes(issueType)) entryProblems.push(`type:${issueType} 不在 {bug, feature, task, chore, docs}（question 已退役，交维护者分诊）`);
if (OLD_LABELS.some((l) => first.labels.includes(l))) {
  entryProblems.push("带存量旧标签 needs-info / needs-decision（建议映射：needs-info≈S0/S1，needs-decision≈方案已成待拍板；由维护者分诊，脚本不自动换）");
}
if (entryStatus === "") entryProblems.push("缺少 status:* 标签");
else if (entryStatusLabels.length > 1) {
  entryProblems.push(
    `同时存在 ${entryStatusLabels.length} 个 status:* 标签（${entryStatusLabels.join("、")}）——上次迁移可能被中断在中间态；人工归一成一个 status:* 后才能切入`,
  );
}
else if (entryStatus === "reproducing" && issueType !== "bug") {
  // P1-2：type × status 交叉校验——reproducing 是 bug 专属（协作规范 §4.1 / §4.4）
  entryProblems.push(`组合非法：status:reproducing 是 bug 专属（协作规范 §4.1/§4.4），type:${issueType} 不能处于 reproducing`);
}
if (entryStatus === "in-progress") entryProblems.push("已是 status:in-progress（已有人在做，接手判定见协作规范 §10）");
if (entryStatus === "blocked") entryProblems.push("已是 status:blocked（解除是外部事件，workflow 不代决）");
// v0.5 热修：ready 短路只在「恰好一个 status 标签且为 ready」时生效——多标签并存（其中一个
// 恰是 ready）是非法中间态，走上方入口问题停点，不得按「无事可做」放行。
if (entryStatus === "ready" && entryStatusLabels.length === 1) {
  log(`${repo}#${issueRef} 已是 status:ready，无事可做`);
  report({ event: "noop", issue: issueNum, repo, status: "ready" });
  return {
    conclusion: `${repo}#${issueRef} 已是 status:ready，无事可做。`,
    issue: issueNum,
    repo,
    type: issueType,
    from: "ready",
    to: "ready",
    rounds: 0,
    steps: 0,
    verified: ["入口读取与标签校验"],
    notCovered: notCoveredLines(),
  };
}

// P1-5：基线与 checkout 校验——署名基线必须能事后检出、复现取证环境（协作规范 §6）
const baseRun = await withRetry("取远端 main 基线", (label) => runGh(label, ["api", `repos/${repo}/commits/main`, "--jq", ".sha"]));
const mainShort = baseRun.exitCode === 0 && baseRun.stdout.trim() !== "" ? baseRun.stdout.trim().slice(0, 8) : "";
if (checkout !== "") {
  const coStatus = await runGit("checkout 基线校验", ["-C", checkout, "status", "--porcelain"]);
  if (coStatus.exitCode !== 0) {
    entryProblems.push(`checkout 不可用：git -C ${checkout} status 失败（${coStatus.stderr.slice(-200)}）`);
  } else if (coStatus.stdout.trim() !== "") {
    entryProblems.push(`checkout 不干净（存在未提交/未跟踪改动）：${diffLinesOf(coStatus.stdout)}——请先清理，或改用一次性浅克隆（不传 checkout）`);
  } else {
    const headRun = await runGit("checkout 基线校验", ["-C", checkout, "rev-parse", "HEAD"]);
    const branchRun = await runGit("checkout 基线校验", ["-C", checkout, "rev-parse", "--abbrev-ref", "HEAD"]);
    const headFull = headRun.exitCode === 0 ? headRun.stdout.trim() : "";
    const branchName = branchRun.exitCode === 0 ? branchRun.stdout.trim() : "";
    if (headFull === "") {
      entryProblems.push(`checkout 无法读出 HEAD：${headRun.stderr.slice(-200)}`);
    } else {
      const pushedRun = await runGit("checkout 基线校验", ["-C", checkout, "branch", "-r", "--contains", headFull]);
      if (pushedRun.exitCode !== 0 || pushedRun.stdout.trim() === "") {
        entryProblems.push(`checkout HEAD（${headFull.slice(0, 8)}）未推送或无法判定已推送——署名基线必须能被事后检出（协作规范 §6）`);
      } else if (mainShort !== "" && headFull.slice(0, 8) === mainShort) {
        baseline = `main@${headFull.slice(0, 8)}`;
      } else if (
        branchName === "main" &&
        mainShort !== "" &&
        pushedRun.stdout.split("\n").some((l) => {
          const t = l.trim();
          return t.endsWith("/main");
        })
      ) {
        // v0.5（P2-5）：分支 main 但 HEAD ≠ 远端 main，且远端 main 包含 HEAD——检出落后
        // 远端 main（此前只查「HEAD 已推送」与「等于远端 main」，落后的检出靠兜底分支混过）。
        // 第 4 次尝试两个 run 的 agent 都自查了与远端 main 的差异，但这靠自觉；mainShort 在手，
        // 比较成本为零。分叉/领先（远端 main 不含 HEAD）走下面的分支基线，不拦。
        entryProblems.push(`checkout 分支 main（HEAD ${headFull.slice(0, 8)}）落后远端 main（${mainShort}）——先 pull 追平再跑，基线必须锚定当前远端 main 或已推送的非 main 分支`);
      } else if (branchName !== "" && branchName !== "HEAD") {
        baseline = `${branchName}@${headFull.slice(0, 8)}`;
      } else {
        entryProblems.push(`checkout HEAD 游离（detached）且不等于远端 main${mainShort === "" ? "（远端 main 基线也取不到）" : `（远端 main=${mainShort}）`}，无法给出分支名基线`);
      }
    }
  }
} else if (mainShort !== "") {
  baseline = `main@${mainShort}`;
} else {
  entryProblems.push("远端 main 基线取不到（gh api 失败）且未提供 checkout——署名无法满足基线规则（协作规范 §6）");
}

if (entryProblems.length > 0 || !ENTRY_STATUSES.includes(entryStatus)) {
  const reason =
    entryProblems.length > 0
      ? entryProblems.join("；")
      : `status:${entryStatus} 不在可切入状态集合内`;
  log(`入口校验不通过：${reason}`);
  report({ event: "entry-rejected", issue: issueNum, repo, reason });
  // 入口不合规不在 issue 上留言（可能已有别人在做或类型待分诊），只停并上报。
  return {
    conclusion: `${repo}#${issueRef} 入口校验不通过，未做任何写入：${reason}`,
    issue: issueNum,
    repo,
    stopped: true,
    reason,
    verified: ["入口读取与标签校验"],
    notCovered: notCoveredLines(),
  };
}

// v0.2（P2-1）：currentLabel 提前到入口校验后声明——stopWithNotice 要在评论里写明
// 「当前停在哪个状态」，而转办 task 直达路径在队列构建前就可能调用它。
let currentLabel = entryStatus;
const transferTask = issueType === "task" && hasTransferFields(first.body);
if (transferTask && entryStatus !== "new" && entryStatus !== "clarifying") {
  // P1-2：转办 task 从中间状态切入——照 §7 档一的字面执行：三字段齐备即免方案环节
  // 直达 ready（切入状态在 proposal 及之后，S0/S1 已在其前完成），不报「不变量违背」。
  log(`转办 task 从 status:${entryStatus} 切入：按 §7 档一直达 ready（免 S3–S6）`);
  const notePosted = await postComment(
    "【执行处置】转办 task 直达 ready（协作规范 §7 档一）",
    [
      `入口程序校验：本 issue 为 task 且正文含齐备的三字段（出处链接 / 改法 / 验收口径），切入时已处于 status:${entryStatus}。`,
      "按协作规范 §7 档一：转办 task 无方案编制与审核环节，三字段齐备即可直达 ready。故免 S3–S6 直接打 ready；三字段原文见 issue 正文。",
    ].join("\n"),
    MODELS.flash,
    null,
  );
  if (!notePosted) {
    return await stopWithNotice("【情况说明】issue-to-ready 停止：转办 task 直达说明评论发布失败", ["gh issue comment 退出码非 0 或 world.run 被拒"], MODELS.flash);
  }
  const movedRes = await moveStatus(entryStatus, "ready");
  if (!movedRes.ok) {
    return await stopOnMoveFailure(movedRes, MODELS.flash);
  }
  log(`${repo}#${issueRef}：status:${entryStatus} → status:ready（转办 task §7 档一）`);
  // v0.6（P2-3）：ready 事件带读回标签。
  report({ event: "ready", issue: issueNum, repo, via: "transfer-task", from: entryStatus, labels: movedRes.labels, labelsRead: movedRes.labelsRead });
  return {
    conclusion: `${repo}#${issueRef} 是三字段齐备的转办 task，从 status:${entryStatus} 切入，按 §7 档一免 S3–S6 直达 status:ready。`,
    issue: issueNum,
    repo,
    type: issueType,
    from: entryStatus,
    to: "ready",
    rounds: 0,
    steps,
    transferTask: true,
    verified: ["转办三字段程序校验（出处/改法/验收）", "入口 type×status 交叉校验", "checkout 基线校验（如提供）"],
    notCovered: ["S3–S6（转办 task 按协作规范 §7 档一豁免）"],
  };
}
if (transferTask) log("检出转办 task：出处/改法/验收 三字段齐备，将免 S3–S6 直达 ready（协作规范 §7 档一）");

// v0.5（P2-3）：方案版本号与评审轮次按 issue 上既有评论续号——运行期变量不再每次运行从 0 计。
// 附带影响：全新评审员阈值（reviewRound≥3）也按续号口径（防锚定按真实轮次算）。
planVersion = maxPatternNumber(first.comments, /【方案编制】(?:施工方案|方案修订) v(\d+)/);
reviewRound = maxPatternNumber(first.comments, /【方案审核】方案评审（第 (\d+) 轮）/);
if (planVersion > 0 || reviewRound > 0) {
  log(`P2-3 续号：planVersion 基线 v${planVersion}，reviewRound 基线 第 ${reviewRound} 轮（来自 issue 既有评论）`);
}

// v0.5（P1-3）：pendingDecision 续跑回填——最新【方案编制】方案评论有尾块字段用字段；
// 没有字段（v0.4 及更早的评论）从 §14 文本程序判定；判定不了保守留 null（S4→S6 与 gate
// pass 前按「有待拍板」处理，不得默认「无待拍板」放行）。S3/S5 在运行内会用自己的尾块覆盖。
if (entryStatus === "proposal" || entryStatus === "proposal-review" || entryStatus === "proposal-revising" || entryStatus === "gate") {
  const planComment = latestPlanComment(first.comments);
  if (planComment !== null) {
    const fields = parseTailFields(planComment.body);
    const pd = fields === null ? undefined : fields["pendingDecision"];
    pendingDecision = typeof pd === "boolean" ? pd : planPendingDecisionFromComment(planComment.body);
    log(`P1-3 pendingDecision 回填：${String(pendingDecision)}（来源 ${planComment.url}）`);
  }
}

const queue: Step[] = buildQueue(entryStatus, isBug, transferTask);
log(`入口：${repo}#${issueRef}，type:${issueType}，status:${entryStatus}，队列 ${queue.join(" → ")}`);

// v0.2（P2-2）：从 clarifying 及之后的状态续跑（S0 不在队列）时，把 issue 上已有的 S0
// 结论回填给正文编制员——黑板在 issue 上，别丢：gaps 取自最新一条【方案编制】意图整理
// 评论的隐藏尾块（留痕可解析），意图核对不一致指针取自最新一条【方案审核】意图一致性
// 核对评论的尾块。S0 在队列里（从 new 起）时不回填——S0 会现算。
if (entryStatus !== "new") {
  let resumeGaps: string[] | null = null;
  let resumeInconsistent = false;
  for (const c of first.comments) {
    const fields = parseTailFields(c.body);
    if (fields === null) continue;
    if (c.body.startsWith("【方案编制】意图整理") && fieldsValid(fields, [{ key: "intentClear", kind: "bool" }, { key: "gaps", kind: "strlist" }])) {
      resumeGaps = readStringArray(fields["gaps"]);
    }
    if (c.body.startsWith("【方案审核】意图一致性核对") && fieldsValid(fields, [{ key: "consistent", kind: "bool" }])) {
      resumeInconsistent = !fieldBoolOr(fields, "consistent", true);
    }
  }
  const resumeParts: string[] = [];
  if (resumeGaps !== null) {
    for (const g of resumeGaps) resumeParts.push(`- ${g}`);
  }
  if (resumeInconsistent) {
    resumeParts.push("- （S0 独立核对判定意图摘要与提报原文不一致，明细见 issue 上【方案审核】意图一致性核对评论，请重点复核）");
  }
  if (resumeParts.length > 0) {
    // v0.4（N7①）：回填的 gaps 来自早先轮次的评论，口径可能偏宽（v0.3 起口径已收紧）——
    // 只加一句提示，让编制员按现行口径自行判断，不做语义过滤。
    s1GapsText = `（从 status:${entryStatus} 续跑：以下回填 issue 上已有的 S0 结论。以下是早先轮次的 S0 结论，按现行口径自行判断是否仍属缺口）\n${resumeParts.join("\n")}`;
    log(`P2-2 续跑回填：S0 gaps ${resumeGaps === null ? 0 : resumeGaps.length} 条${resumeInconsistent ? "，另附意图核对不一致指针" : ""}`);
  } else {
    log(`从 status:${entryStatus} 续跑，但 issue 上没有可解析的 S0 结论尾块，S1 不回填 gaps`);
  }
}

// 标签迁移统一走队列头：label 恒等于「正在处理的状态」。v0.5 热修起返回结构化结果，
// 失败由调用点统一经 stopOnMoveFailure 收场（说明里带失败步、stderr 尾部与读回标签）。
async function moveToHead(): Promise<MoveStatusResult> {
  const head = queue[0];
  const to = head === undefined ? "ready" : statusOfStep(head);
  if (to === currentLabel) return { ok: true, from: currentLabel, to, failedStep: "", stderrTail: "", labels: [], labelsRead: false };
  const from = currentLabel;
  const res = await moveStatus(from, to);
  if (res.ok) {
    log(`${repo}#${issueRef}：status:${from} → status:${to}`);
    // v0.6（P2-3）：report 事件带读回标签，复盘不再靠时间线考古（短路路径没读回，如实标 false）。
    report({ event: "transition", issue: issueNum, repo, from, to, labels: res.labels, labelsRead: res.labelsRead });
    currentLabel = to;
  } else {
    log(`标签迁移失败：status:${from} → status:${to}——失败在「${res.failedStep}」；stderr 尾部：${res.stderrTail}；读回标签：${res.labelsRead ? res.labels.join("、") : "读不到真实标签"}`);
  }
  return res;
}

// ────────────────────────── 调度循环（硬上限 STEP_CAP 步） ──────────────────────────
// 步数上限的停点写在各分支 phase 内（保证 world.run 都落在某个 phase 的覆盖范围里）。
async function capStop(modelId: string): Promise<Record<string, unknown>> {
  return await stopWithNotice(
    "【情况说明】issue-to-ready 停止：调度步数超过硬上限",
    [`外层调度循环已执行 ${steps} 步仍未到达出口（硬上限 ${STEP_CAP} 步）`, `当前状态 status:${currentLabel}`, `尝试统计：${attemptsSummary()}`],
    modelId,
  );
}
while (queue.length > 0) {
  const step = queue.shift();
  if (step === undefined) break;
  steps += 1;

  if (step === "S0") {
    phase("整理并核对提报意图");
    if (steps > STEP_CAP) return await capStop(MODELS.flash);
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    // A1 意图整理（全新）
    intentSeq += 1;
    const a1 = agent(`意图整理员-${intentSeq}`, { system: INTENT_SYSTEM, model: MREF.flash });
    const a1Raw = await a1.ask<string>(intentAsk(issueType));
    extractSeq += 1;
    const got1 = await obtainFields(a1, a1Raw, [
      { key: "intentClear", kind: "bool" },
      { key: "gaps", kind: "strlist" },
    ], `意图整理-verdict提取-${intentSeq}`);
    if (got1 === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图整理的 verdict 无法解析", ["四层降级链（解析→重问→提取→对账）走完仍拿不到 {intentClear, gaps}"], MODELS.flash);
    }
    // v0.4（P2-1）：摘要评论用指针版发布——核对判不一致时，重整评论要由程序写明它取代
    // 上一条摘要评论（写评论链接与 id），让读到旧摘要的人知道以哪条为准（不改旧评论）。
    const summaryUrl = await postCommentCapture("【方案编制】意图整理（S0）", got1.body, MODELS.flash, got1.json);
    if (summaryUrl === "") {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图整理评论发布失败", ["gh issue comment 退出码非 0"], MODELS.flash);
    }
    // A0 独立核对（全新上下文，防自证）
    intentCheckSeq += 1;
    const a0 = agent(`意图核对员-${intentCheckSeq}`, { system: INTENT_CHECK_SYSTEM, model: MREF.flash });
    const a0Raw = await a0.ask<string>(intentCheckAsk(pc.body, got1.body));
    extractSeq += 1;
    let got2 = await obtainFields(a0, a0Raw, [{ key: "consistent", kind: "bool" }], `意图核对-verdict提取-${intentCheckSeq}`);
    if (got2 === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图核对的 verdict 无法解析", ["四层降级链走完仍拿不到 {consistent}"], MODELS.flash);
    }
    let inconsistent = fieldBoolOr(got2.fields, "consistent", true) === false;
    if (!(await postComment("【方案审核】意图一致性核对（S0）", got2.body, MODELS.flash, got2.json))) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图核对评论发布失败", ["gh issue comment 退出码非 0"], MODELS.flash);
    }
    // v0.4（P2-1）：核对判不一致 → 打回重整一次（同一整理员带核对评论正文重整），再由
    // 全新核对员复核。只重整一次；复核仍不一致时保持既有行为（指针交 S1），并在复核评论
    // 末尾由程序追加备注——消掉 v0.3 的口径冲突与滞留的有误摘要（#120）。
    let reorganized = false;
    let revisedGaps: string[] | null = null;
    if (inconsistent) {
      const a1rRaw = await a1.ask<string>(intentReviseAsk(pc.body, got2.body));
      extractSeq += 1;
      const got1r = await obtainFields(a1, a1rRaw, [
        { key: "intentClear", kind: "bool" },
        { key: "gaps", kind: "strlist" },
      ], `意图整理-verdict提取-${intentSeq}-重整`);
      if (got1r === null) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图重整的 verdict 无法解析", ["四层降级链走完仍拿不到 {intentClear, gaps}"], MODELS.flash);
      }
      const supersedeId = commentIdOfUrl(summaryUrl);
      const supersede = `程序备注：本条为重整后的意图摘要，取代上一条【方案编制】意图整理（S0）评论（${summaryUrl}${supersedeId === "" ? "" : `，评论 id ${supersedeId}`}）——读到旧摘要处请以本条为准；重整依据见其上一条【方案审核】意图一致性核对（S0）评论。`;
      if (!(await postCommentCapture("【方案编制】意图整理（S0·重整）", [supersede, "", got1r.body].join("\n"), MODELS.flash, got1r.json))) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图重整评论发布失败", ["gh issue comment 退出码非 0"], MODELS.flash);
      }
      reorganized = true;
      revisedGaps = readStringArray(got1r.fields["gaps"]);
      // 复核（全新核对员，防自证）
      intentCheckSeq += 1;
      const a0r = agent(`意图核对员-${intentCheckSeq}`, { system: INTENT_CHECK_SYSTEM, model: MREF.flash });
      const a0rRaw = await a0r.ask<string>(intentCheckAsk(pc.body, got1r.body));
      extractSeq += 1;
      got2 = await obtainFields(a0r, a0rRaw, [{ key: "consistent", kind: "bool" }], `意图核对-verdict提取-${intentCheckSeq}-复核`);
      if (got2 === null) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图复核的 verdict 无法解析", ["四层降级链走完仍拿不到 {consistent}"], MODELS.flash);
      }
      inconsistent = fieldBoolOr(got2.fields, "consistent", true) === false;
      const checkNote = inconsistent
        ? "程序备注：本次复核仍判定意图摘要与提报原文不一致（只重整一次，不再打回）；该出入将交 S1 按提报原文改正，issue 上的意图摘要以【方案编制】意图整理（S0·重整）评论为准。"
        : "";
      if (!(await postComment("【方案审核】意图一致性核对（S0·复核）", checkNote === "" ? got2.body : [got2.body, "", checkNote].join("\n"), MODELS.flash, got2.json))) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S0 意图复核评论发布失败", ["gh issue comment 退出码非 0"], MODELS.flash);
      }
    }
    // S1 拿 S0 的 gaps（点对点最小载荷；核对不一致时附指针，细节 S1 自己从 issue 读）。
    // v0.4（P2-1）：gaps 取最新一版摘要（重整过则取重整版）。
    const gapsList = (reorganized && revisedGaps !== null ? revisedGaps : readStringArray(got1.fields["gaps"])).map((g) => `- ${g}`);
    if (inconsistent) {
      gapsList.push("- （S0 独立核对判定意图摘要与提报原文不一致，明细见 issue 上最新一条【方案审核】意图一致性核对评论，请按提报原文改正，不要沿用被指认有误的整理摘要）");
    }
    s1GapsText = gapsList.join("\n");
    const mvS0 = await moveToHead();
    if (!mvS0.ok) return await stopOnMoveFailure(mvS0, MODELS.flash);
  } else if (step === "S1") {
    phase("补全 issue 正文并核对要素");
    // v0.2（P1-4）：编制员模型按类型分档——task/chore/docs 用 Flash$high（重排既有文本；
    // v0.8 起 Flash 缺席或 flashModel=mimo 时为 MiMo 替代），
    // bug/feature 保持 GLM-5.4$high。
    const s1ModelId = bodyWriterModelId(issueType);
    log(`S1 正文编制模型分档：type:${issueType} → ${s1ModelId}`);
    if (steps > STEP_CAP) return await capStop(s1ModelId);
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    // ── C1 产出 ⇄ 打回修订（v0.2 重构）──
    // 产出规则：初版每次换全新编制员；打回修订共用当前编制员上下文（essay-common #18 §6）。
    // 不变量（P1-3）：折叠块校验不过（原文未保留）的正文一律不写 issue——写上会丢提报人
    // 原文；行数标尺只对折叠块校验通过的正文计数，且只作非阻断备注（P1-2），不触发重写。
    let composer: Agent | null = null;
    let bodyText = ""; // 已过折叠块校验的完整新正文（折叠块 + 结构化章节）
    let structuredText = ""; // 折叠块之后的新增结构化部分（行数标尺只数它）
    let outside = ""; // 编制员的改动说明（随评论发出）
    let c1Json = ""; // 编制产出的 verdict 尾块（随评论留痕）
    let pendingMissing: string[] | null = null; // null = 先产出初版；数组 = 打回修订清单
    let s1Round = 0;
    while (true) {
      s1Round += 1;
      const wasRevise = pendingMissing !== null;
      if (composer === null) {
        // 初版产出（同一轮打回共用编制员；初版失败/跨轮进入换全新，同题 3 败护栏兜底）
        bodySeq += 1;
        composer = agent(`正文编制员-${bodySeq}`, { system: BODY_WRITER_SYSTEM, model: bodyWriterRef(issueType) });
        const raw = await composer.ask<string>(bodyWriteAsk(s1GapsText));
        extractSeq += 1;
        const marked = await obtainMarked(composer, raw, BODY_BEGIN, BODY_END, `正文标记提取-${bodySeq}-初版`);
        if (marked === null) {
          return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 新正文标记缺失", ["<!--issue-body-begin--> / <!--issue-body-end--> 标记缺失或不配对，四层降级链走完仍提取不到"], s1ModelId);
        }
        extractSeq += 1;
        const got = await obtainFields(composer, raw, [{ key: "done", kind: "bool" }], `正文-verdict提取-${bodySeq}-初版`);
        if (got === null) {
          return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 正文编制的 verdict 无法解析", ["四层降级链走完仍拿不到 {done}"], s1ModelId);
        }
        const folded = await ensureOriginalFold(composer, marked.text, pc.body);
        if (folded === null) {
          // P1-3：原文未保留（含一次定点小修仍不合规）——拒绝写入（写入会丢原文），
          // 计一次 S1 败，换全新编制员重出；3 败转 blocked。
          s1Fails += 1;
          log(`S1 第 ${s1Round} 轮初版未保留提报人原文——不写入 issue，换全新编制员重出（s1Fails=${s1Fails}）`);
          if (s1Fails >= HANDLER_FAIL_CAP) {
            return await enterBlocked(
              `S1 连续 ${s1Fails} 轮产出未保留提报人原文（折叠块程序校验不过，同题 ${HANDLER_FAIL_CAP} 败护栏）`,
              [
                "编制产出（含一次只补折叠结构的定点小修）未做到「提报人原文逐字放进开头折叠块」；为不丢失提报人原文，程序拒绝写入 issue 正文",
                "回退点：issue 正文未被改动；可人工整理正文（原文折叠块 + 结构化章节）后直接编辑 issue，再从 status:" + currentLabel + " 重跑",
              ],
              s1ModelId,
              currentLabel,
            );
          }
          composer = null;
          continue;
        }
        bodyText = folded.text;
        structuredText = folded.structured;
        outside = marked.outside;
        c1Json = got.json;
      } else {
        // 打回修订（同一编制员上下文：修订要记得上一版的取舍）；composer 非空时
        // pendingMissing 必为清单（不变量），?? 兜底只为类型收窄
        const raw2 = await composer.ask<string>(bodyReviseAsk(pendingMissing ?? []));
        extractSeq += 1;
        const marked2 = await obtainMarked(composer, raw2, BODY_BEGIN, BODY_END, `正文标记提取-修订-${bodySeq}-${checkSeq}`);
        if (marked2 === null) {
          return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 修订稿标记缺失", ["打回重写后 <!--issue-body-begin--> / <!--issue-body-end--> 仍缺失或不配对"], s1ModelId);
        }
        extractSeq += 1;
        const got2 = await obtainFields(composer, raw2, [{ key: "done", kind: "bool" }], `正文-verdict提取-修订-${bodySeq}-${checkSeq}`);
        if (got2 === null) {
          return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 修订稿的 verdict 无法解析", ["四层降级链走完仍拿不到 {done}"], s1ModelId);
        }
        const folded2 = await ensureOriginalFold(composer, marked2.text, pc.body);
        if (folded2 === null) {
          // P1-3：修订稿丢了原文折叠块——同样拒绝写入；带折叠要求再打回（3 败护栏兜底）
          s1Fails += 1;
          log(`S1 第 ${s1Round} 轮修订稿未保留提报人原文——不写入 issue，带折叠要求再打回（s1Fails=${s1Fails}）`);
          if (s1Fails >= HANDLER_FAIL_CAP) {
            return await enterBlocked(
              `S1 连续 ${s1Fails} 轮产出未保留提报人原文（折叠块程序校验不过，同题 ${HANDLER_FAIL_CAP} 败护栏）`,
              [
                "修订产出（含一次只补折叠结构的定点小修）丢掉了「提报人原文逐字放进开头折叠块」；为不丢失提报人原文，程序拒绝写入 issue 正文",
                "回退点：issue 正文未被改动；可人工整理正文（原文折叠块 + 结构化章节）后直接编辑 issue，再从 status:" + currentLabel + " 重跑",
              ],
              s1ModelId,
              currentLabel,
            );
          }
          pendingMissing = [FOLD_MISSING_ITEM];
          continue;
        }
        bodyText = folded2.text;
        structuredText = folded2.structured;
        outside = marked2.outside;
        c1Json = got2.json;
        pendingMissing = null;
      }
      // 写入（幂等 + 命令层重试 + 临时文件保险带）——P1-1
      const written = await writeIssueBody(bodyText);
      if (!written.ok) {
        return await stopWithNotice(
          "【情况说明】issue-to-ready 停止：S1 新正文写入失败",
          [
            `gh issue edit --body-file 失败（退出码 ${written.exitCode}${written.rejected ? "，world.run 被拒（超时/spawn 失败/输出超限）" : ""}；瞬时错误已按命令层重试 ${CMD_RETRY_CAP} 次尝试）`,
            `新正文已落临时文件：${written.backupPath}——可从该文件人工恢复（直接粘贴进 issue 正文）`,
            `stderr 尾部：${written.stderrTail}`,
          ],
          s1ModelId,
        );
      }
      // 行数只记日志（v0.4 P2-5）：程序剥折叠块后计数，不评价、不进评论
      logS1LineCount(structuredText, issueType);
      const commentBody = (outside === "" ? "（编制员未附改动说明）" : outside).trim();
      const c1Title = wasRevise ? "【方案编制】正文修订（S1 打回后）" : "【方案编制】正文结构化重写（S1）";
      if (!(await postComment(c1Title, commentBody, s1ModelId, c1Json))) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 正文说明评论发布失败", ["gh issue comment 退出码非 0（非瞬时错误不重试；瞬时错误重试前已做指纹查重）"], s1ModelId);
      }
      // C2 要素清单核对（每轮全新，只看新正文）
      checkSeq += 1;
      const c2 = agent(`要素清单核对员-${checkSeq}`, { system: CHECKLIST_SYSTEM, model: composeRef() });
      const c2Raw = await c2.ask<string>(checklistAsk(bodyText, issueType));
      extractSeq += 1;
      // v0.3（P0-1）：三字段协议 {elementsComplete, missing, unfixableNotes}——先经
      // acceptChecklist 做首行裁决 ↔ 尾块一致性对账（复用 acceptGate 模式），对账一致
      // 后才按 routeChecklistVerdict 三支路由，不得只凭单一信号路由。修掉 v0.2 P2-5
      // 的误判：只看 missing 数组（不看 elementsComplete、不看首行裁决），把要素齐备、
      // missing 全为待补备注的 issue 置成了 blocked。
      const gotC2 = await acceptChecklist(c2, c2Raw, `要素核对-verdict提取-${checkSeq}`);
      if (gotC2 === null) {
        return await stopWithNotice(
          "【情况说明】issue-to-ready 停止：S1 要素核对的 verdict 无法解析或首行与尾块不一致",
          ["三字段尾块（elementsComplete / missing / unfixableNotes）经四层降级链仍拿不到，或首行裁决与尾块（含 elementsComplete=true 而 notes 含「必要要素：」前缀的自相矛盾形态，v0.4 P1-1）经定向重问仍不一致——两个信号都不单独采信"],
          composeModelId(),
        );
      }
      const route = routeChecklistVerdict(gotC2.complete, gotC2.missing);
      // v0.3（P0-1/P2-2）：unfixableNotes 原样写进核对评论的备注区——不丢、也不拦；
      // 真缺（「必要要素：」前缀）与备注在这里分开，备注不会被写成「信息真缺」。
      const notes = splitChecklistNotes(gotC2.unfixableNotes);
      const noteBlock =
        gotC2.unfixableNotes.length === 0
          ? ""
          : [
              "",
              "程序备注（非阻断，不影响要素齐备判定与状态推进）——编制员声明无法从现有材料补齐、且本次核对确认理由成立的待补项：",
              ...gotC2.unfixableNotes.map((n) => `- ${n}`),
            ].join("\n");
      if (!(await postComment(`【方案审核】要素清单核对（S1·第 ${s1Round} 次）`, gotC2.body + noteBlock, composeModelId(), gotC2.json))) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S1 核对评论发布失败", ["gh issue comment 退出码非 0"], composeModelId());
      }
      if (route === "pass") {
        s1Fails = 0;
        break;
      }
      if (route === "blocked") {
        // 真缺：必要要素补不了（或核对列不出可打回的缺失），打回无材料可补——
        // 等提报人或维护者（协作规范 §4.1 blocked 的「等拍板」支）。备注只留痕，
        // 不得写成「信息真缺」。
        return await enterBlocked(
          notes.necessary.length > 0
            ? "S1 要素核对：必要要素存在编制员无法补齐的真缺（打回无材料可补，等提报人或维护者补料）"
            : "S1 要素核对：核对判定必要要素不齐备，但列不出可打回编制员补的缺失项（真缺，等提报人或维护者）",
          [
            "明细以 issue 上最新一条【方案审核】要素清单核对评论为准。",
            ...notes.necessary,
            ...notes.plain.map((n) => `待补备注（非缺失，不拦）：${n}`),
            `回退点：由提报人/维护者补齐必要要素（评论或正文）后，从 status:${currentLabel} 重跑`,
          ],
          composeModelId(),
          currentLabel,
        );
      }
      // route === "revise"：沿用打回循环（同题 3 败转 blocked）
      s1Fails += 1;
      if (s1Fails >= HANDLER_FAIL_CAP) {
        return await enterBlocked(
          `S1 要素清单连续 ${s1Fails} 轮核对未通过（同题 ${HANDLER_FAIL_CAP} 败护栏）`,
          [
            "缺失要素（可补，打回未收敛）：",
            ...gotC2.missing,
            ...(gotC2.unfixableNotes.length > 0 ? ["另有编制员声明不可补的待补备注（非缺失，见最新一条核对评论）：", ...gotC2.unfixableNotes] : []),
            "回退点：issue 上最新一条【方案审核】要素清单核对评论（缺失清单）——按它补齐正文后，从 status:" + currentLabel + " 重跑",
          ],
          composeModelId(),
          currentLabel,
        );
      }
      log(`S1 第 ${s1Fails} 次核对未通过（缺失 ${gotC2.missing.length} 项），打回编制员`);
      pendingMissing = gotC2.missing;
    }
    const mvS1 = await moveToHead();
    if (!mvS1.ok) return await stopOnMoveFailure(mvS1, composeModelId());
    if (transferTask) {
      // 转办 task 三字段齐备（入口已程序校验）：免 S3–S6 直达 ready（协作规范 §7 档一）
      // v0.6（P2-3）：ready 事件带读回标签（mvS1 为短路时读回为空，如实标 false）。
      report({ event: "ready", issue: issueNum, repo, via: "transfer-task", labels: mvS1.labels, labelsRead: mvS1.labelsRead });
      return {
        conclusion: `${repo}#${issueRef} 是三字段齐备的转办 task，已按轻流程推进到 status:ready（免 S3–S6）。`,
        issue: issueNum,
        repo,
        type: issueType,
        from: entryStatus,
        to: "ready",
        rounds: 0,
        steps,
        transferTask: true,
        verified: ["转办三字段程序校验（出处/改法/验收）", "S0 意图整理与独立核对", "S1 正文补全与要素清单核对"],
        notCovered: ["S3–S6（转办 task 按协作规范 §7 档一豁免）"],
      };
    }
  } else if (step === "S2") {
    phase("按复现步骤实跑取证");
    if (steps > STEP_CAP) return await capStop(MODELS.flash);
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    // 复核补丁（缺口 1）：S2 主体包进 try/finally 单点收尾——每一条退出路径（正常结束、
    // stopWithNotice、securityStop、复现后继续往下走）都先经 finally 清理复现沙箱与一次性
    // 克隆再返回，不逐出口加清理调用；沙箱删除经 removeSandboxDir 安全校验（只删系统临时
    // 目录下带 i2r-sandbox- 前缀的一级路径），删除失败只记日志，不影响主流程。
    // 工作目录三态提到 try 外：finally 的统一清理要引用。
    let workDir = "";
    let usedCheckout = false;
    let madeClone = false;
    let sandboxDir = "";
    try {
      // 决定工作目录：干净检出优先；否则一次性浅克隆
      if (checkout !== "") {
        const cleanRun = await runGit("S2 检出清洁检查", ["-C", checkout, "status", "--porcelain"]);
        if (cleanRun.exitCode === 0 && cleanRun.stdout.trim() === "") {
          workDir = checkout;
          usedCheckout = true;
        } else {
          log("提供的检出不干净或不可用，改用一次性浅克隆");
        }
      }
      if (workDir === "") {
        const clonePath = `.scratch/issue-${issueRef}`;
        // P2-5：先清掉上次运行可能残留的脚本自有目录，避免 clone 反复失败（路径固定、归本脚本所有）
        await runRm("清理临时克隆残留", ["-rf", clonePath]);
        // v0.2（P1-1）：clone 走网络，瞬时错误按命令层重试（目录已先清理，重复 clone 幂等）
        const cloneRun = await withRetry("S2 浅克隆", (label) => runGit(label, ["clone", "--depth", "1", `https://github.com/${repo}.git`, clonePath]));
        if (cloneRun.exitCode !== 0) {
          return await stopWithNotice(
            "【情况说明】issue-to-ready 停止：无法获得代码做复现",
            [`git clone --depth 1 失败（退出码 ${cloneRun.exitCode}${cloneRun.rejected ? "，world.run 被拒（超时/spawn 失败/输出超限）" : ""}）`, `stderr 尾部：${cloneRun.stderr.slice(-300)}`],
            MODELS.flash,
          );
        }
        workDir = clonePath;
        madeClone = true;
      }
      const beforeK = await runGit("S2 前后守卫快照", ["-C", workDir, "status", "--porcelain"]);
      const beforeH = await runGit("S2 前后守卫快照", ["-C", workDir, "status", "--porcelain", "--untracked-files=no"]);
      // ── v0.5（P0-1）数据根落点守卫：默认拒绝、显式授权 ──
      // 只读解析检出 .env（解析不了就如实写「未解析」），把解析后落在检出 realpath 之外的
      // 键列为外部数据根（含经符号链接指到检出外的与当前不存在的）；未授权 → 程序创建临时
      // 沙箱、ask 要求全部数据键覆盖到沙箱再起服且必须给阳性对照；授权 → 如实落点。两种
      // 模式的报告都必须带落点表，程序解析校验。
      s2DataRoots = [];
      const envReadRaw = await runNodeReadTextFile("S2 只读解析 .env", `${workDir}/.env`);
      const envRead = parseEnvReadResult(envReadRaw.stdout);
      if (envRead.status === "error") {
        // 复核补丁（缺口 3）：读不了 .env（权限等读错，或 node 本身失败）就无法判定服务会写
        // 哪些数据根——按「默认拒绝、显式授权」不起服复现，不做任何数据根写入尝试。
        return await stopWithNotice(
          "【情况说明】issue-to-ready 停止：无法读取工作目录的 .env，数据根守卫不能判定，拒绝起服复现",
          [
            `读取 ${workDir}/.env 失败（${envReadRaw.exitCode !== 0 ? `node 退出码 ${envReadRaw.exitCode}${envReadRaw.rejected ? "，world.run 被拒（超时/spawn 失败/输出超限）" : ""}` : `读取出错：${envRead.code}`}）`,
            "读不了 .env 就无法判定数据根落点——拒绝起服复现（文件不存在是浅克隆的正常情况，照旧不设防；这里是被判定的读错）",
            usedCheckout ? "回退点：确认本机检出的 .env 对运行用户可读后重跑；或改用一次性浅克隆重跑（浅克隆通常没有 .env）" : "回退点：排查一次性克隆里 .env 的读取问题后重跑",
          ],
          MODELS.flash,
        );
      }
      const envEntries = envRead.status === "ok" ? parseEnvEntries(envRead.text) : [];
      const envParseNote =
        envRead.status === "missing"
          ? "工作目录没有 .env（一次性浅克隆通常没有；未检出数据键）"
          : envEntries.length === 0
            ? ".env 存在但没有解析到任何键（空文件或全是注释）"
            : `解析到 ${envEntries.length} 个键`;
      // 复核补丁（缺口 3）：候选含相对路径与检出内路径；批量 stat/realpath（检出目录本身
      // 一并传入取 realpath），「检出内/外」的判定对 realpath 结果做；求不了 realpath 的
      // 路径按解析出的绝对路径参与判定。批量判定失败时降级为字面值判定（如实注明）。
      const candPaths = envPathCandidates(envEntries, workDir);
      const statRun = await runNodePathStats("S2 判定数据根（stat/realpath）", [workDir, ...candPaths]);
      let pathStats: Record<string, { real: string; isDir: boolean }> = {};
      let workDirReal = "";
      if (statRun.exitCode === 0 && statRun.stdout.trim() !== "") {
        try {
          pathStats = JSON.parse(statRun.stdout) as Record<string, { real: string; isDir: boolean }>;
          const wr = pathStats[workDir];
          if (wr !== undefined && wr.real !== "") workDirReal = normalizePosixPath(wr.real);
        } catch {
          pathStats = {};
        }
      }
      const envParseNoteFull =
        candPaths.length > 0 && workDirReal === ""
          ? `${envParseNote}；realpath 批量判定不可用（按解析出的路径字面值判定，符号链接穿透防护可能缺失）`
          : envParseNote;
      const externalRoots = externalDataRoots(envEntries, workDir, workDirReal, pathStats, allowRoots);
      // 复核补丁（缺口 4）：登记本次运行涉及的外部数据根——运行终态（stopWithNotice /
      // enterBlocked / 到达 ready 的返回点）补一次改动核查用。
      if (externalRoots.length > 0) s2DataRoots = externalRoots;
      const sandboxMode = externalRoots.some((r) => !r.authorized);
      if (sandboxMode) {
        const mk = await runNodeMkdirTemp("S2 创建复现数据沙箱");
        if (mk.exitCode !== 0 || mk.stdout.trim() === "") {
          return await stopWithNotice(
            "【情况说明】issue-to-ready 停止：无法创建复现数据沙箱",
            [
              "检出 .env 的数据键指向检出之外的目录且未获授权——按「默认拒绝、显式授权」必须沙箱化后才能起服复现",
              `沙箱目录创建失败：${mk.stderr.slice(-200)}`,
              "把要授权的数据根路径列入 allowDataRoots 参数（启动确认窗口可见，明示授权）后重跑",
            ],
            MODELS.flash,
          );
        }
        sandboxDir = mk.stdout.trim();
      }
      // 有界改动核查的时间戳（外部根非空才落；复现返回后与运行终态各对每个外部根 find -newer）
      const stampPath = `.scratch/issue-${issueRef}-repro-stamp.md`;
      if (externalRoots.length > 0) {
        await runNodeWriteFile("S2 数据根核查时间戳", stampPath, `issue-to-ready S2 数据根改动核查时间戳（${repo}#${issueRef}）\n`);
      }
      const dataRootsBlock = dataRootsAskBlock(envParseNoteFull, externalRoots, sandboxDir);
      // 未授权连用（落点表或核查发现）时的统一收场：报告带核查留痕发布 → 数据安全事件停止。
      //（沙箱与一次性克隆由外层 finally 统一清理，这里不再逐出口删。）
      const securityStop = async (bodyText: string, jsonText: string, hits: string[]): Promise<Record<string, unknown>> => {
        const audit = externalRoots.length > 0 ? await auditDataRootChanges(externalRoots, stampPath) : { lines: [], unauthorizedChanged: [] };
        const withAudit = audit.lines.length === 0 ? bodyText : `${bodyText}\n\n程序备注（数据根改动核查）：\n${audit.lines.join("\n")}`;
        await postComment(`【执行处置】复现实跑（S2·第 ${reproSeq} 次尝试·含数据根核查）`, withAudit, MODELS.flash, jsonText);
        return await stopWithNotice(
          "【情况说明】数据安全事件：复现服务连用了未授权数据根，issue-to-ready 停止",
          [
            ...hits.map((h) => `未授权数据根连用：${h}`),
            ...(audit.unauthorizedChanged.length > 0 ? audit.unauthorizedChanged.map((s) => `未授权数据根在复现窗口内出现改动：${s}`) : []),
            "按数据安全事件停止：请人工核查上述数据根与文件清单，评估是否需要恢复；程序不回滚（回滚同样是对该数据根的写操作）",
            "复现报告与改动核查已留痕（见上一条【执行处置】评论）",
            "续跑：处理完后重跑——要授权某数据根把它列入 allowDataRoots 参数；否则复现必须把数据键沙箱化",
          ],
          MODELS.flash,
        );
      };
      if (sandboxMode) {
        log(`P0-1 存在未授权数据根（${externalRoots.filter((r) => !r.authorized).map((r) => r.key).join("、")}）→ 沙箱模式 ${sandboxDir}`);
      } else if (externalRoots.length > 0) {
        log(`P0-1 外部数据根全部已授权（${externalRoots.map((r) => r.path).join("、")}）→ 如实落点 + 改动核查`);
      } else {
        log(`P0-1 未检出外部数据根（${envParseNoteFull}）`);
      }
      // R1 复现（每个尝试全新；dirty 重试同理）
      let reproduced = false;
      let reproBody = "";
      let reproJson = "";
      let accepted = false;
      while (!accepted) {
        reproSeq += 1;
        const r1 = agent(`复现员-${reproSeq}`, { system: REPRO_SYSTEM, model: MREF.flash });
        const raw = await r1.ask<string>(reproAsk(workDir, usedCheckout, dataRootsBlock));
        extractSeq += 1;
        const got = await obtainFields(r1, raw, [{ key: "reproduced", kind: "bool" }], `复现-verdict提取-${reproSeq}`);
        if (got === null) {
          return await stopWithNotice("【情况说明】issue-to-ready 停止：S2 复现的 verdict 无法解析", ["四层降级链走完仍拿不到 {reproduced}"], MODELS.flash);
        }
        const afterK = await runGit("S2 前后守卫快照", ["-C", workDir, "status", "--porcelain"]);
        const afterH = await runGit("S2 前后守卫快照", ["-C", workDir, "status", "--porcelain", "--untracked-files=no"]);
        const hOk = beforeH.exitCode === 0 && afterH.exitCode === 0 && afterH.stdout === beforeH.stdout;
        const kOk = beforeK.exitCode === 0 && afterK.exitCode === 0 && afterK.stdout === beforeK.stdout;
        if (!hOk) {
          // 零代码改动不变量被破坏：阶段失败（被跟踪文件有差异，性质严重，不自动回滚）
          const dirtyFiles = diffLinesOf(afterK.exitCode === 0 ? afterK.stdout : "");
          // P2-9：停前先把本次复现报告发出来，维护者人工核查才有证据（含进程清单与清理结果）
          await postComment(`【执行处置】复现实跑（S2·第 ${reproSeq} 次尝试）`, got.body, MODELS.flash, got.json);
          s2Fails += 1;
          if (s2Fails >= HANDLER_FAIL_CAP) {
            return await enterBlocked(
              `S2 复现后工作目录出现被跟踪文件差异，累计 ${s2Fails} 次（同题 ${HANDLER_FAIL_CAP} 败护栏）`,
              [
                `差异文件：${dirtyFiles}`,
                "零代码改动不变量被破坏；若发生在提供的一次性浅克隆里，克隆已删除",
                "回退点：恢复工作目录干净（以上差异文件清单）后重跑；复现报告见 issue 上【执行处置】复现实跑评论",
              ],
              MODELS.flash,
              currentLabel,
            );
          }
          return await stopWithNotice(
            "【情况说明】issue-to-ready 停止：S2 复现破坏了零代码改动不变量",
            [
              "复现前后 git status --porcelain --untracked-files=no 出现差异",
              `差异文件：${dirtyFiles}`,
              usedCheckout ? "该目录是本机检出，程序按只读守卫不回滚，请人工核查" : "一次性浅克隆已删除",
              "复现报告已先行发出（见上一条【执行处置】复现实跑评论），含进程清单与清理结果",
              "回退点：恢复工作目录干净（以上差异文件清单）后重跑",
            ],
            MODELS.flash,
          );
        }
        if (!kOk) {
          // 只读守卫差异（未跟踪文件变化）：重试一次，再犯即停
          const dirtyFiles = diffLinesOf(afterK.stdout);
          // P2-9：本尝试的复现报告先发出来留痕
          await postComment(`【执行处置】复现实跑（S2·第 ${reproSeq} 次尝试）`, got.body, MODELS.flash, got.json);
          if (s2DirtyRetries < 1) {
            s2DirtyRetries += 1;
            log(`S2 工作目录出现未跟踪文件差异（${dirtyFiles}），按护栏重试一次`);
            continue;
          }
          return await stopWithNotice(
            "【情况说明】issue-to-ready 停止：S2 工作目录前后不一致（重试后仍不干净）",
            [
              `差异文件：${dirtyFiles}`,
              usedCheckout ? "该目录是本机检出，程序按只读守卫不回滚，请人工核查" : "一次性浅克隆已删除",
              "复现报告已先行发出（见上一条【执行处置】复现实跑评论），含进程清单与清理结果",
              "回退点：恢复工作目录干净（以上差异文件清单）后重跑",
            ],
            MODELS.flash,
          );
        }
        // ── v0.5（P0-1）：落点表程序校验（「不能只靠提示词」）──
        // 缺表 / 沙箱模式落点违规 / 缺阳性对照 → 定向重问一次，仍不过不接受复现结论（停止并
        // 指明原因）；连到未授权数据根 → 不重问（写入可能已发生），走数据安全事件收场。
        let bodyNow = got.body;
        let jsonNow = got.json;
        let reproducedNow = fieldBoolOr(got.fields, "reproduced", false);
        let landing = landingTableProblems(bodyNow, externalRoots, sandboxDir, reproducedNow);
        if (landing.unauthorizedHits.length > 0) {
          return await securityStop(bodyNow, jsonNow, landing.unauthorizedHits);
        }
        if (landing.problems.length > 0) {
          const retryRaw = await r1.ask<string>(reproRetryAsk(landing.problems, sandboxMode));
          extractSeq += 1;
          const gotRetry = await obtainFields(r1, retryRaw, [{ key: "reproduced", kind: "bool" }], `复现-verdict提取-${reproSeq}-落点`);
          if (gotRetry !== null) {
            const reproducedRetry = fieldBoolOr(gotRetry.fields, "reproduced", false);
            const landingRetry = landingTableProblems(gotRetry.body, externalRoots, sandboxDir, reproducedRetry);
            if (landingRetry.unauthorizedHits.length > 0) {
              // 重问后如实交代了未授权连用——按数据安全事件处理
              return await securityStop(gotRetry.body, gotRetry.json, landingRetry.unauthorizedHits);
            }
            if (landingRetry.problems.length === 0) {
              bodyNow = gotRetry.body;
              jsonNow = gotRetry.json;
              reproducedNow = reproducedRetry;
              landing = landingRetry;
            }
          }
        }
        if (landing.problems.length > 0) {
          // 不接受复现结论：报告留痕（标注未采纳），停止并指明实际没过的校验
          await postComment(`【执行处置】复现实跑（S2·第 ${reproSeq} 次尝试·落点校验未过，结论不被采纳）`, bodyNow, MODELS.flash, jsonNow);
          return await stopWithNotice(
            "【情况说明】issue-to-ready 停止：S2 复现报告未通过数据根落点校验，复现结论不被接受",
            [
              "实际没过的校验：",
              ...landing.problems.map((p) => `  - ${p}`),
              "程序按「默认拒绝、显式授权」处理：未授权的外部数据根必须沙箱化（沙箱模式 reproduced=true 须附阳性对照，空沙箱的「返回空」与 bug 现象相同不算复现成功）；要授权某数据根，把它列入 allowDataRoots 参数后重跑",
            ],
            MODELS.flash,
          );
        }
        accepted = true;
        reproduced = reproducedNow;
        reproBody = bodyNow;
        reproJson = jsonNow;
      }
      // v0.5（P0-1）：有界改动核查（外部根非空时）——授权根的改动清单写进复现评论（如实披露）；
      // 未授权根出现改动按数据安全事件停止。核查超时/失败只写「未能核查」，不算致命。
      //（复核补丁缺口 4：复现员忘停服务时本次仍查得到的写入由运行终态的补查兜住。）
      let reproFinalBody = reproBody;
      if (externalRoots.length > 0) {
        const audit = await auditDataRootChanges(externalRoots, stampPath);
        reproFinalBody = `${reproBody}\n\n程序备注（数据根改动核查）：\n${audit.lines.join("\n")}`;
        if (audit.unauthorizedChanged.length > 0) {
          return await securityStop(reproFinalBody, reproJson, audit.unauthorizedChanged);
        }
      }
      if (!(await postComment("【执行处置】复现实跑（S2）", reproFinalBody, MODELS.flash, reproJson))) {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S2 复现报告评论发布失败", ["gh issue comment 退出码非 0 或 world.run 被拒"], MODELS.flash);
      }
      if (reproduced) {
        s2Fails = 0;
        const mvReproP = await moveToHead();
        if (!mvReproP.ok) return await stopOnMoveFailure(mvReproP, MODELS.flash);
      } else {
        // 复现不了 ≠ 没有 bug：附差异退回 S1 补信息（协作规范 §4.4）
        s2Fails += 1;
        if (s2Fails >= HANDLER_FAIL_CAP) {
          return await enterBlocked(
            `S2 连续 ${s2Fails} 次复现失败（同题 ${HANDLER_FAIL_CAP} 败护栏）`,
            ["复现报告见 issue 上最新【执行处置】复现实跑评论；差异与版本/环境/数据说明以它为准", "回退点：issue 上最新一条【执行处置】复现实跑评论——按它补全复现步骤与环境信息后重跑"],
            MODELS.flash,
            currentLabel,
          );
        }
        lastReviewBody = "";
        // v0.6（P1-2）：S1 与 S2 都要排回队首——v0.5 只 unshift("S1")，S2 被丢出队列，S1 补全
        // 信息后直接进 S3（clarifying → proposal 不是 §4.1 合法边，且复现步骤未经验证就编方案）。
        // 现在补全后重跑复现，走 clarifying → reproducing 合法边；s2Fails 累计与 3 败护栏不变。
        queue.unshift("S1", "S2");
        s1GapsText = `S2 复现失败退回（第 ${s2Fails} 次）：复现步骤跑不通，差异明细见 issue 上最新【执行处置】复现实跑评论。请据此补全正文的复现步骤与环境信息（提报人原文块保持完整保留）。补全后将重跑复现（clarifying → reproducing）。`;
        const mvReproC = await moveToHead();
        if (!mvReproC.ok) return await stopOnMoveFailure(mvReproC, MODELS.flash);
      }
    } finally {
      // 复核补丁（缺口 1）：S2 的单点收尾——先删复现沙箱（安全校验，失败只记日志），
      // 再删一次性克隆。覆盖 try 内的全部退出路径。
      if (sandboxDir !== "") await removeSandboxDir("S2 收尾清理复现沙箱", sandboxDir);
      if (madeClone) await runRm("S2 收尾清理临时克隆", ["-rf", workDir]);
    }
  } else if (step === "S3") {
    phase("编制施工方案");
    if (steps > STEP_CAP) return await capStop(planModelIdOf());
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    const guardBefore = await snapshotCheckout();
    planVersion += 1;
    // v0.4（P2-2）+ v0.6（P2-2）：重编注入——拆分型【情况说明】在案时注入其对应的方案评论；
    // 非拆分场景（方案已发布后从 status:proposal 续跑等）issue 上存在方案评论时同样注入
    // 既有方案指针与拍板记录，不再按「首次编制」从零重写。队列没有 S3（如从 proposal-review
    // 切入）时本函数不被调用，天然不注入。
    const raw = await persistentPlanner.ask<string>(planAsk(planRerunRef(pc.comments)));
    extractSeq += 1;
    const got = await obtainFields(persistentPlanner, raw, [
      { key: "done", kind: "bool" },
      { key: "splitNeeded", kind: "bool" },
      { key: "pendingDecision", kind: "bool" },
      { key: "spillover", kind: "spillist" },
    ], `方案-verdict提取-${planVersion}`);
    if (got === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S3 方案的 verdict 无法解析", ["四层降级链走完仍拿不到 {done, splitNeeded}"], planModelIdOf());
    }
    const splitNeeded = fieldBoolOr(got.fields, "splitNeeded", false);
    const done = fieldBoolOr(got.fields, "done", false);
    // v0.5（P1-3）：编制者对自己的 §14 措辞可直接判——「挡施工」条目在案时，评审 0/0 后
    // 程序在 S4→S6 迁移与 gate pass 前查【拍板记录】，未拍板 → blocked 等拍板。
    pendingDecision = fieldBoolOr(got.fields, "pendingDecision", false);
    log(`P1-3 pendingDecision（S3 尾块）：${String(pendingDecision)}`);
    const guardAfter = await snapshotCheckout();
    if (guardBefore !== null && guardAfter !== null && guardBefore !== guardAfter) {
      return await stopWithNotice(
        "【情况说明】issue-to-ready 停止：S3 期间检出被改动",
        ["S3 方案编制前后 git status --porcelain 不一致（checkout 只读守卫）", `差异文件：${diffLinesOf(guardAfter)}`, "程序按只读守卫不回滚，请人工核查"],
        planModelIdOf(),
      );
    }
    if (!done) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S3 方案编制未完成", ["编制者回报 done=false（未产出可用方案），明细见其回答上下文"], planModelIdOf());
    }
    extractSeq += 1;
    // v0.4（P2-2）：方案全文提取提前到 splitNeeded 分支之前——拆分路径也要先发方案评论
    //（verdict 尾块随方案留痕，v0.3 整份方案塞进【情况说明】、尾块不留 issue）。
    let payload = await obtainMarked(persistentPlanner, raw, PLAN_BEGIN, PLAN_END, `方案全文提取-${planVersion}`);
    if (payload === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S3 方案全文标记缺失", ["<!--plan-begin--> / <!--plan-end--> 标记缺失或不配对，四层降级链走完仍提取不到"], planModelIdOf());
    }
    // v0.6（#26 缺口 2）：拍板越界内容转出——先校验、后开 issue、回填 §11 占位符，最后才发布
    // 方案评论（拆分与否两条路都要走；发布出去的方案里不能留 {{spill:N}} 占位符）。
    const spill = await handleSpillover(persistentPlanner, raw, got.fields, payload.text, pc.comments, planModelIdOf());
    if (spill.kind === "stop") return await stopWithNotice(spill.title, spill.lines, planModelIdOf());
    if (spill.kind === "done") {
      payload = { text: spill.text, outside: payload.outside };
      got.fields = spill.fields !== null ? spill.fields : got.fields;
      got.json = JSON.stringify(got.fields);
    }
    if (splitNeeded) {
      // P1-3：一个 PR 做不完 → 打 status:blocked + 建议拆分，不自动拆（AGENTS 工作流第 6 条、
      // 协作规范 §4.4：父 issue 打 blocked 等拍板；§4.1 blocked 语义含「等拍板」）。
      // v0.4（P2-2）：拆两段发——方案全文挂【方案编制】（§6 语义：等拍板、不得自当已定案，
      // 含 verdict 尾块留痕）；随后只发一条简短【情况说明】通报，口径与 enterBlocked 对齐
      //（当前停在 / 谁解除 / 回退点 / 重跑会怎样），重跑说明如实：S3 会重新编制，但程序会
      // 注入本方案评论与其后的拍板记录。
      const planUrl = await postCommentCapture(`【方案编制】施工方案 v${planVersion}（S3）`, stripLeadingLabelLine(payload.text), planModelIdOf(), got.json);
      if (planUrl === "") {
        return await stopWithNotice("【情况说明】issue-to-ready 停止：S3 方案评论发布失败", ["gh issue comment 退出码非 0"], planModelIdOf());
      }
      latestPlanUrl = planUrl;
      const planId = commentIdOfUrl(planUrl);
      // v0.5 热修：先迁移、后发通报——打 blocked 的结果按读回的真实标签说话，评论不再
      // 先斩后奏地声称「已打 blocked」（迁移失败时列失败步、stderr 尾部与读回标签）。
      const movedRes = await moveStatus(currentLabel, "blocked");
      const blockedSet = movedRes.ok;
      if (blockedSet) log(`${repo}#${issueRef}：status:${currentLabel} → status:blocked（拆分等拍板）`);
      else
        log(
          `打 status:blocked 失败——失败在「${movedRes.failedStep}」；stderr 尾部：${movedRes.stderrTail}；读回标签：${movedRes.labelsRead ? movedRes.labels.join("、") : "读不到真实标签"}。issue 未置成 blocked，请人工处理`,
        );
      const noticePosted = await postComment(
        "【情况说明】issue-to-ready：方案检出需拆分，建议拆分",
        [
          blockedSet
            ? "编制者判断该 issue 一个 PR 做不完。本 workflow 不自动拆分；已按规范打 status:blocked（等拍板，协作规范 §4.4：父 issue 打 blocked，子 task 各自走完整状态机）。"
            : `编制者判断该 issue 一个 PR 做不完。本 workflow 不自动拆分；但打 status:blocked 失败（失败在「${movedRes.failedStep}」；gh stderr 尾部：${movedRes.stderrTail === "" ? "（空）" : movedRes.stderrTail}）——需人工补打（协作规范 §4.4：父 issue 打 blocked，子 task 各自走完整状态机）。`,
          "",
          `方案全文见上一条【方案编制】施工方案 v${planVersion}（S3）评论：${planUrl}${planId === "" ? "" : `（评论 id ${planId}）`}。`,
          "",
          blockedSet ? "当前停在：status:blocked（本次运行止于该状态）。" : `当前停在（读自 issue 真实标签）：${realStatusLabel(movedRes)}——打 blocked 未完成。`,
          blockedSet
            ? `解除方式：由维护者拍板拆分方式（子 task / 正式 issue）并落实拆分；拍板后把标签改回 status:${currentLabel}。`
            : "解除方式：无需解除（blocked 未打上）——请人工补打 status:blocked 或确认现状后，按回退点处理。",
          "回退点：本条【情况说明】与其上一条方案评论（拆分拍板后按它们推进）。",
          blockedSet
            ? `续跑方式：改回 status:${currentLabel} 后重跑本 workflow——S3 会重新编制方案（不是直接复用旧方案进入评审），但程序会把 issue 上已有的方案评论与其后的拍板记录注入编制指令：在它们的基础上编制，拍板记录优先于旧方案。`
            : `续跑方式：确认真实标签后重跑本 workflow——S3 会重新编制方案（不是直接复用旧方案进入评审），但程序会把 issue 上已有的方案评论与其后的拍板记录注入编制指令：在它们的基础上编制，拍板记录优先于旧方案。`,
          "本条为情况说明，不请求动作；blocked 仅用于工作单元卡死（协作规范 §4.1），解除是外部事件。",
        ].join("\n"),
        planModelIdOf(),
        null,
      );
      if (!noticePosted) log("拆分通报评论发布失败");
      // v0.6（P2-3）：blocked 事件带读回标签。
      report({ event: "blocked", issue: issueNum, repo, reason: "S3 检出一个 PR 做不完，建议拆分", labels: movedRes.labels, labelsRead: movedRes.labelsRead });
      return {
        conclusion: blockedSet
          ? `${repo}#${issueRef} 的方案编制检出「一个 PR 做不完」：方案全文已挂【方案编制】评论发出（含 verdict 尾块），另发【情况说明】建议拆分并打 status:blocked（不自动拆，等维护者拍板）。`
          : `${repo}#${issueRef} 的方案编制检出「一个 PR 做不完」：方案全文已挂【方案编制】评论发出，另发【情况说明】建议拆分；但打 status:blocked 失败（${movedRes.failedStep}），标签现状见情况说明评论。`,
        issue: issueNum,
        repo,
        finalStatus: blockedSet ? "blocked" : movedRes.labelsRead && statusLabelsOf(movedRes.labels).length === 1 ? statusOf(movedRes.labels) : "标签现状不明（见情况说明）",
        reason: "S3 检出需拆分（不自动拆），等维护者拍板",
        attempts: attemptsSummary(),
        verified: verifiedLines(),
        notCovered: notCoveredLines(),
      };
    }
    // v0.4（P2-2）：发布点剥掉正文首行的重复标签行（#121 实跑：方案正文首行自带第二个
    // 标签样式的标题行）——一条评论只留一个首行标签。
    // v0.5（P2-8）：发布点用指针版捕获评论链接，S4 评审注入评审对象，免每次全量扫 issue 评论。
    const planUrlS3 = await postCommentCapture(`【方案编制】施工方案 v${planVersion}（S3）`, stripLeadingLabelLine(payload.text), planModelIdOf(), got.json);
    if (planUrlS3 === "") {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S3 方案评论发布失败", ["gh issue comment 退出码非 0"], planModelIdOf());
    }
    latestPlanUrl = planUrlS3;
    const mvS3 = await moveToHead();
    if (!mvS3.ok) return await stopOnMoveFailure(mvS3, planModelIdOf());
  } else if (step === "S4") {
    phase("评审方案");
    if (steps > STEP_CAP) return await capStop(composeModelId());
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    reviewRound += 1;
    if (reviewRound > REVIEW_CAP) {
      return await enterBlocked(
        `评审环已到兜底上限 ${REVIEW_CAP} 轮仍未收敛`,
        [`本轮评审前计数仍不达标（评审轮次 ${reviewRound - 1}）`, "规范本身无轮次上限，workflow 按护栏停", "回退点：issue 上最新一条【方案审核】方案评审评论（末轮意见）"],
        composeModelId(),
        currentLabel,
      );
    }
    log(`第 ${reviewRound} 轮方案评审`);
    const guardBefore = await snapshotCheckout();
    let reviewer = leadReviewer;
    if (reviewRound >= 3) {
      // 防锚定：第 3 轮起每轮换全新评审员终审
      freshReviewSeq += 1;
      reviewer = agent(`评审员-第${reviewRound}轮-${freshReviewSeq}`, { system: FRESH_REVIEWER_SYSTEM, model: composeRef() });
    }
    // v0.5：resumed = 从评审/修订状态切入（round 1 也按复审口径，P2-6）；planRef 注入评审
    // 对象（P2-8；续跑取不到时为空串，评审员仍自行扫描）。
    const resumedReview = entryStatus === "proposal-review" || entryStatus === "proposal-revising";
    const raw = await reviewer.ask<string>(reviewAsk(reviewRound, reviewRound >= 3, resumedReview, latestPlanUrl));
    extractSeq += 1;
    const REVIEW_NEEDS: FieldNeed[] = [
      { key: "p0", kind: "int" },
      { key: "p1", kind: "int" },
      { key: "decisionsChecked", kind: "bool" },
    ];
    let got = await obtainFields(reviewer, raw, REVIEW_NEEDS, `评审-verdict提取-第${reviewRound}轮`);
    if (got === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S4 评审的 verdict 无法解析", ["四层降级链走完仍拿不到 {p0, p1, decisionsChecked}"], composeModelId());
    }
    // ── v0.6（P1-1）：拍板对照的明文行 ↔ 尾块 decisionsChecked ↔ 拍板记录事实的自洽校验
    //（沿用定向重问一次的做法；评审正文在校验通过前不发布——「冲突」形态推动 P0 修订、
    //「一致」形态是 0/0 直达 S6 的必要条件，两者都不允许带病发布）。
    const decisionCount = decisionComments(pc.comments).length;
    let plainCheck = decisionCheckPlain(got.body);
    let checkedField = fieldBoolOr(got.fields, "decisionsChecked", false);
    let p0Probe = fieldIntOr(got.fields, "p0", -1);
    if (!decisionsConsistent(plainCheck, checkedField, decisionCount, p0Probe)) {
      log(`第 ${reviewRound} 轮评审拍板对照自洽未过（明文=${plainCheck === "" ? "缺行" : plainCheck}，decisionsChecked=${String(checkedField)}，拍板记录 ${decisionCount} 条）——定向重问一次`);
      const retryRaw = await reviewer.ask<string>(decisionCheckRetryAsk(plainCheck, checkedField, decisionCount));
      extractSeq += 1;
      const got2 = await obtainFields(reviewer, retryRaw, REVIEW_NEEDS, `评审-verdict提取-第${reviewRound}轮-拍板对照重问`);
      const plain2 = got2 === null ? "" : decisionCheckPlain(got2.body);
      const checked2 = got2 === null ? false : fieldBoolOr(got2.fields, "decisionsChecked", false);
      const p02 = got2 === null ? -1 : fieldIntOr(got2.fields, "p0", -1);
      if (got2 === null || !decisionsConsistent(plain2, checked2, decisionCount, p02)) {
        // 校验不过：正文先留痕发布（不带尾块——不得被后续运行当成有效评审解析），再停止并指明原因
        const salvagePosted = await postComment(`【方案审核】方案评审（第 ${reviewRound} 轮·拍板对照校验未过，结论仅供参考）`, got.body, composeModelId(), null);
        if (!salvagePosted) log("评审未过校验正文的留痕评论发布失败");
        return await stopWithNotice(
          "【情况说明】issue-to-ready 停止：S4 评审的拍板对照自洽校验未过",
          [
            `issue 上【拍板记录】首行评论 ${decisionCount} 条；明文拍板对照行：${plainCheck === "" ? "缺行" : `「拍板对照：${plainCheck}」`}；尾块 decisionsChecked=${String(checkedField)}。定向重问一次后仍未过。`,
            "自洽规则：无【拍板记录】→「拍板对照：无【拍板记录】」+ decisionsChecked=true；有拍板记录且对照一致 →「一致」+ true；有冲突 →「冲突（列条目）」+ false 且冲突必须列为 P0 意见（协作规范 §5：与拍板记录冲突属方案侧 P0）。",
            "评审正文已带「拍板对照校验未过，结论仅供参考」标题留痕在 issue 上（不含尾块）。修复后直接重跑即可（入口按标签断点切入）。",
          ],
          composeModelId(),
        );
      }
      got = got2;
    }
    if (!(await postComment(`【方案审核】方案评审（第 ${reviewRound} 轮）`, got.body, composeModelId(), got.json))) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S4 评审评论发布失败", ["gh issue comment 退出码非 0"], composeModelId());
    }
    const guardAfter = await snapshotCheckout();
    if (guardBefore !== null && guardAfter !== null && guardBefore !== guardAfter) {
      return await stopWithNotice(
        "【情况说明】issue-to-ready 停止：S4 期间检出被改动",
        ["S4 方案评审前后 git status --porcelain 不一致（checkout 只读守卫）", `差异文件：${diffLinesOf(guardAfter)}`, "程序按只读守卫不回滚，请人工核查"],
        composeModelId(),
      );
    }
    const p0 = fieldIntOr(got.fields, "p0", -1);
    const p1 = fieldIntOr(got.fields, "p1", -1);
    lastP0 = p0;
    lastP1 = p1;
    lastReviewBody = got.body;
    report({ event: "review-round", issue: issueNum, repo, round: reviewRound, p0, p1 });
    if (p0 === 0 && p1 === 0) {
      // ── v0.5（P1-3）：零 P0/P1 不是迁 gate 的充分条件——方案 §14 自标「挡施工」的待拍板
      // 条目必须已有【拍板记录】首行评论（协作规范 §15「方案已成待拍板的条目【拍板记录】后
      // 推进到 S6 / S7」）；#120 第 2 轮评审明知「唯一放行条件是 D1」仍 0/0 放行，此前只靠
      // gate 检查员越权读 §15 才拦住。pendingDecision 判定不了（null）时保守按有待拍板处理。
      // 拍板闭合用迁移时点的最新评论核对（评审期间维护者可能已拍板）。
      // ── v0.6（P1-1）：再有时序守卫——最新的【拍板记录】晚于最新【方案审核】（含本轮刚发的
      // 评审）说明拍板之后还没有人对照它核过方案，不放行回 S4。decisionsChecked=true 已由上面
      // 的自洽校验保证（0/0 时唯一能过校验的形态就是「一致/无拍板记录」+ true）。
      const freshIssue = await fetchIssue();
      if (freshIssue === null) {
        return await stopWithNotice(
          "【情况说明】issue-to-ready 停止：S4→S6 迁移前无法核对拍板闭合",
          ["读取 issue 评论失败（gh 调用失败或返回不可解析）——迁移 gate 前必须核对「方案 §14 挡施工条目是否已有【拍板记录】」与拍板时序守卫（协作规范 §15）"],
          composeModelId(),
        );
      }
      const decisionPosted = decisionComments(freshIssue.comments).length > 0;
      if (pendingDecision !== false && !decisionPosted) {
        const decisionLines: string[] = [
          pendingDecision === true
            ? "最近一轮评审 P0=0、P1=0，但最新【方案编制】评论的「待维护者决定事项」节（§14）存在自标「必须先拍板 / 挡施工 / 硬前置」的条目，issue 上没有【拍板记录】首行评论——按协作规范 §15，先拍板再进 gate；评审不替代拍板。"
            : "最近一轮评审 P0=0、P1=0，但最新【方案编制】评论缺 pendingDecision 尾块字段、且无法从其「待维护者决定事项」节程序判定是否有挡施工条目——按保守口径不放行（不得默认按「无待拍板」处理）。",
          "回退点：issue 上最新一条【方案编制】评论的「待维护者决定事项」节——维护者按节内条目逐项定案，以【拍板记录】评论为决策记录（协作规范 §4.5：【拍板记录】评论就是决策记录）。",
          // v0.6（P1-1 改法④）：解除说明统一「改回 status:proposal-review 重跑」——拍板后先让
          // 评审员对着拍板记录核一遍（原写「改回原状态」，#120 的说明写 gate，靠检查员语义兜底）。
          "解除方式（协作规范 §4.1：blocked 解除评论指明回退点）：维护者发【拍板记录】后，把标签改回 status:proposal-review 重跑——评审员先对照拍板记录逐条核方案一致性，一致才进 gate；若拍板改变方案走向（如另选了被否项），评审会以「与拍板记录冲突」P0 打回修订（协作规范 §5），无需手动改回 status:proposal。",
        ];
        if (pendingDecision !== true) {
          decisionLines.push("（若确认 §14 无挡施工条目）也可把标签改回 status:proposal 重跑：S3 重新编制会带上 pendingDecision 尾块字段，此后按字段放行。");
        }
        return await enterBlocked(
          pendingDecision === true
            ? "方案 §14 存在自标「挡施工」的待拍板条目且无【拍板记录】——评审 0/0 后按协作规范 §15 停在等拍板，不迁 gate"
            : "方案评论缺 pendingDecision 字段且无法程序判定拍板闭合——按保守口径停在等拍板，不迁 gate",
          decisionLines,
          composeModelId(),
          currentLabel,
        );
      }
      // v0.6（P1-1）时序守卫：不放行，回 S4（评审义务要求下一轮对照拍板记录核一致性）。
      if (decisionStaleAgainstReview(freshIssue.comments)) {
        log("时序守卫触发（S4 0/0 放行点）：最新【拍板记录】晚于最新【方案审核】——拍板后尚无评审对照，回 S4 重审");
        report({ event: "decision-guard", issue: issueNum, repo, round: reviewRound });
        queue.unshift("S4");
        const mvGuard = await moveToHead();
        if (!mvGuard.ok) return await stopOnMoveFailure(mvGuard, composeModelId());
      } else {
        const mvGate = await moveToHead();
        if (!mvGate.ok) return await stopOnMoveFailure(mvGate, composeModelId());
      }
    } else {
      // 纯计数终止的对面：有 P0/P1 → S5 修订后必再审
      queue.unshift("S5");
      const mvRevise = await moveToHead();
      if (!mvRevise.ok) return await stopOnMoveFailure(mvRevise, composeModelId());
    }
  } else if (step === "S5") {
    phase("按评审意见修订方案");
    if (steps > STEP_CAP) return await capStop(planModelIdOf());
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    const guardBefore = await snapshotCheckout();
    planVersion += 1;
    const reviewText =
      lastReviewBody !== ""
        ? lastReviewBody
        : `（本次运行内没有评审正文：请先用 gh issue view ${issueRef} -R ${repo} --json comments 读 issue 评论，以最新一条【方案审核】评论作为评审正文，再继续。）`;
    // ── v0.6（成本改法 2）：修订换全新 agent——不再沿用 S3 的持久上下文（「全历史上下文 ×
    // 全量重读 × 全文输出」是 S5 修订单步 1400–1950 万 token 的主因），材料由程序注入：基线
    // 方案评论链接 + 整篇评审正文 + 拍板记录链接。「记得当初取舍」外包给 issue 留痕；
    // REVISE_FRESH_AGENT=false 时回退 v0.5 行为（persistentPlanner 同人），下一轮拿数据对比。
    const planner = REVISE_FRESH_AGENT
      ? agent(`方案修订者-v${planVersion}`, { system: PLANNER_SYSTEM, model: planModelRefOf() })
      : persistentPlanner;
    const baselineRef = latestPlanUrl === ""
      ? `issue 上最新一条【方案编制】施工方案/方案修订评论（gh issue view ${issueRef} -R ${repo} --json comments 自行找）`
      : `${latestPlanUrl}${commentIdOfUrl(latestPlanUrl) === "" ? "" : `（评论 id ${commentIdOfUrl(latestPlanUrl)}）`}`;
    const decisionRefs = decisionComments(pc.comments);
    const decisionsRef = decisionRefs.length === 0 ? "issue 上暂无【拍板记录】" : decisionRefs.map((d) => d.url).join("、");
    const raw = await planner.ask<string>(reviseAsk(reviewText, baselineRef, decisionsRef));
    extractSeq += 1;
    const got = await obtainFields(planner, raw, [
      { key: "done", kind: "bool" },
      { key: "pendingDecision", kind: "bool" },
      { key: "spillover", kind: "spillist" },
    ], `修订-verdict提取-${planVersion}`);
    if (got === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S5 修订的 verdict 无法解析", ["四层降级链走完仍拿不到 {done, pendingDecision, spillover}"], planModelIdOf());
    }
    if (!fieldBoolOr(got.fields, "done", false)) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S5 方案修订未完成", ["编制者回报 done=false（未产出修订稿）"], planModelIdOf());
    }
    // v0.5（P1-3）：修订碰过 §14 时如实更新（新增挡施工条目 → true；已拍板定案移除 → false）。
    pendingDecision = fieldBoolOr(got.fields, "pendingDecision", false);
    log(`P1-3 pendingDecision（S5 尾块）：${String(pendingDecision)}`);
    extractSeq += 1;
    let payload = await obtainMarked(planner, raw, PLAN_BEGIN, PLAN_END, `修订全文提取-${planVersion}`);
    if (payload === null) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S5 修订稿标记缺失", ["<!--plan-begin--> / <!--plan-end--> 标记缺失或不配对，四层降级链走完仍提取不到"], planModelIdOf());
    }
    // v0.6（#26 缺口 2）：修订稿的 spillover 转出——先校验、后开 issue、回填占位符，再发布。
    const spill = await handleSpillover(planner, raw, got.fields, payload.text, pc.comments, planModelIdOf());
    if (spill.kind === "stop") return await stopWithNotice(spill.title, spill.lines, planModelIdOf());
    if (spill.kind === "done") {
      payload = { text: spill.text, outside: payload.outside };
      got.fields = spill.fields !== null ? spill.fields : got.fields;
      got.json = JSON.stringify(got.fields);
    }
    const roundRef = reviewRound > 0 ? `（回应第 ${reviewRound} 轮评审）` : "（回应运行前的评审意见）";
    // v0.4（P2-3）：修订稿的下一步是「回 S4 再审、不得自当已定案」，挂【方案编制】（与 S1
    // 打回修订一致）；v0.3 硬编码的【执行处置】语义（声称做事必附验证证据）盖不住「待再审」。
    // reviewAsk 对【方案编制】/【执行处置】的双匹配保留一个版本期，兼容旧评论。
    // v0.5（P2-8）：发布点用指针版捕获评论链接，供 S4 注入评审对象。
    const planUrlS5 = await postCommentCapture(`【方案编制】方案修订 v${planVersion}${roundRef}`, stripLeadingLabelLine(payload.text), planModelIdOf(), got.json);
    if (planUrlS5 === "") {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：S5 修订评论发布失败", ["gh issue comment 退出码非 0"], planModelIdOf());
    }
    latestPlanUrl = planUrlS5;
    const guardAfter = await snapshotCheckout();
    if (guardBefore !== null && guardAfter !== null && guardBefore !== guardAfter) {
      return await stopWithNotice(
        "【情况说明】issue-to-ready 停止：S5 期间检出被改动",
        ["S5 方案修订前后 git status --porcelain 不一致（checkout 只读守卫；编制者应只读）", `差异文件：${diffLinesOf(guardAfter)}`, "程序按只读守卫不回滚，请人工核查"],
        planModelIdOf(),
      );
    }
    // P1 必修必再审：修订后回 S4
    queue.unshift("S4");
    const mvBack = await moveToHead();
    if (!mvBack.ok) return await stopOnMoveFailure(mvBack, planModelIdOf());
  } else if (step === "S6") {
    phase("gate 流程检查");
    if (steps > STEP_CAP) return await capStop(MODELS.flash);
    const pc = await precheck(currentLabel);
    if (typeof pc === "string") return stopExternal(pc);
    const guardBefore = await snapshotCheckout();
    gateSeq += 1;
    const g1 = agent(`流程检查员-${gateSeq}`, { system: GATE_SYSTEM, model: MREF.flash });
    const countsRef = lastP0 < 0 || lastP1 < 0
      ? "本次运行内尚未跑评审环，请自行从 issue 评论核对评审终止情况与未闭合 P0/P1"
      : `p0=${lastP0}、p1=${lastP1}`;
    const raw = await g1.ask<string>(gateAsk(countsRef));
    extractSeq += 1;
    const accepted = await acceptGate(g1, raw, pc, issueType, `gate-verdict提取-${gateSeq}`);
    if (accepted.kind === "unvalidated") {
      // v0.5（P1-2）：未过校验的正文先发布留痕（#120 实跑里检查员两轮合计约 1.3 万字符的
      // 核实记录被丢弃，维护者只能考古），再停止并写明实际没过的哪道校验（三条并列含糊的
      // 措辞删掉，「pass 的 ✅ 引用」的「pass 的」也对不上事实——三种裁决都校验）。
      // 正文不带尾块发布：未过校验的 verdict 不得在后续运行里被当成有效裁决解析（标题与
      // 程序备注已标「仅供参考」，但解析器只认尾块——不发尾块是确定性隔离，理由见 PR）。
      const note = `程序备注：本回答未通过程序校验（${accepted.reasons.join("；")}），结论仅供参考，不构成有效裁决；重跑入口按 status:gate 断点切入，S6 会重新检查。`;
      const salvagePosted = await postComment(
        "【流程检查】gate 流程检查（S6·程序校验未过，结论仅供参考）",
        [accepted.body, "", note].join("\n"),
        MODELS.flash,
        null,
      );
      if (!salvagePosted) log("gate 未过校验正文的留痕评论发布失败");
      return await stopWithNotice(
        "【情况说明】issue-to-ready 停止：gate 结论未通过程序校验",
        [`实际未过的校验：${accepted.reasons.join("；")}`, "检查员正文已带「程序校验未过，结论仅供参考」标题留痕在 issue 上（不含尾块，避免被当成有效裁决引用）", "修复后直接重跑即可（入口按 status:gate 断点切入，已完成的环节不会重做）"],
        MODELS.flash,
      );
    }
    if (!(await postComment("【流程检查】gate 流程检查（S6）", accepted.body, MODELS.flash, accepted.json))) {
      return await stopWithNotice("【情况说明】issue-to-ready 停止：gate 评论发布失败", ["gh issue comment 退出码非 0"], MODELS.flash);
    }
    const guardAfter = await snapshotCheckout();
    if (guardBefore !== null && guardAfter !== null && guardBefore !== guardAfter) {
      return await stopWithNotice(
        "【情况说明】issue-to-ready 停止：S6 期间检出被改动",
        ["gate 前后 git status --porcelain 不一致（checkout 只读守卫）", `差异文件：${diffLinesOf(guardAfter)}`, "程序按只读守卫不回滚，请人工核查"],
        MODELS.flash,
      );
    }
    if (accepted.kind === "invalid") {
      // 不成立：只停止并上报，不关 issue、不改标签（维护者确认后处置）
      report({ event: "gate-invalid", issue: issueNum, repo });
      return {
        conclusion: `${repo}#${issueRef} 的 gate 裁决为「不成立」：已停止并上报，不关 issue（标签停在 status:gate，由维护者确认后续）。`,
        issue: issueNum,
        repo,
        stopped: true,
        reason: "gate 裁决「不成立」，交维护者确认",
        gateVerdict: accepted.json,
        verified: [...verifiedLines(), "gate 明文结论与尾块一致性校验、✅ 引用存在性校验"],
        notCovered: notCoveredLines(),
      };
    }
    let guardBouncedToReview = false;
    if (accepted.kind === "pass") {
      // v0.5（P1-3）：ready 的放行条件含拍板闭合——程序兜底，不依赖 gate 检查员自觉对照 §15
      //（ask 已补第 4 查项，但「换个只照清单办事的模型就漏到 ready」的口子要在程序上焊死）。
      const freshIssue = await fetchIssue();
      const decisionsAtGate = freshIssue === null ? [] : decisionComments(freshIssue.comments);
      const decisionPosted = decisionsAtGate.length > 0;
      if (pendingDecision !== false && !decisionPosted) {
        return await enterBlocked(
          pendingDecision === true
            ? "gate 判「可施工」，但方案 §14 存在自标「挡施工」的待拍板条目且 issue 上没有【拍板记录】——按协作规范 §15 程序不予放行，停在等拍板"
            : "gate 判「可施工」，但最新【方案编制】评论缺 pendingDecision 字段且无法程序判定拍板闭合——按保守口径程序不予放行，停在等拍板",
          [
            "明细以 issue 上最新一条【流程检查】gate 流程检查评论与最新一条【方案编制】评论的「待维护者决定事项」节为准。",
            "回退点：维护者按 §14 条目逐项定案，以【拍板记录】评论为决策记录（协作规范 §4.5）。",
            // v0.6（P1-1 改法④）：解除说明统一「改回 status:proposal-review 重跑」——拍板后
            // 先让评审员对着拍板记录核一遍，一致再走 gate。
            "解除方式：发【拍板记录】后把标签改回 status:proposal-review 重跑——评审员先对照拍板记录核方案一致性，一致再走 gate；若拍板改变方案走向，评审会以「与拍板记录冲突」P0 打回修订（协作规范 §5）。",
          ],
          MODELS.flash,
          currentLabel,
        );
      }
      // ── v0.6（P1-1）时序守卫（gate 面）：最新的【拍板记录】晚于最新【方案审核】说明拍板之后
      // 还没有人对照它核过方案（典型：从 status:gate 续跑、拍板发生在末轮评审之后）——程序按
      // 协作规范 §8「补环节」的程序化形态把 gate 打回 proposal-review，先让评审员对照拍板记录
      // 核一致性，再走 gate（终止性：下一轮评审在拍板之后做，守卫即通过）。
      if (freshIssue !== null && decisionPosted && decisionStaleAgainstReview(freshIssue.comments)) {
        const guardNotice = await postComment(
          "【情况说明】issue-to-ready：gate 程序打回评审（拍板时序守卫）",
          [
            "gate 裁决为「可施工」，但程序时序守卫不放行：issue 上最新的【拍板记录】晚于最新一条【方案审核】评论——拍板之后还没有任何评审对照它核过方案一致性（协作规范 §5：与拍板记录冲突属方案侧 P0）。",
            "处置：程序按 §8「补环节」的程序化形态把 issue 从 status:gate 打回 status:proposal-review，评审员先对照全部【拍板记录】逐条核方案一致性，一致后重新走 gate。程序不代替维护者解读拍板内容，语义一致性由评审对照承担。",
            "本条为情况说明，不请求动作；gate 评论的清单与欠账仍有效。",
          ].join("\n"),
          MODELS.flash,
          null,
        );
        if (!guardNotice) log("时序守卫情况说明发布失败");
        report({ event: "decision-guard", issue: issueNum, repo, at: "gate" });
        queue.length = 0;
        queue.push("S4", "S6");
        log("时序守卫触发（gate pass 面）：打回 status:proposal-review 重审，新队列 S4 → S6");
        guardBouncedToReview = true;
      }
    }
    if (accepted.kind === "backTo") {
      const target = accepted.target;
      if (target === "blocked") {
        // v0.5（P2-1）：缺拍板类「补环节」直达 blocked（§4.1 S11 等拍板）——不再经
        // proposal-review 空转一轮 S4+S6（#120 路径上这一轮约 690 万 token）。明文三选一
        // 措辞不变（§8 口径），blocked 只在尾块的 backTo 目标上表达。
        return await enterBlocked(
          "gate 裁决「补环节」指向 blocked（缺的是等拍板类环节）",
          [
            "明细以 issue 上最新一条【流程检查】gate 流程检查评论为准——其清单与欠账列明缺哪一项、谁欠、缺什么。",
            "回退点：该 gate 评论的「欠账」节——维护者按它补【拍板记录】或补对应环节（协作规范 §8：补环节 X，指明缺哪一项）。",
            // v0.6（P1-1 改法④）：等拍板类 blocked 的解除说明统一「改回 status:proposal-review 重跑」。
            "解除方式：处理完后把标签改回 status:proposal-review 重跑——拍板后先让评审员对照拍板记录核一遍方案一致，再进 gate（入口按标签断点切入）。",
          ],
          MODELS.flash,
          currentLabel,
        );
      }
      const prior = gateBackToCounts.get(target);
      const count = prior === undefined ? 1 : prior + 1;
      gateBackToCounts.set(target, count);
      if (count >= GATE_BACKTO_CAP) {
        return await enterBlocked(
          `gate 对同一目标 status:${target} 第 ${count} 次回退（累计 ≥ ${GATE_BACKTO_CAP} 次护栏）`,
          [`gate 裁决「补环节」指向 status:${target}`, "回退点：issue 上最新一条【流程检查】gate 流程检查评论（其清单与欠账列明缺项）"],
          MODELS.flash,
          currentLabel,
        );
      }
      queue.length = 0;
      for (const s of queueForTarget(target, isBug)) queue.push(s);
      log(`gate 打回 status:${target}（第 ${count} 次），新队列 ${queue.join(" → ")}`);
    }
    const mvExit = await moveToHead();
    if (!mvExit.ok) return await stopOnMoveFailure(mvExit, MODELS.flash);
    if (accepted.kind === "pass" && !guardBouncedToReview) {
      // 复核补丁（缺口 4）：到达 ready 是运行的终态——对本次运行 S2 涉及过的外部数据根
      // 补一次改动核查（复现员忘停服务时的后续写入由这里兜住）。发现未授权根有改动在
      // 最终结论里醒目写出文件清单（程序不回滚）；授权根的改动如实附上；核查超时/失败
      // 沿用「未能核查」口径，不算致命。
      const finAudit = await finalDataRootAudit();
      if (finAudit.lines.length > 0) {
        await postComment(
          "【执行处置】数据根改动核查（运行终态）",
          [
            `issue-to-ready 已推进到 status:ready。按运行终态口径对本次运行 S2 涉及的外部数据根补一次改动核查（时间戳文件 + find -newer）：`,
            "",
            ...finAudit.lines,
            ...(finAudit.unauthorizedChanged.length > 0
              ? [
                  "",
                  `数据安全警告：下列未授权数据根在复现窗口内出现改动（共 ${finAudit.unauthorizedChanged.length} 项）——程序不回滚，请人工核查文件清单（见上）并评估是否需要恢复：`,
                  ...finAudit.unauthorizedChanged.map((s) => `- ${s}`),
                ]
              : []),
          ].join("\n"),
          MODELS.flash,
          null,
        );
      }
      const auditConclusion =
        finAudit.lines.length === 0
          ? ""
          : ` 运行终态数据根改动核查：${finAudit.lines.length} 项结论${finAudit.unauthorizedChanged.length > 0 ? `，其中未授权数据根改动警告 ${finAudit.unauthorizedChanged.length} 项（程序不回滚，请人工核查）` : ""}，明细见 issue 上【执行处置】数据根改动核查（运行终态）评论。`;
      // v0.6（P2-3）：ready 事件带读回标签。
      report({ event: "ready", issue: issueNum, repo, via: "gate", rounds: reviewRound, labels: mvExit.labels, labelsRead: mvExit.labelsRead });
      return {
        conclusion: `${repo}#${issueRef} 已通过 gate，推进到 status:ready（入口 ${entryStatus}，评审 ${reviewRound} 轮，调度 ${steps} 步）。${auditConclusion}`,
        issue: issueNum,
        repo,
        type: issueType,
        from: entryStatus,
        to: "ready",
        rounds: reviewRound,
        steps,
        verified: [...verifiedLines(), "gate 三选一裁决经明文/尾块一致性校验与 ✅ 引用存在性校验", ...(finAudit.lines.length > 0 ? ["运行终态补做数据根改动核查（授权与未授权根逐根结论见 issue 评论）"] : [])],
        notCovered: notCoveredLines(),
      };
    }
  }
}

// 队列空却没走到任何出口（不应发生的兜底；不发 issue 写操作，直接上报主会话）
return {
  conclusion: `${repo}#${issueRef} 调度队列耗尽但未达任何出口（不应发生；当前 status:${currentLabel}）。请把本次运行的完整记录反馈给 workflow 维护者。`,
  issue: issueNum,
  repo,
  stopped: true,
  reason: "调度队列耗尽但未达出口（不变量违背）",
  attempts: attemptsSummary(),
  verified: verifiedLines(),
  notCovered: notCoveredLines(),
};
