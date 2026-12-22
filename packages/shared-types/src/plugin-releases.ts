import type { ExtensionContractPin } from "./extensions/contract-pins";
import type { BedrockPlanSection } from "./bedrock";
import { compareCodeUnits } from "./code-unit-order";
// The plugin release catalog contract (modules/core, sprint 19, ADR-0038).
//
// The catalog is platform-global: a release row is published once and is identical for
// every tenant. What is per-server is "which build should THIS server install?", which
// reads the server's own reported / declared Minecraft version — see `ServerPluginState`.
//
// Versions stay plain strings on the wire (repo convention). SemVer ordering happens in the
// engine resolver only; nothing on the client sorts them.

export const RELEASE_CHANNELS = ["release", "beta", "alpha"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

/**
 * The S3 key prefix under which private dependency artifacts live (sprint 20, ADR-0037
 * amendment). The jar stays public; dependency bytes are private, so a `PluginDependency`
 * carries an S3 KEY (not a public url) and the download-url endpoint only presigns keys
 * under this prefix — a key outside it is rejected before any S3 call.
 */
export const DEPENDENCY_KEY_PREFIX = "provider/";
/** Private S3 prefix for independently shipped Theatron module jars. */
export const MODULE_KEY_PREFIX = "plugin-module/";
/** Private S3 prefix reserved for authoritative release-certification evidence. */
export const PLUGIN_CERTIFICATION_KEY_PREFIX = "plugin-certification/";
export const MODULE_PACK_CONTRIBUTION_KEY_PREFIX = "resource-pack-contribution/";
export const MODULE_PACK_CONTRIBUTION_KEY = new RegExp(`^${MODULE_PACK_CONTRIBUTION_KEY_PREFIX}(?!.*\\.\\.)[\\w./-]+$`);

export interface PluginModulePackContribution {
  moduleId: string;
  moduleVersion: string;
  contractVersion: 1;
  key: string;
  sha256: string;
  size: number;
  compilerContractMin: 1;
  compilerContractMax: 1;
}

/**
 * Server Settings a Runtime Module may be gated on (ADR-0147): an opt-in module is desired only
 * while its setting is on. One list, so a second opt-in is one entry here, not four literals.
 */
export const MODULE_OPT_IN_SETTINGS = ["bedrock-support"] as const;
export type ModuleOptInSetting = (typeof MODULE_OPT_IN_SETTINGS)[number];

export function isModuleOptInSetting(value: unknown): value is ModuleOptInSetting {
  return (MODULE_OPT_IN_SETTINGS as readonly unknown[]).includes(value);
}

/** Stable runtime integration contracts understood by provider-owning Runtime Modules. */
export const PROVIDER_CAPABILITY_IDS = [
  "citizens.api.v2",
  "dynmap.api.v3",
  "packetevents.api.v2",
  "luckperms.api.v5",
  "worldguard.api.v7",
  "worldedit.api.v7",
] as const;
export type ProviderCapabilityId = (typeof PROVIDER_CAPABILITY_IDS)[number];

export const PROVIDER_RESOLUTION_STATES = ["certified", "unverified", "incompatible", "missing"] as const;
export type ProviderResolutionState = (typeof PROVIDER_RESOLUTION_STATES)[number];

/** One provider contract a Runtime Module needs from the running Paper process. */
export interface ProviderCapabilityRequirement {
  capability: ProviderCapabilityId;
  /** Paper descriptor identities allowed to attempt this contract. */
  candidates: string[];
  /** The sole candidate whose exact target artifact may be provisioned by Theatron. */
  recommended: string;
}

/**
 * One dependency the plugin needs — the S3 KEY on the PRIVATE mirror plus its integrity
 * digest (sprint 20). The plugin resolves the key to a short-lived presigned GET URL through
 * the server-token-guarded engine endpoint, then downloads the bytes directly from S3. It is
 * never a public url: only a genuinely-linked server (holding a valid mc-server token) can
 * pull a dependency.
 */
export interface PluginDependency {
  /** Absent only on catalog rows published before modular releases. */
  kind?: "plugin";
  name: string;
  version: string;
  /** S3 key under {@link DEPENDENCY_KEY_PREFIX} on the private mirror — never a public url. */
  key: string;
  /**
   * Set only on a Bedrock Provider Set member Theatron may not convey (GPLv3 ViaVersion /
   * ViaBackwards, ADR-0147 §2): the plugin downloads from this HTTPS upstream URL on a
   * {@link BEDROCK_UPSTREAM_HOSTS} host instead of presigning `key`, and verifies `sha256` exactly
   * as for a mirrored pin. `key` then names the artifact for the ownership ledger only.
   */
  upstreamUrl?: string;
  sha256: string;
  required: boolean;
  /** Provider contracts satisfied by this exact, downloadable recommendation. */
  providesCapabilities?: ProviderCapabilityId[];
}

/**
 * The provider pins of `apps/plugin/dependencies.yml` (ADR-0042) by exact Minecraft version,
 * validated one way for every reader: the release scripts that publish them, and an authorized
 * local development session that installs them straight from the checkout. `document` is the
 * parsed YAML; `source` names it in errors.
 */
export function parseProviderManifest(document: unknown, source: string): Record<string, PluginDependency[]> {
  const byMinecraft = (document as { dependencies?: Record<string, unknown> } | null)?.dependencies ?? {};
  const out: Record<string, PluginDependency[]> = {};
  for (const [minecraftVersion, pins] of Object.entries(byMinecraft)) {
    if (!Array.isArray(pins)) throw new Error(`${source} dependencies["${minecraftVersion}"] must be a list`);
    out[minecraftVersion] = pins.map((pin) => providerPin(pin as Partial<ProviderPin>, source));
  }
  return out;
}

interface ProviderPin {
  name: string;
  version: string;
  sha256: string;
  required?: boolean;
  key?: string;
  providesCapabilities?: unknown[];
}

function providerPin(pin: Partial<ProviderPin>, source: string): PluginDependency {
  if (!pin.name || !pin.version || !pin.sha256) {
    throw new Error(`${source} has a dependency pin missing name/version/sha256`);
  }
  if (!/^[a-fA-F0-9]{64}$/.test(pin.sha256)) {
    throw new Error(`${pin.name} ${pin.version}: sha256 must be a 64-char hex digest`);
  }
  const capabilities = pin.providesCapabilities;
  if (
    !Array.isArray(capabilities) ||
    capabilities.length === 0 ||
    capabilities.some((capability) => !PROVIDER_CAPABILITY_IDS.includes(capability as ProviderCapabilityId)) ||
    new Set(capabilities).size !== capabilities.length
  ) {
    throw new Error(`${pin.name} ${pin.version}: providesCapabilities must contain unique known capabilities`);
  }
  const slug = pin.name.toLowerCase().replace(/[^a-z0-9.-]/g, "-");
  const key = pin.key ?? `${DEPENDENCY_KEY_PREFIX}${slug}/${slug}-${pin.version}.jar`;
  if (!/^provider\/(?!.*\.\.)[\w./-]+$/.test(key)) {
    throw new Error(`${pin.name} ${pin.version}: key "${key}" must be under ${DEPENDENCY_KEY_PREFIX}`);
  }
  return {
    kind: "plugin",
    name: pin.name,
    version: pin.version,
    key,
    sha256: pin.sha256,
    required: pin.required !== false,
    providesCapabilities: [...(capabilities as ProviderCapabilityId[])].sort(compareCodeUnits),
  };
}

/** One independently versioned first-party module resolved for a linked server. */
export interface PluginModuleRelease {
  kind: "module";
  id: string;
  version: string;
  api: number;
  /** Private S3 key under {@link MODULE_KEY_PREFIX}. */
  key: string;
  sha256: string;
  size: number;
  required: true;
  /** Capabilities this artifact can satisfy for a portable Runtime Snapshot. */
  provides?: string[];
  /** Versioned public contracts implemented by this exact module artifact. */
  extensionContracts?: ExtensionContractPin[];
  /** Exact or SemVer-range requirements followed transitively by the plan resolver. */
  requiresModules?: Array<{ id: string; version: string }>;
  /** Paper providers required by this module in the selected Minecraft lane. */
  requiresPlugins?: Array<{ name: string; version: string }>;
  /** Additive provider-capability requirements for kernels that support operator alternatives. */
  requiresProviders?: ProviderCapabilityRequirement[];
  /** Operational modules installed on every Studio-connected server. */
  automatic?: boolean;
  /**
   * Installed only when the named Server Setting is on (ADR-0147): an opt-in module is an
   * exception to "the complete release is the installation root" (ADR-0067 §4).
   */
  optIn?: ModuleOptInSetting;
  packContribution?: PluginModulePackContribution;
}

export interface ServerModulePlanReady {
  state: "ready";
  hash: string;
  requiredCapabilities: string[];
  requiredExtensionContracts: ExtensionContractPin[];
  modules: PluginModuleRelease[];
  dependencies: PluginDependency[];
  /** The Bedrock Provider Set section when Bedrock Support is on and certified (ADR-0147). */
  bedrock?: BedrockPlanSection;
}

export interface ServerModulePlanConflict {
  state: "conflict";
  code:
    | "missing-module"
    | "missing-capability"
    | "missing-provider"
    | "ambiguous-provider"
    | "version-conflict"
    | "ambiguous-capability";
  message: string;
}

export type ServerModulePlan = ServerModulePlanReady | ServerModulePlanConflict;

export type PluginReleaseArtifact = PluginDependency | PluginModuleRelease;

export const PLUGIN_RELEASE_CERTIFICATION_KINDS = ["verified", "legacy-declared"] as const;
export type PluginReleaseCertificationKind = (typeof PLUGIN_RELEASE_CERTIFICATION_KINDS)[number];

/** Evidence gates that must have passed in one authoritative release rehearsal. */
export const PLUGIN_RELEASE_CERTIFICATION_GATES = {
  compileAndJvm: "passed",
  artifactBoundaryAndMetadata: "passed",
  controlledCatalogGatewayRuntime: "passed",
  realPaperProviderActionsAndRestart: "passed",
} as const;
export type PluginReleaseCertificationGates = typeof PLUGIN_RELEASE_CERTIFICATION_GATES;

export interface PluginReleaseObject {
  key: string;
  sha256: string;
  size?: number;
}

/** One immutable executable lane below a logical Theatron release. */
export interface PluginReleaseTargetInput {
  target: string;
  minecraftVersion: string;
  requiredJavaVersion: number;
  paperApiCoordinate: string;
  paperBuild: string;
  paperServerSha256: string;
  sourceCommit: string;
  jvmSourceSha256: string;
  kernel: Required<PluginReleaseObject>;
  certificationManifest: Omit<PluginReleaseObject, "size">;
  certification: {
    kind: PluginReleaseCertificationKind;
    certifiedAt?: string | null;
    gates: PluginReleaseCertificationGates;
  };
  artifacts: PluginReleaseArtifact[];
  packContributions?: PluginModulePackContribution[];
}

export interface PluginReleaseTargetSummary {
  id: string;
  target: string;
  minecraftVersion: string;
  requiredJavaVersion: number;
  certificationKind: PluginReleaseCertificationKind;
  certifiedAt: string | null;
  withdrawn: boolean;
}

/**
 * One row of the fleet-level plugin download page (`GET /api/tenants/plugin-releases`): a LIVE
 * (non-yanked) build with its public download. Unlike {@link PluginReleaseSummary} it carries the
 * jar url + digest, because this list IS the download surface — a user grabs the plugin here before
 * ever creating a server, and the desktop launcher's catalog. The jar stays on the public mirror (ADR-0038), so exposing the url is
 * fine; the sha256 lets the careful operator verify what they downloaded.
 */
export interface PluginReleaseDownload extends PluginTargetDownload {
  certificationKind: PluginReleaseCertificationKind;
  version: string;
  channel: ReleaseChannel;
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
}

/**
 * One build of a plugin version on the fleet download page (`/workspace/plugin`): a LIVE (non-yanked)
 * target with its public download. The jar stays on the public mirror (ADR-0038), so exposing the url
 * is fine; the digest is kept for clients that verify, though the page does not show it.
 */
export interface PluginTargetDownload {
  targetId: string;
  target: string;
  minecraftVersion: string;
  requiredJavaVersion: number;
  /** Certified Paper pin; null on legacy downloads that cannot drive automatic installation. */
  paperBuild: number | null;
  paperServerSha256: string | null;
  jarUrl: string;
  jarSha256: string;
  jarSize: number;
}

/**
 * One plugin version on the download page with its live builds, newest Minecraft first. Unlike
 * {@link PluginReleaseSummary} it carries the jar urls, because this IS the download surface — a user
 * grabs the plugin here before ever creating a server.
 */
export interface PluginVersionDownload {
  version: string;
  channel: ReleaseChannel;
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
  targets: PluginTargetDownload[];
}

/**
 * The download page's version-table query (`GET /api/tenants/plugin-releases/versions`), filtered and
 * paged by the engine.
 */
export interface PluginReleaseQuery {
  /** Part of a plugin version (`0.4` or `v0.4`) or of a Minecraft version (`1.21`). */
  search?: string;
  channel?: ReleaseChannel;
  limit?: number;
  offset?: number;
}

/** `GET /api/tenants/plugin-releases/latest`: the download page's hero. */
export interface LatestPluginRelease {
  /** The newest `release`-channel version with a live build, or `null` when there is none. */
  newest: PluginVersionDownload | null;
}

/** Admin listing / dashboard summary — carries no urls and no S3 keys. */
export interface PluginReleaseSummary {
  version: string;
  channel: ReleaseChannel;
  targets: PluginReleaseTargetSummary[];
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
}

/** What a server needs to actually install a build (sprint 20 puts this on the link). */
export interface PluginReleaseResolved {
  targetId: string;
  target: string;
  minecraftVersion: string;
  requiredJavaVersion: number;
  version: string;
  channel: ReleaseChannel;
  jarUrl: string;
  jarSha256: string;
  jarSize: number;
  changelog: string | null;
  mandatory: boolean;
  dependencies: PluginDependency[];
  modules: PluginModuleRelease[];
}

/**
 * The per-server read model the dashboard 'Plugin' screen renders (fully in sprint 20).
 *
 * Two of its fields are consumed NOW (sprint 19): `declaredMinecraftVersion` for the card
 * fallback and `latestDownload` for the plugin download button.
 */
export interface ServerPluginState {
  /** `servers.plugin_version`, from `link.hello`. `null` until a first successful link. */
  installedVersion: string | null;
  /** Exact build target reported by new kernels; absent on legacy kernels. */
  installedTarget: string | null;
  /** `servers.minecraft_version`, the REPORTED value owned by the handshake (ADR-0029). */
  installedMinecraftVersion: string | null;
  /** `servers.declared_minecraft_version`, the operator's create-time hint (ADR-0029 amendment). */
  declaredMinecraftVersion: string | null;
  /** Newest compatible build in the `release` channel; `null` when the MC version is unsupported. */
  latest: PluginReleaseSummary | null;
  /**
   * The download the plugin screen links to NOW. Carries the url the summary omits.
   * Resolved against `reported ?? declared`, so it is non-null before a first link as
   * long as the chosen MC version has a compatible `release` build.
   */
  latestDownload: {
    version: string;
    target: string;
    jarUrl: string;
    jarSha256: string;
  } | null;
  updateAvailable: boolean;
  mandatory: boolean;
}

/** Release manifest supplied by CI. */
export interface PublishPluginReleaseInput {
  version: string;
  channel: ReleaseChannel;
  minProtocol: number;
  maxProtocol: number;
  targets: PluginReleaseTargetInput[];
  changelog?: string;
  featured?: boolean;
  mandatory?: boolean;
}

type CertificationSubjectTarget = Omit<PluginReleaseTargetInput, "certificationManifest" | "certification">;

function stableCertificationValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableCertificationValue);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableCertificationValue(entry)]),
    );
  }
  return value;
}

/**
 * Canonical bytes bound by a certification manifest. This intentionally covers the complete
 * logical release identity and the complete executable target set, while excluding only the
 * certification envelope itself. Any artifact, provider, kernel, Paper or release metadata
 * change therefore invalidates existing evidence.
 */
export function pluginReleaseCertificationSubjectJson(
  release: Omit<PublishPluginReleaseInput, "targets">,
  targets: Array<CertificationSubjectTarget | PluginReleaseTargetInput>,
): string {
  const subjectTargets = targets
    .map((target) => {
      const subjectTarget = Object.fromEntries(
        Object.entries(target).filter(([key]) => key !== "certificationManifest" && key !== "certification"),
      ) as CertificationSubjectTarget;
      const artifacts = [...subjectTarget.artifacts]
        .map((artifact) => stableCertificationValue(artifact))
        .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
      return { ...subjectTarget, artifacts };
    })
    .sort((left, right) => left.target.localeCompare(right.target));
  return JSON.stringify(
    stableCertificationValue({
      release: {
        version: release.version,
        channel: release.channel,
        minProtocol: release.minProtocol,
        maxProtocol: release.maxProtocol,
        changelog: release.changelog ?? null,
        featured: release.featured ?? false,
        mandatory: release.mandatory ?? false,
      },
      targets: subjectTargets,
    }),
  );
}
