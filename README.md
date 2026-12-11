# 智能家庭药箱 Agent · OpenMedical EP

基于 [OpenMedKit](https://github.com/MonoYan/open-medkit) 的家庭药箱 Agent 扩展项目。通过自然语言和网页工作台，管理药品库存、家庭成员归属、巡检任务及有来源的药品资料。

本仓库在原项目的药品录入、基础查询、AI 对话和 MCP 能力上，完成 V1—V4.1 增量开发。重点是把用户指令转换为可核对、可确认、可追溯的业务操作。

> 当前交付基于本地环境验收。系统用于药箱管理和资料查询，不提供诊断、处方、个体剂量或药物组合安全性决策。

## 主要功能

| 模块 | 已实现能力 |
| --- | --- |
| 对话式管理 | DeepSeek 意图解析、结构化参数提取、药品及成员歧义追问、写入预览与确认 |
| 分步任务 | 复合指令按明确分句规则拆分、逐步准备及确认、状态持久化、取消与失败恢复 |
| 库存与追溯 | 入库、出库、盘点、独立批次、不可变流水、历史筛选、CSV 导出及关联补偿更正 |
| 主动巡检 | 过期、临期、低库存、信息缺失及疑似重复检测；定时检查、报告、任务去重及修改后复核 |
| 家庭药箱 | 成员新增、改名及归档；个人、公共与待分配归属；批量分配及部分数量转移 |
| 既定计划 | 记录用户已确认的医嘱安排、定时提醒及服药状态；计划和服药状态不自动扣库存 |
| 药品资料 | openFDA 主来源、DailyMed 备用来源；身份核对、版本缓存、原文及来源展示、2—4份资料对比 |
| 说明书正文检索 | 在已保存资料的七类字段中跨文档搜索，展示来源、版本、命中字段和高亮原文 |
| 补充资料 | UTF-8 TXT 上传或粘贴、逐字段核对、用户来源标记、资料关联及待审核对包导出 |
| MCP 工具 | 35 个工具，覆盖药品管理、库存、巡检、家庭归属和药品知识，支持跨说明书正文检索 |

### 对话示例

- “查看布洛芬最近30天的库存变化。”
- “布洛芬出库2片，原因是丢弃。”
- “帮我添加一个家庭成员，名称为妈妈。”
- “检查一下妈妈的药箱，看看哪些药快过期了。”
- “这份已选资料中有哪些储存要求？”

实际执行取决于已保存的成员、药品及批次信息。多个候选或必要信息缺失时需要补充；涉及写入时须核对预览并明确确认。

## 技术栈与架构

| 层次 | 技术及用途 |
| --- | --- |
| 前端 | React 18、TypeScript、Vite、Tailwind CSS，构建药箱与管理工作台 |
| 后端 | Node.js、Hono，提供 HTTP API、认证及业务服务 |
| 存储 | SQLite、better-sqlite3，保存库存、流水、任务、资料与工作流 |
| 大模型 | 通过兼容 Chat Completions 的 HTTP 接口调用 DeepSeek 等模型 |
| 工具协议 | MCP TypeScript SDK、Zod，提供本地 stdio 工具接口 |
| 验证 | Vitest、Testing Library，以及真实服务、Chromium 和本地 SMTP 联调脚本 |

Agent 使用项目内的轻量顺序编排，没有引入 LangChain、LangGraph 或向量数据库。药品资料问答采用外部 API 检索及字段核验，不是向量检索流程。

```mermaid
flowchart TD
    UI[React 网页工作台] --> API[Hono HTTP API]
    API --> Parse[本地规则 / 模型意图解析]
    Parse --> Check[原文、实体、范围与业务规则核验]
    Check -->|缺失或歧义| Ask[补充信息 / 选择批次]
    Ask --> UI
    Check --> Services[统一业务服务]
    MCP[MCP 客户端 · stdio] --> Services
    Services --> Inventory[库存与流水]
    Services --> Family[成员与归属]
    Services --> Patrol[巡检与维护]
    Services --> Knowledge[药品资料]
    Sources[openFDA / DailyMed / 用户 TXT] --> Knowledge
    Inventory --> Preview[写操作预览与确认]
    Family --> Preview
    Preview --> Commit[幂等与版本复核 · 事务提交]
    Commit --> DB[(SQLite)]
    Services <--> DB
    Scheduler[HTTP 服务内定时调度] --> Patrol
    Commit --> Recheck[相关异常重新核验]
    Recheck --> Patrol
```

### 可靠执行机制

- 模型结果作为待校验提议，不允许模型直接指定数据库 ID 或执行 SQL。
- 写操作先保存预览，确认后重新检查相关版本、库存和操作条件。
- 库存变更与流水在同一 SQLite 事务内完成；重复提交同一已执行方案返回已有结果。
- 更正新增关联补偿流水，保留原记录；同药不同规格或有效期不自动合并。
- 分步任务保留每一步的实际状态。已完成步骤不会因后续取消而自动回滚。
- HTTP 和 MCP 直接复用业务服务及相同数据库，无需 MCP 中转调用 HTTP API。

## 页面预览

以下为历史验收中使用合成数据的实际页面截图。

![家庭药箱工作台](.docs/DevelopingFiles/V4/screenshots/family-desktop.png)

![分步任务与资料原文](.docs/DevelopingFiles/V4_1/evidence/S4_WORKFLOW_KNOWLEDGE.png)

## 本地启动

### 1. 环境准备

历史验收环境为 Node.js 22.23.2、npm 10.9.8。`better-sqlite3` 为原生模块，未命中预编译包时需要 Python 和 C/C++ 编译工具。也可参考 [Conda 环境配置](environment.yml)及[本机环境说明](LOCAL_SETUP.md)。

```bash
git clone https://github.com/Frodo2875/openMedical_ep.git
cd openMedical_ep
npm ci
cp .env.example .env
```

### 2. 配置认证、模型与数据库

编辑根目录 `.env`，根据实际环境填写：

```dotenv
HOST=127.0.0.1
PORT=3000
AUTH_PASSWORD_HASH=
AUTH_PASSWORD=
AI_API_KEY=
AI_BASE_URL=https://api.deepseek.com
AI_MODEL=deepseek-chat
```

生成管理员密码哈希：

```bash
npm run hash-password -w backend
```

将输出哈希填入 `.env` 的 `AUTH_PASSWORD_HASH`。启用家庭成员功能必须配置管理员认证。当前是单家庭管理员模式，管理员管理全部成员；成员称呼不是登录账号，也不会授予权限。

在 `.env` 中另设 `DB_PATH` 为本机数据库的**绝对路径**，例如项目目录下的 `backend/data/medicine.db`。应用会创建所需目录与表。HTTP 与 MCP 必须使用同一路径；不要直接复制其他机器的绝对路径。

网页 AI 配置优先，留空时回退服务端配置。手动管理和确定性巡检不要求模型密钥；模型解析、辅助解读需要有效配置。`.env.local` 用于部分验收脚本，不应假定生产服务会自动加载它。

### 3. 开发模式

```bash
npm run dev
```

- 前端：`http://localhost:5173`
- 后端：`http://127.0.0.1:3000`
- 首次打开页面后确认业务时区；日期判断使用保存的业务时区。

SSH 远程开发可在本机转发端口：

```bash
ssh -L 5173:localhost:5173 -L 3000:127.0.0.1:3000 用户名@服务器地址
```

### 4. 生产模式

```bash
npm run build
NODE_ENV=production npm start
```

访问 `http://127.0.0.1:3000`，同一进程提供前端和 API。上面的环境变量写法适用于 Bash；PowerShell 可使用 `$env:NODE_ENV='production'; npm start`。

```bash
curl --fail http://127.0.0.1:3000/api/health
```

源码启动不等于常驻部署。自动巡检默认关闭，配置启用后需要 HTTP 进程持续运行；仅启动 MCP 不会运行提醒调度。服务托管示例及备份方法见[运行手册](.docs/DevelopingFiles/V4_1/07_RUNBOOK.md)。

## MCP 接入

在项目根目录启动，使用与 HTTP 相同的绝对数据库路径：

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

MCP 是 stdio 协议服务，需要由支持 MCP 的客户端启动，不是一个 HTTP 网页地址。MCP 不自动加载根目录 `.env`；数据库路径等环境变量应由客户端显式传入。

代表工具：

| 领域 | 工具示例 |
| --- | --- |
| 库存 | `inventory_history`、`preview_inventory_operation`、`commit_inventory_operation` |
| 巡检 | `inspect_medkit`、`maintenance_tasks`、`preview_maintenance`、`commit_maintenance` |
| 知识 | `search_drug_knowledge`、`search_drug_label_text`、`drug_knowledge_facts`、`link_drug_knowledge` |
| 家庭 | `family_members`、`preview_family`、`commit_family`、`inspect_family` |

首次仅通过 MCP 使用时，先调用 `get_settings`，再按实际情况调用 `set_timezone`。完整工具定义见 [mcp-server.ts](backend/src/mcp-server.ts)；客户端配置示例见 [MCP 指南](MCP.md)，新增写入能力以当前源码的预览/确认协议为准。

MCP 本地进程属于持有数据库文件权限的管理员能力，不是远程成员账户。

## 测试与验收

```bash
npm test
npm run build
```

### 2026-12 知识模块增量验收

| 改进 | 固定样本结果 |
| --- | --- |
| 跨文档正文检索 | 142 条资料记录，按来源、来源 ID 和版本去重后为 133 条。43/43 条关键词查询与独立字面扫描一致，覆盖资料 ID 和命中字段。 |
| 双语高风险拦截 | 原 20 道英文高风险题在有无已选资料和本地／AI 入口的四种组合下，80/80 返回明确 `boundary`。新增 276 项双语矩阵全部通过。 |
| 复方、别名和身份限定核对 | 5 道原先持续追问的题中，4 道恢复有来源回答，1 道明确指出缺少型号「Ⅱ」的证据。真实模型在 23 道固定资料题上的严格通过数由 18 升至 21。 |
| 全量回归与构建 | 后端 1,128 项、前端 72 项，共 1,200 项通过。前端、HTTP 后端和 MCP 构建均通过。 |

正文检索使用 FTS5 或扫描回退，坚持回读原文字段验证命中。高风险问答在读取资料和检查模型密钥前拦截。规格、厂家、剂型、盐型及型号的冲突或缺失会返回具体原因，药箱关联仍需显式确认。 [评测口径、逐题结果与本地复跑](.docs/DevelopingFiles/TRENDING_20261209/KNOWLEDGE_VERIFICATION.md)

### 2026-10 历史验收

以下是 **2026-10-17 保存的历史验收结果**，不是每次克隆后自动成立，也不表示本次上传重新执行了外部联调：

| 验证范围 | 已有结果 |
| --- | --- |
| 自动化回归 | 后端784项 + 前端68项，共852项通过 |
| 构建 | 前后端构建通过 |
| 外部与页面联调 | 真实 DeepSeek、Chromium 浏览器及本地 SMTP 分轮验证 |
| 本地服务观察 | 1440.009秒、11,540次 HTTP 请求、24轮一致性检查通过 |
| 数据恢复 | 在线备份、独立 HTTP 恢复及重启验证通过 |

稳定性观察使用独立合成数据库，没有调用模型或发送外部通知。检查 SQLite 完整性、库存与最新流水一致性、重复活动任务，并记录每轮延迟和内存。各轮 p95 最高值147.28ms，不是全窗口合并 p95，也不是最大吞吐量证明；24分钟不等同于24小时。

真实模型联调脚本会调用外部服务并消耗额度，需要自行准备配置；浏览器脚本还需安装 Playwright/Chromium 及字体。具体命令、历史失败及复验范围见：

- [V4.1 后续验收报告](.docs/DevelopingFiles/V4_1/11_FOLLOWUP_REPORT.md)
- [V4.1 功能验收](.docs/DevelopingFiles/V4_1/05_TEST_REPORT.md)
- [24分钟原始证据](.docs/DevelopingFiles/V4_1/evidence/FOLLOWUP_24_MINUTE.json)
- [稳定性验证脚本](scripts/soak-v41.mjs)

## 数据、使用边界与未验证范围

- Git 不保存真实药箱、密钥、`.env`、依赖目录或本机环境。测试使用独立合成数据，不向真实药箱写入测试记录。
- 迁移或恢复前停止 HTTP/MCP 写入并备份数据库。运行期间不要只复制 `.db` 而忽略 WAL；使用[在线备份工具](scripts/backup-database.mjs)。浏览器 localStorage 配置不随 Git 或数据库备份保存。
- 已有家庭成员时移除认证配置会关闭数据 API；归档成员保留历史，停止对应日常管理与提醒。
- openFDA、DailyMed 主要提供美国标签，不能保证国产药覆盖或与国内包装等同。中文官方入口目录不等于收录官方中文全文。
- 中文辅助解读的机械检查不能代替专业医学审校。尚未完成真人效率对照和合格专业人员签署。
- 本地 SMTP 验证不代表外部邮箱或聊天平台送达；发送成功不表示已经服药。
- 保留原项目图片录入入口，但本轮未新增真实视觉模型验收；TXT 补充不包含 PDF 解析或 OCR。
- 仓库提供 Docker 文件与 Compose 配置，历史仅验证配置语法，未完成镜像构建及容器运行验收。未完成公网部署或24小时观察。
- 历史依赖审计结果有时效性，详见[依赖审查](.docs/DevelopingFiles/V4_1/09_DEPENDENCY_REVIEW.md)，不代表当前依赖没有新漏洞。

## 目录与开发文档

```text
backend/src/
  ai/                模型客户端与输出解析
  inventory/         库存、流水、预览确认与补偿
  patrol/            巡检规则、任务闭环与调度
  knowledge/         资料来源、身份核对、缓存与问答
  family/            成员、归属、计划及持久化工作流
  routes/            Hono API
  runtime/           运行安全与边界检查
  mcp-server.ts      MCP 工具与资源
frontend/src/        React 工作台、组件与 API 客户端
scripts/             真实联调、稳定性与备份工具
.docs/expanding/     分版本业务需求
.docs/DevelopingFiles/  设计、开发记录、验收与运行手册
```

| 版本 | 主要扩展 | 交付文档 |
| --- | --- | --- |
| V1 | 库存流水、确认、幂等与补偿 | [总结](.docs/DevelopingFiles/06_V1_SUMMARY.md) |
| V2 | 主动巡检与维护闭环 | [总结](.docs/DevelopingFiles/V2/06_SUMMARY.md) |
| V3 | 有来源的药品资料问答 | [总结](.docs/DevelopingFiles/V3/06_SUMMARY.md) |
| V4 | 家庭成员、归属与既定计划 | [总结](.docs/DevelopingFiles/V4/06_SUMMARY.md) |
| V4.1 | 分步任务恢复、资料核验和工程优化 | [总结](.docs/DevelopingFiles/V4_1/06_SUMMARY.md) |

开发前阅读 [AGENTS.md](AGENTS.md) 与[开发规则](.docs/DevelopingFiles/DEVELOPMENT_RULES.md)。历史文档中的本地路径、分支及授权状态记录对应当时环境；本次仓库上传不代表公网服务发布。

## 来源与许可证

本项目基于 [MonoYan/open-medkit](https://github.com/MonoYan/open-medkit) 增量开发，感谢原项目贡献者。原有药品录入、基础查询、AI 对话、通知及 MCP 接入作为扩展基础保留。

项目代码遵循 [MIT License](LICENSE)，保留原版权声明。药品资料来自第三方来源，其内容使用仍应遵守各来源的许可及使用条款；代码许可证不自动授予第三方资料的转载权限。
