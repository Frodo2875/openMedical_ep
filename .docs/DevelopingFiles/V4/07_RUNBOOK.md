# V4 运行与使用手册

## 本机环境与启动

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
npm run dev
```

开发页面`http://localhost:5173`，API3000。生产：

```bash
npm run build
NODE_ENV=production npm start
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

生产页面`http://localhost:3000`。Ctrl+C停止；本次不创建常驻服务。

## 启用家庭管理员

家庭私人数据需要现有密码登录。若已经配置密码，直接登录，无需再次设置。本机生成Argon2id配置的方法：

```bash
npm run hash-password -w backend
```

按终端提示输入自行选择的登录密码，将输出的`AUTH_PASSWORD_HASH`配置保存到根目录`.env`（不要发到聊天或提交Git），然后重启HTTP。保留现有`DB_PATH`和AI/通知配置，不用测试脚本的临时密码替换正式密码。完整登录说明见[原README](../../../README.md)。

界面显示“家庭管理员模式”：成功登录的管理员能管理全部成员、公共和待分配药箱。成员名称只是档案，不产生账号或权限。不提供成员各自登录/细粒度分享；如需此能力后续独立设计。已有成员后删除密码会使数据API返回503，恢复密码并登录后继续，数据不删除。

## 家庭功能Demo

1. 打开“家庭药箱”，输入称呼→预览新增→核对→确认。取消不会创建；同名先查看ID，确有两个同名成员再勾选明确允许重复。
2. 旧药品处于“待分配（原有药箱）”。选中一批或多批，选择目标成员/公共，核对原因→预览整批归属→确认。数量、位置、有效期和V1流水保持；归属变化另有审计。
3. 部分转移只选一批，填写原单位和数量、目标与原因；预览显示来源/目标、原库存/剩余数量，确认后原批出库+新目标批入库同事务。不进行盒片换算，不合并现有同名批次。
4. 归属筛选查看个人、公共、待分配或全部。CSV只导出当前范围，原药品列表也有归属筛选；原单条/批量录入在确认前可以选择归属。
5. 对话例如“检查妈妈的药箱”“把妈妈的布洛芬片整批归入公共药箱”。仅指令发往已配置模型；模型解析后仍核对真实数据，多批/同名追问。页面可先选成员和具体批次消除歧义。写操作始终须预览确认；取消后无法再提交该预览。
6. “巡检当前家庭范围”复用V2规则；整家庭汇总保留归属。任务不因重复巡检增加一份，也不会把其他成员任务误标解决。“处理维护任务”进入V2原维护预览/确认流程。
7. 药品行“查看知识”带具体批次打开V3入口；仍须核对成分/规格/来源，不将成员关系发送到公开药品API。
8. 用上方称呼改名不改变UUID；归档保留所有药品、计划和历史，停止日常成员计划提醒；需要时可恢复。

## 既定医嘱与提醒

在“既定医嘱计划”明确选择已归属成员的批次，填写已确认医嘱原文、起止日期、明确时间（HH:mm）、星期，逐项核对并勾选确认后预览保存。不得把模型猜测当医嘱；公共归属不能用来推断某成员可服用。编辑也须重新核对确认。对话有完整明确原文时可预览记录；缺失则追问或引导表单，不推测。

如需通知，先在原设置启用配置好的渠道，再在计划勾选发送提醒并选渠道。使用已保存业务时区；HTTP启动定时检查，需保持运行。发送、失败和服药记录分别展示，刷新可查看。成员归档、计划停用或药品已不归属于该成员时停止后续提醒。运行中切换时区会按新业务时区解释后续时间，调整前核对原计划。

服药状态选择计划、已到期的日期/时间、已服用/未服用/跳过，预览后确认。状态不扣库存，不等于自动确认实物消耗；确需扣减，另经V1库存预览明确确认。漏服不生成补服/加量/停药建议。

## API与MCP

HTTP前缀`/api/family`：`GET /context`显示管理员配置状态；其余接口必须已配置密码并登录。`GET /members /medicines /history /plans /export`，查询可带`ownerId`；`POST /preview /commit /cancel /inspect /ai-chat`。`/chat`用于显式结构化意图核验，不作为无需模型的完整自然语言解析器。

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

HTTP/MCP使用相同绝对数据库路径。MCP本地进程有文件管理员权限，新增9工具共34个：`family_members`、`family_medicines`、`preview_family`、`commit_family`、`cancel_family`、`inspect_family`、`family_history`、`family_plans`、`family_conversation`。`preview_family`支持成员、归属、转移、V1库存以及计划命令；工具调用仍需向用户展示完整影响并获得确认，不能自动以工具调用当确认。MCP独立启动不发送定时提醒。

## 复现验收

```bash
npm test
npm run build
npx tsc --noEmit -p backend/tsconfig.json
```

浏览器工具/中文字体路径沿用[V2手册](../V2/07_RUNBOOK.md)。真实模型凭据填本机`.env.local`的`AI_API_KEY / AI_BASE_URL / AI_MODEL`，验收脚本读取它，不打印或提交。它不自动成为生产`.env`。

```bash
env -u NODE_TLS_REJECT_UNAUTHORIZED \
  FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml \
  PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache \
  MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs \
  MEDKIT_V4_REPORT_DIR=tmp/v4-acceptance \
  node scripts/verify-v4.mjs --real-model
```

同名成员/UUID选择和页面改名归档恢复的真实模型补验：`node scripts/verify-v4-members.mjs`，默认结果在`tmp/v4-members-final/`。

脚本创建临时合成家庭（5成员、30私人+10公共）、临时管理员密码和本地SMTP，不操作真实药箱，不发外部通知。`--real-model`会调用用户配置模型并产生费用；去掉只验真实前后端及本地SMTP，不能称为模型通过。结果JSON、截图和CSV在指定临时目录。

## 数据和版本恢复

迁移/备份与恢复见[增量迁移说明](08_MIGRATION.md)。V3恢复标签`v3-knowledge-2026-10-15`，旧原版/V1/V2恢复点保持。切回V3查看前先停HTTP/MCP、保存当前代码与数据库一致性快照，并在独立数据库副本测试；代码回退不会撤销家庭归属或库存操作，不覆盖已有业务数据。
