# V2 运行与验收手册

## 启动

项目根目录执行：

```bash
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
npm run dev
```

访问 `http://localhost:5173`，后端3000；Ctrl+C停止。生产方式：

```bash
npm run build
NODE_ENV=production npm start
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

生产访问 `http://localhost:3000`。保持HTTP进程运行才能自动巡检，启动约1.5秒首次检查，之后每分钟判断周期；业务时区取设置值。`.env` 保留原服务器配置，网页AI配置优先。`.env.local`只由验收脚本读取，不会自动成为生产AI配置；不要将密钥提交Git或发到聊天。

## Demo与页面操作

使用单独演示库，不能向真实药箱加入测试药：

```bash
mkdir -p tmp/v2-demo
DB_PATH="$PWD/tmp/v2-demo/medicine.db" npm run dev
```

1. 初始化业务时区，按原入口录入正常、过期、缺有效期、同名多批次等演示记录。
2. 打开“药箱巡检”，立即巡检，核对分类、数量、任务和报告。连续执行三次，同一未解决问题只保留一条任务。
3. 打开“巡检规则”，按批次设置库存阈值；不设置不判低库存，数量和单位须与批次相符。设置临期天数、每日/每周、小时及周几，预览后确认。
4. 选择缺有效期任务，补齐包装上的真实日期；核对预览后确认，任务自动解决，V1库存历史出现信息修改记录。取消预览则不修改。
5. 对过期任务标记待清理，仅改变管理状态、数量不变；不能直接把仍存在的异常标成已解决。支持暂缓7天和待核实，处理历史可查看。
6. 输入“把已经过期的药品标记为待清理，再帮我看看哪些记录缺少有效期”，确认后核对实际修改和后续查询。启用模型辅助只对离线未识别的明确指令调用已配置模型；有同名批次先选批次。
7. 查看历史报告、展开快照、下载CSV；报告反映当时数据，不随当前药品修改而改变。
8. 通知先在原“设置→通知提醒”中配置所需渠道，再在巡检规则启用提醒、渠道与间隔。已解决不再提醒，暂缓期不提醒，待核实间隔加倍；失败不影响报告。投递记录可见。

定时器每个配置版本和业务周期执行一次；停机后启动补执行当前到点周期，不补造停机期间每一天的历史报告。重启不会重复同一周期报告/提醒。投递进程中断后已领取项按已尝试处理，避免重复发信；需从投递记录核对结果。

## MCP及HTTP

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

与HTTP使用相同绝对数据库路径。新增6工具：`inspect_medkit`、`patrol_reports`、`maintenance_tasks`、`preview_maintenance`、`commit_maintenance`、`patrol_conversation`。写工具先展示完整preview，再显式 `confirmed:true` 提交；计划10分钟过期，源数据变化应重新预览。模型生成字段必须来自用户原文，不能伪造批次ID。

HTTP前缀 `/api/patrol`，继承原登录保护：`POST /run`、`GET /settings`、`GET /reports`、`GET /reports/:id`、`GET /reports/:id/export`、`GET /tasks`、`GET /tasks/:id/events`、`GET /deliveries`、`POST /preview`、`POST /commit`、`POST /chat`、`POST /ai-chat`。具体请求以 `backend/src/routes/patrol.ts` 和 `service.ts` 类型为准。`requestKey`用于重试绑定，不能将不同内容复用同一键。

## 复现验收

```bash
npm test
npm run build
node scripts/verify-v1.mjs
```

浏览器验收需要Playwright及Chromium。当前机器安装在临时目录，没有加入应用依赖；临时目录清理后重新安装：

```bash
npm install --prefix /tmp/medkit-browser-tools playwright@1.64.1
PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache /tmp/medkit-browser-tools/node_modules/.bin/playwright install chromium
```

Linux验收机须有中文字体；当前使用 `/tmp/medkit-cjk-fonts` 的 Noto Sans SC 和 `/tmp/medkit-fontconfig.xml`，以 `FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml fc-match :lang=zh` 检查。字体来自Google Fonts官方，许可OFL，临时字体不构成应用新增依赖。其他已安装中文字体的机器可省略FONTCONFIG_FILE。

本机临时目录被清理后，可按以下方式恢复验收字体：

```bash
mkdir -p /tmp/medkit-cjk-fonts
curl -fL 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf' -o /tmp/medkit-cjk-fonts/NotoSansSC.ttf
curl -fL 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/OFL.txt' -o /tmp/medkit-cjk-fonts/OFL.txt
cat > /tmp/medkit-fontconfig.xml <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>/tmp/medkit-cjk-fonts</dir>
  <dir>/usr/share/fonts</dir>
  <cachedir>/tmp/medkit-cjk-font-cache</cachedir>
</fontconfig>
XML
FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml fc-cache -f
```

```bash
env -u NODE_TLS_REJECT_UNAUTHORIZED \
  FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml \
  PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache \
  MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs \
  MEDKIT_V2_REPORT_DIR=tmp/v2-acceptance \
  node scripts/verify-v2.mjs --real-model --notifications
```

`--real-model`读取 `.env.local` 中的 `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`，会产生少量模型费用。去掉则不调用外部模型。`--notifications`只启用本地SMTP接收端，注入一次失败，没有外部收件人。脚本使用并清理临时数据库和应用进程，生成脱敏JSON及截图。`--skip-model-cases`仅用于单项排障，不可作为30条模型验收。

## 迁移、备份与回退

新增巡检表通过幂等增量初始化，不重写旧 `quantity` 或原流水。正式使用新版本前停止HTTP和MCP写入，用SQLite在线备份接口保存匹配的数据快照；不要运行时只复制主db而忽略WAL。迁移专项验证了旧库保留、重复初始化、文件重启、新库备份恢复。

Git仅恢复代码，不恢复数据库、浏览器localStorage和配置。先备份现有数据与未提交修改；停止进程后，以独立工作目录/分支和匹配数据库副本预览旧版本：

```bash
git status --short --branch
git show --no-patch --oneline v1-verified-2026-10-15
git switch -c review/v1-verified v1-verified-2026-10-15
# 按V1锁文件检查依赖并构建；仅指向V1匹配的数据副本启动
npm run build
DB_PATH="$PWD/tmp/v1-preview/medicine.db" NODE_ENV=production npm start
# 停止后返回V2
git switch develop/proactive-patrol-v2
```

回到V1后不提供巡检工作台和调度；旧快照不会包含后续V2任务/历史或维护写入。保留V2数据库备份，不用旧快照覆盖还需要的新数据。原版恢复步骤见[统一规则](../DEVELOPMENT_RULES.md)。
