import { KnowledgeError } from "./types";

// Link directory only: no scraped medical text, product equivalence or linkage.
const resources = [
  {
    id: "cn-drug-register",
    title: "国家药监局药品数据查询",
    kind: "registry",
    url: "https://datasearch.nmpa.gov.cn/",
    scope:
      "按药盒批准文号、名称和持有人核查注册信息；注册记录不等于完整说明书。",
    terms: [],
    reference: "国家药监局数据查询",
  },
  {
    id: "cn-register-help",
    title: "国家药监局数据查询使用帮助",
    kind: "guide",
    url: "https://datasearch.nmpa.gov.cn/datasearch/search-help.html",
    scope:
      "核对查询范围及疫苗说明书和标签数据库入口；不能据此推断普通药品均有全文。",
    terms: [],
    reference: "国家药监局数据查询帮助",
  },
  {
    id: "cn-label-updates",
    title: "国家药监局药品说明书修订公告",
    kind: "directory",
    url: "https://www.nmpa.gov.cn/xxgk/ggtg/ypggtg/ypshmshxdgg/index.html",
    scope:
      "查看公告及附件的适用品种、剂型、版本；修订要求不是某厂家某批次的完整说明书。",
    terms: [],
    reference: "国家药监局说明书修订公告栏目",
  },
  {
    id: "cn-safety-alerts",
    title: "国家药监局药品评价中心安全警示",
    kind: "directory",
    url: "https://www.cdr-adr.org.cn/drug_1/aqjs_1/",
    scope: "查看安全警示与监管更新；不能把未检索到警示解释为没有风险。",
    terms: [],
    reference: "药品评价中心安全警示栏目",
  },
  {
    id: "cn-2026-61",
    title: "氯雷他定分散片非处方药转换公告（2026年第61号）",
    kind: "announcement",
    url: "https://www.nmpa.gov.cn/xxgk/ggtg/ypggtg/ypqtggtg/20260701172735104.html",
    scope:
      "仅供核对氯雷他定分散片相关公告与范本；不能替代其他剂型、地氯雷他定或具体药盒说明书。",
    terms: ["氯雷他定", "氯雷他定分散片"],
    reference: "药品评价中心通知通告索引（2026-07-03）",
  },
  {
    id: "cn-2026-66",
    title: "感冒灵口服制剂说明书修订公告（2026年第66号）",
    kind: "announcement",
    url: "https://www.nmpa.gov.cn/xxgk/ggtg/ypggtg/ypqtggtg/20260720095207120.html",
    scope:
      "仅供核对公告明确列出的感冒灵口服制剂；不能推广为所有感冒药或复方感冒灵的说明书。",
    terms: ["感冒灵", "感冒灵口服制剂"],
    reference: "药品评价中心通知通告索引（2026-07-24）",
  },
] as const;

export function chineseResources(raw: unknown = "") {
  if (typeof raw !== "string" || raw.length > 150)
    throw new KnowledgeError("目录检索词不能超过150字");
  const query = raw.normalize("NFKC").trim();
  const entries = resources.filter(
    (r) =>
      !query ||
      !r.terms.length ||
      (r.terms as readonly string[]).includes(query),
  );
  return {
    kind: "official_link_directory",
    query,
    curatedAt: "2026-10-17",
    medicalDocumentsImported: 0,
    notice:
      "这是官方原站入口目录，不是已导入的中文说明书。请在原站核对批准文号、厂家、剂型和版本；公告或范本不自动关联药箱。原站可能需要浏览器验证，链接不保证实时可达。",
    entries: entries.map(({ terms: _, ...entry }) => entry),
  };
}
