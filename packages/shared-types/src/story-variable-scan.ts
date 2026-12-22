import { RETIRED_REPLY_CONDITION_FIELD } from "./conversation";
import { storyTextKeys } from "./story-text";

export interface StoryVariableAccess {
  variableKey: string;
  access: "read" | "write";
}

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
      if (record.kind === "reply" && field === RETIRED_REPLY_CONDITION_FIELD) continue;
      if (field === "externalKey" && record.kind === "external" && typeof child === "string") add(child, "read");
      if (typeof child === "string" && child.includes("{")) {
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
