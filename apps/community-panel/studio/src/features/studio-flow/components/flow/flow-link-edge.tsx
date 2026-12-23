"use client";

import { BaseEdge, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import {
  IncompatibleEdgeReason,
  incompatibleEdgeReason,
} from "@/features/studio-flow/components/flow/flow-incompatible-edge-reason";

export function FlowLinkEdge(props: EdgeProps) {
  const [path, labelX, labelY] = getSmoothStepPath(props);
  const reason = incompatibleEdgeReason(props.data);
  return (
    <g>
      {reason ? <title>{reason}</title> : null}
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={props.style} />
      {reason ? <IncompatibleEdgeReason edgeId={props.id} message={reason} x={labelX} y={labelY} /> : null}
    </g>
  );
}
