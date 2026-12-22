import { DEPLOYMENT_ENVELOPE_FORMAT_VERSION, type DeploymentEnvelopeMetadata } from "./deployment-envelope";
import {
  RESOURCE_PACK_TARGET_METADATA,
  type ResourcePackArtifact,
  type ResourcePackBedrockPack,
  type ResourcePackBuildInput,
  type ResourcePackExactTarget,
  type RuntimeResourcePackManifest,
  type RuntimeResourcePackProjection,
} from "./resource-pack-contract";
import { validateDeploymentEnvelopeMetadata } from "./resource-pack-validation";
import { compareCodeUnits } from "./code-unit-order";

interface RuntimeEnvelopeIdentity {
  tenantId: string;
  serverId: string;
  installationId: string;
  acquiredDeploymentId: string;
  runtimeSnapshotContentHash: string;
  runtimeSnapshotSizeBytes: number;
  exactTarget: ResourcePackExactTarget;
  presentationInputHash: string;
}

export function createResourcePackEnvelopeMetadata(
  input: RuntimeEnvelopeIdentity & {
    approvedOrigin: string | null;
    pack: null | EnvelopePack;
  },
): DeploymentEnvelopeMetadata {
  const resourcePack = input.pack ? createManifest(input, input.pack) : { type: "none" as const };
  const metadata: DeploymentEnvelopeMetadata = {
    formatVersion: DEPLOYMENT_ENVELOPE_FORMAT_VERSION,
    type: "runtime-snapshot",
    tenantId: input.tenantId,
    serverId: input.serverId,
    installationId: input.installationId,
    acquiredDeploymentId: input.acquiredDeploymentId,
    runtimeSnapshotContentHash: input.runtimeSnapshotContentHash,
    runtimeSnapshotSizeBytes: input.runtimeSnapshotSizeBytes,
    exactTarget: input.exactTarget,
    presentationInputHash: input.presentationInputHash,
    resourcePack,
  };
  const validation = validateDeploymentEnvelopeMetadata(metadata, input.approvedOrigin);
  if (!validation.valid) {
    throw new Error(`Resource-pack envelope metadata is invalid: ${validation.issues[0]?.path}`);
  }
  return metadata;
}

interface EnvelopePack {
  buildInput: ResourcePackBuildInput;
  artifact: ResourcePackArtifact & { publicUrl: string };
  bedrock?: ResourcePackBedrockPack & { publicUrl: string; mappingsPublicUrl: string };
}

function createManifest(
  identity: Pick<RuntimeEnvelopeIdentity, "exactTarget" | "presentationInputHash">,
  pack: EnvelopePack,
): RuntimeResourcePackProjection {
  const { buildInput, artifact, bedrock } = pack;
  const target = RESOURCE_PACK_TARGET_METADATA[identity.exactTarget];
  if (
    buildInput.exactTarget !== identity.exactTarget ||
    artifact.exactTarget !== identity.exactTarget ||
    buildInput.presentationInputHash !== identity.presentationInputHash ||
    artifact.presentationInputHash !== identity.presentationInputHash ||
    artifact.compilerVersion !== buildInput.compilerVersion ||
    artifact.packFormat !== target.packFormat ||
    artifact.protocolMin !== target.protocol ||
    artifact.protocolMax !== target.protocol
  ) {
    throw new Error("Resource-pack artifact does not match its acquired deployment.");
  }
  if (buildInput.requirement !== "required") {
    throw new Error("A visual launch publication must require its resource pack.");
  }
  return {
    type: "manifest",
    uuid: artifact.uuid,
    uri: artifact.publicUrl,
    minecraftSha1: artifact.minecraftSha1,
    artifactSha256: artifact.artifactSha256,
    sizeBytes: artifact.sizeBytes,
    required: true,
    prompt: "Theatron story assets",
    packFormat: artifact.packFormat,
    presentationKeys: presentationKeys(buildInput),
    ...(bedrock && buildInput.bedrock
      ? {
          bedrock: {
            uri: bedrock.publicUrl,
            sha256: bedrock.sha256,
            sizeBytes: bedrock.sizeBytes,
            uuid: bedrock.uuid,
            version: bedrock.version,
            mappingsUri: bedrock.mappingsPublicUrl,
            mappingsSha256: bedrock.mappingsSha256,
            mappingsSizeBytes: bedrock.mappingsSizeBytes,
          },
        }
      : {}),
  } satisfies RuntimeResourcePackManifest;
}

function presentationKeys(input: ResourcePackBuildInput): `${string}:${string}`[] {
  return [
    ...new Set([
      ...input.contentResources.map((resource) => resource.body.presentation.key),
      ...input.hudResources.flatMap((resource) => [
        resource.body.presentationKey,
        resource.body.fontKey,
        ...resource.body.glyphs.map((glyph) => glyph.key),
      ]),
    ]),
  ].sort(compareCodeUnits);
}
