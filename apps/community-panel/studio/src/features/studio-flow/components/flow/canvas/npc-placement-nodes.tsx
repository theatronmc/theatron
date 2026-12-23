import { npcPointSettings, useNpcHead, NpcHeadAvatar } from "@/features/authoring-kernel/public";
import { memo, useContext, useEffect, useRef } from "react";
import type { FlowPageNode } from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { FlowNodeRemoveButton } from "@/features/studio-flow/components/flow/flow-node-remove-button";
import { cn } from "@/components/ui/utils";
import { flowNodePresentation } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import {
  type PageCanvasNode,
  PORT_COLOR,
  STANDING_HANDLE,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { PageCanvasContext } from "@/features/studio-flow/components/flow/canvas/page-canvas-context";
import { handleCompatibility, refusesConnection } from "@/features/studio-flow/components/flow/canvas/page-connection";

export const NpcCardNode = memo(function NpcCardNode({ id, data, selected }: NodeProps<PageCanvasNode>) {
  const { serverId, standingNpcIds, connectionInProgress } = useContext(PageCanvasContext);
  const t = useTranslations("FlowCanvas");
  const { deleteElements } = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const node = data.node;
  const definition = (node.config.definition ?? null) as Record<string, unknown> | null;
  const label = String(definition?.name ?? node.config.label ?? t("npc"));
  const head = useNpcHead(serverId ?? "", serverId ? npcPointSettings(definition, null) : null);
  const presentation = flowNodePresentation("npc", "data");
  const Icon = presentation.icon;
  const stands = standingNpcIds.has(id);
  const compatible = handleCompatibility(connectionInProgress, id, "source", "npc");
  const previousStands = useRef(stands);
  useEffect(() => {
    if (previousStands.current !== stands) updateNodeInternals(id);
    previousStands.current = stands;
  }, [id, stands, updateNodeInternals]);
  return (
    <div
      data-connection-refused={refusesConnection(connectionInProgress, id, [compatible]) || undefined}
      className={cn(
        "flow-node group relative min-h-32 w-[22rem] cursor-pointer rounded-[32px] border-2 border-primary/35 bg-surface-raised px-6 py-5 text-foreground shadow-2xl ring-1 ring-inset ring-primary/10",
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      <FlowNodeRemoveButton
        label={t("deleteNode", { name: label })}
        selected={selected}
        onRemove={() => void deleteElements({ nodes: [{ id }] })}
      />
      <div className="flex items-start gap-4">
        {head ? (
          <NpcHeadAvatar image={head} alt="" size={64} className="size-16 shrink-0" />
        ) : (
          <span className={cn("grid size-16 shrink-0 place-items-center rounded-[22px]", presentation.iconClass)}>
            <Icon className="size-7" aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">{t("npc")}</p>
          <p className="mt-1 line-clamp-2 text-lg font-semibold leading-6">{label}</p>
          <p className="mt-3 text-xs text-muted-foreground">{t("openSheetHint")}</p>
        </div>
      </div>
      <Handle
        id="npc"
        type="source"
        position={Position.Right}
        className="flow-handle"
        data-compatible-handle={compatible}
        style={{ background: PORT_COLOR.data }}
        aria-label={t("npcOutputAria")}
      />
      {stands ? (
        <Handle
          id={STANDING_HANDLE}
          type="source"
          position={Position.Bottom}
          isConnectable={false}
          className="static-attribute-handle"
          aria-label={t("staticAttributes")}
        />
      ) : null}
    </div>
  );
});

export const PlacementCardNode = memo(function PlacementCardNode({ id, data, selected }: NodeProps<PageCanvasNode>) {
  const { connectionInProgress } = useContext(PageCanvasContext);
  const t = useTranslations("FlowCanvas");
  const { deleteElements } = useReactFlow();
  const node = data.node;
  const presentation = flowNodePresentation("placement", "data");
  const Icon = presentation.icon;
  const label = String(node.config.label ?? t("placement"));
  return (
    <div
      data-connection-refused={refusesConnection(connectionInProgress, id, []) || undefined}
      className={cn(
        "flow-node group relative min-h-28 w-[19rem] cursor-pointer rounded-[24px] border border-dashed border-border-strong bg-surface-raised/95 px-5 py-4 text-foreground shadow-md",
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      <FlowNodeRemoveButton
        label={t("deleteNode", { name: label })}
        selected={selected}
        onRemove={() => void deleteElements({ nodes: [{ id }] })}
      />
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl border border-border bg-background/60 text-muted-foreground">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{label}</p>
          <p className="mt-1 truncate font-mono text-sm text-muted-foreground">{placementWhere(node)}</p>
          <p className="mt-2 text-xs text-muted-foreground">{t("openOnMapHint")}</p>
        </div>
      </div>
      <Handle
        id={STANDING_HANDLE}
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="static-attribute-handle"
        aria-label={t("staticLink")}
      />
    </div>
  );
});

function placementWhere(node: FlowPageNode): string {
  const { world, position } = node.config as {
    world?: unknown;
    position?: { x?: unknown; y?: unknown; z?: unknown } | null;
  };
  const at = position
    ? `${String(position.x ?? "—")}, ${String(position.y ?? "—")}, ${String(position.z ?? "—")}`
    : "—";
  return `${String(world ?? "world")} · ${at}`;
}
