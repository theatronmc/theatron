"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { Minus, Plus } from "lucide-react";
import { FLOW_EDGE_WAIT_MAX_SECONDS, type ScopedFlowEdge } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  IncompatibleEdgeReason,
  incompatibleEdgeReason,
  type IncompatibleEdgeData,
} from "./flow-incompatible-edge-reason";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  adjustFlowWaitDraft,
  changeFlowWaitDraft,
  closeFlowWaitDraft,
  openFlowWaitDraft,
  type FlowWaitDraft,
} from "./flow-wait-draft";

export interface FlowWaitEdgeData extends IncompatibleEdgeData {
  waitSeconds: number;
  onWaitChange: (edgeId: string, waitSeconds: number) => void;
}

const WAIT_BUTTON_CLEARANCE_PX = 40;

export function FlowWaitEdge(props: EdgeProps) {
  const t = useTranslations("FlowCanvasWait");
  const [path, labelX, labelY] = getSmoothStepPath(props);
  const data = props.data as FlowWaitEdgeData | undefined;
  const waitSeconds = data?.waitSeconds ?? 0;
  const reason = incompatibleEdgeReason(data);
  const [editor, setEditor] = useState<FlowWaitDraft>({
    open: false,
    draftSeconds: String(waitSeconds),
  });

  const adjustWait = (delta: number) => {
    setEditor((current) => adjustFlowWaitDraft(current, delta));
  };
  const setPopoverOpen = (next: boolean) => {
    if (next) {
      setEditor(openFlowWaitDraft(waitSeconds));
      return;
    }
    setEditor((current) => {
      const closed = closeFlowWaitDraft(current, waitSeconds);
      if (closed.commit !== null) data?.onWaitChange(props.id, closed.commit);
      return closed.state;
    });
  };
  const displayedSeconds = editor.open ? editor.draftSeconds || "0" : String(waitSeconds);

  return (
    <>
      <g>
        {reason ? <title>{reason}</title> : null}
        <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={props.style} />
      </g>
      {reason ? (
        <IncompatibleEdgeReason edgeId={props.id} message={reason} x={labelX - WAIT_BUTTON_CLEARANCE_PX} y={labelY} />
      ) : null}
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan pointer-events-auto absolute"
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          <Popover open={editor.open} onOpenChange={setPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="size-11 min-w-11 rounded-full border-0 bg-surface-raised p-0 text-[11px] font-semibold shadow-sm"
                aria-label={t("waitSeconds", { seconds: displayedSeconds })}
              >
                {t("secondsShort", { seconds: displayedSeconds })}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-56 rounded-sm p-3"
              align="center"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <p className="text-xs font-medium text-muted-foreground">{t("waitBeforeNext")}</p>
              <div className="mt-2 flex items-center gap-2">
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label={t("decrease")}
                  onClick={() => adjustWait(-1)}
                >
                  <Minus className="size-4" />
                </Button>
                <Input
                  type="number"
                  min={0}
                  max={FLOW_EDGE_WAIT_MAX_SECONDS}
                  step={1}
                  value={editor.draftSeconds}
                  aria-label={t("secondsField")}
                  className="text-center"
                  onChange={(event) => {
                    setEditor((current) => changeFlowWaitDraft(current, event.target.value));
                  }}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label={t("increase")}
                  onClick={() => adjustWait(1)}
                >
                  <Plus className="size-4" />
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t("range", { max: String(FLOW_EDGE_WAIT_MAX_SECONDS) })}
              </p>
            </PopoverContent>
          </Popover>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export function reactFlowWaitData(
  edge: Pick<ScopedFlowEdge, "waitSeconds">,
  onWaitChange: FlowWaitEdgeData["onWaitChange"],
): FlowWaitEdgeData {
  return { waitSeconds: edge.waitSeconds ?? 0, onWaitChange };
}
