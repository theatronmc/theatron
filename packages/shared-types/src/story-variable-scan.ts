import { storyTextKeys } from "./story-text";

/** A Story variable a stored body reads or writes. */
export interface StoryVariableAccess {
  variableKey: string;
  access: "read" | "write";
}

/**
 * Every Story variable a stored authoring body names, wherever it sits: a `variableKey` (a write when
 * its record sets or adds, or when it configures `action.variable-set`), an objective's progress or
 * completion key (read and written), an external read. The inventory behind the delete guard for
 * what the Flow Book does not analyse itself — stored components, placements and definitions, and
 * an NPC page's nodes (Sprint 154b).
 */
export function scanStoryVariableUsages(body: unknown): StoryVariableAccess[] {
  const usages = new Map<string, StoryVariableAccess>();
  const add = (variableKey: string, access: StoryVariableAccess["access"]) =>
    usages.set(`${variableKey}:${access}`, { variableKey, access });
  const visit = (value: unknown, variableAccess?: "write"): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((child) => visit(child));
      return;
    }
    const record = value as Record<string, unknown>;
    for (const [field, child] of Object.entries(record)) {
      if (record.kind === "reply" && field === "visibleWhen") continue; // Retired metadata in old Conversation drafts.
      if (field === "externalKey" && record.kind === "external" && typeof child === "string") add(child, "read");
      if (typeof child === "string" && child.includes("{")) {
        // Player-facing text reads the Variables and External Values it prints (ADR-0137).
        const { variableKeys, externalKeys } = storyTextKeys(child);
        for (const key of [...variableKeys, ...externalKeys]) add(key, "read");
      }
      if (
        typeof child === "string" &&
        ["variableKey", "progressVariableKey", "completionVariableKey"].includes(field)
      ) {
        if (field !== "variableKey") {
          add(child, "read");
          add(child, "write");
        } else
          add(child, variableAccess ?? (record.operation === "set" || record.operation === "add" ? "write" : "read"));
      }
      visit(child, field === "config" && record.nodeType === "action.variable-set" ? "write" : undefined);
    }
  };
  visit(body);
  return [...usages.values()];
}
