import { flowGraphKind } from "./kinds/flow-graph.kind.ts";
import { BadRequestException, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { z } from "zod";
import type { ContentKindDescriptor } from "@apeyron-engineering/shared-types";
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

@Injectable()
export class ContentKindRegistry {
  private readonly specs = new Map<string, ContentKindSpec>();
  private readonly descriptors: ContentKindDescriptor[];

  constructor() {
    for (const spec of REGISTERED) {
      if (this.specs.has(spec.kind)) {
        throw new Error(`Duplicate content kind registered: "${spec.kind}"`);
      }
      this.specs.set(spec.kind, spec);
    }
    this.descriptors = REGISTERED.map((spec) => ({
      kind: spec.kind,
      label: spec.label,
      hint: spec.hint,
      schemaVersion: spec.schemaVersion,
      jsonSchema: z.toJSONSchema(spec.schema),
      requiredCapabilities: spec.requiredCapabilities,
      singleton: spec.singleton ?? false,
      usesAsset: spec.usesAsset ?? false,
      dependencies: spec.dependencies ?? [],
      ...(spec.publicationScope ? { publicationScope: spec.publicationScope } : {}),
    }));
  }

  describe(): ContentKindDescriptor[] {
    return this.descriptors;
  }

  get(kind: string): ContentKindSpec {
    const spec = this.specs.get(kind);
    if (!spec) {
      throw new BadRequestException(
        `Unknown content kind "${kind}". Known kinds: ${[...this.specs.keys()].join(", ")}.`,
      );
    }
    return spec;
  }

  has(kind: string): boolean {
    return this.specs.has(kind);
  }

  assertOwner(kind: string, owner: "definition" | "placement" | "component"): void {
    const spec = this.get(kind);
    if (spec.allowedOwners && !spec.allowedOwners.includes(owner)) {
      throw new BadRequestException(`The content kind "${kind}" cannot be saved as a ${owner}.`);
    }
  }

  names(): string[] {
    return [...this.specs.keys()];
  }

  validate(kind: string, body: unknown): Record<string, unknown> {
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

  safeValidate(
    kind: string,
    body: unknown,
  ):
    | { ok: true; body: Record<string, unknown> }
    | { ok: false; issues: Array<{ path: string; message: string; code: string }> } {
    const spec = this.get(kind);
    const result = spec.schema.safeParse(body);
    if (!result.success) {
      return {
        ok: false,
        issues: result.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
          code: i.code === "custom" && typeof i.params?.code === "string" ? i.params.code : i.code,
        })),
      };
    }
    const parsed = result.data as Record<string, unknown>;
    return { ok: true, body: spec.normalize?.(parsed) ?? parsed };
  }

  schemaVersionOf(kind: string): number {
    return this.get(kind).schemaVersion;
  }

  supportsStoredVersion(kind: string, schemaVersion: number): boolean {
    const spec = this.get(kind);
    return schemaVersion === spec.schemaVersion;
  }

  projectStored(
    kind: string,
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

  extractDependencies(kind: string, body: Record<string, unknown>) {
    return this.get(kind).extractDependencies?.(body) ?? [];
  }
}
