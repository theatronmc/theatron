/**
 * A fact about the release catalog, emitted by CORE and consumed by GATEWAY (sprint 20,
 * ADR-0039). Same producer-defines-the-event direction as {@link ../events/server.events.ts}:
 * CORE knows a release was published and nothing about who is connected; GATEWAY, which holds
 * the live links, decides that fact means pushing `plugin.update` to the eligible servers. The
 * push is TARGETED per server (MC + protocol + semver-newer), computed by the listener — the
 * event only says "this build, for these Minecraft versions, is now live". Delete GATEWAY
 * tomorrow and CORE still compiles.
 *
 * The payload is self-sufficient (a listener never re-reads the catalog): the version pre-filters
 * nothing on its own, and `minecraftVersions` lets the listener skip servers a 1.21.8-only build
 * can never reach before it does any per-server resolution.
 */

/** A live (non-yanked) plugin release was published. */
export const PLUGIN_RELEASE_PUBLISHED = "core.plugin-release.published";

export interface PluginReleasePublishedEvent {
  /** The exact SemVer published (the resolution confirms this is the newest for a server). */
  version: string;
  channel: string;
  /** The MC versions this build lists — the listener's cheap pre-filter over connected servers. */
  minecraftVersions: string[];
}
