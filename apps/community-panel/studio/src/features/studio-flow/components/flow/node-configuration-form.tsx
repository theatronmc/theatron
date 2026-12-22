"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { FlowPageNode } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Lossless fallback for registered families whose specialized editor cannot represent the node. */
export function NodeConfigurationForm({
  node,
  onApply,
}: Readonly<{
  node: FlowPageNode;
  onApply: (config: Record<string, unknown>) => boolean;
}>) {
  const t = useTranslations("FlowControls");
  const [draft, setDraft] = useState(JSON.stringify(node.config, null, 2));
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        try {
          const config: unknown = JSON.parse(draft);
          if (!config || typeof config !== "object" || Array.isArray(config)) {
            setError(t("settingsNotObject"));
            return;
          }
          if (!onApply(config as Record<string, unknown>)) {
            setError(t("settingsRejected"));
            return;
          }
          setError(null);
        } catch {
          setError(t("settingsInvalid"));
        }
      }}
    >
      <label className="grid gap-2 text-sm">
        {t("advancedSettings")}
        <Textarea
          aria-label={t("advancedSettings")}
          className="min-h-64 font-mono text-xs"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="text-destructive-text text-sm">
          {error}
        </p>
      ) : null}
      <Button type="submit">{t("applySettings")}</Button>
    </form>
  );
}
