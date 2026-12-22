import type { useTranslations } from "next-intl";
import type { ChapterInstallResult } from "@apeyron-engineering/shared-types";
import { ApiError } from "@/lib/api-transport";

export type LibraryCopyT = ReturnType<typeof useTranslations<"LibraryCopy">>;

export function exportBlockedReason(
  { dirty, pending }: { dirty: boolean; pending: boolean },
  t: LibraryCopyT,
): string | null {
  if (pending) return t("exporting");
  if (!dirty) return null;
  return t("saveBeforeExport");
}

export function exportFailure(error: unknown, t: LibraryCopyT): string {
  if (engineCode(error) === "library.full") return t("libraryFull");
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 422) return engineMessage(error) ?? t("cannotExport");
  if (status === 404) return t("chapterGone");
  return t("exportFailed");
}

function engineError(error: unknown): Record<string, unknown> | undefined {
  const details = error instanceof ApiError ? error.details : undefined;
  const inner = isRecord(details) && isRecord(details.error) ? details.error : details;
  return isRecord(inner) ? inner : undefined;
}

function engineCode(error: unknown): string | undefined {
  const code = engineError(error)?.code;
  return typeof code === "string" ? code : undefined;
}

function engineMessage(error: unknown): string | undefined {
  const message = engineError(error)?.message;
  return typeof message === "string" && message.length > 0 ? message : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @public */
export function installFailure(error: unknown, t: LibraryCopyT): string {
  switch (engineCode(error)) {
    case "install.book-full":
      return t("bookFull");
    case "install.binding-unsupported":
      return t("bindingUnsupported");
    case "install.conflict":
      return t("installConflict");
  }
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 404) return t("installNotFound");
  if (status === 422) return engineMessage(error) ?? t("installInvalid");
  return t("installFailed");
}

/** @public */
export function installedDescription(result: ChapterInstallResult, t: LibraryCopyT): string | undefined {
  const renamed = Object.entries(result.renamedVariables).map(([from, to]) => `${from} → ${to}`);
  const notes = [
    renamed.length ? t("variablesRenamed", { list: renamed.join(", ") }) : null,
    result.unpublishedAliases.length ? t("aliasesNotPublished", { list: result.unpublishedAliases.join(", ") }) : null,
  ].filter((note): note is string => note !== null);
  return notes.length ? notes.join(". ") : undefined;
}
