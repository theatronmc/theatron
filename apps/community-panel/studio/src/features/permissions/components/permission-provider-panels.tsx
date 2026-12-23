"use client";

import { Power, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Presence, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function PermissionProviderHeader({
  enabled,
  connected,
  busy,
  draftChanges = 0,
  onEnable,
  onDisable,
}: Readonly<{
  enabled: boolean;
  connected: boolean;
  busy: boolean;
  draftChanges?: number;
  onEnable: () => void;
  onDisable: () => void;
}>) {
  const t = useTranslations("PermissionProvider");
  const active = enabled && connected;
  const hasDraftChanges = enabled && draftChanges > 0;
  return (
    <header className="flex flex-wrap items-start justify-between gap-5 px-1">
      <div className="flex items-start gap-3">
        <span className="bg-primary/15 flex size-10 items-center justify-center rounded-[14px]">
          <ShieldCheck className="text-primary size-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold sm:text-3xl">{t("title")}</h1>
          <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-sm">
            <span>Theatron Perms</span>
            <span
              className={active ? "bg-status-online size-2 rounded-full" : "bg-muted-foreground size-2 rounded-full"}
            />
            <span className={active ? "text-status-online" : undefined}>{active ? t("connected") : t("disabled")}</span>
            <Presence show={hasDraftChanges} as="span" initial={false} className="inline-flex">
              {hasDraftChanges && (
                <Badge tone="warning" data-testid="permission-draft-chip">
                  <TextSwap variant="soft" value={t("draftChanges", { count: draftChanges })} />
                </Badge>
              )}
            </Presence>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {enabled ? (
          <Button type="button" variant="glass" disabled={busy} onClick={onDisable}>
            <Power /> {t("disable")}
          </Button>
        ) : (
          <Button type="button" disabled={busy} onClick={onEnable}>
            <Power /> {t("enable")}
          </Button>
        )}
      </div>
    </header>
  );
}
