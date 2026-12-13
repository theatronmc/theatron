import type { ModuleDescriptor } from "@apeyron-engineering/shared-types";
import {
  buildInitialValue,
  type RegionBehaviorLayout,
  type ZoneModule,
} from "@/features/authoring-kernel/public";
import type {
  RegionBehaviorAdapter,
  RegionBehaviorDraft,
  RegionBehaviorSnapshot,
  RegionBehaviorT,
} from "./region-behavior-adapter";
import { RegionBehaviorConflictError } from "./region-behavior-adapter";

function isPolicyDenied(value: unknown): boolean {
  return value === "deny" || (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { mode?: unknown }).mode === "nobody"
  );
}

function semanticValueEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => semanticValueEqual(value, right[index]));
  }
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object"
  ) return false;
  const leftEntries = Object.entries(left);
  const rightRecord = right as Record<string, unknown>;
  return leftEntries.length === Object.keys(rightRecord).length &&
    leftEntries.every(([key, value]) =>
      Object.hasOwn(rightRecord, key) && semanticValueEqual(value, rightRecord[key])
    );
}

function regionBehaviorDescriptors(descriptors: ModuleDescriptor[]): ModuleDescriptor[] {
  return descriptors.filter(
    (descriptor) =>
      descriptor.ownerKind === "region" &&
      descriptor.behaviorKind === "persistent",
  );
}

function descriptorEqual(left: ModuleDescriptor, right: ModuleDescriptor): boolean {
  return left.type === right.type &&
    left.label === right.label &&
    left.hint === right.hint &&
    left.category === right.category &&
    left.schemaVersion === right.schemaVersion &&
    semanticValueEqual(left.jsonSchema, right.jsonSchema) &&
    semanticValueEqual(left.requiredCapabilities, right.requiredCapabilities) &&
    semanticValueEqual(left.targets, right.targets) &&
    left.ownerKind === right.ownerKind &&
    left.behaviorKind === right.behaviorKind &&
    left.repeatable === right.repeatable &&
    left.authoringAvailability === right.authoringAvailability &&
    left.runtimeSupport === right.runtimeSupport &&
    left.authoringReason === right.authoringReason;
}

function descriptorCatalogEqual(
  left: ModuleDescriptor[],
  right: ModuleDescriptor[],
): boolean {
  const leftRegionDescriptors = regionBehaviorDescriptors(left);
  const rightRegionDescriptors = regionBehaviorDescriptors(right);
  return leftRegionDescriptors.length === rightRegionDescriptors.length &&
    leftRegionDescriptors.every((descriptor, index) =>
      descriptorEqual(descriptor, rightRegionDescriptors[index]!)
    );
}

export interface RegionBehaviorIssue {
  id: string;
  behaviorId: string;
  message: string;
  blocking: boolean;
}

export interface RegionBehaviorItem {
  module: ZoneModule;
  descriptor?: ModuleDescriptor;
  readOnly: boolean;
  removable: true;
  reason?: string;
  position: { x: number; y: number };
  issues: RegionBehaviorIssue[];
}

export type RegionBehaviorAuthoringState =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "unsupported-format"; message: string }
  | { status: "error"; message: string }
  | {
      status: "ready";
      region: { key: string; label: string };
      behaviors: RegionBehaviorItem[];
      available: ModuleDescriptor[];
      issues: RegionBehaviorIssue[];
      dirty: boolean;
      saving: boolean;
      conflict: boolean;
    };

export interface RegionBehaviorSession {
  getState(): RegionBehaviorAuthoringState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  reportLoadError(error: unknown): void;
  refreshDescriptors(descriptors: ModuleDescriptor[]): void;
  addBehavior(type: string, position?: { x: number; y: number }): string;
  updateBehavior(id: string, configuration: Record<string, unknown>): void;
  removeBehavior(id: string): void;
  moveBehavior(id: string, position: { x: number; y: number }): void;
  save(): Promise<void>;
  reload(): Promise<void>;
}

export function createRegionBehaviorSession(input: {
  adapter: RegionBehaviorAdapter;
  descriptors: ModuleDescriptor[];
  t: RegionBehaviorT;
  createId?: () => string;
}): RegionBehaviorSession {
  const { t } = input;
  const listeners = new Set<() => void>();
  const createId = input.createId ?? (() => crypto.randomUUID());
  let descriptors = input.descriptors;
  let state: RegionBehaviorAuthoringState = { status: "loading" };
  let baseline: RegionBehaviorSnapshot | null = null;
  let draft: RegionBehaviorDraft | null = null;
  let saveInFlight = false;
  let lifecycleConflict = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const setState = (next: RegionBehaviorAuthoringState) => {
    state = next;
    notify();
  };

  const regionDescriptors = () =>
    regionBehaviorDescriptors(descriptors);

  const descriptorFor = (type: string) =>
    regionDescriptors().find((descriptor) => descriptor.type === type);

  const positionFor = (module: ZoneModule, index: number, layout: RegionBehaviorLayout) =>
    layout[module.id] ?? {
      x: 60 + (index % 3) * 280,
      y: 60 + Math.floor(index / 3) * 200,
    };

  const isDirty = () =>
    !!baseline &&
    !!draft &&
    JSON.stringify({ behaviors: baseline.behaviors, layout: baseline.layout }) !==
      JSON.stringify(draft);

  const issuesFor = (module: ZoneModule): RegionBehaviorIssue[] => {
    const policy = baseline?.policy;
    if (!policy) return [];

    const issues: RegionBehaviorIssue[] = [];
    const add = (id: string, message: string) => {
      issues.push({ id, behaviorId: module.id, message, blocking: false });
    };
    const requiredRoleKeys = module.config.requiredRoleKeys;
    const requiresItemKey = module.config.requiresItemKey;

    if (
      module.type === "entry-requirement" &&
      (!Array.isArray(requiredRoleKeys) || requiredRoleKeys.length === 0) &&
      (typeof requiresItemKey !== "string" || requiresItemKey.trim().length === 0)
    ) {
      add(
        `entry-requirement-incomplete:${module.id}`,
        t("issues.entryRequirementIncomplete"),
      );
    }
    if (
      ["mob-spawner", "animal-population", "wave-spawner"].includes(module.type) &&
      policy.mobSpawning === "deny"
    ) {
      add(
        `policy-mob-spawning:${module.id}`,
        t("issues.policyMobSpawning"),
      );
    }
    if (module.type === "entry-requirement" && isPolicyDenied(policy.entry)) {
      add(
        `policy-entry:${module.id}`,
        t("issues.policyEntry"),
      );
    }
    if (
      module.type === "potion-effects" &&
      module.config.effect === "regeneration" &&
      policy.periodicHealth.mode === "heal"
    ) {
      add(
        `policy-periodic-health:${module.id}`,
        t("issues.policyPeriodicHealth"),
      );
    }
    if (
      module.type === "item-use-restriction" &&
      [policy.use, policy.interact, policy.blockPlace].every(isPolicyDenied)
    ) {
      add(
        `policy-item-use:${module.id}`,
        t("issues.policyItemUse"),
      );
    }
    return issues;
  };

  const itemFor = (module: ZoneModule, index: number): RegionBehaviorItem => {
    const descriptor = descriptorFor(module.type);
    const readOnly = !descriptor || descriptor.authoringAvailability !== "available";
    const reason = readOnly
      ? descriptor?.authoringReason ?? t("session.unknownBehaviorReason")
      : undefined;
    return {
      module: structuredClone(module),
      ...(descriptor ? { descriptor } : {}),
      readOnly,
      removable: true,
      ...(reason ? { reason } : {}),
      position: structuredClone(positionFor(module, index, draft?.layout ?? {})),
      issues: issuesFor(module),
    };
  };

  const available = () => {
    if (!draft) return [];
    const typeCounts = new Map<string, number>();
    for (const module of draft.behaviors)
      typeCounts.set(module.type, (typeCounts.get(module.type) ?? 0) + 1);
    return regionDescriptors().filter(
      (descriptor) =>
        descriptor.authoringAvailability === "available" &&
        (descriptor.repeatable || !typeCounts.has(descriptor.type)),
    );
  };

  const publishReadyState = () => {
    if (!baseline || !draft) throw new Error(t("session.cannotEdit"));
    const behaviors = draft.behaviors.map(itemFor);
    setState({
      status: "ready",
      region: structuredClone(baseline.region),
      behaviors,
      available: available(),
      issues: behaviors.flatMap((behavior) => behavior.issues),
      dirty: isDirty(),
      saving: saveInFlight,
      conflict: lifecycleConflict,
    });
  };

  const requireNoSaveInFlight = () => {
    if (saveInFlight) throw new Error(t("session.saveInProgress"));
  };

  const requireDraft = () => {
    requireNoSaveInFlight();
    if (state.status !== "ready" || !draft) {
      throw new Error(t("session.cannotEdit"));
    }
    return draft;
  };

  const requireEditableBehavior = (id: string) => {
    const currentDraft = requireDraft();
    const index = currentDraft.behaviors.findIndex((module) => module.id === id);
    const module = currentDraft.behaviors[index];
    if (!module) throw new Error(t("session.behaviorMissing"));
    if (itemFor(module, index).readOnly) {
      throw new Error(t("session.behaviorReadOnly"));
    }
    return { currentDraft, index, module };
  };

  const load = async () => {
    requireNoSaveInFlight();
    baseline = null;
    draft = null;
    setState({ status: "loading" });
    try {
      const result = await input.adapter.load();
      if (result.status !== "ready") {
        setState(result);
        return;
      }
      baseline = structuredClone(result.snapshot);
      draft = {
        behaviors: structuredClone(result.snapshot.behaviors),
        layout: structuredClone(result.snapshot.layout),
      };
      lifecycleConflict = false;
      publishReadyState();
    } catch (error) {
      setState({
        status: "error",
        message: error instanceof Error ? error.message : t("session.loadFailed"),
      });
    }
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    reportLoadError: (error) => {
      if (
        state.status === "ready" &&
        (state.dirty || state.saving || state.conflict)
      ) return;
      baseline = null;
      draft = null;
      setState({
        status: "error",
        message: error instanceof Error
          ? error.message
          : t("session.loadFailed"),
      });
    },
    refreshDescriptors: (nextDescriptors) => {
      if (descriptorCatalogEqual(descriptors, nextDescriptors)) return;
      descriptors = nextDescriptors;
      if (state.status === "ready") publishReadyState();
    },
    addBehavior: (type, requestedPosition) => {
      const currentDraft = requireDraft();
      const descriptor = descriptorFor(type);
      if (
        !descriptor ||
        descriptor.authoringAvailability !== "available" ||
        (!descriptor.repeatable &&
          currentDraft.behaviors.some((module) => module.type === type))
      ) {
        throw new Error(t("session.behaviorUnavailable"));
      }
      const module: ZoneModule = {
        id: createId(),
        type,
        config: buildInitialValue(descriptor.jsonSchema),
      };
      currentDraft.behaviors.push(module);
      currentDraft.layout[module.id] = requestedPosition
        ? structuredClone(requestedPosition)
        : structuredClone(positionFor(
            module,
            currentDraft.behaviors.length - 1,
            currentDraft.layout,
          ));
      publishReadyState();
      return module.id;
    },
    updateBehavior: (id, configuration) => {
      const { currentDraft, index, module } = requireEditableBehavior(id);
      currentDraft.behaviors[index] = {
        ...module,
        config: structuredClone(configuration),
      };
      publishReadyState();
    },
    removeBehavior: (id) => {
      const currentDraft = requireDraft();
      const index = currentDraft.behaviors.findIndex((module) => module.id === id);
      if (index < 0) throw new Error(t("session.behaviorMissing"));
      currentDraft.behaviors.splice(index, 1);
      delete currentDraft.layout[id];
      publishReadyState();
    },
    moveBehavior: (id, position) => {
      const { currentDraft } = requireEditableBehavior(id);
      currentDraft.layout[id] = structuredClone(position);
      publishReadyState();
    },
    save: async () => {
      const currentDraft = requireDraft();
      if (lifecycleConflict) {
        throw new Error(t("session.reloadBeforeSaving"));
      }
      if (!baseline) throw new Error(t("session.cannotEdit"));

      saveInFlight = true;
      publishReadyState();
      try {
        const saved = await input.adapter.save(
          structuredClone(baseline),
          structuredClone(currentDraft),
        );
        baseline = structuredClone(saved);
        draft = {
          behaviors: structuredClone(saved.behaviors),
          layout: structuredClone(saved.layout),
        };
      } catch (error) {
        if (error instanceof RegionBehaviorConflictError) lifecycleConflict = true;
        throw error;
      } finally {
        saveInFlight = false;
        publishReadyState();
      }
    },
    reload: async () => {
      await load();
    },
  };
}
