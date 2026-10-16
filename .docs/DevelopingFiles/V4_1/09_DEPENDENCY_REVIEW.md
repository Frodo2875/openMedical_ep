# V4.1 依赖风险与处理决定

2026-10-16，实测npm审计，见[evidence/S4_AUDIT.json](evidence/S4_AUDIT.json)。审计是公告版本匹配，不等于已复现利用；不取代OS、Conda、镜像或渗透测试。

## 1. 生产依赖

原评测11项含1严重/6高；本轮升级Hono、node-server、MCP SDK、Undici和Nodemailer，并兼容更新传递依赖后，**生产审计0项**。Node22环境的真实MCP stdio、登录、HTTP、上传、文字/批量/检索SSE、家用事务与本地SMTP传输均已回归。Nodemailer从8升级10的兼容性以这些实际调用为范围，未宣称外部邮件/TLS服务商全部验证。

没有执行`npm audit fix --force`。本机npm10的update/audit fix遇到工作区edgesOut内部错误，使用临时目录的npm11完成兼容更新；系统npm和项目运行环境不替换，最终锁文件、测试与构建均保留。

## 2. 剩余完整构建依赖告警

|依赖|严重度|调用面与本轮处理|
|---|---|---|
|braces|高|Tailwind3/chokidar/micromatch构建路径，嵌套glob栈耗尽公告。仅读取可信仓库模式，不处理用户上传的glob；保留告警。|
|chokidar|高|上述传递路径；本地文件监视/构建工具，不进生产后端运行树。|
|fast-glob|高|上述构建glob路径；用户药名、TXT和模型输出不作为glob编译输入。|
|micromatch|高|上述构建匹配路径，处理决定同braces，不当作独立已复现攻击。|
|tailwindcss|高|继承构建路径告警，当前保持3.x样式体系；未强制跨4.x重做样式。|
|postcss-selector-parser|中|构建CSS选择器解析复杂度公告，仅仓库可信CSS输入；未开放CSS编译服务。|
|postcss-nested|中|继承选择器构建路径；不用于运行时用户文本。|
|esbuild|低|公告针对Windows开发服务器任意文件读取；本机Linux，作为构建工具，未调用esbuild.serve公开服务。|

原始公告：[braces](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)、[PostCSS选择器](https://github.com/advisories/GHSA-rj75-hqrm-r3gf)、[esbuild Windows服务](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr)。实际路径、range与修复建议见JSON。

**本轮处理决定：只允许可信仓库本机构建，生产提供构建后的静态文件与受保护API；不开放Vite/esbuild或不可信CSS编译服务。保留8项告警和后续Tailwind升级事项，不把它们标为已修复。** 若后续要接收不可信构建输入、开放开发服务器或迁移Windows部署，应先做对应升级/隔离和回归，不沿用本次适用性结论。

## 3. 运行边界与来源

默认回环、非回环须认证；CORS显式来源、无密码模式Host限制、目录0700/数据库0600与嵌套数据排除已实现。公开HTTPS、真实域名证书、外部通知送达和系统服务启用未在本轮执行。

实现参考官方[Undici EnvHttpProxyAgent](https://github.com/nodejs/undici/blob/main/docs/docs/api/EnvHttpProxyAgent.md)、[React lazy](https://react.dev/reference/react/lazy)、[Vite按需块加载](https://vite.dev/guide/features.html#async-chunk-loading-optimization)，访问2026-10-16。安装Undici6的代理类仍有实验性提示，按实际安装版本测试，未把官网主分支状态作为本机版本证明；React18只使用已支持的lazy/Suspense。
