import type { useTranslations } from "next-intl";
import type { ChapterInstallResult } from "@apeyron-engineering/shared-types";
import { ApiError } from "@/lib/api-transport";

/** The translator of the library's messages (`LibraryCopy` in the catalog). */
export type LibraryCopyT = ReturnType<typeof useTranslations<"LibraryCopy">>;

/** Why a Flow Book chapter cannot go to the library right now, in the `LibraryCopy` translator's language; `null` when it can. */
export function exportBlockedReason(
  { dirty, pending }: { dirty: boolean; pending: boolean },
  t: LibraryCopyT,
): string | null {
  if (pending) return t("exporting");
  if (!dirty) return null;
  return t("saveBeforeExport");
}

/** Export's refusals: the engine names the node or the variable that cannot leave the server. */
export function exportFailure(error: unknown, t: LibraryCopyT): string {
  if (engineCode(error) === "library.full") return t("libraryFull");
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 422) return engineMessage(error) ?? t("cannotExport");
  if (status === 404) return t("chapterGone");
  return t("exportFailed");
}

/** The engine's envelope is `{ statusCode, error: { code?, message }, timestamp }`. */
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

/**
 * Install's refusals, by the code the engine gives each one.
 *
 * @public
 */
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

/**
 * What the install changed on the way in, when it changed anything.
 *
 * @public
 */
export function installedDescription(result: ChapterInstallResult, t: LibraryCopyT): string | undefined {
  const renamed = Object.entries(result.renamedVariables).map(([from, to]) => `${from} → ${to}`);
  const notes = [
    renamed.length ? t("variablesRenamed", { list: renamed.join(", ") }) : null,
    result.unpublishedAliases.length ? t("aliasesNotPublished", { list: result.unpublishedAliases.join(", ") }) : null,
  ].filter((note): note is string => note !== null);
  return notes.length ? notes.join(". ") : undefined;
}
