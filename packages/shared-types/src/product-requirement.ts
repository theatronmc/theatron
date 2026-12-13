import type { FeatureKey, FeatureValue } from "./features";

export type ProductRequirement =
  | { kind: "extension"; id: string; range: string }
  | { kind: "feature"; key: FeatureKey; value: FeatureValue }
  | { kind: "product"; slug: string }
  | { kind: "plugin"; min: string }
  | { kind: "target"; any: string[] }
  | { kind: "binding"; family: string; subjectKey: string; label: string };
