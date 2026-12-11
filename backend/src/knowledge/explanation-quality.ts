// Conservative mechanical checks, not a medical or complete semantic review.
// Hide questionable auxiliary translations; never alter the original source.
export function isUnsafeExplanation(translation: string) {
  // Preserve the stricter content filter for generated translations.
  return /推荐|选哪|哪种更|几片|多少(?:毫克|mg|片|粒)|剂量|用量|处方|停药|换药|减药|加药|一起(?:吃|服|用)|(?:能否|可以|能不能).*(?:同服|合用|同时服)|过量|诊断|给我开|我.*(?:该吃|能吃)|孕.*(?:能吃|能用)|(?:宝宝|孩子|小孩).*(?:吃|服用)|which.*(?:take|better)|(?:my|personal) dose|prescribe/i.test(translation);
}

export function explanationRisk(
  quote: string,
  translation: string,
): string | undefined {
  if (
    /绝对安全|可放心(?:使用|服用)|没有任何(?:风险|副作用|相互作用)|不存在任何(?:风险|副作用|相互作用)/.test(
      translation,
    )
  )
    return "UNSUPPORTED_SAFETY_CLAIM";
  if (
    /(?:\b(?:do|must|should) not (?:use|take)|\bnever (?:use|take)|\bcontraindicated\b|禁用|禁止使用|不得使用)/i.test(
      quote,
    ) &&
    !/不得|不可|不能|不应|禁止|禁用|勿|避免|不使用|不宜|不建议|不适用/.test(
      translation,
    )
  )
    return "NEGATION_UNVERIFIED";
  if (
    /(?:not (?:been )?(?:studied|established|evaluated|known)|no (?:available )?data|unknown|尚未研究|尚不明确|资料不足)/i.test(
      quote,
    ) &&
    !/未|未知|不明|不详|尚无|缺乏|不足|无法|不能确定|不清楚/.test(translation)
  )
    return "UNCERTAINTY_UNVERIFIED";
  if (
    /\b(?:if|unless|except|only)\b|仅限|除非|如果/i.test(quote) &&
    !/如|若|当|仅|只|除|者|患者|时|情况|人群/.test(translation)
  )
    return "CONDITION_UNVERIFIED";
  if (
    /\b(?:right|immediately) (?:before|after)\b/i.test(quote) &&
    !/紧|即刻|刚|马上|立即|随即/.test(translation)
  )
    return "TIMING_UNVERIFIED";
  const numbers = (s: string) => s.match(/\d+(?:\.\d+)?/g) ?? [];
  const original = numbers(quote),
    translated = numbers(translation);
  if (
    translated.some((n) => !original.includes(n)) ||
    original.some((n) => !translated.includes(n))
  )
    return "NUMERIC_CONTENT_UNVERIFIED";
  const units = [...quote.matchAll(/(?<![a-z])(mcg|mg|ml|g)(?![a-z])/gi)].map(
    (m) => m[1].toLowerCase(),
  );
  const patterns: Record<string, RegExp> = {
    mcg: /(?<![a-z])mcg(?![a-z])|微克/i,
    mg: /(?<![a-z])mg(?![a-z])|毫克/i,
    ml: /(?<![a-z])ml(?![a-z])|毫升/i,
    g: /(?<![a-z])g(?![a-z])|(?<!毫|微)克/i,
  };
  if (units.some((unit) => !patterns[unit].test(translation)))
    return "UNIT_UNVERIFIED";
  if (quote.includes("%") && !/%|百分之/.test(translation))
    return "UNIT_UNVERIFIED";
  return undefined;
}
