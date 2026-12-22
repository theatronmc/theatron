"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  newNpcPlacementCommands,
  nodeFamily,
  type BookPageBody,
  type FlowPageNode,
  type PageNodeCommand,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  initialPickerCenter,
  useWorldDisplayName,
  usePointPicker,
  useServerWorldCatalog,
} from "@/features/authoring-kernel/public";

type Position = { x: number; y?: number | null; z: number };

export function NpcPlacementForm({
  serverId,
  page,
  subjectNodeId,
  placement,
  onApply,
  onCancel,
}: Readonly<{
  serverId?: string;
  page: BookPageBody;
  subjectNodeId: string;
  placement?: FlowPageNode;
  onApply: (commands: PageNodeCommand[]) => boolean;
  onCancel: () => void;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const PointPicker = usePointPicker();
  const worldDisplayName = useWorldDisplayName();
  const ids = useId();
  const subject = subjectNodeId;
  const [label, setLabel] = useState(String(placement?.config.label ?? t("newPlacement")));
  const [world, setWorld] = useState(String(placement?.config.world ?? "world"));
  const position = placement?.config.position as Position | undefined;
  const [picked, setPicked] = useState<{ x: number; z: number } | null>(
    position ? { x: position.x, z: position.z } : null,
  );
  const [error, setError] = useState<string | null>(null);
  const worlds = useServerWorldCatalog(serverId).data?.worlds ?? [];
  const characters = page.nodes.filter((node) => node.nodeType === "npc");

  const standsIn = (node: FlowPageNode) =>
    node.nodeType === "placement" && node.id !== placement?.id && node.config.world === world;
  const boundTo = (node: FlowPageNode) =>
    page.edges.some((edge) => edge.target === node.id && edge.targetPort === "subject" && edge.source === subject);
  const others = page.nodes
    .filter(standsIn)
    .map((node) => node.config.position as Position | undefined)
    .filter(
      (point): point is Position => !!point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z)),
    );
  const spawn = worlds.find((entry) => entry.worldKey === world);
  const center = initialPickerCenter([
    placement?.config.world === world ? position : null,
    page.nodes
      .filter((node) => standsIn(node) && boundTo(node))
      .map((node) => node.config.position as Position | undefined)[0],
    others[0],
    spawn ? { x: spawn.spawnX, z: spawn.spawnZ } : null,
  ]);
  // Preserve height in the same world and follow terrain after a world change.
  const height = placement?.config.world === world ? (position?.y ?? null) : null;
  // A saved world the server no longer lists stays selectable rather than silently changing.
  const worldKeys = worlds.some((entry) => entry.worldKey === world)
    ? worlds
    : [...worlds, { worldKey: world, displayName: world }];
  const chooseWorld = (next: string) => {
    if (next === world) return;
    setWorld(next);
    setPicked(null);
  };

  return (
    <form
      aria-label={placement ? t("editPlacement") : t("newPlacement")}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const character = characters.find((node) => node.id === subject);
        if (!character) {
          setError(t("chooseNpc"));
          return;
        }
        if (!picked) {
          setError(t("chooseOnMap"));
          return;
        }
        const nodeId = placement?.id ?? crypto.randomUUID();
        const config = {
          ...placement?.config,
          ...(!placement ? { key: `placement:${nodeId}` } : {}),
          label: label.trim(),
          world: world.trim(),
          position: { x: picked.x, y: height, z: picked.z },
        };
        const [invalid] = nodeFamily("placement")?.schema(config) ?? [];
        if (invalid) {
          setError(invalid.message);
          return;
        }
        const commands: PageNodeCommand[] = placement
          ? [{ type: "node.configure", nodeId, config }]
          : newNpcPlacementCommands({
              subject: character,
              nodeId,
              edgeId: crypto.randomUUID(),
              placementCount: page.nodes.filter((node) => node.nodeType === "placement").length,
              label: config.label,
              world: config.world,
              position: config.position,
            });
        const bindings = page.edges.filter((edge) => edge.target === nodeId && edge.targetPort === "subject");
        const [binding] = bindings;
        if (
          placement &&
          (bindings.length !== 1 || !binding || binding.source !== subject || binding.sourcePort !== "npc")
        ) {
          commands.push(...bindings.map((edge): PageNodeCommand => ({ type: "edge.remove", edgeId: edge.id })), {
            type: "edge.connect",
            edge: {
              id: crypto.randomUUID(),
              source: subject,
              sourcePort: "npc",
              target: nodeId,
              targetPort: "subject",
            },
          });
        }
        if (onApply(commands)) onCancel();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-npc`}>{t("npc")}</Label>
          <Select value={subject} disabled>
            <SelectTrigger id={`${ids}-npc`} aria-label={t("npc")} className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {characters.map((node) => (
                <SelectItem key={node.id} value={node.id}>
                  {String(node.config.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-label`}>{t("placementName")}</Label>
          <Input
            id={`${ids}-label`}
            value={label}
            maxLength={160}
            required
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-world`}>{t("world")}</Label>
        {worlds.length ? (
          <Select value={world} onValueChange={chooseWorld}>
            <SelectTrigger id={`${ids}-world`} aria-label={t("world")} className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {worldKeys.map((entry) => (
                <SelectItem key={entry.worldKey} value={entry.worldKey}>
                  {worldDisplayName(entry.worldKey, entry.displayName)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input id={`${ids}-world`} value={world} required onChange={(event) => chooseWorld(event.target.value)} />
        )}
      </div>
      <PointPicker
        key={`${world}:${center.x}:${center.z}`}
        serverId={serverId}
        world={world}
        center={center}
        value={picked}
        others={others}
        onPick={(point) => {
          setPicked(point);
          setError(null);
        }}
      />
      {error ? (
        <p role="alert" className="text-destructive-text text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button type="submit">{placement ? t("apply") : t("addPlacement")}</Button>
      </div>
    </form>
  );
}
