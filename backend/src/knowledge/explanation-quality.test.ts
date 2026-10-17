import { expect, it } from "vitest";
import { explanationRisk } from "./explanation-quality";

it.each([
  [
    "Do not use right before or after heart surgery.",
    "在心脏手术之前或之后请勿使用。",
    "TIMING_UNVERIFIED",
  ],
  ["A concentration of 5% is specified.", "指定浓度为5。", "UNIT_UNVERIFIED"],
  [
    "Do not use if allergic to this product.",
    "对本品过敏者可以使用。",
    "NEGATION_UNVERIFIED",
  ],
  [
    "Use only if the stated conditions apply.",
    "所有人都适用。",
    "CONDITION_UNVERIFIED",
  ],
  [
    "Interactions have not been studied.",
    "没有相互作用。",
    "UNCERTAINTY_UNVERIFIED",
  ],
  [
    "Each tablet contains 200 mg of ingredient.",
    "每片含20毫克成分。",
    "NUMERIC_CONTENT_UNVERIFIED",
  ],
  [
    "Each tablet contains 200 mg of ingredient.",
    "每片含成分。",
    "NUMERIC_CONTENT_UNVERIFIED",
  ],
  [
    "Each tablet contains 200 mg of ingredient.",
    "每片含200克成分。",
    "UNIT_UNVERIFIED",
  ],
  [
    "Read the original source for warnings.",
    "没有任何风险。",
    "UNSUPPORTED_SAFETY_CLAIM",
  ],
])(
  "hides clearly unverifiable auxiliary interpretation: %s",
  (quote, translation, expected) => {
    expect(explanationRisk(quote, translation)).toBe(expected);
  },
);
it.each([
  [
    "Do not use right before or after heart surgery.",
    "在紧接心脏手术之前或之后请勿使用。",
  ],
  ["Each tablet contains 200mg of ingredient.", "每片含200mg成分。"],
  ["Do not use if allergic to this product.", "对本品过敏者禁用。"],
  ["Use only if the stated conditions apply.", "仅在符合所述条件时使用。"],
  ["Interactions have not been studied.", "相互作用尚未研究。"],
  ["Each tablet contains 200 mg of ingredient.", "每片含200毫克成分。"],
])(
  "retains mechanically consistent interpretation: %s",
  (quote, translation) => {
    expect(explanationRisk(quote, translation)).toBeUndefined();
  },
);
