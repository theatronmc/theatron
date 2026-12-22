import type { ConversationAuthoringProjection, ConversationDefinition } from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";

export interface ConversationAuthoringSnapshot {
  conversation: ConversationDefinition;
  npc: ConversationAuthoringProjection["npc"];
  destinations: ConversationAuthoringProjection["destinations"];
  storyResources: ConversationAuthoringProjection["storyResources"];
  component: ConversationAuthoringProjection["conversation"] | null;
  compositionId: string;
  revision: string;
  saveIdentityAvailable?: boolean;
}

export function conversationProjectionToSnapshot(
  projection: ConversationAuthoringProjection,
): ConversationAuthoringSnapshot {
  const conversation = projection.conversation.body.conversation;
  if (!conversation || typeof conversation !== "object" || Array.isArray(conversation)) {
    throw new Error("The saved conversation can't be read.");
  }
  return {
    conversation: structuredClone(conversation) as ConversationDefinition,
    npc: structuredClone(projection.npc),
    destinations: structuredClone(projection.destinations),
    storyResources: structuredClone(projection.storyResources),
    component: structuredClone(projection.conversation),
    compositionId: projection.composition.id,
    revision: projection.revision,
  };
}

export function conversationSaveInput(
  snapshot: ConversationAuthoringSnapshot,
  conversation: ConversationDefinition,
): CompositionSaveUnitInput {
  if (snapshot.saveIdentityAvailable === false) {
    throw new Error("Reload the dialogue before saving it again.");
  }
  const component = snapshot.component;
  return {
    unit: { type: "conversation", resourceKey: `conversation:${conversation.id}` },
    createComponents: component
      ? []
      : [
          {
            kind: "global-flow",
            key: `conversation:${conversation.id}`,
            label: conversation.title,
            body: { conversation: structuredClone(conversation) },
            authoringMetadata: { worldMap: true, saveUnit: "conversation" },
            schemaVersion: 1,
          },
        ],
    updateComponents: component
      ? [
          {
            id: component.id,
            input: {
              label: conversation.title,
              body: { ...component.body, conversation: structuredClone(conversation) },
              authoringMetadata: structuredClone(component.authoringMetadata),
              expectedLockVersion: component.lockVersion,
              schemaVersion: component.schemaVersion,
            },
          },
        ]
      : [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}
