import { Injectable } from "@nestjs/common";
import {
  AUTHORED_RESOURCE,
  type AuthoringResourceDiagnostic,
  type AuthoredReference,
} from "@apeyron-engineering/shared-types";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { ContentDefinitionRepository } from "engine/modules/authoring/database/repositories/content-definition.repository.ts";
import { DefinitionRepository } from "engine/modules/authoring/database/repositories/definition.repository.ts";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import type { Definition } from "engine/modules/authoring/database/entities/definition.entity.ts";

export interface ReferenceOwner {
  resource: "definition" | "placement" | "component";
  kind: string;
  key: string;
  label: string;
  scenarioId?: string | null;
  compositionId?: string | null;
}

@Injectable()
export class ReferenceDiagnosticService {
  constructor(
    private readonly definitions: ContentDefinitionRepository,
    private readonly scenarioDefinitions: DefinitionRepository,
  ) {}

  async forBody(
    kinds: ContentKindRegistry,
    owner: ReferenceOwner,
    body: Record<string, unknown>,
  ): Promise<AuthoringResourceDiagnostic[]> {
    return this.collect(kinds, owner, body, (target, scope) => {
      if (target.resource !== AUTHORED_RESOURCE.DEFINITION) return null;
      if (scope === "same-scenario" && owner.scenarioId) {
        return this.scenarioDefinitions.findByScenarioKey(owner.scenarioId, target.key);
      }
      return this.definitions.findByKey(target.key);
    });
  }

  forBodyFromDefinitions(
    kinds: ContentKindRegistry,
    owner: ReferenceOwner,
    body: Record<string, unknown>,
    definitions: ContentDefinition[],
  ): Promise<AuthoringResourceDiagnostic[]> {
    const definitionsByKey = new Map(definitions.map((definition) => [definition.key, definition]));
    return this.collect(kinds, owner, body, (target) => definitionsByKey.get(target.key) ?? null);
  }

  private async collect(
    kinds: ContentKindRegistry,
    owner: ReferenceOwner,
    body: Record<string, unknown>,
    resolve: (
      target: AuthoredReference,
      scope: string,
    ) => Definition | ContentDefinition | null | Promise<Definition | ContentDefinition | null>,
  ): Promise<AuthoringResourceDiagnostic[]> {
    const diagnostics: AuthoringResourceDiagnostic[] = [];
    for (const dependency of kinds.extractDependencies(owner.kind, body)) {
      const target = dependency.reference;
      if (target.resource !== AUTHORED_RESOURCE.DEFINITION) continue;
      const definition = await resolve(target, dependency.scope);
      if (!definition) {
        diagnostics.push(missing(owner, target, dependency.path));
        continue;
      }
      if (definition.kind !== dependency.target.kind) {
        diagnostics.push({
          code: "reference.kind",
          path: dependency.path,
          message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses "${target.key}", but it is not a ${kindLabel(dependency.target.kind)}.`,
          details: {
            owner: publicRef(owner),
            target,
            actualKind: definition.kind,
          },
        });
      }
      if ("archivedAt" in definition && definition.archivedAt) {
        diagnostics.push({
          code: "reference.archived",
          path: dependency.path,
          message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses "${definition.label}", which is archived.`,
          details: {
            owner: publicRef(owner),
            target,
          },
        });
      }
    }
    return diagnostics;
  }
}

function missing(owner: ReferenceOwner, target: AuthoredReference, path: string): AuthoringResourceDiagnostic {
  return {
    code: "reference.missing",
    path,
    message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses the ${kindLabel(target.kind)} "${target.key}", which does not exist.`,
    details: {
      owner: publicRef(owner),
      target,
    },
  };
}

function publicRef(owner: ReferenceOwner): AuthoredReference {
  return {
    resource: owner.resource,
    kind: owner.kind,
    key: owner.key,
  };
}

function resourceLabel(resource: string): string {
  if (resource === "definition") return "Definition";
  if (resource === "placement") return "Placement";
  return "Component";
}

function kindLabel(kind: string): string {
  if (kind === "world") return "World";
  if (kind === "npc") return "NPC";
  return kind;
}
