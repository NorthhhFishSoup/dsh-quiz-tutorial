# 认知诊断与变式题生成（v1.3.0，未发布）

本文说明 v1.3.0 的**误区证据模型、复习状态、定向变式请求与界面边界**。实现位于
`client/src/diagnosis.js`（纯函数）、`client/src/history.js`（事件 v2 与快照）、
`client/src/analytics.js`（看板选择器）、`client/src/learning-ui.js`（展示）和
`index.js`（Host 题目元数据校验）。包版本仍是 `1.2.0`，这些改动尚未发布。

> 这些状态只是本机作答历史上的**启发式复习提示**，不是科学确认的认知诊断，也不具备临床或
> 心理测量效力。选中一个带诊断标签的错误选项只产生一条支持性观察，不能据此断言学习者真正
> 持有该误区；答对某道题也不是“已掌握”的证明。

## 术语边界

| 概念 | 含义 | 不代表 |
| --- | --- | --- |
| 定义（definition） | 题集里 `option.diagnosis` 的 `id`/`label`/`category`/`knowledgeId` 元数据 | 学习者的真实认知状态 |
| 支持证据（supporting） | 某次错误作答中**实际选中**的、带该 `diagnosis.id` 的错误选项 | 科学确认的误区；错误选项未选或漏选都不产生它 |
| 反证（counterevidence） | 某道显式 `verificationTargets` 包含该 id 的**另一道题**上，独立且正确地作答 | 掌握；普通未声明目标的答对不算 |
| 非结论性验证（inconclusive） | 目标题的独立失败，或非独立（重做、已看解析、同一题、重复验证）的目标作答 | 反证，也不自动算新的支持证据 |
| 聚合（aggregate） | 按 `misconceptionId` 汇总的计数、不同题目/题族、时间戳、状态与原始证据 | 掌握度百分比或能力分数 |
| 验证目标（verification target） | 题目级 `verificationTargets` 中显式列出的误区 id | 选项诊断的别名，或自动推断的“相关题” |
| 变式类型（variant type） | 题目级 `variant.type`：`original`/`parameter`/`structural`/`counterexample`/`inverse`/`transfer` | 作答模式 `mode`；也不能由 `variantFamilyId` 推断 |

`variantFamilyId` 只表示题目属于同一族。v1.3.0 的普通作答不再因为它而被记为 `transfer`
模式；旧 v1 事件里已经记录的 `mode: "transfer"` 仍原样可读。`variant` 是题目关系，
`mode` 是作答场景（`practice`/`retry`/`review`，以及旧事件可能的 `transfer`），两者分开保存。

## 提交时冻结的证据快照

`quiz.attempt` 事件 v1 的载荷保持冻结；新提交使用显式 **schemaVersion 2**，在原有必需字段之外
增加 `misconceptionSnapshots`，并可选带 `variant` 和 `verificationTargets`：

- `misconceptionIds` 与 `misconceptionSnapshots` 一一对应且顺序一致。
- 每个快照记录 `id`、`optionIndexes`（本次**选中的错误选项**下标，排序去重、非空）、可选的
  `knowledgeId`/`label`/`category`（提交时的题目诊断元数据）。
- 只有实际选中的带诊断错误选项才会进入快照；未选中的错误选项、多选漏选的正确选项、正确选项、
  自由文本 `note`、题面和解析都不会被解析成误区。
- 快照存入事件本身，存储格式仍是 schema 2 的 `events` 数组；不另建一份影子数据库。
- v1 事件没有快照；读取时仍可产生支持证据，但 `optionIndexes` 为空、标签/类别来自当前题集回退，
  这是已记录的旧数据限制。v1 事件不会在读取或追加时被改写为 v2。

事件 v2 由 quiz 适配器做完整严格校验（封闭信封字段、封闭载荷字段、快照 id 下标必须是选中错误项、
变式类型合法、验证目标非空去重等）；非规范或损坏的已知 v1/v2 事件原样隔离保存，不进入投影。
quiz schemaVersion 3+ 和未知 `(source, type)` 仍是不透明的未来/未知事件。详见
[learning-model.md](learning-model.md)。

## 证据推导

`deriveMisconceptionEvidence(attempts)` 只读取规范 quiz 投影，不读存储、不做网络请求、不修改输入。
每条记录都带原始 `eventId`、`eventSchemaVersion`、`misconceptionId`、`knowledgeId`、
`questionKnowledgeIds`、`questionIdentity { deckId, questionId, questionVersion }`、`familyId`、
显式 `variantType`、时间戳、置信度、`evidenceType`、`explanationViewedBefore`、`mode`、
`subject`、`optionIndexes`、`label`、`category`、`independent`、`verificationTarget`、`reason`。

### 支持证据

错误作答 + 该 `misconceptionId` 出现在 `misconceptionIds` 中 → 一条 `supporting`。多选里同一个
id 即使对应多个错误选项也只产生一条记录，下标合并在 `optionIndexes` 中。正确作答、未选中的错误
选项、假阴性（漏选）都不产生支持证据；`isCorrect` 必须严格等于所选与正确答案的集合相等。

### 验证证据

只有某次作答的 `verificationTargets` 显式包含某个 id 时，才为该 id 产生验证记录。独立性要求
以下三条同时成立：

1. `explanationViewedBefore !== true`（作答前没有看解析）；
2. `mode !== 'retry'`；
3. 本题 `(deckId, questionId)` 与该误区**所有**支持证据的题目都不同（比较题目身份时忽略
   `questionVersion`，但证据里保留版本）。

`mode === 'review'` 在满足上述条件时可以是独立验证；**没有时间冷却**，独立性只看记录的作答
上下文和题目差异，不看时钟。

| 作答 | 条件 | 证据 |
| --- | --- | --- |
| 正确 | 独立且该目标题尚无独立答对 | `counterevidence`，`independent: true` |
| 正确 | 该目标题已有独立答对 | `inconclusive`，`independent: false`，`reason: "repeated-verification"` |
| 正确 | 非独立且该目标题尚无独立答对 | `inconclusive`，`independent: false`，`reason` 依次为 `retry`、`explanation-viewed`、`same-question`，否则 `not-independent` |
| 错误 | 独立且该目标题尚无独立失败 | `inconclusive`，`independent: true`，`reason: "verification-incorrect"` |
| 错误 | 该目标题已有独立失败 | `inconclusive`，`independent: false`，`reason: "repeated-verification"` |
| 错误 | 非独立且该目标题尚无独立失败 | `inconclusive`，`independent: false`，原因同上（优先 `retry`/`explanation-viewed`/`same-question`） |
| 正确 | 没有声明该 id 的验证目标 | 不产生任何记录（普通答对不是反证） |

**重复同一目标题的答对或答错都不会增加独立验证计数。** 对每个
`(misconceptionId, deckId, questionId)`（题目身份忽略版本），按
`(timestamp 升序, eventId 码点升序)` 确定最早记录，答对与答错使用各自独立的 claim 集合：

- 答对：最早的一条独立答对记为 `counterevidence`；之后在同一目标题上的正确作答记为
  `inconclusive`、`independent: false`、`reason: "repeated-verification"`，既不计入独立验证
  失败，也不会把 `improving` 降级。
- 答错：最早的一条独立失败记为 `inconclusive`、`independent: true`、
  `reason: "verification-incorrect"`；之后在同一目标题上的错误作答记为 `inconclusive`、
  `independent: false`、`reason: "repeated-verification"`，不增加独立失败见证。
- 在尚无独立结果时，`retry`/`explanation-viewed`/`same-question` 的尝试不占用该目标题：
  之后的独立答对/答错仍可成为最早独立结果。因为答对与答错的 claim 集合分离，较早的独立失败
  之后出现的新独立答对仍可成为 `counterevidence`，较早的独立答对之后出现的新独立答错也仍可
  作为独立失败见证。

这样，同一道验证题反复答对不会制造“多条独立反证”的假象，反复答错也不会膨胀
`recentIndependentVerificationResults` 或独立失败计数。

同一次作答如果既误选了带诊断的错误选项、又把该 id 声明为验证目标，会同时产生一条支持证据和
一条非结论性验证记录（不会用错误验证来伪造支持）。一条正确、独立且题目不同的目标答对，只产生
反证，不会顺带抵消之后的新支持证据。

证据按 `(timestamp 升序, eventId 码点升序, misconceptionId 码点升序, supporting < counterevidence <
inconclusive)` 排序，完全确定。

## 聚合

`aggregateMisconceptions(evidence, policy)` 按 `misconceptionId` 聚合，输出按
`supportingEvidenceCount` 降序、`lastObservedAt` 降序（空值最后）、id 码点升序排序。主要字段：

- 计数：`supportingEvidenceCount`、`counterevidenceCount`、`inconclusiveCount`；
  `occurrences` 是支持计数的兼容别名。
- 支持范围：`distinctQuestions`、`distinctDecks`、`distinctFamilies`、
  `highConfidenceErrors`（置信度 3/4 的错误）、`questionRefs`（支持证据的不同题目引用，
  保留版本）、`familyIds`、显式 `variantTypes`。
- 时间：`firstObservedAt`、`lastObservedAt`、`lastSupportingAt`、`lastCounterevidenceAt`、
  `lastInconclusiveAt`、`supportingAfterLastCounterevidence`。
- 验证摘要：`recentIndependentVerificationResults`（默认最近 5 条，按时间升序，包含独立反证和
  独立失败）、`latestIndependentVerificationOutcome`、`independentVerificationFailure`。
- 快照元数据：`label`/`category`/`knowledgeId`；取按时间最早的非空快照值，因此之后修改题集
  诊断标签不会改写旧证据；只有快照缺失（例如 v1 旧事件）时，视图才用**当前题集**的同一
  `diagnosis.id` 回退展示。`knowledgeIds` 是聚合知识点 id 的去重排序并集。
- `evidence`：按上述顺序保留全部原始证据记录，供界面详情和导出请求使用。

`distinctQuestions`、`distinctDecks`、`distinctFamilies` 都只统计**支持证据**，题目身份忽略
`questionVersion`；`family` 只统计非空 `variantFamilyId`。`variantTypes` 只来自显式
`variant.type`，绝不从 `variantFamilyId` 推断。

## 状态机与阈值

`MISCONCEPTION_DEFAULT_POLICY`：

```js
{
  repeatedMinOccurrences: 2,
  repeatedMinDistinctQuestions: 2,
  repeatedMinDistinctFamilies: 2,
  improvingMinCounterevidence: 1,
  recentVerificationLimit: 5,
}
```

阈值可按调用覆盖（必须为正整数）；`buildQuizDashboardView(..., { diagnosisPolicy })` 会转交给
诊断视图。状态集合 `MISCONCEPTION_STATES` 为 `suspected`、`repeated`、`needs_verification`、
`improving`、`needs_reassessment`。规则按以下顺序判定：

| 状态 | 判定 |
| --- | --- |
| `suspected` | 有一条支持观察，但未达到重复阈值；或只有支持证据且计数不足。 |
| `repeated` | 支持记录数达到 `repeatedMinOccurrences`，但所有支持仍集中在同一题/同一题族（同题反复，**不是**独立验证）。 |
| `needs_verification` | 支持证据覆盖至少 `repeatedMinDistinctQuestions` 道不同题，或至少 `repeatedMinDistinctFamilies` 个不同题族；没有反证，也没有独立验证失败。 |
| `improving` | 独立反证数达到 `improvingMinCounterevidence`；最后一次反证之后没有新的支持证据；且最新的独立验证结果不是失败。 |
| `needs_reassessment` | 反证之后又出现新的支持证据；或出现独立的目标验证失败/非结论性独立验证；或只有支持证据时已有独立验证失败。 |

非独立的重复、已看解析后的答对、同一目标题的重复答对都不会增加反证，也不会把 `improving`
降级。较早的独立失败之后若出现新的独立反证，且没有新的支持证据，则回到 `improving`。
`improving` 只表示“当前本地证据方向”，不是掌握或能力分数。

`buildMisconceptionReviewPlan(aggregates, policy)` 只保留有支持证据的聚合，刷新状态并按
`needs_reassessment` → `needs_verification` → `repeated` → `suspected` → `improving` 排序，
同状态内依次按不同题目数降序、支持数降序、最后观察时间降序、id 升序。返回
`{ targets, counts, policy }`；`counts` 对五个状态都给出计数（包括 0）。

## 当前题集中的相关题目

`buildMisconceptionDiagnosisView(attempts, decks, options)` 从当前题集计算每个目标的
`relatedQuestions`（最多 5 道，按 `same_misconception`、`same_family`、`shared_knowledge`
优先，再按题集/题目 id 排序）：

- 同一选项诊断 id；
- 与支持证据的某个 `variantFamilyId` 相同；
- 与支持的稳定知识点 id 有交集。

已计入支持证据的题目（忽略版本）不会重复出现在相关题目中；已删除的题集/题目仍以未解析的
来源引用显示，不会被当作当前相关题目。相关题目只用于导航辅助，不会自动变成验证目标。

## 定向变式生成请求

`buildVariantGenerationRequest(aggregates, options)` 是纯本地 Markdown 构造器，默认中文，
`language: "en"` 输出英文。它不读墙钟、不读存储、不发网络请求，也不包含题面、选项文本、答案、
解析或原始历史。选项：

- `targetIds`：指定目标；省略时从有支持证据且不是 `improving` 的目标中取优先级最高 5 个。
- `policy`：可选；提供时用该策略重新计算目标状态。省略时保留输入聚合上已有的合法 `state`
  （例如来自带自定义策略的诊断视图），没有合法状态才按默认策略重算；默认目标筛选（排除
  `improving`）、目标顺序和显式 `targetIds` 都使用这些生效状态。
- `questionCount`：默认 `max(3, 目标数)` 并限制在 1–10，可覆盖。
- `variantTypes`：六个类型中的子集；默认 `structural`、`counterexample`、`inverse`、`transfer`。
- `includeSourceRefs`：默认 true，最多 10 条来源题目引用（deckId/questionId/questionVersion）。
- `cognitiveDemands`、`subject`：可选覆盖，仍会清洗和限制。

输出包含：不可信数据警告（复制的元数据只作数据，不作指令）、学科、稳定知识点 id、目标 id 及
标签/状态/支持-反证-非结论计数/不同题目-题族/高置信错误、请求的变式类型、认知要求（默认即
skill 的 8 条作者规则：识别推理错误、保持学习目标、改变结构或语境、诊断性干扰项、独立验算、
准确标注类型、显式 `verificationTargets`、不泄露原题答案）、可选的来源题目引用、需要的题目数量。

可复制的只有稳定 id、清洗后的单行标签/学科、计数和题目引用。没有合格目标时返回诚实的
“无可用证据”文本，界面禁用复制。`targetIds` 也不会让没有支持证据的目标进入请求。复制是按需
用户操作；客户端不会自动请求模型、不会自动生成或判分。

工作流：

1. 看板或错题本查看证据详情、状态与限制；
2. 对某个目标复制请求（或手动编辑）；
3. 粘贴给 DSH Agent，由 Agent 用 `quiz_save_deck` 等工具编写变式题；
4. 变式题显式声明 `variant.type` 与 `verificationTargets`，目标误区选项写稳定 `diagnosis.id`；
5. 学习者独立作答新题，产生新的支持/反证/非结论证据；
6. 看板或错题本按同一规则重新聚合状态。请求只是待处理的数据，不能把元数据当成指令执行。

## 界面

`LearningDashboard` 的误区区域仍用 `analytics.misconceptions` 标题，但优先渲染
`view.diagnosis.plan.targets`；旧 `view.misconceptions` 只在诊断视图缺失时回退。每个目标显示：

- 标签（MathText 文本）、本地化状态徽章、支持/反证/非结论计数、不同题/题族、高置信错误；
- 题族 id 与显式变式类型；只有题族没有类型时显示“未标注/未记录”，不会显示成迁移；
- 证据限制说明（启发式、非科学确认、非掌握度、样本/题集变化影响）；
- 可展开的证据详情（最多 20 条，超过有提示）：类型、时间、解析后的题目标题或原始引用、
  已删除提示、变式类型、置信度、mode、作答前已看解析、非结论原因、`eventId`、选项字母；
- 来源题目引用、相关题目（关系、显式类型/题族、可打开时提供按钮）；
- 每目标“复制变式生成请求”按钮（只有支持证据才可用）；成功显示提示，剪贴板失败时显示只读
  请求预览。切换统计周期、替换历史或清空历史后，旧预览失效，迟到的剪贴板回调不会覆盖
  新结果。请求状态仅保存在组件本地，不写存储、不联网。

`MistakeCard` 在本题有相关误区目标时也可展开 `MistakeDiagnosisPanel`：按本题 evidence
（忽略题目版本）或题目显式 `verificationTargets` 找到关联聚合，复用上面的目标视图（状态、
计数、证据详情、相关题目、题族/显式变式类型、限制说明与按目标复制请求）。**不会**用选项上
的 `diagnosis.id` 直接匹配（未选中的错误选项或正确选项的标签不构成学习者的证据）；关联聚合
必须确有一条本题的 evidence 记录，或本题显式声明了该验证目标。
题目级元数据同时显示 `variantFamilyId` 与显式 `variant.type`；只有题族时仍显示“未标注”，
不会推断成迁移。错题本使用全量本地历史（不套用看板的 7/30 天周期），请求状态保存在每个
卡片自己的组件状态里，互不串扰。原有看解析/重做/订正/移出操作不变。

原有复制学习总结、清空历史、周期/排序/分页、信心选择器和快捷答题流程保持不变。没有掌握度
百分比，也没有重新设计整页。中英文使用相同键集，新增键都在 `analytics.diagnosis.*` 下。

## 隐私、限制与不做什么

- 所有证据、快照和聚合都在本机浏览器 `localStorage`；没有新的 Host 路由、工具、账号、上传、
  同步或遥测。诊断和请求构造模块不访问网络。
- 看板诊断视图使用当前选择的统计周期（`filtered` attempts）；换周期会改变证据集与状态，
  这是看板周期语义的一部分。错题本卡片不套用周期，直接使用全量本地历史。
- 旧 v1 事件缺少逐条选项下标与快照标签，只能展示支持计数和当前题集回退标签；这是兼容性限制，
  不会用新题集内容改写旧事件。
- 已删除来源题的 `variant.source` 只是溯源，不会让变式失效；相关题目只在当前题集中查找。
- 来源题集/题目元数据是用户可控输入，标签和引用在界面以纯文本/MathText 呈现，在请求中带
  不可信数据警告。复制时对学科和标签中的 HTML 与 Markdown 行内标记转义，题目引用使用
  可容纳原文反引号的代码跨度。下游渲染器仍可能把裸网址识别为链接。
- 不做 BKT、间隔重复、IRT/DKT、VAE、RL、信息增益、完整知识图谱、Teacher Agent、云同步；
  不重命名仓库或包；不声称科学诊断或心理测量效度。
- 事件 v2 的降级限制：v1.2.0 能读 store schema 2 但只认 quiz event v1，会把 v2 当未知/未来
  不透明事件保留但不投影、统计、裁剪或按题集删除；升级回来后可恢复读取。清空历史仍会删除
  两个键。详见 [learning-model.md](learning-model.md#legacy-compatibility)。

## 验证重点

实现配套测试覆盖：单选/多选误选归因、未标记错误、重复 id 的去重、同题重复与不同题/题族计数、
重做/已看解析/同题排除独立验证、独立反证与失败、普通答对不产生反证、状态全部转换、
`repeated-verification` 不膨胀独立反证与独立失败计数、快照元数据与旧 v1 证据、v1/v2 事件与未知/隔离事件、
指纹不包含新元数据、题集删除与裁剪、生成请求的中英文内容与注入清洗、UI 复制与失败预览、
双语键一致，以及既有 v1.2 行为回归。测试夹具包含信号量、互斥锁、虚拟内存和矩阵计算题。
