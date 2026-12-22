import type { ExtensionContractPin } from "./extensions/contract-pins";
import type { BedrockPlanSection } from "./bedrock";
import { compareCodeUnits } from "./code-unit-order";

export const RELEASE_CHANNELS = ["release", "beta", "alpha"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export const DEPENDENCY_KEY_PREFIX = "provider/";
export const MODULE_KEY_PREFIX = "plugin-module/";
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

export const MODULE_OPT_IN_SETTINGS = ["bedrock-support"] as const;
export type ModuleOptInSetting = (typeof MODULE_OPT_IN_SETTINGS)[number];

export function isModuleOptInSetting(value: unknown): value is ModuleOptInSetting {
  return (MODULE_OPT_IN_SETTINGS as readonly unknown[]).includes(value);
}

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

export interface ProviderCapabilityRequirement {
  capability: ProviderCapabilityId;
  candidates: string[];
  /** The sole candidate whose exact target artifact may be provisioned by Theatron. */
  recommended: string;
}

export interface PluginDependency {
  kind?: "plugin";
  name: string;
  version: string;
  key: string;
  /**
   * Set only on a member Theatron may not convey: the plugin downloads from this HTTPS URL, on a
   * {@link BEDROCK_UPSTREAM_HOSTS} host, instead of presigning `key`, and verifies `sha256`.
   * `key` then only names the artifact.
   */
  upstreamUrl?: string;
  sha256: string;
  required: boolean;
  providesCapabilities?: ProviderCapabilityId[];
}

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

export interface PluginModuleRelease {
  kind: "module";
  id: string;
  version: string;
  api: number;
  key: string;
  sha256: string;
  size: number;
  required: true;
  provides?: string[];
  extensionContracts?: ExtensionContractPin[];
  /** Exact or SemVer-range versions. */
  requiresModules?: Array<{ id: string; version: string }>;
  requiresPlugins?: Array<{ name: string; version: string }>;
  requiresProviders?: ProviderCapabilityRequirement[];
  /** Operational modules installed on every Studio-connected server. */
  automatic?: boolean;
  /** Installed only when the named Server Setting is on. */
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

export interface PluginReleaseDownload extends PluginTargetDownload {
  certificationKind: PluginReleaseCertificationKind;
  version: string;
  channel: ReleaseChannel;
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
}

export interface PluginTargetDownload {
  targetId: string;
  target: string;
  minecraftVersion: string;
  requiredJavaVersion: number;
  paperBuild: number | null;
  paperServerSha256: string | null;
  jarUrl: string;
  jarSha256: string;
  jarSize: number;
}

export interface PluginVersionDownload {
  version: string;
  channel: ReleaseChannel;
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
  targets: PluginTargetDownload[];
}

export interface PluginReleaseQuery {
  /** Part of a plugin version (`0.4` or `v0.4`) or of a Minecraft version (`1.21`). */
  search?: string;
  channel?: ReleaseChannel;
  limit?: number;
  offset?: number;
}

export interface LatestPluginRelease {
  /** The newest `release`-channel version with a live build, or `null` when there is none. */
  newest: PluginVersionDownload | null;
}

/** Admin listing / dashboard summary — carries no urls and no storage keys. */
export interface PluginReleaseSummary {
  version: string;
  channel: ReleaseChannel;
  targets: PluginReleaseTargetSummary[];
  changelog: string | null;
  featured: boolean;
  mandatory: boolean;
  releasedAt: string;
}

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

export interface ServerPluginState {
  /** Reported by `link.hello`; `null` until a first successful link. */
  installedVersion: string | null;
  installedTarget: string | null;
  /** The REPORTED Minecraft version, owned by the handshake. */
  installedMinecraftVersion: string | null;
  declaredMinecraftVersion: string | null;
  /** Newest compatible build in the `release` channel; `null` when the MC version is unsupported. */
  latest: PluginReleaseSummary | null;
  /**
   * The download the plugin screen links to now, including the url the summary omits. Resolved against
   * `reported ?? declared`, so it is non-null once the chosen MC version has a compatible `release` build.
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
 * Canonical bytes bound by a certification manifest: the complete release identity and executable
 * target set, excluding only the certification envelope.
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
