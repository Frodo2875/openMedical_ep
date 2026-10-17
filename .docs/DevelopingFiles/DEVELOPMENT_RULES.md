# OpenMedKit 二次开发规则与运行手册

建立日期：2026-10-15（Asia/Shanghai）

适用范围：当前仓库的后续需求分析、搜索、方案、开发、测试与交付。

需求入口：[V1需求](../expanding/v1_requirements.md)、[V2需求](../expanding/v2_requirements.md)、[V3需求](../expanding/v3_requirements.md)、[V4需求](../expanding/v4_requirements.md)。

环境补充说明：[LOCAL_SETUP.md](../../LOCAL_SETUP.md)。

## 1. 当前阶段和文档分工

原版基线已冻结。V1 已按照用户授权完成分阶段设计、前后端开发和本地验收，结果见 [V1总结](06_V1_SUMMARY.md) 和 [验收报告](05_V1_TEST_REPORT.md)。后续任务继续遵守本规则，并记录实际验证范围。

V2已按用户明确授权增量开发，见[V2总结](V2/06_SUMMARY.md)、[测试报告](V2/05_TEST_REPORT.md)和[运行手册](V2/07_RUNBOOK.md)。V2开发分支 `develop/proactive-patrol-v2`；V1固定恢复标签 `v1-verified-2026-10-15` 指向 `b048805`。第4节V1范围约束保留其历史含义，不阻止已授权的V2巡检、任务和维护范围；数据保护、确认、幂等、流水及分阶段验收约束继续适用。

V3按用户明确授权完成，开发分支 `develop/trusted-knowledge-v3`，V2固定恢复标签 `v2-patrol-2026-10-15`（4cb107d）保留。见[V3总结](V3/06_SUMMARY.md)、[验收报告](V3/05_TEST_REPORT.md)、[运行手册](V3/07_RUNBOOK.md)。

V4按用户本轮明确授权开展，当前分支`develop/family-medkit-v4`，V3恢复标签`v3-knowledge-2026-10-15`（09dc0d9）保留。见[V4总结](V4/06_SUMMARY.md)、[验收报告](V4/05_TEST_REPORT.md)、[运行手册](V4/07_RUNBOOK.md)、[迁移说明](V4/08_MIGRATION.md)。原V1边界不阻止已授权的家庭/成员/归属/既定计划范围；不改变库存含义，数据保护、管理员认证、确认、逐阶段验收与如实报告规则继续适用。

- `.docs/expanding/`：用户提出的业务方向与需求，作为业务依据。现有 V1 需求文档保留原文；发现歧义时在分析文档记录，不擅自更改需求。
- `.docs/DevelopingFiles/`：源码分析、资料来源、设计、任务计划、开发记录和测试报告。
- 根目录 `AGENTS.md`：后续协作者和 AI 的规则入口，要求开始任务前读取本文件。
- 用户后续的明确指令优先；有冲突时记录调整原因并同步相关文档。

后续在已授权任务范围内推进，不因每个常规实现步骤反复要求确认。涉及业务范围改变、无法可靠推断的数据语义或不可逆数据操作时，先说明具体问题；其他不受影响的工作可继续。

## 2. 已冻结的原版

这里的“原版基线”指当前已完成环境配置、AI 故障修复并通过测试的项目，包含现有需求文件；并非未修改的上游代码。

| 对象 | 固定标识 |
| --- | --- |
| 上游原始提交 | `8c2217b`，本地 `main` 在本次冻结时指向该提交 |
| 原版基线提交 | `7e9f275ff493331b027f27bc43fd6a2b0e447289` |
| 原版基线分支 | `baseline/original-2026-10-15` |
| 原版固定标签 | `baseline-original-2026-10-15` |
| V1 开发主分支 | `develop/inventory-history-v1` |
| 本地备份目录 | `tmp/baselines/baseline-original-2026-10-15/` |

原版基线分支和标签保留作为恢复点，日常开发不向其提交，不移动或覆盖标签。`main` 保留上游状态；当前二次开发在V4分支或其任务分支进行。

冻结前于 2026-10-15 验证：`npm test` 后端 232 项、前端 37 项，共 269 项全部通过；`npm run build` 成功。测试总数后续可随新增用例增加，不能通过删除或跳过原有用例维持通过。

此前已使用临时数据库验证 CRUD、分类和过期筛选、统计、导入导出、重启持久化、9 个 MCP 工具、3 个 MCP 资源、HTTP/MCP 共享数据和 Argon2 登录。AI 正常生成、真实视觉识别和通知送达仍需凭据验收；构建或模拟测试通过不能替代这些验证。当前未建立常驻服务，也未完成 Docker 容器验收。

本次仅创建本地 Git 提交、分支、标签和备份，没有推送远端。

## 3. 后续开发流程

1. 阅读对应业务需求和本规则，检查 Git 状态、当前分支、源码、数据库与已有测试。
2. 在 `01_V1_ANALYSIS.md` 中建立“需求编号 → 已有能力 → 缺口 → 来源 → 待决问题”的映射。优先扩展已有实现，避免重复建设。
3. 按需搜索资料，记录官方来源、访问日期、结论及其适用版本。技术问题优先使用官方文档、标准或原始论文；区分源码证据、外部事实和推断，不将搜索摘要直接当结论。
4. 在 `02_V1_DESIGN.md` 描述模块边界、数据库迁移、接口、页面、Agent 执行流程、异常和兼容方案。不在尚未核实源码时确定全部细节。
5. 在 `03_V1_PLAN.md` 按 V1-01 至 V1-10 拆解任务与验收用例；优先完成 P0，明确 P1、P2 的范围和依赖。
6. 在用户已授权实现的范围内按小任务开发，每项记录修改目的、涉及文件、数据库变化、验证结果和提交编号。
7. 在 `05_V1_TEST_REPORT.md` 汇总真实结果和限制；只有实际完成且验证通过的功能才能标记完成。

上述V1文件名是已完成示例。V2及后续版本在对应版本子目录中建立 `01_ANALYSIS.md`、`02_DESIGN.md`、`03_PLAN.md`、`04_CHANGELOG.md`、`05_TEST_REPORT.md`、`06_SUMMARY.md`、`07_RUNBOOK.md`，使用该版本需求编号；上一阶段通过后才进入下一阶段。不要将新版本证据覆盖到历史V1报告。

每份方案应能回答：解决哪个需求、复用了什么、改动什么、如何验证、如何恢复。未进行的测试写“未验证”，未开发的功能写“待实现”。

## 4. V1 业务约束

V1 按现有需求增加库存变动历史、操作追溯、历史查询、确认、幂等和补偿更正；不自动扩展到诊断、用药推荐、知识库、家庭成员管理或 V2 主动巡检。

设计和实现应覆盖以下要求：

- 库存不为负；数量必须是有效值，单位保持一致；同药品不同规格或有效期的批次不得未经确认直接合并。
- 现有 `quantity` 是文本字段，可包含“20粒”“1盒”等内容。迁移方案必须先明确数量与单位规则，保留无法可靠解析的旧值，不自行猜测换算关系，不丢弃历史数据。
- 每次成功库存变更与对应流水在同一数据库事务中完成；失败不得部分写入。HTTP、页面、MCP、Agent、导入及其他写入入口均需审查，防止绕过流水。
- 网络重试、重复点击和并发请求不得重复扣减。幂等和库存校验必须由服务端保证，不能只靠按钮禁用。
- 模型输出是待验证的建议。药品或批次不明确时先追问；库存变更展示预览并等待确认，高影响操作按需求确认后再执行。
- 确认后重新校验库存与关键参数；预览之后数据发生变化时不得按旧结果盲目执行。执行结果以数据库提交结果为准。
- 更正通过关联的补偿记录实现，不覆盖原流水；药品清理或删除也须考虑流水保留和追溯。
- 页面入口和对话入口遵循相同业务规则；新增 MCP 工具应复用统一业务逻辑。

本节是设计约束，不代表已经确定数据表、接口或 Agent 编排方案。单位精度、旧数据迁移、批次识别和历史保留方式等细节需在源码分析后明确。

## 5. 原有能力与数据保护

- 沿用现有 React、TypeScript、Hono、SQLite 和 MCP 技术栈；替换技术栈或引入服务须有对应需求与明确理由。
- 保持“网页 AI 配置优先，留空回退服务器配置”的行为及上游错误详情反馈。
- 业务日期和过期判断使用已存储业务时区，不能替换为服务器本地时区。
- HTTP 与 MCP 明确使用同一个数据库路径；进行迁移或恢复前，两类进程都要停止。
- 数据库结构修改应有可重复执行的版本迁移、旧数据兼容验证和恢复方案。存在新表时，应明确原版回退对新数据的影响。
- 开发测试使用临时数据库；不向用户真实药箱写测试数据，不测试性删除现有药品。
- API Key、`.env`、真实数据库、通知凭据、Conda 环境和依赖目录不提交 Git，不在日志或开发文档中展示真实凭据。
- 浏览器中的 AI 配置位于当前浏览器的 localStorage，Git 和 SQLite 备份不会自动保存它。

## 6. 测试与验收规则

按改动影响运行测试。文档修改检查路径、命令与 Git diff；业务改动运行相关测试、原功能回归和构建。已通过的检查只在新改动或疑点需要时重跑。

V1 至少验证：

- 入库、出库、调整和补偿的库存数值与流水一致。
- 库存不足、无效数量、单位不一致、药品或批次不明确时不产生错误写入。
- 相同请求重复提交只执行一次，并发扣减不出现负库存。
- 事务中途失败后库存和流水同时回滚。
- 未确认的操作不执行；确认参数与执行参数一致。
- 历史查询的药品、日期、类型筛选准确，原记录和补偿关联完整。
- 旧数据库迁移、重启持久化、备份恢复和原功能回归通过。
- 按需求准备至少 30 条自然语言库存任务，预先记录预期行为；报告模型、运行条件、成功率、失败案例，目标不低于 90%。模拟结果与真实模型结果分别记录。

通知真实送达、AI 正常生成等外部联调使用用户明确配置的测试资源，不因功能存在就发送消息。交付报告列出通过、失败、跳过与未验证项。

## 7. Git 日常操作与提交约定

在项目根目录执行。开始前检查状态；切分支前提交当前工作，或按需 stash，避免丢失修改。

```bash
git status --short --branch
git log -5 --oneline --decorate
git switch develop/family-medkit-v4
# 有具体开发任务时再创建任务分支，例如：
git switch -c feature/v1-inventory-ledger
```

每次提交只包含一个可解释的任务，显式选择文件，检查暂存内容；不要把密钥、数据或无关修改带入提交。

```bash
git diff
git diff --check
# 按本次任务选择文件，例如文档任务：
git add .docs/DevelopingFiles/DEVELOPMENT_RULES.md
git diff --cached --check
git diff --cached
git commit -m "docs: update V1 development rules"
```

业务任务使用对应的 `feat:`、`fix:`、`test:`、`docs:` 或 `chore:` 提交说明。任务分支验证后合入开发分支；不要重写原版基线，也不要在未授权时自动推送、发布或部署。

## 8. 当前机器的运行命令

### 8.1 激活独立环境

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
source /home/gxh/miniconda3/etc/profile.d/conda.sh
conda activate "$PWD/.conda/open-medkit"
node --version
npm --version
python --version
```

冻结时为 Node.js 22.23.2、npm 10.9.8、Python 3.12.15。Python 用于原生模块编译，业务服务使用 Node.js。

### 8.2 开发模式

```bash
npm run dev
```

前端访问 `http://localhost:5173`，后端为 `http://localhost:3000`；Ctrl+C 停止。当前机器的 Vite 可能绑定 IPv6 localhost，因此优先使用 `localhost:5173`。前端代理默认指向127.0.0.1:3000；改变后端端口时可同步设置MEDKIT_BACKEND_URL，见V4.1手册。

### 8.3 测试和生产构建

```bash
npm run test -w backend
npm run test -w frontend
# 也可一次运行全部测试：
npm test
npm run build
NODE_ENV=production npm start
```

构建后访问 `http://127.0.0.1:3000`，该端口同时提供前端和 API。只执行 `npm start` 不会自动开启前端静态服务，需要 `NODE_ENV=production`。验证生产模式前停止占用 3000 的开发后端。

在另一个终端检查健康状态：

```bash
curl --noproxy '*' --fail http://127.0.0.1:3000/api/health
```

正常返回 `{"status":"ok"}`。源码启动并不等于常驻部署，关闭终端或进程后服务会停止。

### 8.4 数据库与 MCP

根目录 `.env` 已设置 `DB_PATH` 为本项目 `backend/data/medicine.db` 的绝对路径，HTTP 后端会自动读取。移动项目目录后应更新该路径。

MCP 不自动加载根目录 `.env`，需要显式传入数据库路径；它使用 stdio，启动后等待客户端协议请求，不能当 HTTP 页面访问：

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

开发测试可临时指定独立数据库，不改写 `.env`：

```bash
DB_PATH="$PWD/tmp/v1-dev/medicine.db" npm run dev
# MCP 联调使用相同测试库：
DB_PATH="$PWD/tmp/v1-dev/medicine.db" npm run mcp
```

不要同时启动两个占用同一后端端口的开发实例；测试库首次使用时也需初始化业务时区。

### 8.5 重建环境与依赖

仅在环境不存在时创建。`npm ci` 会依据锁文件重建 node_modules，因此安装前停止正在使用它的应用进程。

```bash
CONDA_PKGS_DIRS=/tmp/open-medkit-conda-pkgs conda env create --prefix "$PWD/.conda/open-medkit" --file environment.yml
conda activate "$PWD/.conda/open-medkit"
npm ci --cache "$PWD/.npm-cache"
```

此前代理访问 npm 源失败、直连正常时使用以下单次命令；仅在同样网络问题出现时使用，不修改系统代理：

```bash
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy -u NODE_TLS_REJECT_UNAUTHORIZED npm ci --cache "$PWD/.npm-cache"
```

本地备份中还有 `conda-linux-64.explicit.txt`，可在相同平台恢复此次安装的精确 Conda 包版本。Node 模块继续使用项目的 `package-lock.json`。

### 8.6 Docker（后续按需验收）

```bash
docker compose config --quiet
docker compose up -d --build
docker compose logs -f medkit
docker compose down
```

当前用户无 Docker daemon 套接字权限，本次不调整系统权限或启用 Docker。不要使用 `down -v`，它会删除包含药箱数据的卷。容器默认宿主机端口 3000，与源码开发后端冲突时先停掉其中一个。

## 9. 查看原版、回退与恢复

### 9.1 先查看保存点

```bash
git show --no-patch --oneline baseline-original-2026-10-15
git branch --list
git tag --list 'baseline-*'
git diff --stat baseline-original-2026-10-15..develop/inventory-history-v1
```

### 9.2 切到原版代码

先停止正在运行的 HTTP、MCP 等进程，保存当前 Git 修改。如果二次开发已经迁移数据库，先按本节后续说明使用匹配的数据库副本；仅切分支不会还原数据库。

```bash
git status --short --branch
# 有未提交工作且暂时不提交时，可先保存：
git stash push -u -m "before baseline inspection"
git switch baseline/original-2026-10-15
# 若后续更改过依赖锁文件，切回原版后按原版锁文件安装：
npm ci --cache "$PWD/.npm-cache"
npm run build
```

`stash -u` 不包含被忽略的 `.env` 和数据库；如有 stash，它保留在仓库中，回到开发分支后检查 `git stash list`，再选择对应记录 `git stash apply`。保留原 stash，确认恢复无误后再处理。

安全查看原版时，建议使用独立数据库副本运行，避免让原版直接访问已迁移的新库：

```bash
# 此处是一个固定的基线副本；不要把开发写入指向备份原件。
mkdir -p tmp/baseline-preview
cp -n tmp/baselines/baseline-original-2026-10-15/medicine.db tmp/baseline-preview/medicine.db
DB_PATH="$PWD/tmp/baseline-preview/medicine.db" NODE_ENV=production npm start
```

返回开发分支：

```bash
git switch develop/inventory-history-v1
# 如两分支依赖发生变化，再按当前锁文件安装、构建。
```

不要使用 `git reset --hard`、`git clean -fdx` 等命令来代替上述操作。分支回退只管理版本化文件，Conda 环境、浏览器 localStorage 和 SQLite 数据均独立于 Git。

### 9.3 本地独立备份

`tmp/baselines/baseline-original-2026-10-15/` 中保存：

- `open-medkit-baseline.bundle`：包含原版基线分支、标签及完整历史的 Git 备份，已通过 `git bundle verify`。
- `medicine.db`：通过 SQLite 在线备份接口获得的一致性快照，已通过 `integrity_check`。
- `.env`：本地配置副本，仅文件所有者可读写，不提交 Git。
- `conda-linux-64.explicit.txt`：相同平台使用的精确环境包清单。

此目录由 `tmp/` 忽略规则排除；它是本机备份，不是异地备份，删除整个项目或清理 tmp 会丢失它。需要防范磁盘丢失时，应将该目录另存到自己管理的安全位置，注意配置和数据库的隐私。

检查 Git 备份：

```bash
git bundle verify tmp/baselines/baseline-original-2026-10-15/open-medkit-baseline.bundle
```

仓库元数据损坏时，可从该 bundle 克隆到另一个目录，不能覆盖现有仓库：

```bash
git clone --branch baseline/original-2026-10-15 tmp/baselines/baseline-original-2026-10-15/open-medkit-baseline.bundle ../open-medkit-recovered
```

克隆仅恢复代码历史。新目录应重建环境、从 `.env.example` 配置自己的 `.env` 并设置新数据库路径；用保存的数据快照初始化数据库。原 `.env` 含绝对路径，不应原样用于另一个目录。

如确需覆盖当前业务数据库进行恢复，必须先停止所有 HTTP/MCP 写入进程、备份恢复前的数据库和配置，核实恢复目标，再用 SQLite 备份/恢复接口操作。不要在应用运行时只复制 `.db` 而忽略 WAL，也不要直接覆盖仍需保留的新版本数据。本轮不执行破坏性数据恢复。

## 10. 已知限制与待验收项

- 原版冻结时未验证真实模型；V1现已使用用户配置的本机 `.env.local` 完成分轮真实文字模型与页面验收，证据和限制见 `09_V1_REAL_MODEL_ACCEPTANCE.md`。图片能力仍未覆盖，不能从文字验收推断。
- V2已验证真实HTTP进程启动调度和原有邮件发送器至本地SMTP接收端的传输、失败隔离和去重，没有验证外部邮箱或其他平台实际送达。
- V4.1已落实NO_PROXY，并验证后端实际全局代理的本地绕过；安装Undici6仍有实验性提示，范围见V4.1报告。
- 历史安装审计31项含3严重；V4.1已授权专项升级，生产树0项，完整构建树仍8项告警，处理边界见V4_1/09_DEPENDENCY_REVIEW.md；不使用force掩盖兼容风险。
- V4.1已排除本机Conda/npm缓存、嵌套SQLite/环境文件与密钥；Compose配置校验通过，实际镜像和daemon仍未验收。
- 单瓶多行说明会被现有批量入口按换行拆分；这属于已有行为，后续如改变交互需明确回归范围。

发现这些事项不意味着暂停所有二次开发；将其记录为实际限制，按后续授权任务和交付目标处理。

## 11. V4.1综合优化授权与状态

用户已授权完成综合评测提出的O-01～O-13优化，记录在[V4.1目录](V4_1/README.md)。功能回归831项、真实模型/浏览器与本地SMTP分轮通过，见[验收](V4_1/05_TEST_REPORT.md)、[总结](V4_1/06_SUMMARY.md)、[运行](V4_1/07_RUNBOOK.md)。新工作在maintenance/v4-1-hardening或合入后的develop/family-medkit-v4开展，不移动V4及以前固定标签。

分步任务写入逐项确认；未关联或身份失效的说明书步骤仍未完成，不能用关联状态替代原文查询。归档不把异常假解决；当前范围与版本在服务端重验。24小时观察须检查实际进程/心跳和完成时间，不凭旧running记录判断；真人效率对照、专业药品审校/中文官方资料扩充仍待完成。未开展V5，未向真实药箱写测试数据，未公开部署或发外部通知。

2026-10-17用户明确将本轮观察调整为24分钟，原24小时窗口暂缓，不作为本轮交付阻塞；仍不能把24分钟冒充24小时。最新852项回归、真实模型/浏览器与人工/中文全文覆盖限制见[V4.1后续报告](V4_1/11_FOLLOWUP_REPORT.md)，本轮完整24分钟观察1440.009秒/11540次请求通过，终态见最终证据；不能外推为24小时。
