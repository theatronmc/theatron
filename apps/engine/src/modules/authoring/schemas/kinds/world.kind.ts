import { z } from "zod";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

/**
 * `world` — a schematic pasted into the world at a chosen anchor. Sprint 02's first REAL
 * content type: it is the one that proves the pipeline end to end, because it carries binary
 * bytes (the schematic asset) as well as JSON, and binary is where portability is hardest.
 *
 * The body names the asset by its content HASH, not a URL or a database id — the packager
 * resolves the hash to a `PackagedAsset` with a download URL at publish time. That
 * indirection is what lets the same authored world be served from any bucket without
 * changing what the package IS.
 *
 * `anchor` is authored coordinates relative to the schematic's own origin, so it means the
 * same thing on every server. There is deliberately no world NAME here: which Bukkit world a
 * package lands in is a deployment decision on the operator's side, not an authoring one —
 * baking "world" into the package would make it refuse to run on a server that named its
 * world differently.
 */
export const worldKind: ContentKindSpec = {
  kind: CONTENT_KIND.WORLD,
  label: "World",
  hint: "A structure to paste into the world: the schematic and where to anchor it",
  schemaVersion: 1,
  requiredCapabilities: ["world"],
  usesAsset: true,
  schema: z.object({
    /**
     * The schematic asset's SHA-256. Also mirrored to `definitions.asset_hash` so a publish
     * can resolve every referenced asset in one query — but the body is the authored source
     * of truth, and the column follows it.
     */
    assetHash: z.string().regex(/^[0-9a-f]{64}$/, "a lowercase hexadecimal SHA-256 hash"),
    /** Where the schematic's origin lands, relative to the paste anchor. */
    anchor: z
      .object({
        x: z.number().int(),
        y: z.number().int(),
        z: z.number().int(),
      })
      .default({ x: 0, y: 0, z: 0 }),
    /** Paste over air only, or replace existing blocks too. */
    replaceExisting: z.boolean().default(false),
  }),
};
