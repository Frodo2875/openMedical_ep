# OpenMedKit 项目协作入口

在本项目开展需求分析、搜索、设计、代码修改、测试或数据库迁移之前，完整阅读并遵守：

- [开发规则与运行手册](.docs/DevelopingFiles/DEVELOPMENT_RULES.md)
- 当前任务对应的 [.docs/expanding](.docs/expanding/) 需求文档。

`.docs/expanding` 保存用户提出的业务方向，`.docs/DevelopingFiles` 保存分析、方案、开发记录和验收证据。两者是目录，Git 开发分支另行管理。

用户当前明确提出的要求优先于项目规则。规则未覆盖的常规实现选择可自行判断；影响需求范围、库存语义、数据兼容性的歧义应明确记录并在需要时确认。

基线分支为 `baseline/original-2026-10-15`，固定标签为 `baseline-original-2026-10-15`；后续工作从 `develop/inventory-history-v1` 或其任务分支开展。

用户已授权按 V1 需求分阶段完成文档、前后端、Agent/MCP 和验收。各阶段验收通过后继续下一阶段，最终形成 V1 总结。
