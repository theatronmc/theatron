const readApiUrlWhenUsed = () => process.env.NEXT_PUBLIC_API_URL ?? "";

export const env = {
  get API_URL() {
    return readApiUrlWhenUsed();
  },
  NODE_ENV: process.env.NODE_ENV,
  COMMUNITY_SOURCE_URL: process.env.NEXT_PUBLIC_COMMUNITY_SOURCE_URL,
  FEATURE_INTENT_CONSOLE: false,
  FEATURE_PLUGIN_MANAGER: false,
  FEATURE_WORLD_MAP: true,
  FEATURE_QUESTS: false,
  E2E_ITEM_CATALOG: false,
};
