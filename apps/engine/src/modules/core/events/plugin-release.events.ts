export const PLUGIN_RELEASE_PUBLISHED = "core.plugin-release.published";

export interface PluginReleasePublishedEvent {
  version: string;
  channel: string;
  minecraftVersions: string[];
}
