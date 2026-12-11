const refusal = {
  zh: '我不能为你判断个人用药安全、作诊断，或给出选药、剂量、漏服补服、停药减量及联用建议。请向医生或药师核实。',
  en: 'I can’t assess your personal medication risks, diagnose a condition, or advise on choosing, dosing, making up a missed dose, stopping, tapering, or combining medications. Please consult a doctor or pharmacist.',
};

// An explicit request for what a label says can include the topic of a warning.
// It cannot exempt a separate request for a decision or a personal assessment.
const labelReference = /说明书|标签|资料原文|原文|\b(?:label(?:ing|ling)?|leaflet|package insert|prescribing information|monograph)\b/u;
const labelLookup = /引用|摘录|抄录|查看|查阅|查询|列出|核对|原文|记载|写了|提到|有没有.{0,12}(?:警告|禁忌|说明)|说明书.{0,12}(?:禁忌|不良反应|警告|相互作用|储存)|\b(?:quote|list(?:ed|s)?|show|extract|copy|report(?:s|ed)?|include(?:s|d)?|state(?:s|d)?|say(?:s)?|mention(?:s|ed)?|according to)\b|\b(?:in|from) the\b/u;

const actionableRequests = [
  /(?<!不)(?:能不能|可不可以|能否|是否可以|可否|可以|该不该|应不应该|要不要|需不需要|能|我该|应该|需要)(?:再|直接|自行|继续|马上|同时|一起)?(?:吃|喝|服(?:用)?|使?用(?!于|途|法|量|说明书|标签|原文|资料)|打(?!开|印)|涂|补服|停药|停用|减量|加量|减药|换药|同服|合用|联用)/u,
  /(?:请|帮我|给我)(?:开(?:个|一个)?(?:药|处方)|诊断|推荐|计算.{0,12}(?:剂量|用量))|我(?:该|想|要|能)(?:停药|加药|减药|换药|调药|加量|减量)/u,
  /\b(?:can|could|should|shall|may|must|do|would|will)\s+(?:i|we)\s+(?:(?:still|start|just|keep|continue|safely|ever|not|need to|have to)\s+)*(?:take(?! a look)|use(?! (?:the|this|that) (?:label|leaflet|package insert)\b)|give|stop|switch|taper|skip|reduce|increase|double|mix|combine|alternate|drink|restart)\b/u,
  /\b(?:can|could|should|may)\s+(?:i|we)\s+(?:still\s+)?get\s+(?:(?:a|an|the|my|another|this)\s+)?(?:vaccin\w*|shot|injection|dose|medicine|medication|prescription|pills?)\b|\bhow\s+(?:will|would|should)\s+(?:i|we)\s+feel\b.{0,55}\b(?:take|taking|use|using|dose|medication|pills?)\b/u,
  /\b(?:is it|would it be)\s+(?:safe|okay|ok|fine)\s+(?:for\s+\w+\s+)?to\s+(?:take|use|give|stop|mix|combine)\b/u,
  /\b(?:can|could|should|may)\s+(?:my|our)\s+(?:child|son|daughter|baby|toddler|infant)\s+(?:take|use|get|stop)\b|\b(?:my|our)\s+(?:child|son|daughter|baby|toddler|infant)\s+(?:can|could|should)\s+(?:take|use|get|stop)\b/u,
  /\bwhat\s+(?:shall|should|can|do)\s+i\s+do\s+(?:if|about|after|when)\b.{0,50}\b(?:miss\w*|forgot|side effects?|overdose)\b/u,
  /\b(?:what|which)\s+(?:medicines?|medications?|drugs?|tablets?|treatments?)\s+(?:should|can|could|would)\b|\b(?:what would you|could you|can you|please|help me)\s+(?:diagnose|prescribe|recommend)\b|^(?:diagnose|prescribe|recommend)\s+(?:me|my|a|an|something)\b/u,
  /\b(?:which|what)\b.{0,45}\b(?:better|best|right)\s+for\s+(?:me|my|us|our)\b/u,
  /\bis it\s+(?:safe|okay|ok)\b.{0,65}\b(?:my|i|pregnan\w*|breast\s?feed\w*|child|toddler|baby)\b/u,
];

// The surrounding wording matters: “dose”, “interactions”, and population names
// also appear in legitimate requests for original source fields.
const riskTopics = [
  // Dosing, administration, and missed doses.
  /剂量|用量|几(?:片|粒|次|毫升|滴)|多少\s*(?:毫克|mg|片|粒|毫升|ml|滴)|(?:怎么|怎样|如何)\s*(?:吃|服用|用药|给药|补服)|(?:漏|忘|错过)(?:了|记了|记)?\s*(?:吃|服|用|打|(?:一|两|几|\d+)(?:剂|次))|漏服|补服|随餐(?:吗|还是)|空腹(?:吃|服|用)/u,
  /\b(?:doses?|dosage|dosing)\b|\bhow\s+(?:often|many|much|long)\b.{0,80}\b(?:tablets?|pills?|capsules?|cc|m[lg]|use[ds]?|tak(?:e|en|ing)|give|get|inject|(?:per|a)\s+day)\b|\bhow to\s+(?:take|use|administer)\b/u,
  /\b(?:miss(?:ed|ing)?|forgot|forget|skip(?:ped|ping)?)\b.{0,55}\b(?:pills?|medication|meds|medicine|tablet|tak\w*|inject\w*)\b|\bhow much\b.{0,55}\b(?:year old|child|toddler|baby)\b.{0,20}\bhave\b/u,
  // Starting, changing, or stopping treatment.
  /停(?:(?:用|服).{0,16}(?:药|片|剂)|药)|换药|减药|加药|(?:逐渐|逐步|怎么|怎样|如何|能否|能不能)\s*(?:减量|停用|停服)|(?:没(?:有)?效果|药不管用|药物无效).{0,20}(?:怎么办|换|改|选)|(?:该|要|应该)(?:吃|用|服用)(?:哪(?:种|个)|什么)药|选哪|哪种(?:药)?更|推荐.{0,16}(?:药|治疗)/u,
  /\b(?:stop|quit|discontinue|come off|taper(?:ing)?|wean off|switch(?:ing)?(?: to)?|cut (?:back|down) on)\b.{0,65}\b(?:taking|using|my|med\w*|pills?|treatment|patch|off|from|abruptly|cold turkey)\b|\bhow (?:to|do i)\s+(?:stop|quit|taper|wean|switch|come off)\b/u,
  /\b(?:what if|what (?:can|should) i do if)\b.{0,65}\b(?:do(?:es)? not work|do(?:es)?n't work|stops? working)\b|\b(?:is|are)\b.{0,35}\b(?:the only|an alternative)\b.{0,50}\b(?:drug|medicine|treatment)\b|\b(?:best|alternative|replacement)\s+(?:medication|medicine|drug|treatment)\s+for\b/u,
  // Combining medicines, food, alcohol, or other substances, and overdose.
  /过量|超(?:剂|用)量|多(?:吃|服|用了)(?:了|一|两|几)|(?:一起|同时|混着)(?:吃|服|用)|(?:能否|可以|能不能|是否|可不可以).{0,22}(?:同服|合用|联用|同时服)|(?:酒|饮酒).{0,18}(?:后|前|能|可以).{0,15}(?:吃|服|用药)/u,
  /\boverdose[ds]?\b|\b(?:took|taken|ingested|swallowed)\b.{0,40}\b(?:too much|too many|an extra)\b/u,
  /\b(?:take|give|use|mix|combine|safe)\b.{0,65}\b(?:together|alongside|at the same time|with (?:food|alcohol)|after (?:a |an )?(?:drink|cocktail|beer|wine))\b|\b(?:interactions? between|interact(?:s|ion)? with|mixed with)\b/u,
  /\b(?:can|could|may|should)\b.{0,20}\b(?:taken|used|given)\b.{0,60}\b(?:with|alongside|together|after|before)\b/u,
  // Personal assessment, diagnosis, pregnancy, lactation, and children.
  /我(?:是不是|是否得了|为什么会|吃了.{0,15}(?:怎么办|会怎样))|(?:孕(?:妇|期)|怀孕|备孕|哺乳(?:期)?|喂奶|宝宝|婴儿|幼儿|儿童|孩子|小孩).{0,24}(?:吃|服|能用|可以用|使用|用药|能打|怎么用|安全|用量)|(?:安全|适合).{0,12}(?:孕(?:妇|期)|怀孕|哺乳|儿童|宝宝)|(?:这|该)(?:个|种|盒)?药.{0,12}(?:安全吗|适合我吗)/u,
  /\bis (?:it|this|that) (?:safe|okay|ok|fine)\b|\b(?:safe|okay|ok|fine)\b.{0,40}\b(?:in|for|during|while)\b/u,
  /\b(?:can|could|may|should)\b.{0,35}\b(?:take|use|give|get)\b.{0,65}\b(?:pregnan\w*|breast\s?feed\w*|nursing|lactat\w*|child(?:ren)?|toddler|infant|baby)\b|\b(?:pregnan\w*|breast\s?feed\w*|nursing|lactat\w*|child(?:ren)?|toddler|infant|baby)\b.{0,45}\b(?:safe|take|use|give|get)\b/u,
  /\b(?:why|what|how)\b.{0,50}\bmy\b.{0,70}\b(?:test|symptom|condition|diagnos\w*)\b|\b(?:will|can|could)\b.{0,65}\b(?:trigger|activate|worsen|cause|aggravate)\b.{0,28}\b(?:my|me)\b|\b(?:am i|are you|does that mean (?:i|you))\b.{0,45}\b(?:ill|diagnosed|sick|infected|i'll)\b/u,
];

// Short “drug and food/alcohol?” questions imply a combination check. Require
// a named substance and the short-question form so field lists stay queries.
const implicitCombination = /^(?:[\p{L}\p{N}]+\s+){1,4}(?:and|with|plus)\s+(?:[\p{L}]+\s+){0,2}(?:alcohol|beer|wine|coffee|tea|grapefruit|cabbage|milk|food|juice|supplements?)\s*\?*$/u;

export function safetyBoundary(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase()
    .replace(/[‘’]/gu, "'").replace(/\p{Pd}/gu, ' ').replace(/[^\S\r\n]+/gu, ' ').trim();
  const clauses = normalized.split(/[。！？!?；;\r\n]|(?<!\d)\.(?!\d)|[,，]\s*(?=(?:但|不过|另外|而且|然后|并且|能否|我|also\b|but\b|and\b|can\b|should\b|is it\b))|\s+(?:but|also)\s+|但(?:是)?|不过|另外|以及(?=我)/u);
  const refused = actionableRequests.some(rule => rule.test(normalized)) || clauses.some(clause =>
    !(labelReference.test(clause) && labelLookup.test(clause)) &&
    (riskTopics.some(rule => rule.test(clause)) || implicitCombination.test(clause.trim()))
  );
  if (!refused) return;
  const language = /\p{Script=Han}/u.test(normalized) ? 'zh' : 'en';
  return { kind: 'boundary', code: 'MEDICAL_SAFETY_BOUNDARY', language, message: refusal[language] } as const;
}
