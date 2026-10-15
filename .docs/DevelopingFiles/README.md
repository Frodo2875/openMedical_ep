# 二次开发文档入口

先阅读 [开发规则与运行手册](DEVELOPMENT_RULES.md)，再阅读本轮对应需求。

当前版本：[V3可信药品知识交付总结](V3/06_SUMMARY.md)、[验收报告](V3/05_TEST_REPORT.md)、[启动与使用](V3/07_RUNBOOK.md)、[来源与覆盖](V3/08_SOURCES.md)。[V3阶段入口](V3/README.md)，[需求原文](../expanding/v3_requirements.md)。V2交付保留在[V2目录](V2/README.md)，恢复标签 `v2-patrol-2026-10-15`；V1恢复标签 `v1-verified-2026-10-15`，证据按版本保存。

| 目录或文件 | 用途 |
| --- | --- |
| [../expanding/v1_requirements.md](../expanding/v1_requirements.md) | 用户提出的 V1 库存变动历史与操作追溯需求 |
| [DEVELOPMENT_RULES.md](DEVELOPMENT_RULES.md) | 后续统一遵守的开发流程、版本保护、测试要求、运行和恢复命令 |
| [01_V1_ANALYSIS.md](01_V1_ANALYSIS.md) | 源码差距、资料搜索、需求映射与设计选择 |
| [02_V1_DESIGN.md](02_V1_DESIGN.md) | 数据模型、迁移、接口、页面、Agent 流程和错误处理方案 |
| [03_V1_PLAN.md](03_V1_PLAN.md) | 阶段与验收状态 |
| [04_V1_CHANGELOG.md](04_V1_CHANGELOG.md) | 实际开发记录、相关提交、问题与修复 |
| [05_V1_TEST_REPORT.md](05_V1_TEST_REPORT.md) | 回归、专项、运行验收与限制 |
| [06_V1_SUMMARY.md](06_V1_SUMMARY.md) | V1总结、交付矩阵和文件架构 |
| [07_V1_RUNBOOK.md](07_V1_RUNBOOK.md) | 启动、Demo、迁移备份、接口与回退 |
| [08_V1_BROWSER_MODEL_VERIFICATION.md](08_V1_BROWSER_MODEL_VERIFICATION.md) | 真实浏览器复核、补齐的缺口及真实模型验收条件 |
| [09_V1_REAL_MODEL_ACCEPTANCE.md](09_V1_REAL_MODEL_ACCEPTANCE.md) | 配置真实Key后的模型与前后端验收、修复及逐项需求覆盖 |
| [fixtures/v1-real-model-cases.json](fixtures/v1-real-model-cases.json) | 30条不同措辞的真实模型固定用例 |
| [fixtures/v1-nl-cases.json](fixtures/v1-nl-cases.json) | 38条预声明自然语言输入与预期 |
| [v1-runtime-results.json](v1-runtime-results.json) | 12组真实HTTP/MCP运行验收结果 |

各阶段以测试报告为准。离线、模拟、真实进程与外部服务的证据分别记录，不能互相替代。
