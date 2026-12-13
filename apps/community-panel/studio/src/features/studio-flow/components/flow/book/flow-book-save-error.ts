import type { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api-transport";
import { FlowBookSessionError } from "@/features/studio-flow/domain/flow-book-session-error";

export type FlowBookT = ReturnType<typeof useTranslations<"FlowBook">>;

export function flowBookSaveError(error: unknown, t: FlowBookT): string {
  const refusal = error instanceof FlowBookSessionError
    ? t(`errors.${error.code}`, { list: error.params.list ?? "" })
    : null;
  if (refusal) return refusal;
  const message =
    error instanceof Error
      ? error.message
      : t("saveFailed");
  const details =
    error instanceof ApiError
      ? (error.details as
          { error?: { code?: string; impact?: unknown[]; diagnostics?: unknown[]; issues?: unknown[] } } | undefined)
      : undefined;
  const impact =
    details?.error?.code === "flow-book.node-referenced"
      ? details.error.impact
      : undefined;
  if (!Array.isArray(impact)) {
    const first = [...(details?.error?.diagnostics ?? []), ...(details?.error?.issues ?? [])]
      .find((entry): entry is { message: string } => typeof (entry as { message?: unknown } | null)?.message === "string");
    return first && !message.includes(first.message) ? `${message} ${first.message}` : message;
  }
  const sources = impact.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    return typeof row.sourcePageLabel === "string" &&
      typeof row.sourceNodeLabel === "string" &&
      typeof row.configKey === "string"
      ? [`${row.sourcePageLabel} / ${row.sourceNodeLabel} (${row.configKey})`]
      : [];
  });
  return sources.length ? t("deletionBlocked", { list: sources.join("; ") }) : message;
}
