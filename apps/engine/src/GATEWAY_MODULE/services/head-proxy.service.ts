import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import sharp from "sharp";
import type { PlayerHead } from "@apeyron-engineering/shared-types";

/**
 * Resolves a player/NPC avatar HEAD through the engine, never the browser (ADR-0030).
 *
 * ## Why the engine proxies it
 *
 * Three concrete reasons, not neatness: it keeps in-game player uuids off a third-party host on
 * every 2s poll; it satisfies a strict CSP (no per-poll cross-host image loads from the web); and
 * it lets us cache by key. Heads are resolved ONLY for currently in-game players, never persisted,
 * and never joined across sources — presence, not a profile.
 *
 * ## Which service, and why by uuid vs name
 *
 * A version-4 uuid is a real Mojang account, so Crafatar renders its face (rename-proof). A
 * version-3 uuid is an OFFLINE-mode uuid (name-derived) that Crafatar can only answer with Steve —
 * so for those, and for a bare name, we resolve by NAME via mc-heads, which accepts usernames and
 * works on cracked servers. An unknown key degrades to a default Steve head rather than an error.
 *
 * ## No SSRF
 *
 * Only a strict version-4 uuid ever reaches Crafatar's URL, and only a `[A-Za-z0-9_]{1,16}` name
 * ever reaches mc-heads (else the literal `MHF_Steve`). No caller-supplied string is interpolated
 * into an outbound URL without passing one of those two whitelists first.
 *
 * ## Bedrock players (ADR-0147 §8)
 *
 * A Floodgate uuid (`00000000-0000-0000-xxxx-xxxxxxxxxxxx`) carries the player's Xbox id in its
 * low 64 bits, and no Mojang service knows it. Floodgate uploads the Bedrock skin to GeyserMC,
 * which returns it as a signed Java texture: the skin API answers the texture `hash`, the face is
 * cropped from `textures.minecraft.net`. Only a digits-only xuid and a 64-hex hash are ever
 * interpolated. mc-heads is not used for hashes: it answers some face for any hash, so a miss
 * could not be told from a hit (Sprint 194.0 spike §6). Any failure falls through to the chain.
 */
@Injectable()
export class HeadProxyService {
  private readonly logger = new Logger(HeadProxyService.name);
  private readonly cache = new Map<string, { head: PlayerHead; at: number }>();

  private static readonly SIZE = 64;
  private static readonly TTL_MS = 6 * 60 * 60 * 1000; // a skin rarely changes within a session
  private static readonly MAX = 512;
  private static readonly TIMEOUT_MS = 4000;

  async resolve(key: string, name?: string): Promise<PlayerHead> {
    const cacheKey = `${key}|${name ?? ""}`;
    const hit = this.cache.get(cacheKey);
    if (hit) {
      if (Date.now() - hit.at < HeadProxyService.TTL_MS) {
        // LRU touch: re-insert so a hot face moves to the newest end and is evicted last.
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, hit);
        return hit.head;
      }
      // Expired — drop it now rather than let it occupy a slot until something overwrites it.
      this.cache.delete(cacheKey);
    }

    const xuid = floodgateXuid(key);
    if (xuid) {
      const head = await this.bedrockHead(xuid);
      if (head) {
        this.put(cacheKey, head);
        return head;
      }
    }

    // Try each candidate in turn: primary service, then a fallback service, then a real Steve
    // face. Only a TOTAL outbound failure (every candidate unreachable) falls through to the dot,
    // so one dead service or an unknown skin never blanks the map.
    for (const url of avatarUrls(key, name)) {
      const head = await this.fetchImage(url);
      if (head) {
        this.put(cacheKey, head);
        return head;
      }
    }
    throw new NotFoundException("Head not available");
  }

  /** A Bedrock player's face from their GeyserMC-uploaded skin, or `null` so the chain continues. */
  private async bedrockHead(xuid: string): Promise<PlayerHead | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HeadProxyService.TIMEOUT_MS);
    try {
      const skinRes = await fetch(`https://api.geysermc.org/v2/skin/${xuid}`, { signal: controller.signal });
      if (!skinRes.ok) return null;
      const skin = (await skinRes.json()) as { hash?: unknown; is_steve?: unknown };
      if (skin.is_steve === true) return null;
      if (typeof skin.hash !== "string" || !/^[0-9a-f]{64}$/.test(skin.hash)) return null;
      const textureRes = await fetch(`https://textures.minecraft.net/texture/${skin.hash}`, {
        signal: controller.signal,
      });
      // Stale uploads disappear from the texture host; a 404 is a normal miss, not an error.
      if (!textureRes.ok) return null;
      const bytes = await cropHead(Buffer.from(await textureRes.arrayBuffer()), HeadProxyService.SIZE);
      return { bytes: bytes.toString("base64"), contentType: "image/png" };
    } catch (err) {
      this.logger.warn(`bedrock head failed (xuid ${xuid}): ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fetch one URL. Returns `null` (not throws) on any failure, so the caller tries the next. */
  private async fetchImage(url: string): Promise<PlayerHead | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HeadProxyService.TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`avatar service responded ${res.status}`);
      const contentType = res.headers.get("content-type") ?? "image/png";
      const bytes = Buffer.from(await res.arrayBuffer()).toString("base64");
      return { bytes, contentType };
    } catch (err) {
      // A missing face is a cosmetic miss — log and let the caller try the next candidate.
      this.logger.warn(`head fetch failed (${url}): ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private put(cacheKey: string, head: PlayerHead): void {
    // Cheap LRU bound — a cache hit re-inserts the key in resolve(), so the FIRST key in insertion
    // order is the least-recently-used. The cache is a courtesy over the browser's image cache.
    if (this.cache.size >= HeadProxyService.MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, { head, at: Date.now() });
  }
}

/** Pixel size requested from the avatar services — a small face is all a map dot needs. */
const HEAD_SIZE = 64;

/**
 * The ordered outbound candidates — the ONLY place a key/name becomes a request. Each is tried in
 * turn until one answers, so a single dead service does not blank the head:
 *  1. an online uuid → Crafatar (canonical, rename-proof), then mc-heads by the same uuid;
 *  2. a valid name → mc-heads by name (covers offline uuids and rename cases);
 *  3. `MHF_Steve` via mc-heads — a real default face, so only a TOTAL outbound failure gives a dot.
 * Only a strict uuid or an `[A-Za-z0-9_]{1,16}` name is ever interpolated — no SSRF surface.
 */
function avatarUrls(key: string, name?: string): string[] {
  const urls: string[] = [];
  if (isOnlineUuid(key)) {
    urls.push(`https://crafatar.com/avatars/${key}?size=${HEAD_SIZE}&overlay&default=MHF_Steve`);
    urls.push(`https://mc-heads.net/avatar/${key}/${HEAD_SIZE}`);
  }
  const who = name && /^[A-Za-z0-9_]{1,16}$/.test(name) ? name : null;
  if (who) urls.push(`https://mc-heads.net/avatar/${encodeURIComponent(who)}/${HEAD_SIZE}`);
  urls.push(`https://mc-heads.net/avatar/MHF_Steve/${HEAD_SIZE}`);
  return urls;
}

/**
 * The Xbox id of a Floodgate uuid (`new UUID(0, xuid)`: the high 64 bits are zero) as a decimal
 * string, or `null` for any other key. Digits only, so it is safe to interpolate.
 */
export function floodgateXuid(key: string): string | null {
  const m = /^0{8}-?0{4}-?0{4}-?([0-9a-f]{4})-?([0-9a-f]{12})$/i.exec(key);
  if (!m) return null;
  const xuid = BigInt(`0x${m[1]}${m[2]}`);
  return xuid > 0n ? xuid.toString(10) : null;
}

/** Face (8,8) with the hat layer (40,8) over it, scaled without smoothing to `size` px. */
export async function cropHead(skinPng: Buffer, size: number): Promise<Buffer> {
  const face = await sharp(skinPng).extract({ left: 8, top: 8, width: 8, height: 8 }).png().toBuffer();
  const hat = await sharp(skinPng).extract({ left: 40, top: 8, width: 8, height: 8 }).png().toBuffer();
  const layered = await sharp(face)
    .composite([{ input: hat }])
    .png()
    .toBuffer();
  return sharp(layered).resize(size, size, { kernel: "nearest" }).png().toBuffer();
}

/** version-4 uuid = a Mojang account; version 3 = an offline-mode (name-derived) uuid. */
function isOnlineUuid(key: string): boolean {
  const m = /^[0-9a-f]{8}-?[0-9a-f]{4}-?([0-9a-f])[0-9a-f]{3}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.exec(key);
  return m?.[1] === "4";
}
