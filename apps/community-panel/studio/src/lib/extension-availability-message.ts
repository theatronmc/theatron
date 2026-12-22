import { EXTENSION_AVAILABILITY_CODES } from "@apeyron-engineering/shared-types/extensions";
import type { useTranslations } from "next-intl";

type AvailabilityDiagnostic = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
};

const NODE_SCOPED_CODES = new Set([
  "extension.entry-changed",
  "extension.entry-family",
  "extension.scope",
  "extension.trigger-limit",
]);

export function isExtensionAvailabilityDiagnostic(code: string): boolean {
  return Object.values(EXTENSION_AVAILABILITY_CODES).some((availability) => availability === code);
}

type Translate = ReturnType<typeof useTranslations<"PublicationReview">>;

function nodeScopedMessage(code: string, message: string, node: string | undefined, t: Translate): string | undefined {
  if (!node) {
    return NODE_SCOPED_CODES.has(code) ? message : undefined;
  }
  switch (code) {
    case "extension.entry-changed":
      return t("extensionAvailability.entryChanged", { node });
    case "extension.entry-family":
      return t("extensionAvailability.entryFamily", { node });
    case "extension.scope":
      return t("extensionAvailability.scope", { node });
    case "extension.trigger-limit":
      return t("extensionAvailability.triggerLimit", { node });
    default:
      return undefined;
  }
}

function resolveProviderState(details: Record<string, unknown>): unknown {
  if (details.providerState !== undefined && details.providerState !== null) {
    return details.providerState;
  }
  if (details.reason === "provider_missing") return "missing";
  if (details.reason === "provider_incompatible") return "incompatible";
  return undefined;
}

function blockedMessage(message: string, extension: string, details: Record<string, unknown>, t: Translate): string {
  if (details.reason === "activation_failed") {
    return t("extensionAvailability.activationFailed", { extension });
  }
  const plugin = details.provider;
  if (typeof plugin !== "string" || !plugin) return message;
  const required = typeof details.required === "string" ? details.required : "";
  const providerState = resolveProviderState(details);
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

export function extensionAvailabilityMessage({ code, message, details }: AvailabilityDiagnostic, t: Translate): string {
  const node = typeof details?.sourceNodeLabel === "string" ? details.sourceNodeLabel : undefined;
  const nodeScoped = nodeScopedMessage(code, message, node, t);
  if (nodeScoped !== undefined) return nodeScoped;
  const extension = details?.extensionId;
  if (typeof extension !== "string" || !extension) return message;

  switch (code) {
    case EXTENSION_AVAILABILITY_CODES.missing:
      return t("extensionAvailability.missing", { extension });
    case EXTENSION_AVAILABILITY_CODES.refused:
      return typeof details?.reason === "string"
        ? t("extensionAvailability.refused", { extension, reason: details.reason })
        : message;
    case EXTENSION_AVAILABILITY_CODES.blocked:
      return blockedMessage(message, extension, details ?? {}, t);
    default:
      return message;
  }
}
