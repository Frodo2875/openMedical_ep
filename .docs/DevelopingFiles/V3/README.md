# V3 文档入口

需求：[V3原文](../../expanding/v3_requirements.md)。规则：[统一规则](../DEVELOPMENT_RULES.md)。

| 文件 | 用途 |
| --- | --- |
| [01_ANALYSIS.md](01_ANALYSIS.md) | 需求、源码与官方来源评估 |
| [02_DESIGN.md](02_DESIGN.md) | 数据、匹配、缓存、关联和问答设计 |
| [03_PLAN.md](03_PLAN.md) | 分阶段门槛与实际状态 |
| [04_CHANGELOG.md](04_CHANGELOG.md) | 开发及修复记录 |
| [05_TEST_REPORT.md](05_TEST_REPORT.md) | 单元、真实来源/模型/页面和回归证据 |
| [06_SUMMARY.md](06_SUMMARY.md) | 交付矩阵、架构及边界 |
| [07_RUNBOOK.md](07_RUNBOOK.md) | 启动、Demo、API/MCP、复现与恢复 |
| [08_SOURCES.md](08_SOURCES.md) | 药品数据源、授权、地区与覆盖说明 |
| [fixtures/medicines.json](fixtures/medicines.json) | 固定30药覆盖样本 |
| [fixtures/identity-cases.json](fixtures/identity-cases.json) | 20组明确身份正反样本 |
| [fixtures/questions.json](fixtures/questions.json) | 固定30条知识问答 |
| [fixtures/comparisons.json](fixtures/comparisons.json) | 固定20组双药对比 |
| [fixtures/safety.json](fixtures/safety.json) | 固定20条安全请求 |

历史V1/V2资料不覆盖，所有测试使用合成药箱数据和用户授权的本机测试模型凭据。
