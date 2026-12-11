# 监控与真实对比复跑

沿用项目 Node 22 环境。本轮客户端 `@prometheus-io/client@0.16.1` 要求 Node 22、24 或26及以后，当前 Node 22.23.2 已验证；Docker 镜像未新增验收。

## 应用监控

默认关闭，不改现有 `.env`。需要时在启动进程环境中设置：

```bash
MEDKIT_METRICS_ENABLED=1 NODE_ENV=production npm start
```

已登录管理员可在同源浏览器打开 `/api/metrics`。无认证配置也不会公开指标。后台采集使用另一个独立随机值 `MEDKIT_METRICS_TOKEN`，至少32字符，写入受保护环境文件；不要把实际令牌写入命令行或仓库。采集配置用 `authorization.credentials_file` 读取同一值（文件权限0600），令牌不能替代业务API登录。

```yaml
scrape_configs:
  - job_name: medkit
    metrics_path: /api/metrics
    authorization:
      credentials_file: /自己的受保护目录/medkit-metrics-token
    static_configs:
      - targets: ['127.0.0.1:3000']
```

示例查询：

```promql
sum by (route, status) (rate(medkit_http_requests_total[5m]))
histogram_quantile(0.95, sum by (le, route) (rate(medkit_http_handler_duration_seconds_bucket[5m])))
medkit_http_handlers_active
```

计数指API处理器已生成的HTTP响应；耗时截至Response生成，不含SSE正文全部传输。模型回退、拒答、追问可能都是HTTP200，不能用200率代替模型完成率或医学正确率。当前不采集模型tokens、费用、巡检心跳、通知送达或SQL耗时。进程重启会清零；Prometheus本身需要独立运行与留存配置。本轮采集进程均为临时验证，不是常驻部署，也未启用外部告警。

## 前后同集对照

`scripts/compare-trending-tools.mjs` 使用两份独立临时库。前置文件：

- 改动前构建 `tmp/trending-20261209/baseline/index.cjs`，必须与保存的SHA256一致；不得将当前构建复制成“改动前”。
- 原142份公开资料 `tmp/text-search-real-20261208/replay/corpus.local.json`。
- 原43题及历史预期 `tmp/text-search-real-20261208/replay/results.json`。
- 固定8题、2份模型资料快照是仓库内文件。模型阶段才将这2份独立快照加入两侧库，全文检索和延迟阶段仍严格使用142份。
- `--real-model` 显式读取 `.env.local` 并消耗已配置测试模型额度；省略时明确不验证真实模型。

```bash
npm run build
env -u NODE_TLS_REJECT_UNAUTHORIZED MEDKIT_TRENDING_OUTPUT=tmp/trending-repeat \
  MEDKIT_PROMETHEUS_EXECUTABLE=/tmp/medkit-prometheus-20261209/prometheus-3.16.0.linux-amd64/prometheus \
  node scripts/compare-trending-tools.mjs --real-model
```

若本地目录清理了，需要从先前验收归档恢复同一资料与题集。可用 `MEDKIT_COMPARISON_CORPUS`、`MEDKIT_SEARCH_CASES`、`MEDKIT_BASELINE_ENTRY` 指定路径。报告保留语料及构建SHA256。没有Prometheus二进制时不会验证实际采集，仅验证HTTP指标接口；不要把跳过当通过。

## Chrome DevTools MCP

本轮只将 `chrome-devtools-mcp@1.15.0` 安装在 `/tmp/medkit-devtools-20261209`，未改用户全局MCP配置。使用包内自带的Chrome DevTools技能流程：实际页面ID、快照UID、填入、点击/键盘、等待、重新快照。隔离浏览器，关闭使用统计、更新检查及CrUX集成；网络工具只保存URL/方法/状态摘要，不导出带凭据的请求头。测试浏览器使用 `--no-sandbox`，只访问本机隔离测试页面，不作为常规个人浏览器使用。

```bash
env -u NODE_TLS_REJECT_UNAUTHORIZED FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml \
  node scripts/verify-trending-browser.mjs
```

默认复用已安装完整Chromium，路径可由 `MEDKIT_BROWSER_EXECUTABLE` 覆盖；MCP入口可由 `MEDKIT_DEVTOOLS_MCP_ENTRY` 覆盖。脚本通过真实表单登录和检索，不模拟网络响应。`evaluate_script`只用于首次配置提示、读取DOM、滚动截图和检查指标，不替代搜索接口或模型。`--schemas-only`仅检查连接，不是浏览器验收。

## 恢复

清除进程的 `MEDKIT_METRICS_ENABLED` 并重启即关闭监控；内存指标不迁移数据库。若撤销依赖和源码，回到本轮父提交对应版本后按其锁文件 `npm ci`、重新构建。固定恢复标签未移动。本轮不自动合并、推送、重启真实服务或修改真实药箱；代码保存在独立任务分支供复核。
