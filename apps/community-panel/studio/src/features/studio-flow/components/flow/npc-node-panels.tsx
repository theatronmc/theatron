"use client";

import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import {
  DEFAULT_NPC_ORIENTATION,
  npcPlacementSubject,
  type FlowPageBody,
  type FlowPageNode,
  type NpcOrientation,
} from "@apeyron-engineering/shared-types";
import Link from "@/components/navigation/guarded-link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  readNpcPoint,
  type MapMarker,
  npcPageMarker,
  npcPointSettings,
  withPageCharacter,
  useNpcOrientationPreview,
  useNpcPointMovementControls,
  usePointPicker,
} from "@/features/authoring-kernel/public";

export function NpcNodePanel({
  page,
  node,
  patrolMapHref,
  onChange,
}: Readonly<{
  page: FlowPageBody;
  node: FlowPageNode;
  patrolMapHref?: string;
  onChange: (page: FlowPageBody) => boolean;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const NpcPointMovementControls = useNpcPointMovementControls();
  const nameId = useId();
  const marker = useMemo(
    () => npcPageMarker({ id: "", key: "", label: "", body: page }, null, node.id),
    [page, node.id],
  );
  const npc = readNpcPoint(marker.npc);
  const [name, setName] = useState(marker.label);
  const save = (patch: Partial<MapMarker>) =>
    onChange(withPageCharacter(page, { ...marker, ...patch }) as FlowPageBody);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={nameId}>{t("name")}</Label>
        <Input
          id={nameId}
          aria-label={t("npcName")}
          maxLength={160}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (event.target.value.trim()) save({ label: event.target.value });
          }}
          onBlur={() => setName(marker.label)}
        />
      </div>
      <NpcPointMovementControls
        value={npc}
        onChange={(movement) => save({ npc: { ...npc, ...movement } })}
        patrolAnchorAvailable={false}
        onOpenPatrol={() => undefined}
        showPatrolRoute={false}
      />
      {npc.movement === "patrol" && patrolMapHref ? (
        <p className="text-muted-foreground text-xs">
          {t.rich("patrolOnMap", {
            map: (chunks) => (
              <Link href={patrolMapHref} className="text-primary underline-offset-4 hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : null}
    </div>
  );
}

type Point = { x?: unknown; y?: unknown; z?: unknown };

export function PlacementNodePanel({
  serverId,
  page,
  node,
  onChange,
}: Readonly<{
  serverId?: string;
  page: FlowPageBody;
  node: FlowPageNode;
  onChange: (page: FlowPageBody) => boolean;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const PointPicker = usePointPicker();
  const NpcOrientationPreview = useNpcOrientationPreview();
  const world = String(node.config.world ?? "world");
  const position = (node.config.position ?? {}) as Point;
  const x = Number(position.x ?? 0);
  const z = Number(position.z ?? 0);
  const authored = node.config.orientation as { yaw?: number; pitch?: number } | undefined;
  const hasOrientation = authored !== undefined && (authored.yaw !== undefined || authored.pitch !== undefined);
  const orientation: NpcOrientation = { ...DEFAULT_NPC_ORIENTATION, ...(hasOrientation ? authored : {}) };
  const subject = npcPlacementSubject(page, node.id);
  const npc = useMemo(
    () =>
      npcPointSettings(
        (subject?.config.definition ?? null) as Record<string, unknown> | null,
        (node.config.overrides ?? null) as Record<string, unknown> | null,
      ),
    [node.config.overrides, subject],
  );
  const others = page.nodes
    .filter((entry) => entry.nodeType === "placement" && entry.id !== node.id && entry.config.world === world)
    .map((entry) => (entry.config.position ?? {}) as Point)
    .filter(
      (point) =>
        point.x !== null &&
        point.x !== undefined &&
        point.z !== null &&
        point.z !== undefined &&
        Number.isFinite(Number(point.x)) &&
        Number.isFinite(Number(point.z)),
    )
    .map((point) => ({ x: Number(point.x), z: Number(point.z) }));
  const configure = (config: Record<string, unknown>) =>
    onChange({
      ...page,
      nodes: page.nodes.map((entry) =>
        entry.id === node.id ? { ...entry, config: { ...entry.config, ...config } } : entry,
      ),
    });

  return (
    <div className="space-y-4">
      <PointPicker
        serverId={serverId}
        world={world}
        center={{ x, z }}
        value={{ x, z }}
        others={others}
        facing={hasOrientation ? orientation.yaw : null}
        label={t("positionMap")}
        onPick={(point) => configure({ position: { ...position, x: point.x, z: point.z } })}
      />
      {hasOrientation ? (
        <NpcOrientationPreview
          npc={npc}
          orientation={orientation}
          hasAuthoredOrientation
          onChange={(next: NpcOrientation) => configure({ orientation: { yaw: next.yaw, pitch: next.pitch } })}
        />
      ) : null}
    </div>
  );
}
