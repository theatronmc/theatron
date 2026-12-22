import { BEDROCK_CONVERSION_SKIP_REASONS, type ResourcePackBedrockOutcome } from "@apeyron-engineering/shared-types";
import type { BedrockSupportT } from "./bedrock-support";

export interface BedrockConversionView {
  summary: string;
  extras: string | null;
  skipped: Array<{ path: string; label: string }>;
  more: number;
}

/** Failed Bedrock packs deliver nothing even when conversion produced files. */
export function describeBedrockConversion(
  outcome: ResourcePackBedrockOutcome,
  t: BedrockSupportT,
): BedrockConversionView | null {
  const failure = outcome.failure ?? outcome.conversion?.failure;
  if (failure) return { summary: t("conversion.failed", { failure }), extras: null, skipped: [], more: 0 };
  const conversion = outcome.conversion;
  if (!conversion) return null;
  const { textures, sounds, glyphs, flipbooks } = conversion.converted;
  const extras = [
    sounds ? t("conversion.sounds", { count: sounds }) : null,
    glyphs ? t("conversion.glyphs", { count: glyphs }) : null,
    flipbooks ? t("conversion.flipbooks", { count: flipbooks }) : null,
  ].filter((part): part is string => part !== null);
  const kinds = BEDROCK_CONVERSION_SKIP_REASONS.filter((reason) =>
    conversion.skipped.some((file) => file.reason === reason),
  ).map((reason) => t(`conversion.kind.${reason}`));
  return {
    summary: kinds.length
      ? t("conversion.summaryKinds", { textures, skipped: conversion.skippedCount, kinds: kinds.join(", ") })
      : t("conversion.summary", { textures, skipped: conversion.skippedCount }),
    extras: extras.length ? t("conversion.also", { list: extras.join(", ") }) : null,
    skipped: conversion.skipped.map(({ path, reason }) => ({ path, label: t(`conversion.fileLabel.${reason}`) })),
    more: conversion.skippedCount - conversion.skipped.length,
  };
}
