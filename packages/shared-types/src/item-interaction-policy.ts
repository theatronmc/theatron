import { isRecord } from "./is-record";
/** Shared policy rules; callers own object shape, program validation and diagnostic prefixes. */
export function validateItemInteractionBindingPolicy(
  policy: Record<string, unknown>,
  existingIds: Set<string>,
): Array<{ path: string; code: string; message: string }> {
  const issues: Array<{ path: string; code: string; message: string }> = [];
  if (
    typeof policy.id !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/.test(policy.id) ||
    existingIds.has(policy.id)
  )
    issues.push({
      path: "id",
      code: "identity",
      message: "Interaction identity must be valid and unique within the Item.",
    });
  else existingIds.add(policy.id);
  if (
    policy.permission !== undefined &&
    (typeof policy.permission !== "string" || !/^[a-zA-Z0-9.*_-]{1,128}$/.test(policy.permission))
  )
    issues.push({ path: "permission", code: "format", message: "Permission is invalid." });
  if (
    typeof policy.cooldownTicks !== "number" ||
    !Number.isSafeInteger(policy.cooldownTicks) ||
    policy.cooldownTicks < 0 ||
    policy.cooldownTicks > 72000
  )
    issues.push({ path: "cooldownTicks", code: "range", message: "Cooldown must be between 0 and 72000 ticks." });
  if (typeof policy.consumeOne !== "boolean")
    issues.push({ path: "consumeOne", code: "type", message: "Consumption must be explicit." });
  return issues;
}

/** The one command entry an Item graph may host, and only on a platform-authored Item (ADR-0138, amending ADR-0096). */
export const ITEM_COMMAND_ENTRY = "theatron:player.command";
export const ITEM_COMMAND_NOT_ALLOWED = "item.command-not-allowed";

export interface ItemInteractionPolicyIssue {
  path: string;
  code: string;
  message: string;
}

/**
 * Whether an Item definition may carry an Item Command: a Platform Item, or a tenant row locked to a
 * Platform Item Version (`platform_item_version_id`, Sprint 183). A tenant-authored row has neither and gets `false`.
 */
export function itemCommandsAllowed(definition: { platformItemVersionId?: string | null } | null | undefined): boolean {
  return typeof definition?.platformItemVersionId === "string" && definition.platformItemVersionId.length > 0;
}

/**
 * Walks every `interactions[].program` node of an Item document and refuses `theatron:player.command` with
 * `item.command-not-allowed` unless commands are allowed. Every other entry is untouched: this is the platform
 * fence, not a grammar check. Runs at save (Custom Item API) and again at publication with the same predicate.
 */
export function validateItemInteractionPolicy(
  document: unknown,
  options: { commandsAllowed: boolean },
): ItemInteractionPolicyIssue[] {
  if (options.commandsAllowed || !isRecord(document) || !Array.isArray(document.interactions)) return [];
  const issues: ItemInteractionPolicyIssue[] = [];
  document.interactions.forEach((binding, bindingIndex) => {
    if (!isRecord(binding) || !isRecord(binding.program) || !Array.isArray(binding.program.nodes)) return;
    const bindingId = typeof binding.id === "string" ? binding.id : String(bindingIndex);
    binding.program.nodes.forEach((node, nodeIndex) => {
      if (!isRecord(node) || node.entryId !== ITEM_COMMAND_ENTRY) return;
      const nodeId = typeof node.id === "string" ? node.id : String(nodeIndex);
      issues.push({
        path: `interactions.${bindingIndex}.program.nodes.${nodeIndex}`,
        code: ITEM_COMMAND_NOT_ALLOWED,
        message: `Binding "${bindingId}" node "${nodeId}" runs a server command; only a platform-authored Item may.`,
      });
    });
  });
  return issues;
}
