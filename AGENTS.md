# OpenMedKit 项目协作入口

在本项目开展需求分析、搜索、设计、代码修改、测试或数据库迁移之前，完整阅读并遵守：

- [开发规则与运行手册](.docs/DevelopingFiles/DEVELOPMENT_RULES.md)
- 当前任务对应的 [.docs/expanding](.docs/expanding/) 需求文档。

`.docs/expanding` 保存用户提出的业务方向，`.docs/DevelopingFiles` 保存分析、方案、开发记录和验收证据。两者是目录，Git 开发分支另行管理。

用户当前明确提出的要求优先于项目规则。规则未覆盖的常规实现选择可自行判断；影响需求范围、库存语义、数据兼容性的歧义应明确记录并在需要时确认。

基线分支为 `baseline/original-2026-10-15`，固定标签为 `baseline-original-2026-10-15`；当前工作在 `develop/family-medkit-v4` 或其任务分支开展，V1/V2/V3分支保留。

V1 已完成分阶段开发、真实Chromium和用户配置的DeepSeek文字模型分轮验收，交付见 `.docs/DevelopingFiles/06_V1_SUMMARY.md`，运行见 `07_V1_RUNBOOK.md`；最新真实模型证据与自动审批超时等限制见 `09_V1_REAL_MODEL_ACCEPTANCE.md`。通知、图片能力和Docker仍未覆盖。后续以用户新任务的授权范围为准。

用户现已授权V2主动巡检开发，需求为 `.docs/expanding/v2_requirements.md`，分阶段文档在 `.docs/DevelopingFiles/V2/`。V2分支 `develop/proactive-patrol-v2`，V1固定恢复标签 `v1-verified-2026-10-15` 指向 `b048805`。原规则的V1边界不阻止本次明确授权的V2范围，其数据保护、确认、逐阶段验收和如实报告规则继续适用。

V2交付见 `.docs/DevelopingFiles/V2/06_SUMMARY.md`，运行见 `V2/07_RUNBOOK.md`，证据见 `V2/05_TEST_REPORT.md`。已完成真实文字模型、生产浏览器和本地SMTP传输验收；外部通知送达、图片和Docker未新增验收。自动巡检默认关闭，需用户确认配置并保持HTTP服务运行；MCP单独启动不调度。不要向用户真实药箱写测试数据。

用户已授权V3可信药品知识开发，需求 `.docs/expanding/v3_requirements.md`，阶段文档 `.docs/DevelopingFiles/V3/`。V2恢复标签 `v2-patrol-2026-10-15` 指向 `4cb107d`，不移动已有恢复点。V3新增知识资料、来源、问答、比较、用户TXT核对及确认关联，不改变库存语义。交付、运行与验收分别见V3目录下 `06_SUMMARY.md`、`07_RUNBOOK.md`、`05_TEST_REPORT.md`；按报告区分真实模型、来源覆盖与尚未验证的范围。知识关联不代表国内包装与美国标签等同，不向用户真实药箱写测试数据。

V4用户已授权家庭成员与药品归属开发，需求`.docs/expanding/v4_requirements.md`，阶段与证据`.docs/DevelopingFiles/V4/`，交付/运行/迁移分别见`06_SUMMARY.md`、`07_RUNBOOK.md`、`08_MIGRATION.md`。V3恢复标签`v3-knowledge-2026-10-15`（09dc0d9）保留；V4保存标签`v4-family-2026-10-16`。启用家庭成员必须配置登录密码；采用单家庭管理员管理全部成员模式，成员称呼不授予权限，已有成员后移除密码会关闭数据API。旧药品待分配，整批归属不改库存，部分转移通过V1双边事务，计划/提醒/服药状态不自动扣库存。真实文字模型、生产浏览器和本地SMTP证据见V4验收报告；外部送达、Docker和图片能力未新增验收。MCP本地stdio为持有数据库文件权限的管理员能力，不是远程成员账户。不要向真实药箱写测试数据。

用户已授权综合评测后的V4.1优化，文档`.docs/DevelopingFiles/V4_1/`。功能回归831项及真实模型/浏览器/本地SMTP已分轮验证；当前任务分支maintenance/v4-1-hardening，验收后本地合入develop/family-medkit-v4。V4固定恢复标签不移动。分步任务逐步确认，说明书须取得有效V3原文才完成；归档保留历史、服务端复核范围。24小时观察以实际PID/心跳/完成时间为准，未完成窗口、真人对照与专业医学审校不得冒充通过。见05_TEST_REPORT.md、06_SUMMARY.md、07_RUNBOOK.md；未授权V5或公网发布。

2026-10-17用户将本轮观察改为24分钟、原24小时暂缓；后续实现在maintenance/v41-followup-validation完成并合入V4分支，保存标签v4.1-followup-2026-10-17。后续验收与官方目录/待审包/译文机械检查见V4_1/11_FOLLOWUP_REPORT.md；852项回归、完整24分钟1440.009秒/11540次请求通过。真人行为评测、专业医学签署和受许可中文官方全文覆盖不能用链接目录、机械规则或模型自评代替。
