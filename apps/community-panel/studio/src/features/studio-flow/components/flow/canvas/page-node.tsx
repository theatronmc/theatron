import { memo, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  flowPageNodeSpec,
} from "@apeyron-engineering/shared-types";
import { FlowNodeRemoveButton } from "@/features/studio-flow/components/flow/flow-node-remove-button";
import { cn } from "@/components/ui/utils";
import { flowNodePresentation } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { flowCanvasTargetHandle } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { flowNodeSummary } from "@/features/studio-flow/components/flow/flow-inspector-presentation";
import {
  canvasNodeSpec,
  type PageCanvasNode,
  PORT_COLOR,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";

export const PageNode = memo(function PageNode({ id, data, selected }: NodeProps<PageCanvasNode>) {
  const spec = canvasNodeSpec(data.node);
  const extension =
    data.node.nodeType === EXTENSION_ENTRY_NODE_TYPE ? extensionEntryNodeConfig(data.node.config) : undefined;
  const updateNodeInternals = useUpdateNodeInternals();
  const digest = extension?.entrySha256;
  useEffect(() => {
    if (digest) updateNodeInternals(id);
  }, [digest, id, updateNodeInternals]);
  const presentation = flowNodePresentation(spec.type, spec.category, extension);
  const Icon = presentation.icon;
  const { deleteElements } = useReactFlow();
  const t = useTranslations("FlowCanvas");
  const { t: nodesT, kindLabel, portLabel } = useFlowNodeText();
  const nodeLabel = String(data.node.config.label ?? kindLabel(spec.type, spec.label));
  return (
    <div
      className={cn(
        "group relative w-[18rem] max-w-[calc(100vw-2rem)] cursor-pointer overflow-visible rounded-[22px] px-4 py-3 text-foreground shadow-xl transition duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        presentation.nodeClass,
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      <FlowNodeRemoveButton
        label={t("deleteNode", { name: nodeLabel })}
        selected={selected}
        onRemove={() => void deleteElements({ nodes: [{ id: data.node.id }] })}
      />
      <div className="flex items-center gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xs", presentation.iconClass)}>
          <Icon className="size-4" aria-hidden />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{nodeLabel}</p>
      </div>
      {extension ? null : (
        <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
          {data.summary ?? flowNodeSummary(data.node, nodesT)}
        </p>
      )}
      {data.sequenceLabel ? <p className="mt-1 text-xs font-semibold text-primary">{data.sequenceLabel}</p> : null}
      <div className="mt-3 space-y-1 border-t border-border/50 pt-2">
        {spec.ports
          .filter(
            (port) =>
              (port.kind !== "data" || !flowPageNodeSpec(spec.type)) &&
              (port.direction !== "input" || flowCanvasTargetHandle(spec.type, port.id) === port.id),
          )
          .map((port) => (
            <div
              key={port.id}
              className={cn(
                "relative flex min-h-7 items-center gap-2 rounded-[3px] px-1 text-[11px] font-medium",
                port.direction === "output" ? "justify-end text-right" : "text-left",
              )}
              style={{ color: PORT_COLOR[port.kind] }}
            >
              <Handle
                id={port.id}
                type={port.direction === "output" ? "source" : "target"}
                position={port.direction === "output" ? Position.Right : Position.Left}
                className="flow-handle"
                style={{ top: "50%", background: PORT_COLOR[port.kind] }}
                aria-label={
                  spec.type === "condition.gate" && port.id === "in"
                    ? t("gateInputAria")
                    : t("handleAria", {
                        label: portLabel(port),
                        kind: t(`portKinds.${port.kind}`),
                        direction: t(`portDirections.${port.direction}`),
                      })
                }
              />
              {port.direction === "input" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{portLabel(port)}</span>
              {port.direction === "output" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden />
              ) : null}
            </div>
          ))}
      </div>
    </div>
  );
});
