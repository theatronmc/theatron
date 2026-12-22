export const FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY = "flow:quest-completion";
export const QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY = "quest:one-shot-completion";
export const QUEST_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY = "quest:objective-sequence";
export const FLOW_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY = "flow:objective-sequence";
export const QUEST_OBJECTIVE_PROGRESS_RUNTIME_CAPABILITY = "quest:objective-progress";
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
  "flow:npc-left-click",
  "flow:npc-damaged",
  "flow:npc-proximity",
] as const;
