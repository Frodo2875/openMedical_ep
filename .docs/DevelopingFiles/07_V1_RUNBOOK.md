# V1 运行、Demo与恢复手册

## 启动与独立Demo

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
git status --short --branch
DB_PATH="$PWD/tmp/v1-demo/medicine.db" npm run dev
```

当前版本在 `develop/inventory-history-v1`，标签 `v1-inventory-2026-10-15`。访问 `http://localhost:5173`；首次访问保存业务时区。Demo库与真实药箱隔离，初次为空，明确库存指令无需Key。

完整演示：

1. “库存对话”输入“新建批次布洛芬，规格300mg，数量20片，有效期2028-06-01”，核对后确认。
2. 输入“布洛芬出库两片”。取消预览不变库存，再次解析确认后20片变18片。
3. 输入“查看布洛芬最近一个月的库存变化”，查看入库/出库。
4. 输入“刚才布洛芬多扣了一片，帮我改回来”，核对并确认后为19片，原流水保留。
5. “药品列表→药品详情→库存历史与调整”可以继续操作、选原流水部分更正、日期/类型筛选和导出CSV。
6. 再新建同名不同规格/有效期批次，出库时验证系统追问选择批次。
7. Ctrl+C后使用相同DB_PATH重启，验证库存和历史保留。

模型辅助：网页设置保存自己的Key/Base URL/模型，然后在库存对话勾选辅助选项。仅在本地未识别的明确药品指令下发送文本；模型不直接写库。复杂更正优先到详情选择原流水。

## 真实药箱启用前备份

停止HTTP和MCP。下面命令只读原库、生成新快照，不输出药品内容：

```bash
node <<'JS'
const fs = require('node:fs');
const Database = require('better-sqlite3');
fs.mkdirSync('tmp/backups', { recursive: true });
const dest = 'tmp/backups/pre-v1-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db';
const db = new Database('backend/data/medicine.db', { readonly: true, fileMustExist: true });
db.backup(dest).then(() => {
  db.close(); fs.chmodSync(dest, 0o600); console.log('Backup:', dest);
}).catch(error => { db.close(); console.error(error.message); process.exitCode = 1; });
JS
npm run dev
```

核实 `.env` 的DB_PATH后再启动。首次启动V1后端自动执行新增迁移，期初快照不猜测迁移前历史，旧数量文本不覆盖。不要让原版和V1同时写同一个迁移库。本轮验收未对真实药箱执行迁移或写入。

## 测试与生产构建

```bash
npm test
npm run build
node scripts/verify-v1.mjs
# 更新机器验收记录：
node scripts/verify-v1.mjs --report .docs/DevelopingFiles/v1-runtime-results.json
# 与开发服务不能同时占用3000：
NODE_ENV=production npm start
```

在另一个终端执行：

```bash
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

生产Demo也可用 `DB_PATH="$PWD/tmp/v1-demo/medicine.db" NODE_ENV=production npm start`。

运行验收脚本使用随机端口、临时库与MCP进程，结束后清理，不调用模型、不发送通知。沙箱可能禁止端口或stdio子进程，应在允许这些操作的正常终端运行，不能把权限失败跳过后声称全部通过。

## MCP与HTTP确认协议

```bash
DB_PATH="$PWD/tmp/v1-demo/medicine.db" npm run mcp
```

MCP使用stdio等待客户端，连接相同DB后：

1. `inventory_conversation(text="布洛芬出库两片")`；有歧义时传用户选择的medicineId重新提议。
2. 展示完整预览，核对批次、前后数量、原因。
3. 用户明确确认后调用 `commit_inventory_operation(proposalId="预览ID", confirmed=true)`。
4. `inventory_history(medicineId=...)` 查询真实历史。

原add/update/delete工具也先返回requiresConfirmation和preview；可用统一commit，或传回对应proposalId及confirmed再次调用原工具。模型的“已完成”不是数据库执行凭证。

HTTP示例：

```text
POST /api/inventory/preview
{ "command": { "type":"stock", "medicineId":1, "mode":"outbound", "amount":"2", "unit":"片", "reason":"使用" }, "requestKey":"caller-operation-0001" }

POST /api/inventory/commit
{ "proposalId":"上一步data.id", "confirmed":true }
```

同一requestKey只绑定同一操作，重复proposalId返回原结果，不再扣减。过期或版本改变需要重新预览。重放结果是该次操作完成时的快照，当前库存应重新查询。

历史：`GET /api/inventory/history?medicineId=1&from=2026-10-01&to=2026-10-31&type=outbound&limit=20&offset=0`。纯日期按业务时区，ISO时间按绝对时间。CSV为 `/api/inventory/export`，采用同样筛选。

原POST/PUT/DELETE/import接口需 `X-Inventory-Proposal` 头，分别绑定create/edit/delete/import命令。页面已适配；旧脚本需要先申请预览，不能移除服务端校验。字段见 `backend/src/inventory/service.ts`。

## 回退

原标签 `baseline-original-2026-10-15`、原分支 `baseline/original-2026-10-15` 均保留。切Git不还原数据库、配置和浏览器存储。

停止HTTP/MCP，保留当前V1快照，然后使用独立目录和迁移前快照运行原版；原版不了解新流水和确认规则，不要直接写V1库。详见 [开发规则](DEVELOPMENT_RULES.md) 第9节。

原备份位于 `tmp/baselines/baseline-original-2026-10-15/`，仅本机保存。JSON不含完整历史，完整恢复用SQLite备份接口。本轮未部署常驻服务或推送远端；外部服务和视觉验收限制见测试报告。
