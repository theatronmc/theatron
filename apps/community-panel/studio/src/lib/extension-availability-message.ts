import { EXTENSION_AVAILABILITY_CODES } from "@apeyron-engineering/shared-types/extensions";
import type { useTranslations } from "next-intl";

type AvailabilityDiagnostic = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
};

export function isExtensionAvailabilityDiagnostic(code: string): boolean {
  return Object.values(EXTENSION_AVAILABILITY_CODES).some((availability) => availability === code);
}

export function extensionAvailabilityMessage(
  { code, message, details }: AvailabilityDiagnostic,
  t: ReturnType<typeof useTranslations<"PublicationReview">>,
): string {
  const node = typeof details?.sourceNodeLabel === "string" ? details.sourceNodeLabel : undefined;
  switch (code) {
    case "extension.entry-changed":
      return node ? t("extensionAvailability.entryChanged", { node }) : message;
    case "extension.entry-family":
      return node ? t("extensionAvailability.entryFamily", { node }) : message;
    case "extension.scope":
      return node ? t("extensionAvailability.scope", { node }) : message;
    case "extension.trigger-limit":
      return node ? t("extensionAvailability.triggerLimit", { node }) : message;
  }
  const extension = details?.extensionId;
  if (typeof extension !== "string" || !extension) return message;

  switch (code) {
    case EXTENSION_AVAILABILITY_CODES.missing:
      return t("extensionAvailability.missing", { extension });
    case EXTENSION_AVAILABILITY_CODES.refused:
      return typeof details?.reason === "string"
        ? t("extensionAvailability.refused", { extension, reason: details.reason })
        : message;
    case EXTENSION_AVAILABILITY_CODES.blocked: {
      if (details?.reason === "activation_failed") {
        return t("extensionAvailability.activationFailed", { extension });
      }
      const plugin = details?.provider;
      if (typeof plugin !== "string" || !plugin) return message;
      const required = typeof details.required === "string" ? details.required : "";
      const providerState =
        details.providerState ??
        (details.reason === "provider_missing"
          ? "missing"
          : details.reason === "provider_incompatible"
            ? "incompatible"
            : undefined);
      if (providerState === "missing") {
        return required
          ? t("extensionAvailability.providerMissingRange", { extension, plugin, required })
          : t("extensionAvailability.providerMissing", { extension, plugin });
      }
      if (providerState === "incompatible" && required && typeof details.foundVersion === "string") {
        return t("extensionAvailability.providerIncompatible", {
          extension,
          plugin,
          required,
          found: details.foundVersion,
        });
      }
      return message;
    }
    default:
      return message;
  }
}
