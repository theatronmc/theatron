import {
  canConnectFlowPorts,
  GESTURE_TALK_ID,
  gestureNodeConfigForClip,
  type FlowNodeSpec,
  type ScopedFlow,
} from "@apeyron-engineering/shared-types";

export const STUDIO_FLOW_GROUPS = ["Trigger", "Player", "NPC", "Dialogue", "Conditions", "Region"] as const;
export type StudioFlowGroup = (typeof STUDIO_FLOW_GROUPS)[number];

export const STUDIO_FLOW_LIMITS = {
  experiencePoints: 10_000,
  experienceLevels: 100,
  effectDurationSeconds: 86_400,
  effectAmplifier: 4,
  rewardCooldownSeconds: 30 * 24 * 60 * 60,
} as const;

export type CooldownUnit = "seconds" | "minutes" | "hours" | "days";

export const COOLDOWN_UNIT_SECONDS: Record<CooldownUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 60 * 60,
  days: 24 * 60 * 60,
};

export function rewardCooldownParts(seconds: number): { value: number; unit: CooldownUnit } {
  const bounded = Math.max(1, Math.min(STUDIO_FLOW_LIMITS.rewardCooldownSeconds, Math.round(seconds)));
  for (const unit of ["days", "hours", "minutes"] as const) {
    const multiplier = COOLDOWN_UNIT_SECONDS[unit];
    if (bounded % multiplier === 0) return { value: bounded / multiplier, unit };
  }
  return { value: bounded, unit: "seconds" };
}

export function experienceAmountMax(mode: unknown): number {
  return mode === "levels" ? STUDIO_FLOW_LIMITS.experienceLevels : STUDIO_FLOW_LIMITS.experiencePoints;
}

export function visibleStudioFlowSpecs(specs: readonly FlowNodeSpec[]): FlowNodeSpec[] {
  return specs.filter(
    (spec) =>
      spec.category !== "event" &&
      (spec.category === "action" || spec.type === "condition.gate" || spec.type === "condition.comparison") &&
      !spec.type.startsWith("module:"),
  );
}

export function canConnectStudioFlowPorts(
  specs: ReadonlyMap<string, FlowNodeSpec>,
  sourceType: string | undefined,
  sourcePort: string | null | undefined,
  targetType: string | undefined,
  targetPort: string | null | undefined,
): boolean {
  if (!sourceType || !targetType || sourceType.startsWith("module:") || targetType.startsWith("module:")) return false;
  return canConnectFlowPorts(
    specs.get(sourceType)?.ports.find((port) => port.id === (sourcePort ?? "out")),
    specs.get(targetType)?.ports.find((port) => port.id === (targetPort ?? "in")),
  );
}

export function studioFlowGroup(spec: Pick<FlowNodeSpec, "type">): StudioFlowGroup {
  if (spec.type.startsWith("event.")) return "Trigger";
  if (spec.type.startsWith("condition.")) return "Conditions";
  if (spec.type.startsWith("module:")) return "Region";
  if (spec.type.startsWith("action.npc-")) return "NPC";
  if (spec.type === "action.message" || spec.type === "action.conversation") return "Dialogue";
  return "Player";
}

export function causalStudioFlow(flow: ScopedFlow | undefined): ScopedFlow | undefined {
  if (!flow) return undefined;
  return flow;
}

export function studioDefaultConfig(spec: Pick<FlowNodeSpec, "type" | "supportedOperations">): Record<string, unknown> {
  if (spec.type === "condition.gate" || spec.type === "condition.comparison") return {};
  if (spec.type === "action.variable-set") return { variableKey: "", operation: "set", value: false };
  if (spec.type === "action.message") return { message: "" };
  if (spec.type === "action.command") return { command: "", executeAs: "server" };
  if (spec.type === "action.player-give-item") return { itemKey: "", amount: 1, rewardPolicy: { mode: "always" } };
  if (spec.type === "action.player-give-experience")
    return { mode: "points", amount: 1, rewardPolicy: { mode: "always" } };
  if (spec.type === "action.player-teleport") return { destination: { kind: "event-player" } };
  if (spec.type === "action.player-effect")
    return { effectKey: "minecraft:speed", durationSeconds: 10, amplifier: 0, particles: true };
  if (spec.type === "action.npc-combat") return { operation: "attack-player", chaseDistance: 32 };
  if (spec.type === "action.npc-gesture") return { ...gestureNodeConfigForClip(GESTURE_TALK_ID) };
  if (spec.type === "action.player-sound")
    return { soundKey: "minecraft:entity.experience_orb.pickup", volume: 1, pitch: 1 };
  if (spec.supportedOperations && spec.supportedOperations.length > 0)
    return { operation: spec.supportedOperations[0] };
  return {};
}

/** @public */
export function rewardCooldownSeconds(value: number, unit: CooldownUnit): number {
  return Math.max(
    1,
    Math.min(STUDIO_FLOW_LIMITS.rewardCooldownSeconds, Math.round(value * COOLDOWN_UNIT_SECONDS[unit])),
  );
}
