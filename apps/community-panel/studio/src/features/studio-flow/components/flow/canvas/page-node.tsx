import { memo, useContext, useEffect, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { CircleSlash, TriangleAlert } from "lucide-react";
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  flowPageNodeSpec,
  type FlowPortSpec,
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
import { actionNeedsSetup } from "@/features/studio-flow/components/flow/canvas/canvas-node-data";
import { PageCanvasContext } from "@/features/studio-flow/components/flow/canvas/page-canvas-context";
import { handleCompatibility, refusesConnection } from "@/features/studio-flow/components/flow/canvas/page-connection";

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
  const { connectionInProgress } = useContext(PageCanvasContext);
  const t = useTranslations("FlowCanvas");
  const { t: nodesT, kindLabel, portLabel } = useFlowNodeText();
  const nodeLabel = String(data.node.config.label ?? kindLabel(spec.type, spec.label));
  const unavailable = Boolean(data.unavailable) || (spec.type === EXTENSION_ENTRY_NODE_TYPE && !extension);
  const incomplete =
    !unavailable && (Boolean(data.incomplete) || (spec.category === "action" && actionNeedsSetup(data.node)));
  let state = "default";
  if (incomplete) state = "incomplete";
  if (unavailable) state = "unavailable";
  const ownSummary = data.summary ?? (extension ? undefined : flowNodeSummary(data.node, nodesT));
  const summary = unavailable ? t("extensionUnavailable") : ownSummary;
  const ports = spec.ports.filter(
    (port) =>
      (port.kind !== "data" || !flowPageNodeSpec(spec.type)) &&
      (port.direction !== "input" || flowCanvasTargetHandle(spec.type, port.id) === port.id),
  );
  const compatibility = (port: FlowPortSpec) =>
    handleCompatibility(connectionInProgress, id, port.direction === "output" ? "source" : "target", port.id);
  const refused = refusesConnection(connectionInProgress, id, ports.map(compatibility));
  const renderPort = (port: FlowPortSpec) => {
    const output = port.direction === "output";
    const label = portLabel(port);
    return (
      <div key={port.id} className={cn("relative flex h-6 items-center px-4", output && "justify-end text-right")}>
        <Handle
          id={port.id}
          type={output ? "source" : "target"}
          position={output ? Position.Right : Position.Left}
          className="flow-handle peer"
          data-compatible-handle={compatibility(port)}
          style={
            {
              "--flow-handle-color": PORT_COLOR[port.kind],
              "--flow-handle-radius": port.kind === "data" ? "2px" : undefined,
            } as CSSProperties
          }
          aria-label={
            spec.type === "condition.gate" && port.id === "in"
              ? t("gateInputAria")
              : t("handleAria", {
                  label,
                  kind: t(`portKinds.${port.kind}`),
                  direction: t(`portDirections.${port.direction}`),
                })
          }
        />
        <span
          title={label}
          className="min-w-0 truncate text-xs text-muted-foreground transition-opacity duration-[var(--duration-medium)] ease-[var(--ease-in-out)] peer-data-[compatible-handle=false]:opacity-40"
        >
          {label}
        </span>
      </div>
    );
  };
  return (
    <div
      data-slot="flow-node"
      data-state={state}
      data-selected={selected}
      data-connection-refused={refused || undefined}
      className={cn(
        "flow-node group relative w-72 cursor-pointer rounded-panel py-3 text-foreground shadow-xl",
        selected
          ? "z-10 bg-[color-mix(in_srgb,var(--surface-raised)_88%,var(--primary))] ring-2 ring-primary ring-offset-2 ring-offset-background"
          : "bg-surface-raised",
        unavailable && "outline-2 outline-dashed outline-status-warning",
      )}
    >
      <FlowNodeRemoveButton
        label={t("deleteNode", { name: nodeLabel })}
        selected={selected}
        onRemove={() => void deleteElements({ nodes: [{ id: data.node.id }] })}
      />
      <div className="flex items-center gap-3 px-4">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-md", presentation.iconClass)}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p title={nodeLabel} className="truncate text-sm font-semibold">
            {nodeLabel}
          </p>
          {summary ? (
            <p
              className={cn(
                "line-clamp-2 text-xs",
                incomplete || unavailable ? "text-status-warning" : "text-muted-foreground",
              )}
            >
              {unavailable ? <CircleSlash className="mr-1 inline size-3 align-[-2px]" aria-hidden /> : null}
              {summary}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 px-4">
        <p className="type-overline min-w-0 truncate text-muted-foreground">
          {data.sequenceLabel ?? t(`nodeCategories.${spec.category}`)}
        </p>
        {incomplete ? (
          <p className="flex shrink-0 items-center gap-1 text-xs text-status-warning">
            <TriangleAlert className="size-3" aria-hidden />
            {t("nodeNeedsSetup")}
          </p>
        ) : null}
      </div>
      <div className="mt-1 grid grid-cols-2">
        <div className="min-w-0">{ports.filter((port) => port.direction === "input").map(renderPort)}</div>
        <div className="min-w-0">{ports.filter((port) => port.direction === "output").map(renderPort)}</div>
      </div>
    </div>
  );
});
