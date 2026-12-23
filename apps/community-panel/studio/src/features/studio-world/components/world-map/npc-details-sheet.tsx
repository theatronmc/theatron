"use client";

import { useRef } from "react";
import { ArrowUpRight, Crosshair, Globe, Shirt } from "lucide-react";
import { useTranslations } from "next-intl";
import type { NpcPosition } from "@apeyron-engineering/shared-types";
import Link from "@/components/navigation/guarded-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Metric } from "@/features/studio-world/components/world-map/metric";
import {
  type NpcPointSettings,
  liveNpcHeadSource,
  type NpcHeadSource,
  useResolvedNpcHead,
} from "@/features/authoring-kernel/public";
import { EntityIdentityHeader, SectionTitle, StatusPill, VitalsMeters } from "./entity-stats";

export function NpcDetailsSheet({
  serverId,
  npc,
  authored,
  studioHref,
  onClose,
}: Readonly<{
  serverId: string;
  npc: NpcPosition | null;
  authored?: NpcPointSettings | null;
  studioHref?: string;
  onClose: () => void;
}>) {
  const t = useTranslations("MapNpcDetails");
  const present = !!npc;

  const headSourceRef = useRef<NpcHeadSource | null>(null);
  const nameRef = useRef<string>("");
  if (npc) {
    headSourceRef.current = liveNpcHeadSource(npc, authored);
    nameRef.current = npc.name;
  }
  const displayName = npc?.name ?? nameRef.current;

  const head = useResolvedNpcHead(serverId, headSourceRef.current);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="npc-details-sheet"
        className="outline-none focus:outline-none focus-visible:outline-none md:glass-strong md:flex md:w-full md:flex-col md:gap-0 md:overflow-hidden md:border-0 md:p-0 md:shadow-2xl md:max-w-md"
      >
        <EntityIdentityHeader
          headUrl={null}
          headImage={head}
          name={displayName}
          fallbackColor="var(--primary)"
          subtitle={
            <>
              <StatusPill tone="muted">{t("badge")}</StatusPill>
              {!present ? <span className="text-muted-foreground text-xs">{t("noLongerPresent")}</span> : null}
            </>
          }
        />

        <div className="flex min-h-0 flex-col md:flex-1 md:px-4 md:pb-4">
          <div className="flex flex-col md:bg-surface-raised/60 md:overflow-y-auto md:rounded-2xl md:p-6">
            <SectionTitle>{t("characterStatus")}</SectionTitle>
            {npc ? <NpcFacts npc={npc} /> : <p className="text-muted-foreground text-sm">{t("gone")}</p>}
          </div>
        </div>

        {studioHref ? (
          <DialogFooter className="shrink-0 pt-2 md:px-6 md:pt-0 md:pb-4">
            <Button asChild variant="secondary" className="w-full md:w-auto">
              <Link href={studioHref}>
                {t("openInStudio")}
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NpcFacts({ npc }: Readonly<{ npc: NpcPosition }>) {
  const t = useTranslations("MapNpcDetails");
  return (
    <div className="flex flex-col gap-6">
      <VitalsMeters health={npc.health} maxHealth={npc.maxHealth} armor={npc.armor} />

      <div className="grid grid-cols-2 gap-x-5 gap-y-5">
        <Metric size="sm" icon={Globe} label={t("world")} value={npc.world} />
        {npc.skin ? <Metric size="sm" icon={Shirt} label={t("skin")} value={npc.skin} /> : null}
        <Metric
          size="sm"
          icon={Crosshair}
          label={t("position")}
          className="col-span-2"
          value={
            `X ${Math.round(npc.x)}` +
            (typeof npc.y === "number" ? ` · Y ${Math.round(npc.y)}` : "") +
            ` · Z ${Math.round(npc.z)}`
          }
        />
      </div>
    </div>
  );
}
