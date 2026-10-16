# V1～V4 综合评测

- [完整分析报告](01_COMPREHENSIVE_REPORT.md)：结论、任务成功/恢复、跨模块一致性、效率、知识准确性、隐私、安全、稳定性与V5判断。
- [优化清单](02_OPTIMIZATION_BACKLOG.md)：优先级、复现与后续验收标准。
- [评测计划](00_PLAN.md)、[复合任务](fixtures/compound-tasks.json)、[效率任务口径](fixtures/efficiency-tasks.json)。
- [本轮结果](evidence/review-results.json)、[知识问答诊断](evidence/knowledge-diagnostic-results.json)、[剂型语义复核](evidence/semantic-review.json)、[依赖审计](evidence/dependency-audit-summary.json)、[依赖链](evidence/dependency-paths.json)、[历史证据索引](evidence/historical-evidence-index.json)。

评测对象固定为`v4-family-2026-10-16`（52f7cbb）。本轮没有修改业务实现、升级依赖或开启V5；已复现缺口与建议见报告，不将建议称作已完成修复。所有运行使用合成药箱与本机授权模型，不访问真实药箱，不发送外部通知。
