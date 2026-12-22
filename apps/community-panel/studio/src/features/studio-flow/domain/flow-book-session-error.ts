export type FlowBookErrorCode =
  | "compositionNotFound"
  | "chapterPagesNotLoaded"
  | "deleteBlocked"
  | "sequenceDraftsPending"
  | "questNotFound"
  | "saveBeforeMove"
  | "destinationHasChanges"
  | "invalidMove";

/** Carries a translation code and an English message for logs. */
export class FlowBookSessionError extends Error {
  constructor(
    readonly code: FlowBookErrorCode,
    message: string,
    readonly params: { list?: string } = {},
  ) {
    super(message);
    this.name = "FlowBookSessionError";
  }
}

export function describeBlockingReferences(
  references: readonly { sourcePageLabel: string; sourceNodeLabel: string; configKey: string }[],
): string {
  return references
    .map((reference) => `${reference.sourcePageLabel} / ${reference.sourceNodeLabel} (${reference.configKey})`)
    .join("; ");
}
