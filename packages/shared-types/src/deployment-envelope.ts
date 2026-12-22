import { canonicalJson } from "./runtime-snapshot";
import type { ResourcePackExactTarget, RuntimeResourcePackProjection } from "./resource-pack-contract";

export const DEPLOYMENT_ENVELOPE_FORMAT_VERSION = 2;
export const DEPLOYMENT_ASSET_ENVELOPE_FORMAT_VERSION = 1;

export type DeploymentEnvelopeType = "runtime-snapshot" | "asset";
export type DeploymentEnvelopeSigningAlg = "ECDSA-P256-SHA256";
export type DeploymentEnvelopeEncryptionAlg = "AES-256-GCM";
export type DeploymentEnvelopeKeyWrapAlg = "RSA-OAEP-256";
export type DeploymentCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
export interface DeploymentCryptoKeyPair {
  privateKey: DeploymentCryptoKey;
  publicKey: DeploymentCryptoKey;
}
export interface DeploymentJsonWebKey {
  alg?: string;
  crv?: string;
  d?: string;
  ext?: boolean;
  key_ops?: string[];
  kty?: string;
  use?: string;
  x?: string;
  y?: string;
}

interface DeploymentEnvelopeMetadataBase {
  type: DeploymentEnvelopeType;
  tenantId: string;
  serverId: string;
  installationId: string;
  acquiredDeploymentId: string;
  runtimeSnapshotContentHash: string;
  runtimeSnapshotSizeBytes: number;
}

export interface DeploymentEnvelopeMetadata extends DeploymentEnvelopeMetadataBase {
  formatVersion: typeof DEPLOYMENT_ENVELOPE_FORMAT_VERSION;
  type: "runtime-snapshot";
  exactTarget: ResourcePackExactTarget;
  presentationInputHash: string;
  resourcePack: RuntimeResourcePackProjection;
}

export interface DeploymentAssetEnvelopeMetadata {
  formatVersion: typeof DEPLOYMENT_ASSET_ENVELOPE_FORMAT_VERSION;
  type: "asset";
  tenantId: string;
  serverId: string;
  installationId: string;
  acquiredDeploymentId: string;
  assetHash: string;
  assetSizeBytes: number;
  mediaType: string;
  logicalPath?: string;
}

export interface DeploymentAssetEnvelopeRef {
  hash: string;
  mediaType: string;
  sizeBytes: number;
  logicalPath?: string;
}

export interface DeploymentSigningCertificate {
  formatVersion: 1;
  subjectKeyId: string;
  issuerKeyId: string;
  alg: DeploymentEnvelopeSigningAlg;
  publicKeyJwk: DeploymentJsonWebKey;
  issuedAt: string;
  rootSignature: string;
}

export interface DeploymentSigningCertificateDraft {
  formatVersion: 1;
  subjectKeyId: string;
  issuerKeyId: string;
  alg: DeploymentEnvelopeSigningAlg;
  publicKeyJwk: DeploymentCryptoKey | DeploymentJsonWebKey;
  issuedAt: string;
}

export interface SealedDeploymentEnvelope {
  metadata: DeploymentEnvelopeMetadata | DeploymentAssetEnvelopeMetadata;
  encryption: {
    alg: DeploymentEnvelopeEncryptionAlg;
    iv: string;
    tagLengthBits: 128;
    ciphertextSha256: string;
  };
  keyWrap: {
    alg: DeploymentEnvelopeKeyWrapAlg;
    wrappingKeyFingerprint: string;
    wrappedContentKey: string;
  };
  ciphertext: string;
  signing: {
    alg: DeploymentEnvelopeSigningAlg;
    signingKeyId: string;
    certificate: DeploymentSigningCertificateDraft | DeploymentSigningCertificate;
  };
  assetEnvelopeRefs?: DeploymentAssetEnvelopeRef[];
  signature?: string;
}

export interface EncryptedDeploymentPayload {
  ciphertextWithTag: Uint8Array;
  ciphertextSha256: string;
}

export function deploymentEnvelopeAssociatedData(
  metadata: DeploymentEnvelopeMetadata | DeploymentAssetEnvelopeMetadata,
): string {
  return canonicalJson(metadata);
}

export function canonicalDeploymentEnvelopeSigningPayload(envelope: SealedDeploymentEnvelope): string {
  const unsigned: SealedDeploymentEnvelope = { ...envelope };
  delete unsigned.signature;
  return canonicalJson(unsigned);
}

export async function importAesGcmKey(raw: Uint8Array, extractable = false): Promise<DeploymentCryptoKey> {
  if (raw.byteLength !== 32) {
    throw new Error("Deployment content key must be 32 bytes.");
  }
  return crypto.subtle.importKey("raw", asArrayBuffer(raw), "AES-GCM", extractable, [
    "encrypt",
    "decrypt",
    ...(extractable ? (["wrapKey"] as const) : []),
  ]);
}

export async function encryptDeploymentPayload(input: {
  plaintext: Uint8Array;
  contentKey: DeploymentCryptoKey;
  iv: Uint8Array;
  associatedData: string;
}): Promise<EncryptedDeploymentPayload> {
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: asArrayBuffer(input.iv),
        additionalData: utf8(input.associatedData),
        tagLength: 128,
      },
      input.contentKey,
      asArrayBuffer(input.plaintext),
    ),
  );
  return {
    ciphertextWithTag: encrypted,
    ciphertextSha256: await sha256Hex(encrypted),
  };
}

export async function decryptDeploymentPayload(input: {
  ciphertextWithTag: Uint8Array;
  contentKey: DeploymentCryptoKey;
  iv: Uint8Array;
  associatedData: string;
}): Promise<Uint8Array> {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: asArrayBuffer(input.iv),
          additionalData: utf8(input.associatedData),
          tagLength: 128,
        },
        input.contentKey,
        asArrayBuffer(input.ciphertextWithTag),
      ),
    );
  } catch {
    throw new Error("Deployment envelope cannot be decrypted for this binding.");
  }
}

export async function signDeploymentEnvelope(
  envelope: SealedDeploymentEnvelope,
  privateKey: DeploymentCryptoKey,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    utf8(canonicalDeploymentEnvelopeSigningPayload(envelope)),
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function verifyDeploymentEnvelopeSignature(
  envelope: SealedDeploymentEnvelope & { signature: string },
  publicKey: DeploymentCryptoKey,
): Promise<boolean> {
  return crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    asArrayBuffer(base64UrlToBytes(envelope.signature)),
    utf8(canonicalDeploymentEnvelopeSigningPayload(envelope)),
  );
}

export async function signDeploymentSigningCertificate(
  draft: DeploymentSigningCertificateDraft,
  productRootPrivateKey: DeploymentCryptoKey,
): Promise<DeploymentSigningCertificate> {
  const serializable = await serializableCertificateDraft(draft);
  const rootSignature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    productRootPrivateKey,
    utf8(canonicalJson(serializable)),
  );
  return {
    ...serializable,
    rootSignature: bytesToBase64Url(new Uint8Array(rootSignature)),
  };
}

export async function verifyDeploymentSigningCertificate(
  certificate: DeploymentSigningCertificate,
  productRootPublicKey: DeploymentCryptoKey,
): Promise<boolean> {
  const { rootSignature, ...unsigned } = certificate;
  return crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    productRootPublicKey,
    asArrayBuffer(base64UrlToBytes(rootSignature)),
    utf8(canonicalJson(unsigned)),
  );
}

export function importDeploymentSigningPublicKey(jwk: DeploymentJsonWebKey): Promise<DeploymentCryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
}

export async function wrapDeploymentContentKey(
  contentKey: DeploymentCryptoKey,
  installationWrappingPublicKey: DeploymentCryptoKey,
): Promise<string> {
  const wrapped = await crypto.subtle.wrapKey("raw", contentKey, installationWrappingPublicKey, { name: "RSA-OAEP" });
  return bytesToBase64Url(new Uint8Array(wrapped));
}

export async function unwrapDeploymentContentKey(
  wrappedContentKey: string,
  installationWrappingPrivateKey: DeploymentCryptoKey,
): Promise<DeploymentCryptoKey> {
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      asArrayBuffer(base64UrlToBytes(wrappedContentKey)),
      installationWrappingPrivateKey,
      { name: "RSA-OAEP" },
      "AES-GCM",
      true,
      ["decrypt"],
    );
  } catch {
    throw new Error("Deployment content key cannot be unwrapped by this installation.");
  }
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function serializableCertificateDraft(
  draft: DeploymentSigningCertificateDraft,
): Promise<Omit<DeploymentSigningCertificate, "rootSignature">> {
  return {
    ...draft,
    publicKeyJwk: isDeploymentCryptoKey(draft.publicKeyJwk)
      ? await crypto.subtle.exportKey("jwk", draft.publicKeyJwk)
      : draft.publicKeyJwk,
  };
}

function isDeploymentCryptoKey(value: DeploymentCryptoKey | DeploymentJsonWebKey): value is DeploymentCryptoKey {
  return "algorithm" in value && "extractable" in value && "type" in value && "usages" in value;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", asArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function utf8(value: string): ArrayBuffer {
  return asArrayBuffer(new TextEncoder().encode(value));
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
