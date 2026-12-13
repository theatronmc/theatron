import { memo, useEffect, useRef } from "react";
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { useTranslations } from "next-intl";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/utils";
import { FlowNodeRemoveButton } from "@/features/studio-flow/components/flow/flow-node-remove-button";
import { flowNodePresentation } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { type FlowNodeData, scopedHandleColor } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";

export function ScopedNodeComponent({ id, data, selected, deletable }: NodeProps) {
  const nodeData = data as unknown as FlowNodeData;
  const updateNodeInternals = useUpdateNodeInternals();
  const previousPorts = useRef(nodeData.ports);
  useEffect(() => {
    if (previousPorts.current !== nodeData.ports) updateNodeInternals(id);
    previousPorts.current = nodeData.ports;
  }, [id, nodeData.ports, updateNodeInternals]);
  const presentation = flowNodePresentation(
    nodeData.nodeType,
    nodeData.category,
  );
  const Icon = presentation.icon;
  const { deleteElements } = useReactFlow();
  const t = useTranslations("FlowScoped");
  const nodeText = useFlowNodeText();
  const label = nodeText.kindLabel(nodeData.nodeType, nodeData.label);
  return (
    <div
      className={cn(
        "group relative min-h-30 w-[22rem] max-w-[calc(100vw-2rem)] cursor-pointer overflow-visible rounded-[28px] px-5 py-4 text-foreground shadow-xl transition duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        presentation.nodeClass,
        nodeData.nodeType === "condition.gate" && "pr-16",
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
        nodeData.incomplete && "ring-status-warning/70 ring-2",
      )}
    >
      {deletable ? (
        <FlowNodeRemoveButton
          label={t("editor.deleteNode", { label })}
          selected={selected}
          onRemove={() => void deleteElements({ nodes: [{ id }] })}
        />
      ) : null}
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-2xl",
            presentation.iconClass,
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {nodeData.incomplete ? (
              <Badge className="text-[10px]">
                {t("editor.incomplete")}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-2 text-sm font-semibold leading-5">
            {label}
          </p>
        </div>
      </div>
      {(["input", "output"] as const).map(direction => {
        const ports = (nodeData.ports ?? []).filter(port => port.id !== "condition" && port.direction === direction);
        return ports.map((port, index) => {
          const top = `${((index + 1) / (ports.length + 1)) * 100}%`;
          return [
            <Handle key={port.id} id={port.id} type={direction === "output" ? "source" : "target"}
              position={direction === "output" ? Position.Right : Position.Left}
              className="flow-handle" title={nodeText.portLabel(port)} aria-label={nodeText.portLabel(port)}
              style={{ top, ...scopedHandleColor(port.id, ports.length) }} />,
            direction === "output" && nodeData.nodeType === "condition.gate" ? (
              <span key={`${port.id}-label`} aria-hidden="true" data-gate-branch-label={port.id}
                className="pointer-events-none absolute right-4 -translate-y-1/2 text-[11px] font-semibold"
                style={{ top, color: port.id === "else" ? "var(--destructive-text)" : "var(--status-online)" }}>
                {nodeText.portLabel(port)}
              </span>
            ) : null,
          ];
        });
      })}
    </div>
  );
}

export const ScopedNode = memo(ScopedNodeComponent);
