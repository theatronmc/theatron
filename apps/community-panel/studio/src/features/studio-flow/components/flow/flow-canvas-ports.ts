import { flowPageNodeSpecFor, type FlowPageBody } from "@apeyron-engineering/shared-types";

/** If / Else presents execution and predicate connections on one handle. */
export function flowCanvasTargetHandle(nodeType: string, port: string): string {
  return nodeType === "condition.gate" && port === "condition" ? "in" : port;
}

export function flowCanvasTargetPort(
  page: FlowPageBody,
  sourceId: string,
  sourcePort: string,
  targetId: string,
  targetHandle: string,
): string {
  const target = page.nodes.find((node) => node.id === targetId);
  if (target?.nodeType !== "condition.gate" || targetHandle !== "in") return targetHandle;
  const source = page.nodes.find((node) => node.id === sourceId);
  const kind =
    source &&
    (flowPageNodeSpecFor(source)?.ports.find((port) => port.id === sourcePort)?.kind ??
      (sourcePort === "condition" && source.nodeType.startsWith("condition.") ? "condition" : undefined));
  const legacyConditionPort = flowPageNodeSpecFor(target)?.ports.some((port) => port.id === "condition");
  return kind === "condition" && legacyConditionPort ? "condition" : targetHandle;
}
