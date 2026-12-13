"use client";

import { useRef } from "react";
import { ArrowUpRight, Crosshair, Globe, Shirt } from "lucide-react";
import { useTranslations } from "next-intl";
import type { NpcPosition } from "@apeyron-engineering/shared-types";
import Link from "@/components/navigation/guarded-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EntitySheet, EntitySheetSection } from "@/components/ui/entity-sheet";
import { Metric } from "@/features/studio-world/components/world-map/metric";
import {
  type NpcPointSettings,
  liveNpcHeadSource,
  type NpcHeadSource,
  useResolvedNpcHead,
  NpcHeadAvatar,
} from "@/features/authoring-kernel/public";
import { VitalsMeters } from "./entity-stats";

export function NpcDetailsSheet({
  serverId,
  npc,
  authored,
  studioHref,
  modal = true,
  onClose,
}: {
  serverId: string;
  /** Latest presence, or null once the NPC disappears. */
  npc: NpcPosition | null;
  authored?: NpcPointSettings | null;
  studioHref?: string;
  modal?: boolean;
  onClose: () => void;
}) {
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
    <EntitySheet
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      size="md"
      modal={modal}
      data-testid="npc-details-sheet"
      title={displayName}
      tile={
        head ? (
          <NpcHeadAvatar image={head} alt="" size={48} className="size-12 overflow-hidden" />
        ) : (
          <span className="size-full" style={{ backgroundColor: "var(--primary)" }} aria-hidden />
        )
      }
      badges={
        <>
          <Badge tone="neutral">{t("badge")}</Badge>
          {!present ? <Badge tone="warning">{t("noLongerPresent")}</Badge> : null}
        </>
      }
      footerStart={
        studioHref ? (
          <Button asChild variant="secondary">
            <Link href={studioHref}>
              {t("openInStudio")}
              <ArrowUpRight aria-hidden />
            </Link>
          </Button>
        ) : null
      }
    >
      <EntitySheetSection title={t("characterStatus")}>
        {npc ? (
          <NpcFacts npc={npc} />
        ) : (
          <p className="text-muted-foreground text-sm">{t("gone")}</p>
        )}
      </EntitySheetSection>
    </EntitySheet>
  );
}

function NpcFacts({ npc }: { npc: NpcPosition }) {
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
