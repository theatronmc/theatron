import { Injectable } from "@nestjs/common";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import {
  GESTURE_SET_COMPILER_VERSION,
  GESTURE_TALK_ID,
  gestureCatalogEntry,
  type ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";

/**
 * The Bundled Gesture Catalog sources (one zip per clip plus `sources.json`), relative to the
 * engine's working directory. `bun run gesture:prepare` and the engine build write them here.
 */
const GESTURE_SOURCE_DIRECTORY = "dist/gesture";
const MAX_GESTURE_SOURCES = 16;

interface BundledSource {
  sha256: string;
  sizeBytes: number;
  /** The one clip the bundle carries: what a gesture pack selects (Sprint 150). */
  clipId: string;
}

@Injectable()
export class GesturePackInputService {
  private readonly retainedSources = new Set<string>();
  constructor(private readonly s3: S3Service) {}

  /**
   * The Gesture a tenant's pack carries: the bundled clip sources it may use — every clip but those
   * a pack it does not hold locks (Sprint 150); Talk is never sold, so every pack has it — and the
   * compiler version. Its pixel models are skin-independent, so no NPC skin enters the pack input
   * (ADR-0112).
   */
  async capture(locked: { has(clipId: string): boolean }) {
    const included = (await this.bundledSources()).filter(({ clipId }) => !locked.has(clipId));
    return {
      clipIds: included.map(source => source.clipId),
      gesture: {
        compilerVersion: GESTURE_SET_COMPILER_VERSION,
        sources: included.map(({ sha256, sizeBytes }) => ({
          sha256,
          sizeBytes,
          sourceKey: `gesture-sources/v1/${sha256}.zip`,
        })),
      },
    };
  }

  async retain(input: ResourcePackBuildInput["gesture"]): Promise<void> {
    for (const source of input?.sources ?? []) {
      if (this.retainedSources.has(source.sha256)) continue;
      const path = resolve(GESTURE_SOURCE_DIRECTORY, `${source.sha256}.zip`);
      if ((await stat(path)).size !== source.sizeBytes)
        throw this.failure("source-integrity", "Bundled source size changed during capture");
      const bytes = await readFile(path);
      if (createHash("sha256").update(bytes).digest("hex") !== source.sha256)
        throw this.failure("source-integrity", "Bundled source changed during capture");
      await this.s3.uploadPrivate({ buffer: bytes, contentType: "application/zip" }, source.sourceKey);
      if (this.retainedSources.size >= 128) this.retainedSources.clear();
      this.retainedSources.add(source.sha256);
    }
  }

  /** Reads `sources.json`: one entry per catalog clip bundle, ordered by digest, naming its clip. */
  private async bundledSources(): Promise<BundledSource[]> {
    try {
      const path = resolve(GESTURE_SOURCE_DIRECTORY, "sources.json");
      if ((await stat(path)).size > 4096) throw new Error("metadata size");
      const metadata = JSON.parse(await readFile(path, "utf8"));
      const sources: unknown = metadata.sources;
      if (
        metadata.compilerVersion !== GESTURE_SET_COMPILER_VERSION ||
        !Array.isArray(sources) ||
        sources.length < 1 ||
        sources.length > MAX_GESTURE_SOURCES
      )
        throw new Error("source metadata");
      const bundled = sources.map((source: unknown, index): BundledSource => {
        const { sha256, sizeBytes, clipId } = (source ?? {}) as Record<string, unknown>;
        if (
          typeof sha256 !== "string" ||
          !/^[a-f0-9]{64}$/.test(sha256) ||
          (index > 0 && (sources[index - 1] as { sha256: string }).sha256 >= sha256) ||
          !Number.isSafeInteger(sizeBytes) ||
          (sizeBytes as number) < 1 ||
          (sizeBytes as number) > 32 * 1024 * 1024 ||
          typeof clipId !== "string" ||
          !gestureCatalogEntry(clipId)
        )
          throw new Error("source metadata");
        return { sha256, sizeBytes: sizeBytes as number, clipId };
      });
      // One bundle per catalog clip, Talk among them: every pack must carry it.
      const clipIds = new Set(bundled.map(({ clipId }) => clipId));
      if (clipIds.size !== bundled.length || !clipIds.has(GESTURE_TALK_ID)) throw new Error("source metadata");
      return bundled;
    } catch {
      throw this.failure(
        "bundled-source",
        "The bundled Gesture sources are missing; run `bun run gesture:prepare`",
      );
    }
  }

  private failure(code: string, message: string): RuntimeCompilationError {
    return new RuntimeCompilationError([
      { code: `gesture.${code}`, path: "gesture", message },
    ]);
  }
}
