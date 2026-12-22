import type { ConversationDefinition } from "@apeyron-engineering/shared-types";
import type { ConversationAuthoringSnapshot } from "@/features/studio-flow/codec/conversation-projection";

/** A session lives for one conversation of one composition: another composition starts a new one. */
export const conversationScopeKey = (serverId: string, compositionId: string | undefined, conversationId: string) =>
  `${serverId}:${compositionId ?? ""}:${conversationId}`;

export type ConversationLifecycle =
  "initial" | "clean" | "dirty" | "saving" | "conflicted" | "load-error" | "save-error";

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
  const listeners = new Set<() => void>();
  let state: ConversationSessionState = {
    scopeKey: input.scopeKey,
    snapshot: null,
    conversation: null,
    npc: { name: "NPC" },
    destinations: [],
    storyResources: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  };
  const emit = () => listeners.forEach((listener) => listener());
  const set = (patch: Partial<ConversationSessionState>) => {
    state = { ...state, ...patch };
    emit();
  };
  const replace = (snapshot: ConversationAuthoringSnapshot, scopeKey = state.scopeKey) =>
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
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      try {
        replace(await input.adapter.load());
      } catch (error) {
        set({ lifecycle: "load-error" });
        throw error;
      }
    },
    acceptRemote(snapshot, scopeKey = state.scopeKey) {
      if (
        scopeKey !== state.scopeKey ||
        state.lifecycle === "initial" ||
        state.lifecycle === "clean" ||
        state.lifecycle === "load-error"
      ) {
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
      if (!state.conversation || state.saving || state.lifecycle === "conflicted") return;
      const conversation = typeof update === "function" ? update(state.conversation) : update;
      const dirty = JSON.stringify(conversation) !== JSON.stringify(state.snapshot?.conversation);
      set({ conversation, dirty, lifecycle: dirty ? "dirty" : "clean" });
    },
    async save() {
      if (!state.conversation || !state.snapshot || state.saving) return;
      const draft = structuredClone(state.conversation);
      set({ saving: true, lifecycle: "saving" });
      try {
        replace(await input.adapter.save(draft, state.snapshot));
      } catch (error) {
        const status =
          typeof error === "object" && error !== null && "status" in error
            ? (error as { status?: unknown }).status
            : null;
        set({ saving: false, dirty: true, lifecycle: status === 409 ? "conflicted" : "save-error" });
        throw error;
      }
    },
    async reload() {
      replace(await input.adapter.load());
    },
    recover(draft, compositionId) {
      if (state.lifecycle !== "initial" && state.lifecycle !== "load-error") return;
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
