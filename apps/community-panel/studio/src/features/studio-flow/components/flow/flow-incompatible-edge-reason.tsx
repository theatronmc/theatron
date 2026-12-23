"use client";

import { EdgeLabelRenderer } from "@xyflow/react";
import { TriangleAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface IncompatibleEdgeData extends Record<string, unknown> {
  incompatibility?: string;
}

export function incompatibleEdgeReason(data: unknown): string | undefined {
  const reason = (data as IncompatibleEdgeData | undefined)?.incompatibility;
  return typeof reason === "string" ? reason : undefined;
}

export function IncompatibleEdgeReason({
  edgeId,
  message,
  x,
  y,
}: Readonly<{ edgeId: string; message: string; x: number; y: number }>) {
  return (
    <EdgeLabelRenderer>
      <div
        className="nodrag nopan pointer-events-auto absolute"
        style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-slot="incompatible-edge-reason"
              data-edge-id={edgeId}
              aria-label={message}
              className="grid size-6 place-items-center rounded-full border-2 border-destructive bg-background text-destructive-text outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <TriangleAlert className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent>{message}</TooltipContent>
        </Tooltip>
      </div>
    </EdgeLabelRenderer>
  );
}
