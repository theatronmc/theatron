import type { ConversationDefinition } from "@apeyron-engineering/shared-types";
import {
  createAuthoringSessionStore,
  failedSavePatch,
  loadAuthoringSession,
  remoteReplacesDraft,
  type AuthoringLifecycle,
} from "@/lib/authoring-session";
import type { ConversationAuthoringSnapshot } from "@/features/studio-flow/codec/conversation-projection";

export const conversationScopeKey = (serverId: string, compositionId: string | undefined, conversationId: string) =>
  `${serverId}:${compositionId ?? ""}:${conversationId}`;

export type ConversationLifecycle = AuthoringLifecycle;

export interface ConversationSessionState {
  scopeKey: string;
  snapshot: ConversationAuthoringSnapshot | null;
  conversation: ConversationDefinition | null;
  npc: ConversationAuthoringSnapshot["npc"];
  destinations: ConversationAuthoringSnapshot["destinations"];
  storyResources: ConversationAuthoringSnapshot["storyResources"];
  lifecycle: ConversationLifecycle;
  dirty: boolean;
  saving: boolean;
}

export interface ConversationSessionAdapter {
  load(): Promise<ConversationAuthoringSnapshot>;
  save(draft: ConversationDefinition, baseline: ConversationAuthoringSnapshot): Promise<ConversationAuthoringSnapshot>;
}

export interface ConversationAuthoringSession {
  getState(): ConversationSessionState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  acceptRemote(snapshot: ConversationAuthoringSnapshot, scopeKey?: string): void;
  acceptReferences(references: Pick<ConversationAuthoringSnapshot, "destinations" | "storyResources">): void;
  update(update: ConversationDefinition | ((draft: ConversationDefinition) => ConversationDefinition)): void;
  save(): Promise<void>;
  reload(): Promise<void>;
  recover(draft: ConversationDefinition, compositionId: string): void;
}

export function createConversationAuthoringSession(input: {
  scopeKey: string;
  adapter: ConversationSessionAdapter;
}): ConversationAuthoringSession {
  const store = createAuthoringSessionStore<ConversationSessionState>({
    scopeKey: input.scopeKey,
    snapshot: null,
    conversation: null,
    npc: { name: "NPC" },
    destinations: [],
    storyResources: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  });
  const { getState, set, subscribe } = store;
  const replace = (snapshot: ConversationAuthoringSnapshot, scopeKey = getState().scopeKey) =>
    set({
      scopeKey,
      snapshot,
      conversation: structuredClone(snapshot.conversation),
      npc: structuredClone(snapshot.npc),
      destinations: structuredClone(snapshot.destinations),
      storyResources: structuredClone(snapshot.storyResources),
      lifecycle: "clean",
      dirty: false,
      saving: false,
    });

  return {
    getState,
    subscribe,
    load: () => loadAuthoringSession(store, async () => replace(await input.adapter.load())),
    acceptRemote(snapshot, scopeKey = getState().scopeKey) {
      if (remoteReplacesDraft(getState(), scopeKey)) {
        replace(snapshot, scopeKey);
      } else {
        set({
          npc: structuredClone(snapshot.npc),
          destinations: structuredClone(snapshot.destinations),
          storyResources: structuredClone(snapshot.storyResources),
        });
      }
    },
    acceptReferences(references) {
      set({
        destinations: structuredClone(references.destinations),
        storyResources: structuredClone(references.storyResources),
      });
    },
    update(update) {
      const state = getState();
      if (!state.conversation || state.saving || state.lifecycle === "conflicted") return;
      const conversation = typeof update === "function" ? update(state.conversation) : update;
      const dirty = JSON.stringify(conversation) !== JSON.stringify(state.snapshot?.conversation);
      set({ conversation, dirty, lifecycle: dirty ? "dirty" : "clean" });
    },
    async save() {
      const state = getState();
      if (!state.conversation || !state.snapshot || state.saving) return;
      const draft = structuredClone(state.conversation);
      set({ saving: true, lifecycle: "saving" });
      try {
        replace(await input.adapter.save(draft, state.snapshot));
      } catch (error) {
        set(failedSavePatch(error));
        throw error;
      }
    },
    async reload() {
      replace(await input.adapter.load());
    },
    recover(draft, compositionId) {
      const { lifecycle } = getState();
      if (lifecycle !== "initial" && lifecycle !== "load-error") return;
      set({
        snapshot: {
          conversation: structuredClone(draft),
          component: null,
          compositionId,
          npc: { name: "NPC" },
          destinations: [],
          storyResources: [],
          revision: "local-recovery",
        },
        conversation: structuredClone(draft),
        npc: { name: "NPC" },
        destinations: [],
        storyResources: [],
        lifecycle: "dirty",
        dirty: true,
        saving: false,
      });
    },
  };
}
