# V4.1 运行、复验与恢复

> 2026-10-17：用户将本轮观察调整为24分钟，请使用第7节的最终目录。第5节保留旧24小时工具说明，旧轮次已按用户授权有序停止。

本机2026-10-16。固定V4恢复标签`v4-family-2026-10-16`保留；优化在`maintenance/v4-1-hardening`完成，验收后本地合入`develop/family-medkit-v4`。不自动推送远端或公开部署。

## 1. 环境与启动

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
node --version
npm --version
# 仅重建依赖时执行；先停止使用node_modules的进程
npm ci --cache "$PWD/.npm-cache"
# 开发模式
npm run dev
# 或测试和生产构建
npm test
npm run build
HOST=127.0.0.1 NODE_ENV=production npm start
# 另一个终端健康检查
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

生产页面`http://127.0.0.1:3000`，开发页面`http://localhost:5173`。后端默认回环，Vite代理默认`http://127.0.0.1:3000`。变更后端端口可同步指定，例如`PORT=3100 MEDKIT_BACKEND_URL=http://127.0.0.1:3100 npm run dev`。测试脚本会独立分配端口，不指向真实药箱。

根目录`.env`是服务端配置；浏览器设置仍优先覆盖AI配置。`.env.local`仅供本轮真实测试脚本读取，不能假设生产进程自动加载它。不要把Key放到命令参数、Git或聊天中。Conda和npm缓存、数据和配置均不纳入Git。

`HOST=0.0.0.0`等非回环监听必须配置密码，推荐`AUTH_PASSWORD_HASH`。无密码保留本机旧药箱模式，家庭功能需要管理员登录；已有成员后移除认证继续关闭数据API。公开部署还需实际TLS、明确`CORS_ORIGINS=https://自己的域名`与运行管理，本轮没有替用户公开部署。

MCP使用同一个明确DB_PATH，但stdio进程不调度HTTP提醒：

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

## 2. 确认、范围和恢复

- 家庭归属筛选→处理维护任务保留范围；需明确切换全家庭。归档任务只在显式历史范围查看，不因隐藏变解决。
- 复合指令列出所有步骤；逐步准备、分别确认。刷新后从“已保存分步任务”恢复最近30个任务。失败先刷新实际进度；已提交但响应丢失时重试原步骤，不新建重复转移。
- 相关版本变化时重新准备，核对新预览；取消停止后续并保留已完成历史，不回滚已发生的库存事实。
- 说明书未有效关联会保留未完成；打开知识资料核对来源和具体批次后再准备。有效关联会在本步骤展示V3原文和来源；不是个人医学建议。
- 单次非流式AI默认60秒、流式120秒，`AI_TIMEOUT_MS`可配置1～120秒。超时或流中断展示失败，不自动提交写入。客户端和服务端收到终止事件后释放流。

## 3. 分轮真实复验

先构建；准备好的浏览器与中文字体沿用[V4运行说明](../V4/07_RUNBOOK.md)。脚本读本机测试Key并消耗模型额度，均创建独立合成药箱。

```bash
# 每条独立运行；不要在失败后继续使用旧构建
npm test && npm run build
export FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml
export PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache
export MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs
node scripts/verify-v41-runtime.mjs
node scripts/verify-v41-dev.mjs
MEDKIT_V41_STAGE=S4 MEDKIT_V41_OUTPUT=tmp/v41-repeat node scripts/verify-v41-integration.mjs
node scripts/verify-v41-knowledge.mjs
# 原版本回归：分母与跳过项见验收报告
MEDKIT_BROWSER_REPORT_DIR=tmp/v41-v1-repeat node scripts/verify-v1-browser.mjs --real-model --model-scenarios-only
MEDKIT_V2_REPORT_DIR=tmp/v41-v2-repeat node scripts/verify-v2.mjs --real-model --skip-model-cases --notifications
MEDKIT_V3_REPORT_DIR=tmp/v41-v3-repeat node scripts/verify-v3.mjs --real-model --browser-model-only
MEDKIT_V4_REPORT_DIR=tmp/v41-v4-repeat node scripts/verify-v4.mjs --real-model
npm audit --omit=dev --json
npm audit --json
```

`--skip-model-cases`/`--browser-model-only`明确跳过旧固定集，不把跳过当通过。V2响应观测使用浏览器原生fetch的副本，不替换API或模型；有意断响应/故障上游的用例单独标识。若本机注入`NODE_TLS_REJECT_UNAUTHORIZED=0`，在测试命令前加`env -u NODE_TLS_REJECT_UNAUTHORIZED`，不关闭证书校验来绕过问题。

## 4. 备份与隔离恢复

```bash
# 一致性在线备份，目的文件必须不存在，目录/文件权限受保护
node scripts/backup-database.mjs "$PWD/backend/data/medicine.db" "$PWD/tmp/backups/medicine-20261016.db"
# 工具的混合读写、备份/独立HTTP恢复与重启演练；只用新建合成库
MEDKIT_SOAK_HOURS=0.01 MEDKIT_SOAK_INTERVAL_MS=1000 MEDKIT_SOAK_OUTPUT=tmp/v41-short-repeat node scripts/soak-v41.mjs
```

运行期间不要直接复制`.db`忽略WAL。真实恢复前停止HTTP与MCP写入、另备份当前数据、核对恢复目标，再使用SQLite备份接口恢复到明确目标。本轮仅隔离恢复，不覆盖用户数据库。建议每天备份并另存到自己控制的异地位置；定期用独立副本比对库存、流水、归属、知识关联及任务进度。Git不是数据库备份，浏览器localStorage也不随Git保存。

V4.1增加幂等初始化的`family_workflows`表。回退V4时先停止服务、保存匹配数据副本，再切固定标签并用该版本锁文件重建依赖；旧版忽略workflow表，已完成库存/归属事实仍在原流水，不会因回退代码自动撤销。旧安全依赖也会随回退恢复，勿把回退当公网部署方案。

## 5. 24小时观察

最终观察目录见[evidence/S4_OBSERVATION.json](evidence/S4_OBSERVATION.json)。它是文档签入时快照；实时文件在该JSON的`directory`下。

```bash
# 此次最终运行的真实状态，检查实际PID和心跳，不只读running字段
node scripts/status-v41-observation.mjs tmp/v41-soak-24h-accepted
cat tmp/v41-soak-24h-accepted/STATUS.md
# 需要另起一轮时使用全新目录；后台独立进程，仅合成数据，不调用模型或外部通知
MEDKIT_SOAK_OUTPUT=tmp/v41-soak-another node scripts/start-v41-observation.mjs
```

工具每轮实际混合读写、校验SQLite/库存/任务，记录RSS/p95；在线备份后用独立HTTP恢复并比对。24小时结束还要求跨业务日期的自动巡检记录。出现错误写failed，提前停止写interrupted；心跳失效/进程不存在由状态工具显示`interrupted_or_stale`。机器休眠、关机或会话环境清理都可能使观察中断，不能自动视作通过。只在实际持续时间、无错误、跨日调度及恢复证据都满足后关闭该门槛，不拼接不同版本轮次时间。

如需提前停止，只对该目录`pid.json`记录且核实是本轮soak进程的PID发送SIGTERM；最多等待一个观察周期清理，勿终止用户正式HTTP进程。`tmp`中的状态不提交Git，24小时完成后应另行复核并归档最终报告。

## 6. 常驻与部署上下文

[用户级systemd示例](../../../deploy/open-medkit.service.example)已准备，尚未安装/启用。部署时核对路径、`.env`密码/DB_PATH及权限，按用户级服务托管；`Restart=on-failure`、回环监听、UMask0077，健康检查与每天备份分开管理。HTTP停止时调度仍会停止，外部通知失败通过投递记录查看，不作自动补服。

Docker上下文已排除本机环境、缓存、SQLite及密钥，Compose默认宿主回环；容器内HOST为0.0.0.0，因此需设置认证。`docker compose config --quiet`已验证；镜像构建/运行未验证，未修改Docker权限或执行`down -v`。

构建依赖8项告警的使用约束见[逐项审查](09_DEPENDENCY_REVIEW.md)，仅可信仓库本机构建，不开放不可信CSS编译或开发服务器。

## 7. 2026-10-17补充操作

用户已将本轮稳定性观察改为24分钟，原24小时窗口暂缓；不将短测记作24小时。最终轮次状态：

```bash
node scripts/status-v41-observation.mjs tmp/v41-soak-24min-timing-final-20261017
# 重做时须用全新目录，沿用正常TLS校验
MEDKIT_SOAK_HOURS=0.4 MEDKIT_SOAK_OUTPUT=tmp/v41-soak-24min-repeat node scripts/start-v41-observation.mjs
# 新增目录/质量/真实模型/浏览器下载联调；读取本机.env.local并使用合成药箱
env -u NODE_TLS_REJECT_UNAUTHORIZED FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs node scripts/verify-v41-followup.mjs
# 仅复验浏览器时明确跳过固定8题，仍会执行浏览器真实模型问答
env -u NODE_TLS_REJECT_UNAUTHORIZED FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs MEDKIT_FOLLOWUP_OUTPUT=tmp/v41-followup-browser-repeat node scripts/verify-v41-followup.mjs --browser-only
```

若本机注入了NODE_TLS_REJECT_UNAUTHORIZED=0，单次命令使用env -u NODE_TLS_REJECT_UNAUTHORIZED前缀，不关闭证书校验。状态工具须在观察进程所在的宿主PID命名空间运行；沙箱看不到PID时不据此终止其他服务。

进入“药品知识”后展开“中文官方资料入口”，可留空或按目录中收录的药名读取本机固定入口；打开原站手动核对批准文号、厂家、剂型、规格及版本。它不是官方全文检索或医学事实接口。查不到特定公告时仍显示通用监管入口，不替换成相似药物。

取得所选资料的原文回答后点击“导出资料核对包”，下载JSON。核对包始终待审，不自动发送；用户资料仍标为user。真人任务表与专业核对表见[工作表说明](12_REVIEW_WORKSHEETS.md)，参与者、审校资格、耗时和结论必须由实际人员填写。
