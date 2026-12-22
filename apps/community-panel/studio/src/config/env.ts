export const env = {
  // A getter, so the value is read when used: the discovery route's test sets it after loading.
  get API_URL() {
    return process.env.NEXT_PUBLIC_API_URL!;
  },
  NODE_ENV: process.env.NODE_ENV,
  COMMUNITY_SOURCE_URL: process.env.NEXT_PUBLIC_COMMUNITY_SOURCE_URL,
  FEATURE_INTENT_CONSOLE: false,
  FEATURE_PLUGIN_MANAGER: false,
  FEATURE_WORLD_MAP: true,
  FEATURE_QUESTS: false,
  E2E_ITEM_CATALOG: false,
};
