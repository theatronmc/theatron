import {
  NPC_CAPABILITY_CATALOG,
  npcCapabilitySurface,
  npcExecutablePropertiesForEntity,
  npcRuntimeSupportForProperty,
  type ContentPropertyValue,
  type NamespacedKey,
  type NpcCapabilityDescriptor,
  type NpcCapabilitySurface,
} from "@apeyron-engineering/shared-types";

export type NpcPropertyPanelSurface = Extract<NpcCapabilitySurface, "appearance" | "behavior" | "inventory">;
export type NpcPropertyRowKind = "switch" | "accordion";

const CREATOR_APPEARANCE_KEYS = new Set<string>([
  "theatron:npc.appearance.glow",
  "theatron:npc.appearance.effects",
  "theatron:npc.appearance.sounds",
  "theatron:npc.appearance.scale",
]);

const CREATOR_BEHAVIOR_KEYS = new Set<string>([
  "theatron:npc.physics.collisions",
  "theatron:npc.physics.health",
  "theatron:npc.physics.vulnerability",
  "theatron:npc.physics.targetability",
  "theatron:npc.physics.controllable",
]);

const CREATOR_LABELS = new Map<string, string>([
  ["theatron:npc.appearance.glow", "Glowing outline"],
  ["theatron:npc.appearance.effects", "Visual effects"],
  ["theatron:npc.appearance.sounds", "NPC sounds"],
  ["theatron:npc.appearance.scale", "Advanced scale"],
  ["theatron:npc.physics.collisions", "Blocks the way"],
  ["theatron:npc.physics.health", "Health points"],
  ["theatron:npc.physics.vulnerability", "Can be hurt"],
  ["theatron:npc.physics.targetability", "Can be targeted"],
  ["theatron:npc.physics.controllable", "Rideable and controllable"],
]);

const CREATOR_PROPERTY_ORDER = new Map<string, number>(
  [
    "theatron:npc.appearance.glow",
    "theatron:npc.appearance.effects",
    "theatron:npc.appearance.sounds",
    "theatron:npc.appearance.scale",
    "theatron:npc.physics.health",
    "theatron:npc.physics.vulnerability",
    "theatron:npc.physics.targetability",
    "theatron:npc.physics.collisions",
    "theatron:npc.physics.controllable",
  ].map((key, index) => [key, index]),
);

function byCreatorOrder(left: NpcCapabilityDescriptor, right: NpcCapabilityDescriptor): number {
  const leftOrder = CREATOR_PROPERTY_ORDER.get(left.key) ?? Number.MAX_SAFE_INTEGER;
  const rightOrder = CREATOR_PROPERTY_ORDER.get(right.key) ?? Number.MAX_SAFE_INTEGER;
  return leftOrder - rightOrder || left.label.localeCompare(right.label, "en");
}

function asRuntimeDescriptor(descriptor: NpcCapabilityDescriptor): NpcCapabilityDescriptor {
  return { ...descriptor, ...npcRuntimeSupportForProperty(descriptor.key) };
}

function belongsInGenericPicker(descriptor: NpcCapabilityDescriptor, surface: NpcPropertyPanelSurface): boolean {
  if (descriptor.section === "Entity") return false;
  if (surface === "appearance") return CREATOR_APPEARANCE_KEYS.has(descriptor.key);
  if (surface === "behavior") return CREATOR_BEHAVIOR_KEYS.has(descriptor.key);
  return npcCapabilitySurface(descriptor) === surface;
}

function withCreatorMetadata(descriptor: NpcCapabilityDescriptor): NpcCapabilityDescriptor {
  const label = CREATOR_LABELS.get(descriptor.key) ?? descriptor.label;
  if (descriptor.key === "theatron:npc.appearance.scale") return { ...descriptor, label, group: "Advanced" };
  return { ...descriptor, label };
}

export function npcPropertyRowKind(descriptor: NpcCapabilityDescriptor): NpcPropertyRowKind {
  return descriptor.valueKind === "flag" || descriptor.valueKind === "boolean" ? "switch" : "accordion";
}

export function npcNumericPropertyStep(descriptor: Pick<NpcCapabilityDescriptor, "key" | "valueKind">): number {
  if (descriptor.key === "theatron:npc.physics.health") return 1;
  return descriptor.valueKind === "integer" ? 1 : 0.1;
}

export function npcNumericPropertyValue(
  descriptor: Pick<NpcCapabilityDescriptor, "key" | "valueKind">,
  value: number,
): ContentPropertyValue {
  if (descriptor.valueKind === "integer") return { type: "integer", value: Math.trunc(value) };
  if (descriptor.key === "theatron:npc.physics.health")
    return { type: "decimal", value: Math.max(1, Math.trunc(value)) };
  return { type: "decimal", value };
}

export function npcSwitchPropertyChecked(value: ContentPropertyValue | undefined): boolean {
  if (value?.type === "boolean") return value.value;
  return Boolean(value);
}

export function npcSwitchPropertyValue(
  descriptor: Pick<NpcCapabilityDescriptor, "valueKind">,
  checked: boolean,
): ContentPropertyValue {
  if (checked && descriptor.valueKind === "flag") return { type: "flag" };
  return { type: "boolean", value: checked };
}

export function buildNpcPropertyPanelModel({
  entityType,
  excludedKeys = [],
  properties,
  surface,
  values,
  includeDiagnostics = false,
}: {
  entityType: NamespacedKey;
  excludedKeys?: NamespacedKey[];
  properties: readonly NpcCapabilityDescriptor[];
  surface: NpcPropertyPanelSurface;
  values: Record<NamespacedKey, ContentPropertyValue>;
  includeDiagnostics?: boolean;
}) {
  const excluded = new Set(excludedKeys);
  const executableKeys = new Set(npcExecutablePropertiesForEntity(entityType).map((descriptor) => descriptor.key));
  const runtimeDescriptors = properties.map(asRuntimeDescriptor);
  const descriptorsByKey = new Map(
    [...NPC_CAPABILITY_CATALOG.map(asRuntimeDescriptor), ...runtimeDescriptors].map(
      (descriptor) => [descriptor.key, descriptor] as const,
    ),
  );
  const availableDescriptors = runtimeDescriptors
    .filter((descriptor) => !excluded.has(descriptor.key))
    .filter((descriptor) => executableKeys.has(descriptor.key))
    .filter((descriptor) => descriptor.support === "editable")
    .filter((descriptor) => belongsInGenericPicker(descriptor, surface))
    .map(withCreatorMetadata)
    .toSorted(byCreatorOrder);
  const directDescriptors =
    surface === "appearance"
      ? availableDescriptors.filter((descriptor) => descriptor.key === "theatron:npc.appearance.glow")
      : [];
  const pickerDescriptors = availableDescriptors.filter(
    (descriptor) => !directDescriptors.some((direct) => direct.key === descriptor.key),
  );
  const pickerKeys = new Set(availableDescriptors.map((descriptor) => descriptor.key));
  const configuredDescriptors = pickerDescriptors.filter((descriptor) => descriptor.key in values);
  const diagnosticDescriptors = includeDiagnostics
    ? Object.keys(values)
        .filter((key): key is NamespacedKey => !pickerKeys.has(key as NamespacedKey))
        .map((key) => descriptorsByKey.get(key))
        .filter((descriptor): descriptor is NpcCapabilityDescriptor => Boolean(descriptor))
        .map(asRuntimeDescriptor)
    : [];

  return { pickerDescriptors, directDescriptors, configuredDescriptors, diagnosticDescriptors };
}
