"use client";

import { type Control, useWatch } from "react-hook-form";
import { Info, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { Collapsible, Presence } from "@apeyron-engineering/shared-components/motion";
import { FormField } from "@/components/ui/form";
import { ImmediateSettingBadge } from "@/components/ui/immediate-setting-badge";
import { Switch } from "@/components/ui/switch";
import { BedrockStatusCard } from "./bedrock-status-card";
import type { ServerSettingsFormValues } from "./server-settings-fields";

export function BedrockSupportSection({
  control,
  serverId,
  savedEnabled,
}: {
  control: Control<ServerSettingsFormValues>;
  serverId: string;
  savedEnabled: boolean;
}) {
  const t = useTranslations("BedrockSupport");
  const enabled = useWatch({ control, name: "bedrockSupport" });
  const unsaved = enabled !== savedEnabled;

  return (
    <section className="bg-background/40 rounded-[28px] p-4 sm:p-5">
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-2xl"
        >
          <Smartphone className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{t("title")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("intro")}
          </p>
          <p className="text-muted-foreground mt-2 flex items-start gap-2 text-xs">
            <Info aria-hidden className="mt-px size-3.5 shrink-0" />
            {t("javaOnly")}
          </p>
        </div>
        <div className="mt-1 flex shrink-0 items-center gap-3">
          <ImmediateSettingBadge />
          <FormField
            control={control}
            name="bedrockSupport"
            render={({ field }) => (
              <Switch
                className="shrink-0"
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
                aria-label={t("switchAria")}
              />
            )}
          />
        </div>
      </div>

      {/* The body grows when there is something to say and closes when there is not; each piece
          rises in (and leaves) on its own, keeping its last words while it goes. */}
      <Collapsible open={unsaved || savedEnabled} innerClassName="space-y-3 pt-4">
        <Presence show={unsaved}>
          <p className="text-muted-foreground text-sm">
            {enabled
              ? t("saveRestartOn")
              : t("saveRestartOff")}
          </p>
        </Presence>
        <Presence show={savedEnabled}>
          <BedrockStatusCard serverId={serverId} />
        </Presence>
      </Collapsible>
    </section>
  );
}
