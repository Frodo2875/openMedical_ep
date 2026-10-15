# V3 需求与资料分析

2026-10-15。依据：[V3原文](../../expanding/v3_requirements.md)、[开发规则](../DEVELOPMENT_RULES.md)。保留V2标签 `v2-patrol-2026-10-15`（4cb107d），开发分支 `develop/trusted-knowledge-v3`。

## 需求映射

| 需求 | 已有能力 | 增量方案 |
| --- | --- | --- |
| V3-01/02/03/05/07 | 通用AI客户端，无外部说明书查询 | 官方公开标签适配器、严格候选身份核对、来源与失败状态 |
| V3-04/08/14 | 原AI药箱检索 | 独立知识问答/多药资料对比，模型只提取意图/有依据的字段 |
| V3-06 | 药箱记录及V1身份修改 | 指纹关联，不修改库存，身份变化使关联过期 |
| V3-09/12/13/15 | SQLite、HTTP、MCP | 不可变资料版本、24小时查询缓存、重核验、回退、来源管理和历史 |
| V3-10/11 | 图片解析、确认交互 | 用户TXT/图片说明书提取后核对保存，明确标为用户资料 |

现有药品表没有独立厂家/剂型/批准文号字段；不把brand自动解释为厂家，不改写旧数据。知识查询允许用户提供补充身份条件。中文通用名映射仅用于检索候选，不能证明中国药盒与美国标签相同。存在候选需要用户明确选定适用资料；关联须进一步校验规格/剂型，冲突拒绝。知识资料不替换实际有效期或库存。

## 官方资料（2026-10-15访问）

- [openFDA标签API](https://open.fda.gov/apis/drug/label/)：企业提交的美国SPL标签；FDA说明内容未经其逐条核实，标签不一定等于现流通/批准版本，不能用于医疗决策。项目显示此限制。
- [openFDA调用限制](https://open.fda.gov/apis/authentication/)：文档列出无Key每日1000次、每分钟240次，采用保守串行节流和本地缓存；不绕过限流。
- [openFDA使用条款](https://open.fda.gov/terms/)：一般数据CC0，留意单独第三方标记，保留归属和原文链接。
- [DailyMed服务](https://dailymed.nlm.nih.gov/dailymed/app-support-web-services.cfm)：v2 GET API提供标签及SPL，是备用来源，不是中国说明书。
- [RxNav API](https://lhncbc.nlm.nih.gov/RxNav/APIs/index.html)、[使用条款](https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html)：名称标准化不是完整说明书或相互作用判定服务。优先评估，不为增加接口数量牺牲可靠身份核验。
- [NMPA查询入口](https://www.nmpa.gov.cn/datasearch/home-index.html)：本机浏览探测412，未发现已核实可稳定调用的公开API；不绕过验证或爬取，国内覆盖通过用户资料补充。

事实回答采用原始字段摘录、来源编号和可选的受约束模型解释；关键字段原文完整保留，不让模型补全缺失禁忌/相互作用。高风险个人处方/剂量/停换药请求阻断，不判断多药组合安全。
