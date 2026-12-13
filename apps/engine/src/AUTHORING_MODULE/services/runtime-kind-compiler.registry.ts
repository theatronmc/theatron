import { Injectable } from "@nestjs/common";
import type {
  AuthoringResourceDiagnostic,
  ContentKind,
  RuntimeResource,
} from "@apeyron-engineering/shared-types";
import { CONTENT_KIND, compileQuestStoryTexts, questBodyRequiredCapabilities } from "@apeyron-engineering/shared-types";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import { validateNpcPlacementBody } from "../schemas/npc-placement.schema.ts";

export interface RuntimeKindCompilerDescriptor {
  kind: ContentKind;
  schemaVersion: number;
  runtimeResourceKinds: string[];
  requiredCapabilities: string[];
  assetPaths: string[];
}

export interface RuntimeCompileInput {
  runtimeKey: string;
  resource: {
    owner: "definition" | "placement" | "component";
    kind: ContentKind;
    key: string;
    label: string;
    schemaVersion: number;
    body: Record<string, unknown>;
  };
}

export interface RuntimeCompileResult {
  resources: RuntimeResource[];
  requiredCapabilities: string[];
  assetHashes: string[];
}

export class RuntimeCompilationError extends Error {
  constructor(readonly diagnostics: AuthoringResourceDiagnostic[]) {
    super(
      diagnostics[0]?.message ?? "This resource cannot be published.",
    );
  }
}

@Injectable()
export class RuntimeKindCompilerRegistry {
  constructor(private readonly kinds: ContentKindRegistry) {}

  describe(): RuntimeKindCompilerDescriptor[] {
    return this.kinds.describe().map((kind) => ({
      kind: kind.kind,
      schemaVersion: kind.schemaVersion,
      runtimeResourceKinds: (isFlowBookFoundationKind(kind.kind) || kind.kind === CONTENT_KIND.GLOBAL_FLOW || kind.kind === CONTENT_KIND.FLOW_GRAPH)
        ? []
        : [runtimeResourceKind(kind.kind)],
      requiredCapabilities: kind.requiredCapabilities,
      assetPaths: kind.usesAsset ? ["assetHash"] : [],
    }));
  }

  compile(input: RuntimeCompileInput): RuntimeCompileResult {
    const spec = this.kinds.get(input.resource.kind);
    if (input.resource.schemaVersion !== spec.schemaVersion) {
      throw new RuntimeCompilationError([
        {
          code: "compile.schema-version",
          path: "schemaVersion",
          message: `The resource "${input.resource.label}" uses a version that cannot be published.`,
          details: {
            resource: publicResource(input),
            expectedSchemaVersion: spec.schemaVersion,
            actualSchemaVersion: input.resource.schemaVersion,
          },
        },
      ]);
    }

    let body =
      input.resource.owner === "placement" &&
      input.resource.kind === CONTENT_KIND.NPC
        ? validateNpcPlacementBody(input.resource.body)
        : this.kinds.projectStored(
            input.resource.kind,
            input.resource.schemaVersion,
            input.resource.body,
          ).body;
    if (isFlowBookFoundationKind(input.resource.kind) || input.resource.kind === CONTENT_KIND.GLOBAL_FLOW || input.resource.kind === CONTENT_KIND.FLOW_GRAPH) {
      return { resources: [], requiredCapabilities: [], assetHashes: [] };
    }
    const assetHashes = spec.usesAsset ? collectAssetHashes(body) : [];
    // A Quest needs modules that understand every optional Objective feature it uses; an older
    // module then becomes a module-plan conflict instead of a refusal at activation.
    const questCapabilities = input.resource.kind === CONTENT_KIND.QUEST
      ? questBodyRequiredCapabilities(body as { objectiveMode?: unknown; objectives?: unknown[] }) : [];
    if (input.resource.kind === CONTENT_KIND.QUEST) body = compileQuestStoryTexts(body);
    const requiredCapabilities = questCapabilities.length ? [...spec.requiredCapabilities, ...questCapabilities] : spec.requiredCapabilities;
    const resource: RuntimeResource = {
      key: input.runtimeKey,
      kind: runtimeResourceKind(input.resource.kind),
      schemaVersion: spec.schemaVersion,
      body,
      requiredCapabilities,
      assetHashes,
      labels: { it: input.resource.label },
    };
    assertProviderAgnostic(input, resource);
    return {
      resources: [resource],
      requiredCapabilities,
      assetHashes,
    };
  }
}

function runtimeResourceKind(kind: ContentKind): string {
  return kind === "world-point" ? "theatron:world.point" : kind;
}

function isFlowBookFoundationKind(kind: ContentKind): boolean {
  return kind === CONTENT_KIND.FLOW_BOOK || kind === CONTENT_KIND.FLOW_PAGE;
}

function collectAssetHashes(body: Record<string, unknown>): string[] {
  return typeof body.assetHash === "string" ? [body.assetHash] : [];
}

function publicResource(input: RuntimeCompileInput) {
  return {
    owner: input.resource.owner,
    kind: input.resource.kind,
    key: input.resource.key,
  };
}

function assertProviderAgnostic(
  input: RuntimeCompileInput,
  resource: RuntimeResource,
): void {
  const providerScanResource = resource.kind === CONTENT_KIND.EXTERNAL_VALUE
    ? { ...resource, body: Object.fromEntries(Object.entries(resource.body).filter(([key]) => key !== "papiToken")) }
    : resource;
  const serialized = JSON.stringify(providerScanResource).toLowerCase();
  const forbidden = [
    "citizens",
    "dynmap",
    "vault",
    "coinsengine",
    "pelican",
    "wings",
  ];
  const provider = forbidden.find((name) => serialized.includes(name));
  if (provider) {
    throw new RuntimeCompilationError([
      {
        code: "compile.provider-coupled",
        path: "body",
        message: `The resource "${input.resource.label}" contains runtime provider details.`,
        details: { resource: publicResource(input), provider },
      },
    ]);
  }

  const forbiddenKeys = findForbiddenKeys(resource);
  if (forbiddenKeys.length > 0) {
    throw new RuntimeCompilationError([
      {
        code: "compile.infrastructure-identity",
        path: forbiddenKeys[0],
        message: `The resource "${input.resource.label}" contains a technical identity that cannot be published.`,
        details: { resource: publicResource(input), keys: forbiddenKeys },
      },
    ]);
  }
}

function findForbiddenKeys(value: unknown, path: string[] = []): string[] {
  if (Array.isArray(value))
    return value.flatMap((item, index) =>
      findForbiddenKeys(item, [...path, String(index)]),
    );
  if (!value || typeof value !== "object") return [];
  const out: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = [...path, key];
    if (["tenantId", "serverId", "installationId", "providerId"].includes(key))
      out.push(next.join("."));
    out.push(...findForbiddenKeys(child, next));
  }
  return out;
}
