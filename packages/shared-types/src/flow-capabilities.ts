/** Module-plan roots for the provider-neutral Flow/Quest completion seam. */
export const FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY = "flow:quest-completion";
export const QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY = "quest:one-shot-completion";
/** Sequential Objectives need both the Quest projection and the Flow write fence (ADR-0098). */
export const QUEST_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY = "quest:objective-sequence";
export const FLOW_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY = "flow:objective-sequence";
/** A Quest module that resolves a generic Objective's `progress` (ADR-0135). */
export const QUEST_OBJECTIVE_PROGRESS_RUNTIME_CAPABILITY = "quest:objective-progress";
/** Modules that render compiled `{variable:…}` / `{external:…}` segments in player-facing text (ADR-0137). */
export const QUEST_STORY_TEXT_RUNTIME_CAPABILITY = "quest:story-text";
export const CONVERSATION_STORY_TEXT_RUNTIME_CAPABILITY = "conversation:story-text";
export const HUD_STORY_TEXT_RUNTIME_CAPABILITY = "hud:story-text";

export const RUNTIME_MODULE_PLAN_CAPABILITIES = [
  "flow",
  "flow:branching-v1",
  "conversation:branching-v1",
  "flow:gameplay-events",
  "command",
  FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY,
  "story-state",
  "quest-runtime",
  QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY,
  "quest:completion-rewards",
  QUEST_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY,
  FLOW_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY,
  QUEST_OBJECTIVE_PROGRESS_RUNTIME_CAPABILITY,
  QUEST_STORY_TEXT_RUNTIME_CAPABILITY,
  CONVERSATION_STORY_TEXT_RUNTIME_CAPABILITY,
  HUD_STORY_TEXT_RUNTIME_CAPABILITY,
  // An NPC page's triggers beyond right-click (Sprint 154e), provided by the Flow module.
  "flow:npc-left-click",
  "flow:npc-damaged",
  "flow:npc-proximity",
] as const;
