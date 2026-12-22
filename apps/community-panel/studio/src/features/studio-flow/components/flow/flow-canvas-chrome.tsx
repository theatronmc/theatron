"use client";

import type { ComponentType, ReactElement } from "react";
import { useTranslations } from "next-intl";
import { MiniMap, SelectionMode, useReactFlow, type Node } from "@xyflow/react";
import { Hand, Keyboard, Maximize2, MousePointer2, MousePointerClick, Plus, ZoomIn, ZoomOut } from "lucide-react";
import type { FlowNodeCategory } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type FlowCanvasTool = "select" | "pan";

/** Holding Space pans in both tool modes. */
export function flowCanvasToolProps(tool: FlowCanvasTool): {
  selectionOnDrag: boolean;
  selectionMode: SelectionMode;
  multiSelectionKeyCode: string[];
  panOnDrag: boolean | number[];
  panActivationKeyCode: string;
} {
  return {
    selectionOnDrag: tool === "select",
    selectionMode: SelectionMode.Partial,
    multiSelectionKeyCode: ["Meta", "Control", "Shift"],
    panOnDrag: tool === "pan" ? true : [1],
    panActivationKeyCode: "Space",
  };
}

/** Render inside the positioned canvas. Omit `tool` when the canvas has no marquee selection. */
export function FlowCanvasToolDock({
  tool,
  onToolChange,
  keyboardHint,
}: Readonly<{
  tool?: FlowCanvasTool;
  onToolChange?: (tool: FlowCanvasTool) => void;
  keyboardHint?: string;
}>) {
  const t = useTranslations("FlowCanvasChrome");
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-surface-raised p-1.5 shadow-lg">
      {tool && onToolChange ? (
        <>
          <DockButton
            icon={Hand}
            label={t("handTool")}
            hint={t("handHint")}
            active={tool === "pan"}
            onClick={() => onToolChange("pan")}
          />
          <DockButton
            icon={MousePointer2}
            label={t("selectionTool")}
            hint={t("selectionHint")}
            active={tool === "select"}
            onClick={() => onToolChange("select")}
          />
          <DockDivider />
        </>
      ) : null}
      <DockButton icon={ZoomOut} label={t("zoomOutCanvas")} hint={t("zoomOut")} onClick={() => void zoomOut()} />
      <DockButton icon={ZoomIn} label={t("zoomInCanvas")} hint={t("zoomIn")} onClick={() => void zoomIn()} />
      <DockButton icon={Maximize2} label={t("fitCanvas")} hint={t("fitAll")} onClick={() => void fitView()} />
      {keyboardHint ? (
        <>
          <DockDivider />
          <DockTooltip hint={keyboardHint}>
            <button
              type="button"
              aria-label={keyboardHint}
              className="text-muted-foreground hover:bg-overlay hover:text-foreground grid size-9 cursor-help place-items-center rounded-full outline-none transition-colors"
            >
              <Keyboard className="size-4" aria-hidden />
            </button>
          </DockTooltip>
        </>
      ) : null}
    </div>
  );
}

function DockButton({
  icon: Icon,
  label,
  hint,
  active,
  onClick,
}: Readonly<{
  icon: ComponentType;
  label: string;
  hint: string;
  active?: boolean;
  onClick: () => void;
}>) {
  return (
    <DockTooltip hint={hint}>
      <Button
        type="button"
        variant={active ? "default" : "ghost"}
        size="icon-sm"
        className={active ? "rounded-full" : "rounded-full hover:bg-overlay"}
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
      >
        <Icon />
      </Button>
    </DockTooltip>
  );
}

function DockTooltip({ hint, children }: Readonly<{ hint: string; children: ReactElement }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

function DockDivider() {
  return <div aria-hidden className="mx-1 h-6 w-px bg-border" />;
}

/** Expose the right-click hint visually while keeping the button’s accessible name stable. */
export function FlowCanvasAddButton({
  label,
  onClick,
  disabled,
  className,
  tourTarget,
}: Readonly<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  tourTarget?: string;
}>) {
  const t = useTranslations("FlowCanvasChrome");
  return (
    <Button
      type="button"
      data-tour={tourTarget}
      className={`gap-2 rounded-full shadow-lg md:pr-2 ${className ?? ""}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
    >
      <Plus className="size-4" aria-hidden />
      {label}
      <span
        aria-hidden
        className="bg-primary-foreground/10 text-primary-foreground/75 ml-1 hidden items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium md:inline-flex"
      >
        <MousePointerClick className="size-3.5" />
        {t("rightClick")}
      </span>
    </Button>
  );
}

const CATEGORY_COLOR: Record<FlowNodeCategory, string> = {
  event: "var(--flow-trigger)",
  condition: "var(--status-warning)",
  data: "var(--status-online)",
  action: "var(--primary)",
};

export function flowCategoryColor(category: FlowNodeCategory): string {
  return CATEGORY_COLOR[category];
}

/** Render inside React Flow. Canvases that discard dimension changes must set initial node dimensions. */
export function FlowCanvasMiniMap({ nodeColor }: Readonly<{ nodeColor: (node: Node) => string }>) {
  return <MiniMap position="bottom-right" pannable zoomable nodeStrokeWidth={0} nodeColor={nodeColor} />;
}

export const INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX = 768;
const SELECTION_REVEAL_PADDING_PX = 32;

/** Compute the minimum leftward shift after the inspector has resized the canvas. */
export function viewportXRevealingNode({
  viewport,
  nodeX,
  nodeWidth,
  canvasWidth,
}: {
  viewport: { x: number; zoom: number };
  nodeX: number;
  nodeWidth: number;
  canvasWidth: number;
}): number | null {
  const overflow = viewport.x + (nodeX + nodeWidth) * viewport.zoom - canvasWidth;
  return overflow > 0 ? viewport.x - overflow - SELECTION_REVEAL_PADDING_PX : null;
}
