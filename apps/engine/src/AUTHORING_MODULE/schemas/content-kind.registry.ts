import { flowGraphKind } from "./kinds/flow-graph.kind.ts";
import { BadRequestException, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { z } from "zod";
import type { ContentKind, ContentKindDescriptor } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "./content-kind.ts";
import { worldKind } from "./kinds/world.kind.ts";
import { gamemodeKind } from "./kinds/gamemode.kind.ts";
import { npcKind } from "./kinds/npc.kind.ts";
import { regionKind } from "./kinds/region.kind.ts";
import { serverSettingsKind } from "./kinds/server-settings.kind.ts";
import { resourcePackKind } from "./kinds/resource-pack.kind.ts";
import { globalFlowKind } from "./kinds/global-flow.kind.ts";
import { flowBookKind } from "./kinds/flow-book.kind.ts";
import { flowPageKind } from "./kinds/flow-page.kind.ts";
import { worldPointKind } from "./kinds/world-point.kind.ts";
import { itemDefinitionKind } from "./kinds/item-definition.kind.ts";
import { marketplaceNpcKind } from "./kinds/marketplace-npc.kind.ts";
import { npcRelationKind } from "./kinds/npc-relation.kind.ts";
import { variableKind } from "./kinds/variable.kind.ts";
import { questKind } from "./kinds/quest.kind.ts";
import { externalValueKind } from "./kinds/external-value.kind.ts";

/**
 * The kinds the engine ships with. Adding a content type is adding a file and one line here —
 * that single-line cost is the whole promise of the model, and the definition of done for
 * sprint 02 checks it by adding a throwaway kind and reverting it.
 */
const REGISTERED: ContentKindSpec[] = [
  worldKind,
  gamemodeKind,
  npcKind,
  regionKind,
  marketplaceNpcKind,
  npcRelationKind,
  worldPointKind,
  itemDefinitionKind,
  serverSettingsKind,
  resourcePackKind,
  globalFlowKind,
  flowBookKind,
  flowPageKind,
  flowGraphKind,
  variableKind,
  questKind,
  externalValueKind,
];

/**
 * THE REGISTRY (ADR-0014, sprint 02) — the mechanism the "author anything" claim rests on.
 *
 * It holds a zod schema per kind and does three jobs and no more: validate a body against
 * its kind, publish the kinds as JSON Schema so the web app can build a form for a kind it
 * has never heard of, and answer "does this kind exist". Nothing here branches on a specific
 * kind's name — that is the property that keeps adding a kind a one-file change.
 *
 * ## Registration is at construction, never at runtime
 *
 * A kind that existed on one replica and not another would produce packages that validate
 * here and fail there. So the set is fixed when this service is built, from a static list.
 *
 * ## The JSON Schema is computed ONCE
 *
 * `z.toJSONSchema` is deterministic, and the descriptor list is served on every dashboard
 * page load. Recomputing it per request is pure waste on a hot path, so it is built in the
 * constructor and handed out frozen.
 */
@Injectable()
export class ContentKindRegistry {
  private readonly specs = new Map<ContentKind, ContentKindSpec>();
  private readonly descriptors: ContentKindDescriptor[];

  constructor() {
    for (const spec of REGISTERED) {
      if (this.specs.has(spec.kind)) {
        // A duplicate kind would make "which schema validates this body" ambiguous, and the
        // ambiguity would be silent — last registration wins. Fail loudly at boot instead.
        throw new Error(`Duplicate content kind registered: "${spec.kind}"`);
      }
      this.specs.set(spec.kind, spec);
    }
    this.descriptors = REGISTERED.map((spec) => ({
      kind: spec.kind,
      label: spec.label,
      hint: spec.hint,
      schemaVersion: spec.schemaVersion,
      jsonSchema: z.toJSONSchema(spec.schema) as Record<string, unknown>,
      requiredCapabilities: spec.requiredCapabilities,
      singleton: spec.singleton ?? false,
      usesAsset: spec.usesAsset ?? false,
      dependencies: spec.dependencies ?? [],
      ...(spec.publicationScope ? { publicationScope: spec.publicationScope } : {}),
    }));
  }

  /** Every registered kind, as the web app consumes it. Frozen — one computation, shared. */
  describe(): ContentKindDescriptor[] {
    return this.descriptors;
  }

  /** The spec for a kind, or a 400 naming the kinds that DO exist. Never a 500. */
  get(kind: ContentKind): ContentKindSpec {
    const spec = this.specs.get(kind);
    if (!spec) {
      throw new BadRequestException(
        `Unknown content kind "${kind}". Known kinds: ${[...this.specs.keys()].join(", ")}.`,
      );
    }
    return spec;
  }

  has(kind: ContentKind): boolean {
    return this.specs.has(kind);
  }

  assertOwner(kind: ContentKind, owner: "definition" | "placement" | "component"): void {
    const spec = this.get(kind);
    if (spec.allowedOwners && !spec.allowedOwners.includes(owner)) {
      throw new BadRequestException(
        `The content kind "${kind}" cannot be saved as a ${owner}.`,
      );
    }
  }

  names(): ContentKind[] {
    return [...this.specs.keys()];
  }

  /**
   * Validate a body against its kind, returning the PARSED value (defaults applied, unknown
   * keys stripped by the schema). A failure is a 422 carrying zod's issue list, because the
   * web form is generated and needs to point at a field it did not hard-code — a bare 400
   * with "invalid" would leave it nothing to highlight.
   */
  validate(kind: ContentKind, body: unknown): Record<string, unknown> {
    const result = this.safeValidate(kind, body);
    if (!result.ok) {
      throw new UnprocessableEntityException({
        message: `The content is not valid for kind "${kind}".`,
        kind,
        issues: result.issues,
      });
    }
    return result.body;
  }

  /**
   * `validate` without throwing: the parsed, normalized body, or zod's issues by path — for callers
   * that report a refusal as diagnostics on what holds the field (Sprint 155b's place pages).
   */
  safeValidate(
    kind: ContentKind,
    body: unknown,
  ): { ok: true; body: Record<string, unknown> } | { ok: false; issues: Array<{ path: string; message: string; code: string }> } {
    const spec = this.get(kind);
    const result = spec.schema.safeParse(body);
    if (!result.success) {
      return {
        ok: false,
        issues: result.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
          // A kind's own rule names itself in `params.code`; zod calls every such rule "custom".
          code: i.code === "custom" && typeof i.params?.code === "string" ? i.params.code : i.code,
        })),
      };
    }
    const parsed = result.data as Record<string, unknown>;
    return { ok: true, body: spec.normalize?.(parsed) ?? parsed };
  }

  /** The schema version to stamp on a freshly written definition of this kind. */
  schemaVersionOf(kind: ContentKind): number {
    return this.get(kind).schemaVersion;
  }

  supportsStoredVersion(kind: ContentKind, schemaVersion: number): boolean {
    const spec = this.get(kind);
    return schemaVersion === spec.schemaVersion;
  }

  /** Validates stored data against the one current contract; no historical upgrades. */
  projectStored(
    kind: ContentKind,
    schemaVersion: number,
    body: Record<string, unknown>,
  ): { schemaVersion: number; body: Record<string, unknown> } {
    const spec = this.get(kind);
    if (!this.supportsStoredVersion(kind, schemaVersion)) {
      throw new BadRequestException(
        `Version ${schemaVersion} is not supported for "${kind}". Available version: ${spec.schemaVersion}.`,
      );
    }
    return { schemaVersion: spec.schemaVersion, body: this.validate(kind, body) };
  }

  extractDependencies(kind: ContentKind, body: Record<string, unknown>) {
    return this.get(kind).extractDependencies?.(body) ?? [];
  }
}
