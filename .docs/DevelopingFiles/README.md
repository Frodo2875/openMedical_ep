# 二次开发文档入口

先阅读 [开发规则与运行手册](DEVELOPMENT_RULES.md)，再阅读本轮对应需求。

V4后的[综合评测与系统优化报告](V1_V4_REVIEW/01_COMPREHENSIVE_REPORT.md)已独立整理，附[优化清单](V1_V4_REVIEW/02_OPTIMIZATION_BACKLOG.md)。评测固定V4恢复点，区分核心事务稳定、复合Agent覆盖、效率与生产安全，未开启V5或修改业务实现。

当前优化：[V4.1交付总结](V4_1/06_SUMMARY.md)、[真实验收](V4_1/05_TEST_REPORT.md)、[运行与恢复](V4_1/07_RUNBOOK.md)。功能回归通过，完整24小时观察与人工评审仍按报告状态，尚未开展V5。

V4交付：[V4家庭药箱交付总结](V4/06_SUMMARY.md)、[验收报告](V4/05_TEST_REPORT.md)、[运行与Demo](V4/07_RUNBOOK.md)、[迁移恢复](V4/08_MIGRATION.md)，[阶段入口](V4/README.md)，[需求原文](../expanding/v4_requirements.md)。V3恢复标签`v3-knowledge-2026-10-15`，原版/V1/V2/V3历史文档和恢复点保留。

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
