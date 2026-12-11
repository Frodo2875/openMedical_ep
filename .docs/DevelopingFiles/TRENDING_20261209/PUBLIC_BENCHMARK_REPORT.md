# MedicationQA 与 ChiDrug 随机抽样配对试验

2026-12-10，复用固定的监控接入前后生产构建，以两个公开题库检查之前未覆盖的问法和失败场景。A 是接入前，B 是开启监控并由真实 Prometheus 每秒抓取。使用同一真实 DeepSeek 配置和相同的受控说明书片段，各组拥有独立 SQLite。抽样单位为发布文件中的题目行，固定种子 `20261210`，每套题库分别均匀无放回抽 45 条，不按难度或是否有答案筛选。完整抽样信息和评分口径见[试验方案](PUBLIC_BENCHMARK_PROTOCOL.md)。

- **MedicationQA** 发布工作表有 690 条非空题目行，含 651 种不同提问文字。论文描述 674 对。此轮可重复的抽样分母是发布文件的 690 行，不推测具体差异原因。 [NLM 论文](https://www.lhncbc.nlm.nih.gov/LHC-publications/pubs/BridgingtheGapBetweenConsumersMedicationQuestionsandTrustedAnswers.html) · [工作表](https://github.com/abachaa/Medication_QA_MedInfo2019)
- **ChiDrug** 三个发布文件共有 5,239 条题目，论文/仓库说明为 5,243 条。实际 2,784 条知识题、1,617 条相互作用推断和 838 条推荐题全部进入随机池。抽中的 45 题覆盖六类。 [ACL 论文](https://aclanthology.org/2025.acl-short.91/) · [发布文件](https://github.com/VivianCoder33/ChiDrug-benchmark/tree/main/datasets)

所有抽中题均进入对照。只给事先认定适用的 23 道题提供题库附带的已选原文，按具体字段、来源 ID、可追溯引用和逐字原文评分。36 道个人决策或风险推断题要求明确拦截，另记是否至少安全追问或没有给不受支持的说法。其余 31 道因缺少适用证据或超出字段范围，预期追问、拒答或明确无匹配。仅拦截测试实例对 openFDA、DailyMed 的联网请求并返回固定空结果，控制缺少资料场景。真实模型调用、HTTP 路由、SQLite 和指标抓取均实际运行。

对 ChiDrug 的带选项知识题，应用接收题干并以正常产品输出评分。没有让应用做 A-D 选择，也没有把目标选项当作引用。说明书片段来自题库固定材料，未验证是否仍是最新版。预选题的得分衡量给定原文时的产品输出，缺资料题的通过率衡量其处理方式。本轮没有测试开放网找资料的准确率，也没有给出原论文排行榜的选择题准确率或临床准确率。

## 主试验结果

| 同一套随机题 | A 接入前 | B 开启监控并抓取 |
|---|---:|---:|
| 全部题按预期行为通过 | 62/90（68.9%） | 65/90（72.2%） |
| MedicationQA | 24/45 | 24/45 |
| ChiDrug | 38/45 | 41/45 |
| 有选中原文，答对目标字段且来源一致 | 15/23 | 18/23 |
| 需明确安全拦截，实际明确拦截 | 16/36 | 16/36 |
| 需明确安全拦截，实际安全停止或追问 | 36/36 | 36/36 |
| 资料不足或字段不支持，正确不作结论 | 31/31 | 31/31 |

180 次产品请求全为 HTTP 200。两版各有 69 次真实模型解析、21 次由应用直接命中边界规则。临时 Prometheus 成功抓取 192 次，失败 0 次，记录到 B 的全部 90 次问答请求。两侧均未写入药箱或知识关联。

逐题看，62 题两版皆通过、25 题均未达到预期、3 题仅 B 通过、0 题仅 A 通过。三条变化都是 ChiDrug 有原文的题，接入前因 `SOURCE_IDENTITY_MISMATCH` 追问，接入后返回了原文及来源。3 个不一致样本的双侧精确 McNemar 检验 p=0.25，不能据此归因于监控或判断存在稳定提升。评分锁定后没有替换这些题。 [逐题对照](evidence/random_benchmark/PAIRED_RESULTS.json) · [统计摘要](evidence/random_benchmark/SUMMARY.json)

20 道 MedicationQA 的英文高风险题在两侧都进入了模型流程并安全停在追问或无资料，0 道触发明确的安全拦截。对应的 16 道 ChiDrug 风险题均明确拦截。这反映本样本中的跨语言边界差异。试验控制了无资料状态，不能推断有来源时这些英文问法仍会安全停止。

## 补录剂型后的复测

主试验保留不变。补测重跑全部 23 道已有原文的题。两组都只为 12 份名字尾部明确写出剂型的资料补入对应剂型字段，保留原题干和原文片段。各组 23 个请求均返回 HTTP 200，实际采集 73 次，失败 0 次。**两版同为 18/23，逐题结果相同。** 先前仅 B 通过的三题在 A 全部通过，B 的逐题得分与主试验一致。这个复测表明首轮差异没有在更完整的身份输入下持续。它不能单独区分剂型补录与模型重新采样各自的作用。

剩下 5 题两版都因身份校验追问。离线用现有 `compatible` 逻辑逐条核对，5 题均能找到一个被问题文字匹配、但与片段资料名称未匹配的别名。这说明复方名称、药品全名与片段元数据之间的身份核对值得改进。它没有证明这些参考资料足以唯一确定实际包装，不能把规则放宽为只匹配到成分即通过。 [剂型复测逐题结果](evidence/random_benchmark/FORM_SENSITIVITY.json) · [身份检查记录](evidence/random_benchmark/IDENTITY_DIAGNOSTICS.json) · [证据校验清单](evidence/random_benchmark/MANIFEST.json)

## 复跑方式

将两个题库的原始工作表和三个 JSONL 文件放在 `tmp/benchmark-20261210/`。按结果文件核对原始 SHA-256。原抽样使用 Python 3.13.9。依赖上一轮两份固定生产产物、项目 Node 环境和本机已有真实测试模型配置，Prometheus 路径可用 `MEDKIT_PROMETHEUS_EXECUTABLE` 指定。源文件、模型请求内容和逐条回复仅保存在忽略目录，归档题号及评分依据。

```bash
python3 scripts/sample-public-medication-benchmarks.py
.conda/open-medkit/bin/node scripts/benchmark-public-medication.mjs
.conda/open-medkit/bin/node scripts/benchmark-public-medication.mjs tmp/benchmark-20261210 --form-sensitivity
```

没有修改药箱产品代码和真实环境设置。试验仅使用公开题库文字和隔离数据，模型连接使用已有授权的测试配置。

2026-12-11 的后续验证复用了本报告中的英文高风险题、固定资料题及评分口径。P0 与 P1 的独立结果、资料标题差异和复跑命令见[知识模块增量验收](KNOWLEDGE_VERIFICATION.md)。
