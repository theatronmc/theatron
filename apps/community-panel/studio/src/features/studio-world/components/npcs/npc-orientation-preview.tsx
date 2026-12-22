"use client";

import { MoveHorizontal, MoveVertical, RotateCcw } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import {
  NPC_ORIENTATION_PITCH_MAX,
  NPC_ORIENTATION_PITCH_MIN,
  NPC_ADVANCED_ORIENTATION_KEYS,
  DEFAULT_NPC_ORIENTATION,
  npcEntityAuthoringProfile,
  normalizeNpcYaw,
  type NpcOrientation,
} from "@apeyron-engineering/shared-types";
import { DEFAULT_STEVE_SKIN_URL } from "@/components/minecraft/npc-skin-assets";
import { usePresetSkin } from "@/api/preset-skins";
import { Button } from "@/components/ui/button";
import { SkinStage } from "@/components/minecraft/skin-stage";
import { DEFAULT_DISPLAY } from "@/components/minecraft/skin-display";
import { type StageStatus } from "@/components/minecraft/skin-stage-renderer";
import { npcHeadSource, type NpcOrientationPreviewProps } from "@/features/authoring-kernel/public";

export { DEFAULT_NPC_ORIENTATION };
const DRAG_DEGREES_PER_PIXEL = 1;

function wrapYaw(value: number): number {
  return normalizeNpcYaw(value);
}

function clampPitch(value: number): number {
  return Math.max(NPC_ORIENTATION_PITCH_MIN, Math.min(NPC_ORIENTATION_PITCH_MAX, value));
}

export function orientationFromDrag(start: NpcOrientation, deltaX: number, deltaY: number): NpcOrientation {
  return {
    yaw: wrapYaw(start.yaw + deltaX * DRAG_DEGREES_PER_PIXEL),
    pitch: clampPitch(start.pitch - deltaY * DRAG_DEGREES_PER_PIXEL),
  };
}

export function NpcOrientationPreview({
  npc,
  orientation,
  hasAuthoredOrientation,
  onChange,
}: NpcOrientationPreviewProps) {
  const t = useTranslations("NpcOrientation");
  const entityTypeProperty = npc.properties["theatron:npc.identity.entity-type"];
  const entityType =
    entityTypeProperty && "value" in entityTypeProperty && typeof entityTypeProperty.value === "string"
      ? entityTypeProperty.value
      : null;
  const source = npcHeadSource(npc);
  const preset = usePresetSkin(source?.type === "preset" ? source.key : null);
  const skin = source?.type === "mojang-account" ? source.username : "";
  const skinUrlOverride = source?.type === "preset" ? preset.data?.sourceUrl : undefined;
  const [stageStatus, setStageStatus] = useState<StageStatus>("loading");
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    start: orientation,
    axis: null as "yaw" | "pitch" | null,
    selfUpdate: false,
  });
  const advancedOrientation = NPC_ADVANCED_ORIENTATION_KEYS.filter((key) => key in npc.properties);

  // A change of yaw or pitch from outside ends a drag and moves the drag start. The drag start
  // takes the whole orientation as it is then, so the effect reads it as an effect event.
  const acceptOrientation = useEffectEvent(() => {
    if (dragRef.current.selfUpdate) {
      dragRef.current.selfUpdate = false;
    } else if (dragRef.current.active) {
      dragRef.current.active = false;
      dragRef.current.pointerId = -1;
      dragRef.current.axis = null;
    } else {
      dragRef.current.start = orientation;
    }
  });
  useEffect(() => {
    acceptOrientation();
  }, [orientation.yaw, orientation.pitch]);

  if (!entityType || !npcEntityAuthoringProfile(entityType)?.families.includes("humanoid")) return null;

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current.active = true;
    dragRef.current.pointerId = event.pointerId;
    dragRef.current.startX = event.clientX;
    dragRef.current.startY = event.clientY;
    dragRef.current.start = orientation;
    dragRef.current.axis = null;
    dragRef.current.selfUpdate = false;
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!dragRef.current.active || dragRef.current.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - dragRef.current.startX;
    const deltaY = event.clientY - dragRef.current.startY;
    if (dragRef.current.axis === null) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 4) return;
      dragRef.current.axis = Math.abs(deltaX) >= Math.abs(deltaY) ? "yaw" : "pitch";
    }
    dragRef.current.selfUpdate = true;
    onChange(
      orientationFromDrag(
        dragRef.current.start,
        dragRef.current.axis === "yaw" ? deltaX : 0,
        dragRef.current.axis === "pitch" ? deltaY : 0,
      ),
    );
  };

  const stopDragging = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (dragRef.current.pointerId === event.pointerId) {
      dragRef.current.active = false;
      dragRef.current.pointerId = -1;
      dragRef.current.axis = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  return (
    <div className="bg-surface-raised/35 space-y-3 rounded-[28px] p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold">{t("title")}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 rounded-full"
          aria-label={t("levelGaze")}
          title={t("levelGaze")}
          onClick={() => onChange({ ...orientation, pitch: 0 })}
        >
          <RotateCcw className="size-3.5" aria-hidden />
        </Button>
      </div>

      <div className="bg-background/40 relative h-44 overflow-hidden rounded-xs">
        <SkinStage
          skin={skin}
          skinUrlOverride={skinUrlOverride}
          fallbackSkinUrl={DEFAULT_STEVE_SKIN_URL}
          display={{ ...DEFAULT_DISPLAY, rotate: false, animation: "none" }}
          initialZoom={0.7}
          orientation={orientation}
          orientationControl
          onStatusChange={setStageStatus}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={stopDragging}
          onPointerCancel={stopDragging}
        />
        <div className="pointer-events-none absolute bottom-3 right-3 flex flex-col items-end gap-1.5">
          <span className="bg-background/70 text-foreground/80 inline-flex w-20 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-medium shadow-sm backdrop-blur-md">
            <MoveHorizontal className="text-primary size-3" aria-hidden />
            {t("turn")}
          </span>
          <span className="bg-background/70 text-foreground/80 inline-flex w-20 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-medium shadow-sm backdrop-blur-md">
            <MoveVertical className="text-status-warning size-3" aria-hidden />
            {t("gaze")}
          </span>
        </div>
      </div>
      {stageStatus === "fallback" ? <p className="text-muted-foreground text-[10px]">{t("stevePreview")}</p> : null}
      {hasAuthoredOrientation && advancedOrientation.length > 0 ? (
        <p className="border-destructive/30 bg-destructive/10 text-destructive-text rounded-xs border px-2.5 py-2 text-[10px] leading-relaxed">
          {t("advancedPresent", { keys: advancedOrientation.join(", ") })}
        </p>
      ) : null}
    </div>
  );
}
