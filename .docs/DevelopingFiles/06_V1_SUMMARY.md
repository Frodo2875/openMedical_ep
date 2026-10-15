# OpenMedKit V1 总结：库存变动历史与操作追溯

日期：2026-10-15。分支：`develop/inventory-history-v1`。交付标签：`v1-inventory-2026-10-15`。

## 交付结果

V1-01至V1-10均已实现，覆盖P0、P1和CSV导出P2。完整链路：对话发起 → 选择批次/补充信息 → 预览 → 明确确认 → 事务提交 → 生成流水 → 查询 → 补偿更正。

| 需求 | 实现 |
| --- | --- |
| V1-01 库存流水 | 触发器兜底，公共事务覆盖页面、HTTP、MCP和导入 |
| V1-02 追溯 | 来源、原因、时间、前后数量、差值、药品名/规格/有效期快照 |
| V1-03 历史 | 批次、业务时区日期、类型、分页，保留删除批次历史 |
| V1-04 Agent | 库存对话、确定性解析、可选模型提议、MCP对话工具 |
| V1-05 确认 | 持久化10分钟预览、原操作绑定、再次校验版本，解析本身不写库存 |
| V1-06 一致性 | 整数千分单位、非负校验、IMMEDIATE事务、幂等、过时冲突、整批回滚 |
| V1-07 更正 | 部分/全部补偿及关联，累计上限校验，原记录不可覆盖 |
| V1-08 批次 | 原行即批次，同名不同规格/到期日独立，歧义由用户选择 |
| V1-09 页面 | 详情库存面板、历史、补偿入口及全局库存对话 |
| V1-10 导出 | 完整筛选结果CSV，转义和公式防护 |

## 五阶段交付

| 阶段 | 提交/交付点 | 验收 |
| --- | --- | --- |
| S1 数据与设计 | `ff02075` | 10项专项 |
| S2 后端/MCP | `f5e1885` | 后端264项及构建 |
| S3 前端 | `e9b9fa1` | 前端43项及构建 |
| S4 对话联动 | `62ec8d5` | 后端306、前端47；38条固定NL用例 |
| S5 综合验收 | `v1-inventory-2026-10-15` | 最终后端308、前端47，共355项；12组运行验收 |

原版恢复点仍为 `7e9f275` / `baseline-original-2026-10-15`；未移动原版分支或标签，未推送远端。

## 文件架构

```text
backend/src/
  inventory/
    quantity.ts           数量精度、单位、错误类型
    database.ts           迁移、上下文与不可变流水触发器
    service.ts            预览、确认、事务、历史、补偿、CSV
    conversation.ts       指令解析与模型提议边界
    *.test.ts             单元、文件迁移/持久化、MCP源码联调
  routes/inventory.ts      HTTP库存与可选模型接口
  routes/medicines.ts      原写入口确认协议
  mcp-server.ts           原写工具确认化，新增4个库存工具
frontend/src/
  components/
    InventoryPanel.tsx       详情页调整与历史
    InventoryPreviewCard.tsx 共用确认卡片
    InventoryChat.tsx        对话、批次选择、历史结果
  lib/inventory.ts           库存客户端
  lib/api.ts                 原表单令牌与重试适配
  types/inventory.ts         前端库存类型
scripts/verify-v1.mjs         生产HTTP/MCP、并发、重启与恢复验收
.docs/DevelopingFiles/        分阶段文档、用例、报告和运行手册
```

复用现有SQLite、Hono、MCP、React和TypeScript，没有增加数据库服务、其他开源项目或运行依赖。

## 兼容与边界

- 旧数量文本保留；未知数量先明确盘点，不猜盒/片换算；结构化数量最多三位小数。
- 原有录入、查询、AI、时区、登录和通知逻辑保留。HTTP写入需要服务端令牌，旧脚本需适配；原MCP写工具首次返回预览，统一确认后执行。
- 药品删除后历史保留。JSON药品导出不包含完整流水；完整历史恢复使用SQLite快照，分享历史用CSV。
- 38条固定NL用例全部符合预期，包含追问和安全拒绝；不能当作真实模型的普遍成功率。
- 首轮交付未完成真实模型、通知、Docker、浏览器视觉验收。后续真实Chromium与用户配置的DeepSeek模型已分轮完成30条口语任务、13条模型业务/安全用例、原AI单条/批量录入及25组不同浏览器检查；修复模型解析、日期、原因和字段标签问题。回归更新为362项。最终统一重跑因自动审批超时未启动，保留分轮原始证据；通知、图片识别、Docker仍未覆盖。未改真实药箱。见 [真实模型验收](09_V1_REAL_MODEL_ACCEPTANCE.md)。

启动、Demo与迁移见 [07_V1_RUNBOOK.md](07_V1_RUNBOOK.md)；证据见 [05_V1_TEST_REPORT.md](05_V1_TEST_REPORT.md) 和 [v1-runtime-results.json](v1-runtime-results.json)。
