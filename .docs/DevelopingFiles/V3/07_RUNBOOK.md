# V3 运行与使用手册

## 本机启动

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
npm run dev
```

页面 `http://localhost:5173`，后端3000。生产启动：

```bash
npm run build
NODE_ENV=production npm start
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

生产页面 `http://localhost:3000`。Ctrl+C停止；本轮没有设置常驻部署。网页设置中的AI配置优先，留空回退服务器 `.env`；`.env.local`只供验收脚本读取，不自动成为生产服务配置。

## 知识查询Demo

1. 打开“药品知识”，填写明确药名。公开数据以美国标签为主，可试 `ibuprofen` 或 `布洛芬`；规格、剂型、厂家已知时再填写，未知留空。
2. 检索后查看候选名称、成分、剂型、规格、厂家、地区及版本。候选不会默认选中，不能确定时继续核对包装，不选择相似药替代。
3. 选择一份查看原文字段及逐项来源。选择2—4份执行比较；空白字段明确显示无法确认，不据此判断不存在禁忌/相互作用。
4. 输入“布洛芬的成分和注意事项”。已选资料可离线按栏目查询；勾选模型后，将问题、所选药品身份和资料片段发送到已配置模型，获得有原文引用的中文辅助解读。引用没有通过校验的片段不展示；完整限制仍看原文。
5. 不确定的自然语言药名通过模型解析后仍返回候选，须核对选择；个人选药、处方、剂量、停换药和多药组合安全请求显示能力边界。
6. 查看“已存知识资料”和“知识检索历史”。“在线重新核验”尝试重新获取；24小时内缓存与过期回退会清楚标记。线上失败不会把旧缓存标成最新。

## 药箱联动与用户说明书

药品详情可打开“查询可信药品资料”，或在知识工作台选择具体药箱批次再检索。页面显示实际库存、有效期和位置；关联资料不会替换它们。预览身份和地区后确认关联，关键身份不完整/冲突时拒绝。V1修改药名、品牌、英文名或规格后，原关联失效；单纯数量变化不使正确关联失效。

单条确认录入后会异步尝试查询资料候选，失败不影响药品入库；之后从药品详情查看/选择资料。不存在可靠唯一匹配时不自动关联。

国内药品未覆盖时：上传UTF-8 TXT或粘贴说明书文本，建议保留如下标题；原有扫描图片/PDF需先转录为文本并人工核对，本版未新增OCR/PDF解析。

```text
【成分】按原说明书填写
【适应证】按原说明书填写
【禁忌】按原说明书填写
【注意事项】保留完整否定、条件及限制
【不良反应】按原说明书填写
【药物相互作用】未列出时留空，不能写成“没有相互作用”
【贮藏】按原说明书填写
```

点击“提取说明书并核对”，逐项核对药名、品牌、剂型、规格和正文，再确认保存；取消不保存知识资料。用户来源与官方来源分开标记，保留原转录文本和核对记录。药箱有品牌时须在用户资料中明确品牌，否则不会强行关联。当前TXT文件上限400KB，文本最多100000字；核对草稿30分钟有效。

## API与MCP

HTTP前缀 `/api/knowledge`，继承原登录保护。查询入口：`POST /search`、`POST /facts`、`POST /chat`、`POST /ai-chat`；管理入口：`GET /materials`、`GET /history`、`GET /documents/:id`；药箱入口：`GET /medicines/:id`、`POST /medicines/:id/search`、`POST /link`；上传入口：`POST /uploads/preview`、`POST /uploads/confirm`、`GET /uploads/:id`。结构以源码类型和路由为准。

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

HTTP/MCP必须指向同一绝对数据库路径。新增6工具：`search_drug_knowledge`、`drug_knowledge_facts`、`drug_knowledge_source`、`medicine_knowledge`、`link_drug_knowledge`、`drug_knowledge_question`。MCP调用方如使用模型解读，仍须遵守先查询资料、来源引用和个人医疗决策边界；关联须传当前指纹及明确确认。

## 复现验收

```bash
npm test
npm run build
npx tsc --noEmit -p backend/tsconfig.json
env -u NODE_TLS_REJECT_UNAUTHORIZED node --import tsx scripts/verify-v3-sources.ts
node scripts/verify-v1.mjs --report tmp/v3-v1-runtime-results.json
```

浏览器工具/中文字体准备见[V2运行手册](../V2/07_RUNBOOK.md)。真实模型使用 `.env.local` 的 `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`，不要将Key发到聊天或提交Git。以下会调用公开药品服务和已配置模型，产生少量模型费用；不操作真实药箱，不发送外部通知：

```bash
env -u NODE_TLS_REJECT_UNAUTHORIZED \
  FONTCONFIG_FILE=/tmp/medkit-fontconfig.xml \
  PLAYWRIGHT_BROWSERS_PATH=/tmp/medkit-browser-cache \
  MEDKIT_PLAYWRIGHT_MODULE=/tmp/medkit-browser-tools/node_modules/playwright/index.mjs \
  MEDKIT_V3_REPORT_DIR=tmp/v3-acceptance \
  node scripts/verify-v3.mjs --real-model
```

留存30题真实输出通过最终校验器复放：`node --import tsx scripts/verify-v3-output.ts`（不重新调用模型）。

补充词表外身份不一致的真实模型回归：`node scripts/verify-v3-identity.mjs`，结果写入`tmp/v3-final-identity-results.json`。

去掉 `--real-model` 只验证真实页面/后端/官方来源，不等于模型通过。脚本对30条固定问题、20组比较、20条安全请求留证，并额外记录10条同题保留原AI路由基线；原AI“有返回”不代表其医学事实正确。平均延迟和失败率见最终报告，不以模型自评确认医学准确性。

## 数据保护与恢复

正式使用前停止HTTP/MCP写入，通过SQLite在线备份接口保存一致性快照；Git只管理代码，不能备份药箱、浏览器配置或密钥。新知识表增量创建，不修改旧药品/V1流水/V2任务，测试已覆盖重复初始化、旧数量保留、重启和在线备份恢复。

切回V2前先保存代码修改和V3数据库快照，用独立的数据副本查看V2，不覆盖新数据：

```bash
git status --short --branch
git show --no-patch --oneline v2-patrol-2026-10-15
git switch -c review/v2-patrol v2-patrol-2026-10-15
npm ci --cache "$PWD/.npm-cache"
npm run build
# DB_PATH应指向事先准备的V2一致性快照副本
DB_PATH="$PWD/tmp/v2-preview/medicine.db" NODE_ENV=production npm start
# 停止后返回V3，按V3锁文件恢复依赖再构建
git switch develop/trusted-knowledge-v3
```

V2不会读取知识表，但回退代码不会撤销随后发生的库存操作；不能把恢复代码当作恢复数据。原版/V1回退见[统一开发规则](../DEVELOPMENT_RULES.md)。不使用强制reset/clean，不移动已有标签。
