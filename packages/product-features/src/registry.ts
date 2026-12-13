export type ProductFeatureStage = "hidden" | "preview" | "coming-soon" | "released";

export function createRegistry<K extends string>(features: Record<K, { stage: ProductFeatureStage }>) {
  const overrides = new Map<K, ProductFeatureStage>();

  function stage(key: K) {
    return overrides.get(key) ?? features[key].stage;
  }

  function available(key: K, options: { preview?: boolean } = {}) {
    const current = stage(key);
    return current === "released" || (current === "preview" && options.preview === true);
  }

  function visible(key: K, options: { preview?: boolean } = {}) {
    return stage(key) === "coming-soon" || available(key, options);
  }

  function overrideForTests(values: Partial<Record<K, ProductFeatureStage>>) {
    if (process.env.NODE_ENV !== "test") throw new Error("Product feature stages can only be overridden in tests.");
    for (const key of Object.keys(features) as K[]) {
      const value = values[key];
      if (value) overrides.set(key, value);
    }
  }

  return { stage, available, visible, overrideForTests };
}
