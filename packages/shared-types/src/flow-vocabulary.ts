export const VOCABULARY_ROOTS = [
  "npc-trigger",
  "region-trigger",
  "point-trigger",
  "spawn-trigger",
  "global-event",
  "quest-completion",
  "quest-condition",
] as const;
export type VocabularyRoot = (typeof VOCABULARY_ROOTS)[number];

/** `roots` start a chain of this kind; `nodes` are what can run downstream of one. */
export interface Vocabulary {
  readonly roots: readonly string[];
  readonly nodes: readonly string[];
}

const PAGE_ACTIONS = [
  "action.message",
  "action.command",
  "action.variable-set",
  "action.player-give-item",
  "action.player-give-experience",
  "action.player-teleport",
  "action.player-effect",
  "action.player-sound",
] as const;

const PAGE_CONDITIONS = ["condition.comparison", "condition.gate"] as const;

const NPC_ACTIONS = [
  "action.conversation",
  "action.npc-presence",
  "action.npc-movement",
  "action.npc-animation",
  "action.npc-gesture",
  "action.npc-combat",
] as const;

const PLAYER_GAMEPLAY_ACTIONS = [
  "action.player-actionbar",
  "action.player-title",
  "action.particle",
  "action.damage",
  "action.heal",
  "action.knockback",
  "action.velocity",
  "action.visual-lightning",
  "action.projectile",
  "action.player-take-item",
  "action.player-checkpoint",
] as const;

const GLOBAL_EVENTS = [
  "event.player-join",
  "event.player-respawn",
  "event.block-break",
  "event.block-place",
  "event.block-interaction",
  "event.entity-kill",
  "event.item-pickup",
  "event.npc-interaction",
  "event.region-enter",
  "event.region-exit",
  "event.variable-changed",
  "event.player-quit",
  "event.player-death",
  "event.player-world-change",
  "event.player-teleport",
  "event.player-kill-player",
  "event.player-gamemode-change",
  "event.player-held-slot-change",
  "event.item-consume",
  "event.item-drop",
  "event.item-craft",
  "event.item-equip",
  "event.item-unequip",
  "event.player-hit-entity",
  "event.player-damaged",
  "event.projectile-hit-block",
  "event.projectile-hit-entity",
  "event.quest-started",
  "event.quest-status-changed",
  "event.objective-progressed",
  "event.objective-completed",
  "event.npc-attacked",
  "event.npc-died",
] as const;

const OBJECTIVES = [
  "objective.generic",
  "objective.condition",
  "objective.interact-npc",
  "objective.kill-entity",
  "objective.reach-location",
] as const;

/** The one place that says which node types can run under each kind of Root; every compiler reads it. */
export const FLOW_VOCABULARIES: Readonly<Record<VocabularyRoot, Vocabulary>> = {
  "npc-trigger": {
    roots: ["event.npc-right-click", "event.npc-left-click", "event.npc-damaged", "event.npc-proximity"],
    nodes: [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, ...PAGE_CONDITIONS, ...NPC_ACTIONS],
  },
  "region-trigger": {
    roots: ["event.region-enter", "event.region-exit", "event.region-inside"],
    nodes: [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, ...PAGE_CONDITIONS],
  },
  "point-trigger": {
    roots: ["event.point-proximity"],
    nodes: [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, ...PAGE_CONDITIONS],
  },
  "spawn-trigger": {
    roots: ["event.spawn-first-entry", "event.spawn-respawn"],
    nodes: [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, ...PAGE_CONDITIONS],
  },
  "global-event": {
    roots: [...GLOBAL_EVENTS, "extension.entry"],
    nodes: [...PAGE_ACTIONS, ...PLAYER_GAMEPLAY_ACTIONS, "condition.gate", "extension.entry"],
  },
  "quest-completion": {
    roots: ["quest", "event.quest-completed"],
    nodes: [
      "action.message",
      "action.command",
      "action.variable-set",
      "action.player-give-item",
      "action.player-give-experience",
      "action.player-teleport",
      "action.player-effect",
      "action.player-sound",
      "action.quest-reward-item",
      "action.quest-reward-experience",
      "condition.comparison",
      "condition.all",
      "condition.any",
      "condition.not",
      "condition.gate",
    ],
  },
  "quest-condition": {
    roots: [],
    nodes: [
      "condition.comparison",
      "condition.all",
      "condition.any",
      "condition.not",
      "condition.objective-completed",
      ...OBJECTIVES,
    ],
  },
};

export function vocabularyStarts(root: VocabularyRoot, nodeType: string): boolean {
  return FLOW_VOCABULARIES[root].roots.includes(nodeType);
}

export function vocabularyRuns(root: VocabularyRoot, nodeType: string): boolean {
  return FLOW_VOCABULARIES[root].nodes.includes(nodeType);
}

const VALUE_CONDITIONS: readonly string[] = ["condition.comparison", "condition.all", "condition.any", "condition.not"];

/** A condition computed from Variables alone, so the If / Else it feeds can hold its value in any Flow. */
export function isValueCondition(nodeType: string): boolean {
  return VALUE_CONDITIONS.includes(nodeType);
}

/**
 * Whether an If / Else that runs under this Root can read a condition from this node type. `direct` is false for a
 * condition that reaches it through All, Any, Not or an Objective.
 */
export function vocabularyReads(root: VocabularyRoot, nodeType: string, direct: boolean): boolean {
  if (root === "global-event" && direct && nodeType === "extension.entry") return true;
  if (root === "global-event" || root === "quest-completion") return vocabularyRuns("quest-condition", nodeType);
  return isValueCondition(nodeType);
}

export function vocabularyAllows(root: VocabularyRoot, nodeType: string): boolean {
  return vocabularyStarts(root, nodeType) || vocabularyRuns(root, nodeType);
}
