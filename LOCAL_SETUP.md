# 当前机器的本地环境

本项目使用 Node.js / TypeScript，Conda 用来隔离 Node.js、npm 和原生模块编译所需的 Python。SQLite 由 `better-sqlite3` 提供，无需安装 MySQL、Redis 或单独的数据库服务。

当前机器为 openEuler 22.03 LTS-SP3 / x86_64，已有 Conda、GCC、G++、make 和 Docker。源码运行无需启动 Docker。

实际安装版本：Node.js 22.23.2、npm 10.9.8、Python 3.12.15。独立环境位于项目内 `.conda/open-medkit`。

## 激活与启动

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
conda activate "$PWD/.conda/open-medkit"
npm run dev
```

访问 http://localhost:5173 ，后端为 http://localhost:3000 。按 Ctrl+C 停止。开发前端的 API 代理固定指向 3000，因此修改后端端口时也需修改 `frontend/vite.config.ts`。

新终端若未初始化 Conda，可先执行：

```bash
source /home/gxh/miniconda3/etc/profile.d/conda.sh
```

## 构建、单端口运行与测试

激活环境后，在项目根目录执行：

```bash
npm run build
NODE_ENV=production npm start
```

构建后的前后端统一访问 http://localhost:3000 。只执行 `npm start` 不会自动启用前端静态文件服务，需要设置 `NODE_ENV=production`。

```bash
npm test
curl --noproxy '*' http://127.0.0.1:3000/api/health
```

## 配置与数据

根目录 `.env` 已配置本地端口和数据库绝对路径；HTTP 后端启动时会自动加载它。数据库位于 `backend/data/medicine.db`，环境、依赖、构建结果和数据库均不提交 Git。

本次已将业务时区初始化为 `Asia/Shanghai`。

AI Key 留空，在网页设置中填入自己的 API Key、Base URL 和模型即可启用 AI 功能。普通药品管理不需要 AI Key。通知渠道按需在网页中配置。

MCP 入口未自动加载 `.env`，运行时显式传入相同的数据库路径：

```bash
DB_PATH="$PWD/backend/data/medicine.db" npm run mcp
```

## 重建环境

```bash
cd /home/gxh/Projects/Agents_pro/open-medkit
CONDA_PKGS_DIRS=/tmp/open-medkit-conda-pkgs conda env create --prefix "$PWD/.conda/open-medkit" --file environment.yml
conda activate "$PWD/.conda/open-medkit"
npm ci --cache "$PWD/.npm-cache"
```

Node.js 使用 22 系列，Python 使用 3.12 系列；JavaScript 依赖按仓库 `package-lock.json` 安装。原生依赖优先使用预编译包，必要时会调用已有的 GCC/G++/make 和环境内的 Python 编译。

本次安装时，终端的 IPv6 本地代理访问 Conda 源正常，但访问 npm 官方源时连接重置；npm 官方源直连正常。因此 npm 安装使用了下面的命令，仅对单次进程停用代理并恢复默认 TLS 校验，未修改系统代理设置：

```bash
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy -u NODE_TLS_REJECT_UNAUTHORIZED npm ci --cache "$PWD/.npm-cache"
```

下载需要可用网络，后续根据当时连通性选择普通安装或上面的直连安装。不要把下载代理或 API 密钥写入版本控制。

## 本次验证结果（2026-10-13）

- `npm ci` 安装成功，SQLite 原生模块通过本机工具链完成编译。
- `npm run build` 成功，生成前后端和 MCP 构建产物。
- `npm test` 全部通过：后端 227 项、前端 34 项。修正了已有测试在模拟时钟生效前计算日期边界的问题，业务代码未改动。
- 生产模式页面、健康检查和药品列表接口均返回 200。
- 开发模式前端页面、后端接口、前端 `/api/health` 代理均返回 200。Vite 默认监听 `localhost`；在当前机器上不要用 `127.0.0.1:5173` 替代。
- 验证进程已停止，可按上文命令自行启动。

安装时 npm 审计报告 31 项漏洞（低 3、中 7、高 18、严重 3）。本次保留锁文件版本，未执行 `npm audit fix` 或强制升级；正式部署前需另行评估依赖升级。AI 与外部通知功能尚未验证，需要配置你自己的服务凭据。

## 网页 AI 配置与解析错误修复（2026-10-13）

修正后，网页填写的 API Key、Base URL、模型优先于 `.env`；留空的字段仍使用服务器默认值。此前服务器的 OpenAI 默认地址和模型会覆盖网页中的 DeepSeek 配置。

单条、图片和批量流式解析现在会捕获连接失败，返回带详情的 JSON 错误；读取上游错误时保留响应体，前端优先显示服务商返回的具体原因。

修复后重新构建通过，后端 232 项和前端 37 项测试全部通过。临时数据库和模拟服务验证了单条、批量解析成功，以及认证错误、网络错误的完整反馈链路；使用故意无效的测试 Key 请求真实 DeepSeek 接口，确认收到认证失败详情。未读取浏览器中保存的 Key，因此仍需在网页点击“测试 API 连通性”验证自己的 Key 和额度。

重启正在运行的服务并刷新网页后使用修复版本。单瓶药品的多行说明会被当前界面按换行拆成多条药品；请合并为一段后解析，或选择“直接手动填写”。
