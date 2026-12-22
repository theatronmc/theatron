import { FEATURES, featureSatisfies, type FeatureValue } from "./features";
import type { WorkspaceValues } from "./workspace-policy";

/** Workspace requirements are separate from the capabilities provided by Paper. */
export interface FlowNodeFeatureRequirement {
  key: "flow.node-tier" | "gesture.npc" | "npc.advanced-triggers";
  value: FeatureValue;
}

export const ADVANCED_FLOW_NODE_TYPES: readonly string[] = ["action.npc-movement", "action.npc-combat"];

const REQUIREMENTS: ReadonlyMap<string, FlowNodeFeatureRequirement> = new Map<string, FlowNodeFeatureRequirement>([
  // A Gesture plays through the Gesture module: in a Scoped Flow and as a Conversation action alike.
  ["action.npc-gesture", { key: "gesture.npc", value: true }],
  ["event.npc-left-click", { key: "npc.advanced-triggers", value: true }],
  ["event.npc-damaged", { key: "npc.advanced-triggers", value: true }],
  ["event.npc-proximity", { key: "npc.advanced-triggers", value: true }],
  ...ADVANCED_FLOW_NODE_TYPES.map((type): [string, FlowNodeFeatureRequirement] => [
    type,
    { key: "flow.node-tier", value: "advanced" },
  ]),
]);

/** What the workspace must support for this node type (a Flow node or a Conversation action), or null. */
export function flowNodeRequiredFeature(nodeType: string): FlowNodeFeatureRequirement | null {
  return REQUIREMENTS.get(nodeType) ?? null;
}

export type FlowNodeAvailability =
  | { available: true }
  | { available: false; requires: FlowNodeFeatureRequirement; /** The feature's title, for a lock. */ title: string };

/**
 * Whether a tenant resolving to `features` may publish — and newly add — this node. Unknown
 * features (still loading on the web, or a platform operator the engine does not gate) lock nothing.
 */
export function flowNodeAvailability(
  nodeType: string,
  features: WorkspaceValues | null | undefined,
): FlowNodeAvailability {
  const requires = flowNodeRequiredFeature(nodeType);
  if (!requires || !features) return { available: true };
  return featureSatisfies(requires.key, features[requires.key], requires.value)
    ? { available: true }
    : { available: false, requires, title: FEATURES[requires.key].title };
}
