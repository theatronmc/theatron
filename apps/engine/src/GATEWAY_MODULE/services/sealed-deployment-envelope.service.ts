import { ConfigService } from "@nestjs/config";
import { Injectable, Logger } from "@nestjs/common";
import {
  createResourcePackEnvelopeMetadata,
  DEPLOYMENT_ASSET_ENVELOPE_FORMAT_VERSION,
  bytesToBase64Url,
  deploymentEnvelopeAssociatedData,
  encryptDeploymentPayload,
  importAesGcmKey,
  signDeploymentEnvelope,
  wrapDeploymentContentKey,
  type DeploymentAssetEnvelopeRef,
  type DeploymentCryptoKey,
  type SealedDeploymentEnvelope,
} from "@apeyron-engineering/shared-types";
import { AcquiredDeploymentRepository } from "../../AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import type { AcquiredDeployment } from "../../AUTHORING_MODULE/database/entities/acquired-deployment.entity.ts";
import { createHash } from "node:crypto";
import { AssetRepository } from "../../AUTHORING_MODULE/database/repositories/asset.repository.ts";
import { RuntimeSnapshotRepository } from "../../AUTHORING_MODULE/database/repositories/runtime-snapshot.repository.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import {
  SEALED_DEPLOYMENT_DELIVERY_STATUS,
  type SealedDeploymentDelivery,
} from "../database/entities/sealed-deployment-delivery.entity.ts";
import type { ServerInstallation } from "../database/entities/server-installation.entity.ts";
import type { BedrockPackArtifactEntity } from "../../AUTHORING_MODULE/database/entities/bedrock-pack-artifact.entity.ts";
import { SealedDeploymentAssetRepository } from "../database/repositories/sealed-deployment-asset.repository.ts";
import { SealedDeploymentDeliveryRepository } from "../database/repositories/sealed-deployment-delivery.repository.ts";
import {
  DeploymentTrust,
  type DeploymentSigningKeys,
} from "../ports/deployment-trust.ts";

@Injectable()
export class SealedDeploymentEnvelopeService {
  private readonly logger = new Logger(SealedDeploymentEnvelopeService.name);

  constructor(
    private readonly acquisitions: AcquiredDeploymentRepository,
    private readonly assets: AssetRepository,
    private readonly s3: S3Service,
    private readonly snapshots: RuntimeSnapshotRepository,
    private readonly sealedAssets: SealedDeploymentAssetRepository,
    private readonly sealedDeliveries: SealedDeploymentDeliveryRepository,
    private readonly ctx: TenantContextService,
    private readonly config: ConfigService,
    private readonly trustKeys: DeploymentTrust,
  ) {}

  reEnvelopeLatestForInstallation(installation: ServerInstallation): Promise<SealedDeploymentDelivery | null> {
    return this.ctx.runAs(installation.tenantId, undefined, async () => {
      const latest = await this.sealedDeliveries.forInstallationRebind(installation.serverId, installation.id);
      if (!latest?.acquiredDeployment?.runtimeSnapshot) return null;
      const sealedDelivery = await this.sealedDeliveries.recordRequested({
        serverId: installation.serverId,
        deploymentDeliveryId: latest.id,
        acquiredDeploymentId: latest.acquiredDeploymentId,
        runtimeSnapshotContentHash: latest.acquiredDeployment.runtimeSnapshot.contentHash,
        installationId: installation.id,
      });
      return this.sealRuntimeSnapshot(sealedDelivery, installation);
    });
  }

  async sealRuntimeSnapshot(
    delivery: SealedDeploymentDelivery,
    installation: ServerInstallation,
  ): Promise<SealedDeploymentDelivery> {
    if (delivery.sealStatus !== SEALED_DEPLOYMENT_DELIVERY_STATUS.PENDING_SEAL) return delivery;

    const snapshot = await this.snapshots.findByContentHash(delivery.runtimeSnapshotContentHash);
    if (!snapshot) {
      return this.sealedDeliveries.markFailed(delivery.id, {
        code: "runtime-snapshot-missing",
        message: "The publication's runtime snapshot no longer exists.",
      });
    }

    try {
      const acquisition = await this.acquisitions.findById(delivery.acquiredDeploymentId);
      if (
        !acquisition ||
        acquisition.serverId !== delivery.serverId ||
        acquisition.runtimeSnapshot.contentHash !== delivery.runtimeSnapshotContentHash
      ) {
        throw new UserFacingSealingError(
          "acquisition-binding-mismatch",
          "The publication does not match the requested delivery.",
        );
      }
      const pack = packBinding(acquisition);
      const keys = await this.trustKeys.currentSigningKeys();
      const assetRefs = await this.sealAssetsForSnapshot({
        delivery,
        installation,
        assets: snapshot.manifest.assets,
        signing: keys,
      });
      const envelope = await this.createRuntimeSnapshotEnvelope({
        delivery,
        installation,
        runtimeSnapshotCanonicalJson: snapshot.canonicalJson,
        runtimeSnapshotSizeBytes: Number(snapshot.sizeBytes),
        acquisition,
        pack,
        assetRefs,
        signing: keys,
      });
      return this.sealedDeliveries.markReady(delivery.id, envelope);
    } catch (error) {
      if (error instanceof SealingDeferredError) return delivery;
      if (error instanceof UserFacingSealingError) {
        return this.sealedDeliveries.markFailed(delivery.id, {
          code: error.code,
          message: error.message,
        });
      }
      this.logger.error(
        `Sealing deployment delivery ${delivery.id} failed: ${(error as Error).message}`,
      );
      return this.sealedDeliveries.markFailed(delivery.id, {
        code: "deployment-seal-failed",
        message: "We couldn't prepare the package for this server.",
      });
    }
  }

  private async createRuntimeSnapshotEnvelope(input: {
    delivery: SealedDeploymentDelivery;
    installation: ServerInstallation;
    runtimeSnapshotCanonicalJson: string;
    runtimeSnapshotSizeBytes: number;
    acquisition: AcquiredDeployment;
    pack: ReturnType<typeof packBinding>;
    assetRefs: DeploymentAssetEnvelopeRef[];
    signing: DeploymentSigningKeys;
  }): Promise<SealedDeploymentEnvelope> {
    const metadata = createResourcePackEnvelopeMetadata({
      approvedOrigin: this.config.get<string>("packOrigin") ?? null,
      tenantId: input.delivery.tenantId,
      serverId: input.delivery.serverId,
      installationId: input.installation.id,
      acquiredDeploymentId: input.delivery.acquiredDeploymentId,
      runtimeSnapshotContentHash: input.delivery.runtimeSnapshotContentHash,
      runtimeSnapshotSizeBytes: input.runtimeSnapshotSizeBytes,
      exactTarget: input.acquisition.exactTarget,
      presentationInputHash: input.acquisition.presentationInputHash,
      pack: input.pack,
    });
    const contentKeyBytes = crypto.getRandomValues(new Uint8Array(32));
    const contentKey = await importAesGcmKey(contentKeyBytes, true);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await encryptDeploymentPayload({
      plaintext: new TextEncoder().encode(input.runtimeSnapshotCanonicalJson),
      contentKey,
      iv,
      associatedData: deploymentEnvelopeAssociatedData(metadata),
    });
    const wrappingPublicKey = await importInstallationWrappingPublicKey(
      input.installation.wrappingPublicKeyPem,
    );
    const envelope: SealedDeploymentEnvelope = {
      metadata,
      encryption: {
        alg: "AES-256-GCM",
        iv: bytesToBase64Url(iv),
        tagLengthBits: 128,
        ciphertextSha256: encrypted.ciphertextSha256,
      },
      keyWrap: {
        alg: "RSA-OAEP-256",
        wrappingKeyFingerprint: input.installation.wrappingKeyFingerprint,
        wrappedContentKey: await wrapDeploymentContentKey(contentKey, wrappingPublicKey),
      },
      ciphertext: bytesToBase64Url(encrypted.ciphertextWithTag),
      signing: {
        alg: "ECDSA-P256-SHA256",
        signingKeyId: input.signing.signingKeyId,
        certificate: input.signing.certificate,
      },
      assetEnvelopeRefs: input.assetRefs,
    };
    return {
      ...envelope,
      signature: await signDeploymentEnvelope(envelope, input.signing.privateKey),
    };
  }

  private async sealAssetsForSnapshot(input: {
    delivery: SealedDeploymentDelivery;
    installation: ServerInstallation;
    assets: Array<{
      hash: string;
      mediaType: string;
      sizeBytes: number;
      logicalPath?: string;
    }>;
    signing: DeploymentSigningKeys;
  }): Promise<DeploymentAssetEnvelopeRef[]> {
    const refs: DeploymentAssetEnvelopeRef[] = [];
    // One envelope per content hash: a texture shared by an Item's base and variant models is
    // listed once per binding, but the plugin stores assets by hash and a sealed row already
    // exists only once per hash. Repeats would cost a download and an S3 read each.
    const sealedHashes = new Set<string>();
    for (const assetRef of input.assets) {
      if (sealedHashes.has(assetRef.hash)) continue;
      sealedHashes.add(assetRef.hash);
      const asset = await this.assets.findByHash(assetRef.hash);
      if (!asset) {
        throw new UserFacingSealingError(
          "asset-missing",
          `The asset ${assetRef.hash} is not in the project.`,
        );
      }
      if (asset.contentType !== assetRef.mediaType || Number(asset.sizeBytes) !== assetRef.sizeBytes) {
        throw new UserFacingSealingError(
          "asset-metadata-mismatch",
          `The metadata of asset "${asset.filename}" does not match the publication.`,
        );
      }
      const bytes = (await this.s3.download(asset.storageKey)).buffer;
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      if (actualHash !== asset.hash) {
        throw new UserFacingSealingError(
          "asset-hash-mismatch",
          `The file of asset "${asset.filename}" does not match its hash.`,
        );
      }
      const envelope = await this.createAssetEnvelope({
        delivery: input.delivery,
        installation: input.installation,
        hash: assetRef.hash,
        mediaType: assetRef.mediaType,
        sizeBytes: assetRef.sizeBytes,
        logicalPath: assetRef.logicalPath,
        bytes,
        wrappingKeyFingerprint: input.installation.wrappingKeyFingerprint,
        signing: input.signing,
      });
      const sealed = await this.sealedAssets.findOrCreate({
        serverId: input.delivery.serverId,
        installationId: input.installation.id,
        acquiredDeploymentId: input.delivery.acquiredDeploymentId,
        runtimeSnapshotContentHash: input.delivery.runtimeSnapshotContentHash,
        assetHash: assetRef.hash,
        mediaType: assetRef.mediaType,
        logicalPath: assetRef.logicalPath ?? null,
        assetSizeBytes: String(assetRef.sizeBytes),
        sealedEnvelope: envelope,
      });
      refs.push({
        hash: sealed.assetHash,
        mediaType: sealed.mediaType,
        sizeBytes: Number(sealed.assetSizeBytes),
        ...(sealed.logicalPath ? { logicalPath: sealed.logicalPath } : {}),
      });
    }
    return refs;
  }

  private async createAssetEnvelope(input: {
    delivery: SealedDeploymentDelivery;
    installation: ServerInstallation;
    hash: string;
    mediaType: string;
    sizeBytes: number;
    logicalPath?: string;
    bytes: Uint8Array;
    wrappingKeyFingerprint: string;
    signing: DeploymentSigningKeys;
  }): Promise<SealedDeploymentEnvelope> {
    const metadata = {
      formatVersion: DEPLOYMENT_ASSET_ENVELOPE_FORMAT_VERSION,
      type: "asset",
      tenantId: input.delivery.tenantId,
      serverId: input.delivery.serverId,
      installationId: input.installation.id,
      acquiredDeploymentId: input.delivery.acquiredDeploymentId,
      assetHash: input.hash,
      assetSizeBytes: input.sizeBytes,
      mediaType: input.mediaType,
      ...(input.logicalPath ? { logicalPath: input.logicalPath } : {}),
    } as const;
    const contentKeyBytes = crypto.getRandomValues(new Uint8Array(32));
    const contentKey = await importAesGcmKey(contentKeyBytes, true);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await encryptDeploymentPayload({
      plaintext: input.bytes,
      contentKey,
      iv,
      associatedData: deploymentEnvelopeAssociatedData(metadata),
    });
    const wrappingPublicKey = await importInstallationWrappingPublicKey(
      input.installation.wrappingPublicKeyPem,
    );
    const envelope: SealedDeploymentEnvelope = {
      metadata,
      encryption: {
        alg: "AES-256-GCM",
        iv: bytesToBase64Url(iv),
        tagLengthBits: 128,
        ciphertextSha256: encrypted.ciphertextSha256,
      },
      keyWrap: {
        alg: "RSA-OAEP-256",
        wrappingKeyFingerprint: input.wrappingKeyFingerprint,
        wrappedContentKey: await wrapDeploymentContentKey(contentKey, wrappingPublicKey),
      },
      ciphertext: bytesToBase64Url(encrypted.ciphertextWithTag),
      signing: {
        alg: "ECDSA-P256-SHA256",
        signingKeyId: input.signing.signingKeyId,
        certificate: input.signing.certificate,
      },
    };
    return {
      ...envelope,
      signature: await signDeploymentEnvelope(envelope, input.signing.privateKey),
    };
  }
}

function packBinding(acquisition: AcquiredDeployment) {
  if (!acquisition.resourcePackBuildId && !acquisition.resourcePackArtifactId) return null;
  const build = acquisition.resourcePackBuild;
  const artifact = acquisition.resourcePackArtifact;
  if (
    !build ||
    !artifact ||
    build.status !== "succeeded" ||
    build.artifactId !== artifact.id
  ) {
    throw new SealingDeferredError();
  }
  return {
    buildInput: build.buildInput,
    artifact: {
      contractVersion: 1 as const,
      exactTarget: artifact.exactTarget,
      compilerVersion: build.compilerVersion,
      presentationInputHash: build.presentationInputHash,
      artifactSha256: artifact.artifactSha256,
      minecraftSha1: artifact.minecraftSha1,
      uuid: artifact.uuid,
      sizeBytes: Number(artifact.sizeBytes),
      packFormat: artifact.packFormat,
      protocolMin: artifact.protocolMin,
      protocolMax: artifact.protocolMax,
      entries: artifact.entries,
      diagnostics: build.diagnostics,
      publicUrl: artifact.publicUrl,
    },
    ...(build.bedrockArtifact ? { bedrock: bedrockBinding(build.bedrockArtifact) } : {}),
  };
}

function bedrockBinding(artifact: BedrockPackArtifactEntity) {
  return {
    sha256: artifact.packSha256,
    sizeBytes: Number(artifact.sizeBytes),
    uuid: artifact.uuid,
    version: artifact.version,
    mappingsSha256: artifact.mappingsSha256,
    mappingsSizeBytes: Number(artifact.mappingsSizeBytes),
    publicUrl: artifact.packPublicUrl,
    mappingsPublicUrl: artifact.mappingsPublicUrl,
  };
}

class SealingDeferredError extends Error {}

class UserFacingSealingError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function importInstallationWrappingPublicKey(pem: string): Promise<DeploymentCryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    pemToArrayBuffer(pem),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["wrapKey"],
  );
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s/g, "");
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
