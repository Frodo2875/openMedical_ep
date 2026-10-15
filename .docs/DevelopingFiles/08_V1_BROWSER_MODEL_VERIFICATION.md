# V1 真实浏览器与模型复核

日期：2026-10-15（Asia/Shanghai）。本轮对应用户提出的“真实模型是否完成、浏览器前端是否满足 V1，不满足就修改”。原固定标签 `v1-inventory-2026-10-15` 保留不移动。

## 结论与证据范围

真实 Chromium 156.0.8078.4 运行生产构建页面，连接实际 Hono API 和一次性 SQLite 数据库，12 组验收全部通过；未模拟业务接口。桌面 1440×1000、手机宽度 390×844 均验证。浏览器截图已人工核对。

后端 308 项、前端 49 项（合计 357 项）通过；生产构建通过；原有 12 组 HTTP/MCP 运行验收复核通过。此前 38 条固定自然语言用例仍属于离线解析验收，不能作为真实外部模型成功率。

**真实外部模型尚未验收。** 用户已在日常浏览器配置 Key，但该配置只存在于其浏览器 localStorage，本次隔离 Chromium 上下文和终端无法读取。服务端 Key 为空，本次也没有取得本机 `.env.local` 测试配置。因此不能声称“真实模型上的全部 V1 功能已经通过”，也不能据此评估具体模型的效果、额度或网络情况。原版 AI 文字/图片录入、真实通知送达也不在本轮已通过的证据中。

## 复核发现与修复

| 需求 | 发现的缺口 | 本轮修复及验证 |
| --- | --- | --- |
| 场景4、V1-05/V1-07 | 更正确认卡只展示拟补偿结果，没有完整展示关联原操作 | 后端预览附带只读原流水快照；共用卡片显示原数量、变动量、原因、时间、来源及 ID。服务测试、组件测试、真实浏览器补偿流程通过 |
| 场景3、V1-02/V1-09 | 两个历史页面显示前后数量，没有单独显示变动量 | 详情及库存对话统一显示带正负号的实际变动量；未知数量显示未知；真实列表与 CSV 验证通过 |
| 数量兼容规则 | 旧数量无法解析时，详情调整默认猜测单位“片” | 只有明确的数值和单位才预填；其他情况留空，要求用户明确单位；增加旧文本数量回归测试 |
| 模型验收可信度 | 启用模型辅助仍可能由本地规则直接返回，不能据请求路径证明真实调用 | `/ai-chat` 响应增加 `parser: local/model`；真实模型脚本要求明确的 `model` 结果，不把本地解析计入真实模型调用 |

原流水不修改，无数据库迁移或运行依赖变更，HTTP/MCP 确认、版本和幂等规则保留。

## 浏览器验收内容

1. 对话新建批次，确认前药箱为空，确认后为20片。
2. 出库预览不写入；取消无变化；确认后20→18片。
3. 补偿预览展示原操作20→18片；确认后18→19片，原记录保留并与补偿关联。
4. 对话历史展示变动量，实际下载 CSV 并检查内容。
5. 库存不足时页面报错，库存不变。
6. 同名不同规格/有效期要求明确选择批次，仅修改所选批次。
7. 详情页入库19→23片，统一流水，类型和日期筛选准确。
8. 页面刷新后库存及历史仍正确（进程重启另由 HTTP/MCP 运行验收覆盖）。
9. 手机宽度无横向溢出，可滚动至确认按钮；取消不写入。
10. 预览后其他入口修改批次资料，旧确认失败且不扣库存。
11. 原手动添加、列表、过期状态展示与统一入库流水正常。
12. 整个操作过程无未捕获浏览器 JavaScript 错误。

机器报告：[v1-browser-results.json](v1-browser-results.json)。截图：[桌面更正](evidence/v1-correction-desktop.png)、[手机预览](evidence/v1-preview-mobile.png)。运行时复核：[v1-runtime-recheck.json](v1-runtime-recheck.json)。所有数据均为合成数据，无真实药箱读写或凭据截图。

## 重现命令

在根目录激活项目 Conda 环境后执行。Playwright 作为独立验收工具安装在 `/tmp`，不影响项目依赖锁。浏览器需使用与 Playwright 版本匹配的二进制；参考 [Playwright 官方浏览器安装说明](https://playwright.dev/docs/browsers)，访问日期2026-10-15。

```bash
npm install --prefix /tmp/medkit-browser-tools playwright@1.64.1
PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache node /tmp/medkit-browser-tools/node_modules/playwright/cli.js install chromium --only-shell
npm run build
PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs node scripts/verify-v1-browser.mjs
```

报告与截图默认写入忽略目录 `tmp/v1-browser/`；可通过 `MEDKIT_BROWSER_REPORT_DIR` 指定其他路径。受限沙箱需获准启动本地监听与浏览器。脚本结束会关闭临时服务、浏览器并删除测试数据库，不启动常驻应用。

### 后续真实模型验收

在本机已忽略的 `.env.local` 中配置 `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`，不要在聊天、命令参数或 Git 中暴露 Key。该文件供本验收脚本读取；普通应用仍按原逻辑读取 `.env` 或浏览器设置。

```bash
PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs MEDKIT_BROWSER_REPORT_DIR=tmp/v1-browser-real-model node scripts/verify-v1-browser.mjs --real-model
```

此模式先运行全部浏览器用例，再将凭据仅写入隔离浏览器的设置，勾选模型辅助，执行30条入库/出库/盘点口语指令（3类×10个数量）。验证真实外部解析、批次追问、明确数量和操作类型、预览无写入；这些模型预览均取消，成功执行与流水由前面的实际页面流程验证。该专项不能替代包含新建、历史、更正的全类型模型质量评估，也不能把未运行的脚本当通过证据。

## 版本与恢复

修改继续保存在 `develop/inventory-history-v1`，提交说明为 `fix: complete inventory previews and verify real browser workflows`。未推送远端，原版基线和 V1 固定标签保留。新增原操作预览字段是兼容性扩展，不需要数据回退；完整恢复仍按 [运行手册](07_V1_RUNBOOK.md) 操作。
