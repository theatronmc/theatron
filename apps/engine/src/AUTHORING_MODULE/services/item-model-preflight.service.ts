import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  ITEM_PRESENTATION_LIMITS,
  isSupportedItemModel,
  type ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";

/**
 * Bounded byte verification before publication takes any database acceptance locks. Every model asset is
 * inspected — the base model and each Presentation Variant's model alike (ADR-0138) — against the Item's
 * presentation key, the same normalization the compiler applies to each of them.
 */
@Injectable()
export class ItemModelPreflightService {
  constructor(private readonly s3: S3Service) {}
  async validate(input: ResourcePackBuildInput): Promise<void> {
    for (const asset of input.assets) {
      const path = "items." + asset.ownerKey + ".assets." + asset.bindingId;
      if (asset.kind !== "model") continue;
      const fail = (message: string) =>
        new RuntimeCompilationError([
          { code: "resource-pack.item-model", path, message },
        ]);
      if (
        asset.mediaType !== "application/json" ||
        !Number.isSafeInteger(asset.sizeBytes) ||
        asset.sizeBytes < 1 ||
        asset.sizeBytes > ITEM_PRESENTATION_LIMITS.modelBytes
      )
        throw fail(`Item models must be JSON of at most ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB.`);
      let bytes: Buffer;
      try {
        bytes = (
          await this.s3.download(asset.sourceKey, {
            maxBytes: ITEM_PRESENTATION_LIMITS.modelBytes,
          })
        ).buffer;
      } catch {
        throw fail("The hash-bound item model could not be read.");
      }
      if (
        bytes.length !== asset.sizeBytes ||
        createHash("sha256").update(bytes).digest("hex") !== asset.sha256
      )
        throw fail(
          "Item model bytes do not match their captured hash and size.",
        );
      let model: unknown;
      try {
        model = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
      } catch {
        throw fail("Item model must contain valid UTF-8 JSON.");
      }
      const presentation = input.contentResources.find(
        (resource) => resource.key === asset.ownerKey,
      )?.body.presentation.key;
      if (!presentation || !isSupportedItemModel(model, presentation))
        throw fail(
          "Model must use supported Minecraft geometry or a generated/handheld parent; every active texture reference must resolve to an owned PNG.",
        );
    }
  }
}
