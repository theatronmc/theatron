import { createHash } from "node:crypto";
import semver from "semver";
import type {
  BedrockPlanSection,
  ModuleOptInSetting,
  PluginReleaseArtifact,
  PluginModuleRelease,
  PluginDependency,
  ServerModulePlan,
} from "@apeyron-engineering/shared-types";
import type { ExtensionContractPin } from "@apeyron-engineering/shared-types/extensions";
import { contractServes } from "./contract-compatibility.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

/**
 * The lane's certified Bedrock Provider Set, passed only when the server has Bedrock Support on
 * (ADR-0147 §3). Its members are engine-certified provider pins, not release content.
 */
export interface BedrockPlanInput {
  section: BedrockPlanSection;
  dependencies: PluginDependency[];
}

/**
 * Resolve availability facts into one exact, deterministic desired composition.
 *
 * The complete release is the installation root (ADR-0067 §4) with one exception: a module with an
 * `optIn` Server Setting is included only while that setting is on. Today that is `bedrock-support`,
 * on exactly when `bedrock` is given; its Set members then join the dependencies as ordinary pins
 * and its section is covered by the hash (ADR-0147 §3).
 */
export function resolveServerModulePlan(
  artifacts: PluginReleaseArtifact[],
  requiredCapabilities: string[],
  requiredExtensionContracts: ExtensionContractPin[],
  bedrock: BedrockPlanInput | null = null,
): ServerModulePlan {
  const optInOn: Record<ModuleOptInSetting, boolean> = { "bedrock-support": bedrock !== null };
  const modules = artifacts.filter(
    (artifact): artifact is PluginModuleRelease =>
      artifact.kind === "module" && (!artifact.optIn || optInOn[artifact.optIn]),
  );
  const setMembers = new Set(
    (bedrock?.dependencies ?? []).map((dependency) => dependency.name.toLocaleLowerCase("en-US")),
  );
  const dependencies = [
    ...artifacts
      .filter((artifact): artifact is PluginDependency => artifact.kind !== "module")
      // A Set member is the engine's certified pin for that plugin: it replaces a release pin of the same name.
      .filter((artifact) => !setMembers.has(artifact.name.toLocaleLowerCase("en-US"))),
    ...(bedrock?.dependencies ?? []),
  ].map((artifact) => ({ ...artifact, kind: "plugin" as const }));
  const capabilities = [...new Set(requiredCapabilities)].sort(compareCodeUnits);

  const contracts = [...requiredExtensionContracts].sort(
    (a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version),
  );
  const conflict = findContractConflict(contracts, modules) ?? findCapabilityConflict(capabilities, modules);
  if (conflict) return conflict;

  const selection: PlanSelection = {
    moduleById: new Map(modules.map((module) => [module.id, module])),
    pluginByName: new Map(dependencies.map((dependency) => [dependency.name.toLocaleLowerCase("en-US"), dependency])),
    dependencies,
    selectedModules: new Map(),
    // The exact-target release is the zero-config product baseline; deployment requirements
    // validate and extend compatibility but never prune freshly linked servers.
    selectedPlugins: new Map(dependencies.map((dependency) => [dependency.name, dependency])),
  };
  const selectionConflict = selectRequiredModules(
    modules.map((module) => module.id),
    selection,
  );
  if (selectionConflict) return selectionConflict;

  const exactModules = [...selection.selectedModules.values()]
    .map(exactModule)
    .sort((a, b) => a.id.localeCompare(b.id));
  const exactDependencies = [...selection.selectedPlugins.values()]
    .map(exactDependency)
    .sort((a, b) => a.name.localeCompare(b.name));
  const projection = {
    requiredCapabilities: capabilities,
    requiredExtensionContracts: contracts,
    modules: exactModules.map(projectModule),
    dependencies: exactDependencies.map(projectDependency),
    ...(bedrock ? { bedrock: bedrock.section } : {}),
  };
  return {
    state: "ready",
    hash: createHash("sha256").update(JSON.stringify(projection)).digest("hex"),
    requiredCapabilities: capabilities,
    requiredExtensionContracts: contracts,
    modules: exactModules,
    dependencies: exactDependencies,
    ...(bedrock ? { bedrock: bedrock.section } : {}),
  };
}

type PlanConflict = Extract<ServerModulePlan, { state: "conflict" }>;
type PlanDependency = PluginDependency & { kind: "plugin" };

interface PlanSelection {
  moduleById: Map<string, PluginModuleRelease>;
  pluginByName: Map<string, PlanDependency>;
  dependencies: PlanDependency[];
  selectedModules: Map<string, PluginModuleRelease>;
  selectedPlugins: Map<string, PlanDependency>;
}

function findContractConflict(contracts: ExtensionContractPin[], modules: PluginModuleRelease[]): PlanConflict | null {
  for (const contract of contracts) {
    const candidates = modules.filter((module) => module.extensionContracts?.some((pin) => pin.id === contract.id));
    if (candidates.length > 1)
      return {
        state: "conflict",
        code: "ambiguous-capability",
        message: `Multiple modules provide public contract ${contract.id}`,
      };
    if (candidates.length === 0)
      return {
        state: "conflict",
        code: "missing-capability",
        message: `No module provides public contract ${contract.id}`,
      };
    // One provider must serve every pin of the contract: two pins of one major resolve to its
    // newer minor, pins of two majors can never both be served and stay a conflict.
    const [provider] = candidates;
    if (!provider?.extensionContracts?.some((provided) => contractServes(provided, contract))) {
      return {
        state: "conflict",
        code: "version-conflict",
        message: `Public contract ${contract.id} ${contract.version} is unavailable`,
      };
    }
  }
  return null;
}

function findCapabilityConflict(capabilities: string[], modules: PluginModuleRelease[]): PlanConflict | null {
  for (const capability of capabilities) {
    const candidates = modules.filter((module) => module.provides?.includes(capability));
    if (candidates.length === 0) {
      return { state: "conflict", code: "missing-capability", message: `No module provides capability ${capability}` };
    }
  }
  return null;
}

function selectRequiredModules(pending: string[], selection: PlanSelection): PlanConflict | null {
  while (pending.length > 0) {
    const id = pending.shift()!;
    if (selection.selectedModules.has(id)) continue;
    const module = selection.moduleById.get(id);
    if (!module) {
      return { state: "conflict", code: "missing-module", message: `Required module ${id} is unavailable` };
    }
    selection.selectedModules.set(id, module);
    const conflict =
      selectModuleRequirements(module, pending, selection) ??
      selectPluginRequirements(module, selection) ??
      selectProviderRequirements(module, selection);
    if (conflict) return conflict;
  }
  return null;
}

function selectModuleRequirements(
  module: PluginModuleRelease,
  pending: string[],
  selection: PlanSelection,
): PlanConflict | null {
  const { id } = module;
  for (const requirement of module.requiresModules ?? []) {
    const dependency = selection.moduleById.get(requirement.id);
    if (!dependency) {
      return {
        state: "conflict",
        code: "missing-module",
        message: `${id} requires unavailable module ${requirement.id}`,
      };
    }
    if (!semver.satisfies(dependency.version, requirement.version, { includePrerelease: true })) {
      return {
        state: "conflict",
        code: "version-conflict",
        message: `${id} requires ${requirement.id} ${requirement.version}, catalog pins ${dependency.version}`,
      };
    }
    pending.push(requirement.id);
  }
  return null;
}

function selectPluginRequirements(module: PluginModuleRelease, selection: PlanSelection): PlanConflict | null {
  const { id } = module;
  for (const requirement of module.requiresPlugins ?? []) {
    const dependency = selection.pluginByName.get(requirement.name.toLocaleLowerCase("en-US"));
    if (!dependency) {
      return {
        state: "conflict",
        code: "missing-provider",
        message: `${id} requires unavailable provider ${requirement.name}`,
      };
    }
    if (
      requirement.version !== "*" &&
      !semver.satisfies(dependency.version, requirement.version, { includePrerelease: true })
    ) {
      return {
        state: "conflict",
        code: "version-conflict",
        message: `${id} requires ${requirement.name} ${requirement.version}, catalog pins ${dependency.version}`,
      };
    }
    selection.selectedPlugins.set(dependency.name, dependency);
  }
  return null;
}

function selectProviderRequirements(module: PluginModuleRelease, selection: PlanSelection): PlanConflict | null {
  const { id } = module;
  const { dependencies } = selection;
  for (const requirement of module.requiresProviders ?? []) {
    const candidateNames = new Set(requirement.candidates.map((candidate) => candidate.toLocaleLowerCase("en-US")));
    const recommendedName = requirement.recommended.toLocaleLowerCase("en-US");
    if (!candidateNames.has(recommendedName)) {
      return {
        state: "conflict",
        code: "missing-provider",
        message: `${id} recommends ${requirement.recommended} for ${requirement.capability} but does not accept that identity`,
      };
    }
    const alternativesWithArtifacts = dependencies.filter(
      (dependency) =>
        candidateNames.has(dependency.name.toLocaleLowerCase("en-US")) &&
        dependency.name.toLocaleLowerCase("en-US") !== recommendedName,
    );
    const [alternative] = alternativesWithArtifacts;
    if (alternative) {
      return {
        state: "conflict",
        code: "ambiguous-provider",
        message: `${id} declares operator-only alternative ${alternative.name} as release content`,
      };
    }
    const recommendations = dependencies.filter((dependency) =>
      dependency.providesCapabilities?.includes(requirement.capability),
    );
    const [recommendation] = recommendations;
    if (recommendations.length !== 1 || !recommendation) {
      return {
        state: "conflict",
        code: recommendations.length === 0 ? "missing-provider" : "ambiguous-provider",
        message: `${id} requires one recommended provider for ${requirement.capability}; found ${
          recommendations.length === 0 ? "none" : recommendations.length
        }`,
      };
    }
    if (recommendation.name.toLocaleLowerCase("en-US") !== recommendedName) {
      return {
        state: "conflict",
        code: "missing-provider",
        message: `${id} recommends ${requirement.recommended} for ${requirement.capability}, but the exact artifact is ${recommendation.name}`,
      };
    }
    selection.selectedPlugins.set(recommendation.name, recommendation);
  }
  return null;
}

function exactModule(module: PluginModuleRelease) {
  return {
    ...module,
    ...(module.provides ? { provides: [...module.provides].sort(compareCodeUnits) } : {}),
    ...(module.extensionContracts
      ? { extensionContracts: [...module.extensionContracts].sort((a, b) => a.id.localeCompare(b.id)) }
      : {}),
    ...(module.requiresModules
      ? {
          requiresModules: [...module.requiresModules].sort(
            (a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version),
          ),
        }
      : {}),
    ...(module.requiresPlugins
      ? {
          requiresPlugins: [...module.requiresPlugins].sort(
            (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
          ),
        }
      : {}),
    ...(module.requiresProviders
      ? {
          requiresProviders: [...module.requiresProviders]
            .map((requirement) => ({
              ...requirement,
              candidates: [...requirement.candidates].sort(compareCodeUnits),
            }))
            .sort((a, b) => a.capability.localeCompare(b.capability)),
        }
      : {}),
  };
}

function exactDependency(dependency: PlanDependency) {
  return {
    ...dependency,
    ...(dependency.providesCapabilities
      ? {
          providesCapabilities: [...dependency.providesCapabilities].sort(compareCodeUnits),
        }
      : {}),
  };
}

function projectModule(module: ReturnType<typeof exactModule>) {
  return {
    automatic: module.automatic ?? false,
    api: module.api,
    id: module.id,
    key: module.key,
    provides: [...(module.provides ?? [])].sort(compareCodeUnits),
    extensionContracts: module.extensionContracts ?? [],
    required: module.required,
    requiresModules: [...(module.requiresModules ?? [])].sort(
      (a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version),
    ),
    requiresPlugins: [...(module.requiresPlugins ?? [])].sort(
      (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
    ),
    ...(module.requiresProviders ? { requiresProviders: module.requiresProviders } : {}),
    sha256: module.sha256,
    size: module.size,
    version: module.version,
  };
}

function projectDependency(dependency: ReturnType<typeof exactDependency>) {
  return {
    key: dependency.key,
    kind: "plugin" as const,
    name: dependency.name,
    required: dependency.required,
    sha256: dependency.sha256,
    version: dependency.version,
    ...(dependency.providesCapabilities
      ? {
          providesCapabilities: dependency.providesCapabilities,
        }
      : {}),
    ...(dependency.upstreamUrl ? { upstreamUrl: dependency.upstreamUrl } : {}),
  };
}
