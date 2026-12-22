import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import sharp from "sharp";
import type { PlayerHead } from "@apeyron-engineering/shared-types";

@Injectable()
export class HeadProxyService {
  private readonly logger = new Logger(HeadProxyService.name);
  private readonly cache = new Map<string, { head: PlayerHead; at: number }>();

  private static readonly SIZE = 64;
  private static readonly TTL_MS = 6 * 60 * 60 * 1000;
  private static readonly MAX = 512;
  private static readonly TIMEOUT_MS = 4000;

  async resolve(key: string, name?: string): Promise<PlayerHead> {
    const cacheKey = `${key}|${name ?? ""}`;
    const hit = this.cache.get(cacheKey);
    if (hit) {
      if (Date.now() - hit.at < HeadProxyService.TTL_MS) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, hit);
        return hit.head;
      }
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

    for (const url of avatarUrls(key, name)) {
      const head = await this.fetchImage(url);
      if (head) {
        this.put(cacheKey, head);
        return head;
      }
    }
    throw new NotFoundException("Head not available");
  }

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
      this.logger.warn(`head fetch failed (${url}): ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private put(cacheKey: string, head: PlayerHead): void {
    if (this.cache.size >= HeadProxyService.MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, { head, at: Date.now() });
  }
}

const HEAD_SIZE = 64;

function avatarUrls(key: string, name?: string): string[] {
  const urls: string[] = [];
  if (isOnlineUuid(key)) {
    urls.push(`https://crafatar.com/avatars/${key}?size=${HEAD_SIZE}&overlay&default=MHF_Steve`);
    urls.push(`https://mc-heads.net/avatar/${key}/${HEAD_SIZE}`);
  }
  const who = name && /^\w{1,16}$/.test(name) ? name : null;
  if (who) urls.push(`https://mc-heads.net/avatar/${encodeURIComponent(who)}/${HEAD_SIZE}`);
  urls.push(`https://mc-heads.net/avatar/MHF_Steve/${HEAD_SIZE}`);
  return urls;
}

export function floodgateXuid(key: string): string | null {
  const m = /^0{8}-?0{4}-?0{4}-?([0-9a-f]{4})-?([0-9a-f]{12})$/i.exec(key);
  if (!m) return null;
  const xuid = BigInt(`0x${m[1]}${m[2]}`);
  return xuid > 0n ? xuid.toString(10) : null;
}

export async function cropHead(skinPng: Buffer, size: number): Promise<Buffer> {
  const face = await sharp(skinPng).extract({ left: 8, top: 8, width: 8, height: 8 }).png().toBuffer();
  const hat = await sharp(skinPng).extract({ left: 40, top: 8, width: 8, height: 8 }).png().toBuffer();
  const layered = await sharp(face)
    .composite([{ input: hat }])
    .png()
    .toBuffer();
  return sharp(layered).resize(size, size, { kernel: "nearest" }).png().toBuffer();
}

function isOnlineUuid(key: string): boolean {
  const m = /^[0-9a-f]{8}-?[0-9a-f]{4}-?([0-9a-f])[0-9a-f]{3}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.exec(key);
  return m?.[1] === "4";
}
