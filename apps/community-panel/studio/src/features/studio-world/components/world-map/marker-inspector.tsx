"use client";

import Link from "@/components/navigation/guarded-link";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "next-intl";
import { ArrowUpRight, Crosshair, IdCard, LoaderCircle, MapPin, UserRound, Volume2, X } from "lucide-react";
import {
  DEFAULT_NPC_ORIENTATION,
  type NpcOrientation,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { RangeSlider } from "@/components/ui/range-slider";
import {
  ToggleRow,
  DEFAULT_POI,
  POI_DISPLAYS,
  POI_SOUNDS,
  YAW_CHOICES,
  readNpcPoint,
  readPoi,
  readSpawn,
  type PoiDisplay,
  type PoiSettings,
  type PoiSound,
  type SpawnSettings,
  type MapMarker,
} from "@/features/authoring-kernel/public";
import { NpcPointMovementControls } from "@/features/studio-world/components/npcs/npc-point-movement-controls";
import { InspectorSection, InspectorField, InspectorSegmented } from "./inspector-parts";
import { NpcPlayerPick } from "./npc-player-pick";

const NpcOrientationPreview = dynamic(
  () => import("@/features/studio-world/components/npcs/npc-orientation-preview").then((module) => module.NpcOrientationPreview),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);

const KIND_ICON = { npc: UserRound, poi: MapPin, spawn: Crosshair } as const;

export function MarkerInspector({
  marker,
  onPatch,
  onDelete,
  onClose,
  npcSheetHref,
  onOpenNpcPatrol,
  onOpenFlow,
  flowOpening = false,
  flowPending = false,
  playerPick,
}: {
  marker: MapMarker;
  onPatch: (patch: Partial<MapMarker>) => void;
  onDelete: () => void;
  onClose?: () => void;
  npcSheetHref?: string;
  onOpenNpcPatrol?: () => void;
  /** Persist the marker draft before opening its scoped Flow. */
  onOpenFlow?: () => void;
  flowOpening?: boolean;
  flowPending?: boolean;
  /** Enable placement at the position of an online player in this world. */
  playerPick?: { serverId: string; world: string };
}) {
  const closeLabel = useTranslations("UiSheet")("close");
  const t = useTranslations("MapMarkerInspector");

  return (
    <InspectorSection
      icon={KIND_ICON[marker.kind]}
      title={t(`kind.${marker.kind}.title`)}
      actions={
        onClose && (
          <IconButton size="sm" aria-label={closeLabel} onClick={onClose}>
            <X />
          </IconButton>
        )
      }
    >
      <div className="space-y-3">
        <p className="text-muted-foreground text-caption">{t(`kind.${marker.kind}.hint`)}</p>
        <InspectorField label={t("name")}>
          <Input value={marker.label} onChange={(e) => onPatch({ label: e.target.value })} />
        </InspectorField>

        {marker.kind === "spawn" ? (
          <SpawnFields value={readSpawn(marker.spawn)} onChange={(spawn) => onPatch({ spawn })} />
        ) : null}

        {marker.kind === "poi" ? <PoiFields value={readPoi(marker.poi)} onChange={(poi) => onPatch({ poi })} /> : null}

        {marker.kind === "npc" ? (
          <NpcFields
            value={readNpcPoint(marker.npc)}
            orientation={marker.orientation ?? DEFAULT_NPC_ORIENTATION}
            hasAuthoredOrientation={Boolean(marker.orientation)}
            onChange={(npc) => onPatch({ npc })}
            onOrientationChange={(orientation) => onPatch({ orientation })}
            onOpenPatrol={onOpenNpcPatrol}
          />
        ) : null}

        {marker.kind === "npc" && playerPick ? (
          <NpcPlayerPick serverId={playerPick.serverId} world={playerPick.world} marker={marker} onApply={onPatch} />
        ) : null}
        <div className="mt-6 space-y-2">
          {marker.kind === "npc" && npcSheetHref ? (
            <Button asChild className="w-full" size="sm">
              <Link href={npcSheetHref}>
                <IdCard aria-hidden />
                {t("openNpcSheet")}
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          ) : null}
          {flowPending ? (
            <Button className="w-full" variant="secondary" size="sm" disabled>
              {t("saveToOpenFlow")}
              <ArrowUpRight aria-hidden />
            </Button>
          ) : onOpenFlow ? (
            <Button
              className="w-full"
              variant="secondary"
              size="sm"
              onClick={onOpenFlow}
              disabled={flowOpening}
              aria-busy={flowOpening}
            >
              {flowOpening ? t("openingFlow") : t("openFlow")}
              {flowOpening ? <LoaderCircle className="animate-spin" aria-hidden /> : <ArrowUpRight aria-hidden />}
            </Button>
          ) : null}
          <DestructiveConfirmButton
            variant="destructive"
            className="w-full"
            label={t("delete")}
            title={t("deleteTitle", { name: marker.label || t(`kind.${marker.kind}.title`) })}
            consequences={[t("deleteConsequenceMap"), t("deleteConsequenceUndo")]}
            onConfirm={onDelete}
            testId="marker-delete"
          />
        </div>
      </div>
    </InspectorSection>
  );
}

function SpawnFields({
  value,
  onChange,
}: {
  value: SpawnSettings;
  onChange: (next: SpawnSettings) => void;
}) {
  const t = useTranslations("MapMarkerInspector");
  return (
    <InspectorField label={t("facing")}>
      <InspectorSegmented
        value={String(value.yaw)}
        columns={4}
        onChange={(v) => onChange({ ...value, yaw: Number(v) })}
        options={YAW_CHOICES.map((c) => ({ value: String(c.value), label: t(`direction.${c.direction}`) }))}
      />
    </InspectorField>
  );
}

function PoiFields({
  value,
  onChange,
}: {
  value: PoiSettings;
  onChange: (next: PoiSettings) => void;
}) {
  const t = useTranslations("MapMarkerInspector");
  const set = <K extends keyof PoiSettings>(key: K, v: PoiSettings[K]) =>
    onChange({ ...value, [key]: v });

  return (
    <div className="space-y-3">
        <InspectorField
          label={t("radiusLabel", { radius: value.radius })}
          hint={t("radiusHint")}
        >
          <RangeSlider
            min={1}
            max={64}
            step={1}
            value={value.radius}
            aria-label={t("radiusAria")}
            onChange={(e) => set("radius", Number(e.target.value))}
          />
        </InspectorField>

        <InspectorField label={t("message")} hint={t("messageHint")}>
          <Input
            value={value.message ?? ""}
            placeholder={DEFAULT_POI.message ?? t("messagePlaceholder")}
            onChange={(e) => set("message", e.target.value || null)}
          />
        </InspectorField>

        <InspectorField label={t("display.label")}>
          <InspectorSegmented
            value={value.display}
            columns={3}
            onChange={(v) => set("display", v as PoiDisplay)}
            options={POI_DISPLAYS.map((d) => ({ value: d as string, label: t(`display.${d}`) }))}
          />
        </InspectorField>

        <InspectorField label={t("sound.label")}>
          <InspectorSegmented
            value={value.sound}
            columns={3}
            onChange={(v) => set("sound", v as PoiSound)}
            options={POI_SOUNDS.map((s) => ({ value: s as string, label: t(`sound.${s}`) }))}
          />
        </InspectorField>

        <ToggleRow
          label={t("once.label")}
          hint={value.once ? t("once.hintOn") : t("once.hintOff")}
        >
          <Switch
            aria-label={t("once.label")}
            checked={value.once}
            onCheckedChange={(v) => set("once", v)}
          />
        </ToggleRow>

        {value.once ? (
          <p className="text-muted-foreground flex items-start gap-1.5 text-[10px]">
            <Volume2 className="mt-px size-3 shrink-0" aria-hidden />
            <span>
              {t("once.resetNote")}
            </span>
          </p>
        ) : null}
      </div>
  );
}

function NpcFields({
  value,
  orientation,
  hasAuthoredOrientation,
  onChange,
  onOrientationChange,
  onOpenPatrol,
}: {
  value: ReturnType<typeof readNpcPoint>;
  orientation: NpcOrientation;
  hasAuthoredOrientation: boolean;
  onChange: (next: ReturnType<typeof readNpcPoint>) => void;
  onOrientationChange: (next: NpcOrientation) => void;
  onOpenPatrol?: () => void;
}) {
  return (
    <div className="space-y-3">
      <NpcOrientationPreview
        npc={value}
        orientation={orientation}
        hasAuthoredOrientation={hasAuthoredOrientation}
        onChange={onOrientationChange}
      />
      <NpcPointMovementControls
        value={value}
        onChange={(movement) => onChange({ ...value, ...movement })}
        patrolAnchorAvailable={Boolean(onOpenPatrol)}
        onOpenPatrol={() => onOpenPatrol?.()}
      />
    </div>
  );
}
