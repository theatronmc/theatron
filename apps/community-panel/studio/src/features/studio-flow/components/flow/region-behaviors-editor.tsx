"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  useNodesState,
  type Edge,
  type FitViewOptions,
  type Node,
  type NodeMouseHandler,
  type NodeProps,
  type OnNodeDrag,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useTranslations } from "next-intl";
import {
  Backpack,
  Boxes,
  Clock3,
  Gauge,
  Grip,
  MapPin,
  Package,
  PawPrint,
  Puzzle,
  Route,
  ShieldCheck,
  Sparkles,
  Users,
  Volume2,
  Waves,
  Wind,
  FlaskConical,
  type LucideIcon,
} from "lucide-react";
import { MODULE_TYPE, type ModuleDescriptor } from "@apeyron-engineering/shared-types";
import {
  type PopulationRegion,
  AuthoringPickerDialog,
  type AuthoringPickerItem,
  useRegionModuleConfig,
  summarizeRegionModule,
  type RegionModuleFact,
  type RegionModuleFactIcon,
} from "@/features/authoring-kernel/public";
import { FlowCanvasAddButton } from "./flow-canvas-chrome";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ComboboxItem } from "@/components/ui/combobox";
import { cn } from "@/components/ui/utils";
import { FlowNodeRemoveButton } from "@/features/studio-flow/components/flow/flow-node-remove-button";
import type {
  RegionBehaviorIssue,
  RegionBehaviorItem,
} from "./region-behavior-authoring/region-behavior-session";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import type { RegionBehaviorT } from "./region-behavior-authoring/region-behavior-adapter";

/** Fall back to the engine’s label and hint for an unknown behavior. */
function behaviorKindText(
  t: RegionBehaviorT,
  type: string,
  part: "label" | "hint",
  fallback: string,
): string {
  const key = `kinds.${type}.${part}`;
  return t.has(key as never) ? t(key as never) : fallback;
}

interface BehaviorNodeData extends Record<string, unknown> {
  label: string;
  hint: string;
  facts: RegionModuleFact[];
  readOnly: boolean;
  removable: boolean;
  interactionDisabled: boolean;
  onRemove: (moduleId: string) => void;
}

type BehaviorCanvasNode = Node<BehaviorNodeData, "behavior">;

const BEHAVIOR_NODE_TYPES = {
  behavior: memo(BehaviorNode),
};
const EMPTY_BEHAVIOR_EDGES: Edge[] = [];
const BEHAVIOR_FIT_VIEW_OPTIONS: FitViewOptions = {
  padding: 0.24,
  maxZoom: 1,
};
const BEHAVIOR_PRO_OPTIONS = { hideAttribution: true };
const BEHAVIOR_NODE_SIZE = { width: 384, height: 112 };

export interface RegionBehaviorAddAnchor {
  source: "canvas-center" | "context-menu";
  point: { x: number; y: number };
}

export function commitRegionBehaviorPickerSelection(input: {
  type: string;
  anchor: RegionBehaviorAddAnchor | null;
  onAdd: (
    type: string,
    position?: { x: number; y: number },
  ) => string;
  onSelect: (id: string) => void;
}): string {
  const requestedPosition = input.anchor
    ? {
        x: Math.round(input.anchor.point.x - BEHAVIOR_NODE_SIZE.width / 2),
        y: Math.round(input.anchor.point.y - BEHAVIOR_NODE_SIZE.height / 2),
      }
    : undefined;
  const id = input.onAdd(input.type, requestedPosition);
  input.onSelect(id);
  return id;
}

export function RegionBehaviorsEditor({
  regionLabel,
  regionKey,
  behaviors,
  available,
  issues,
  onAdd,
  onUpdate,
  onRemove,
  onMove,
  disabled = false,
  roleOptions = [],
}: {
  regionLabel: string;
  regionKey?: string;
  behaviors: RegionBehaviorItem[];
  available: ModuleDescriptor[];
  issues: RegionBehaviorIssue[];
  onAdd: (type: string, position?: { x: number; y: number }) => string;
  onUpdate: (id: string, configuration: Record<string, unknown>) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, position: { x: number; y: number }) => void;
  disabled?: boolean;
  roleOptions?: ComboboxItem[];
}) {
  const t = useTranslations("FlowRegionBehaviors");
  const tModules = useTranslations("FlowRegionModules");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [removing, setRemoving] = useState<RegionBehaviorItem | null>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const reactFlowRef = useRef<ReactFlowInstance<BehaviorCanvasNode, Edge> | null>(
    null,
  );
  const pickerAnchorRef = useRef<RegionBehaviorAddAnchor | null>(null);

  useEffect(() => {
    if (selectedId && !behaviors.some(({ module }) => module.id === selectedId)) setSelectedId(null);
  }, [behaviors, selectedId]);

  useEffect(() => {
    if (!disabled) return;
    pickerAnchorRef.current = null;
    setPickerOpen(false);
    setRemoving(null);
  }, [disabled]);

  const requestRemove = useCallback(
    (moduleId: string) => {
      if (disabled) return;
      const behavior = behaviors.find(({ module }) => module.id === moduleId);
      if (behavior) setRemoving(behavior);
    },
    [behaviors, disabled],
  );

  const projectedNodes = useMemo<BehaviorCanvasNode[]>(
    () =>
      behaviors.map(({ module, descriptor, position, readOnly, removable }) => ({
        id: module.id,
        type: "behavior",
        position,
        draggable: !readOnly && !disabled,
        selected: module.id === selectedId,
        data: {
          label: descriptor
            ? behaviorKindText(t, module.type, "label", descriptor.label)
            : module.type,
          hint: descriptor
            ? behaviorKindText(t, module.type, "hint", descriptor.hint)
            : t("card.keptHint"),
          facts: summarizeRegionModule(module.type, module.config, tModules),
          readOnly,
          removable,
          interactionDisabled: disabled,
          onRemove: requestRemove,
        },
      })),
    [behaviors, disabled, requestRemove, selectedId, t, tModules],
  );
  const [nodes, setNodes, onNodesChange] =
    useNodesState<BehaviorCanvasNode>(projectedNodes);

  useEffect(() => {
    setNodes(projectedNodes);
  }, [projectedNodes, setNodes]);

  const selected = useMemo(
    () => behaviors.find((item) => item.module.id === selectedId) ?? null,
    [behaviors, selectedId],
  );
  const pickerItems = useMemo<Array<AuthoringPickerItem<ModuleDescriptor>>>(
    () =>
      available.map((descriptor) => ({
        id: descriptor.type,
        label: behaviorKindText(t, descriptor.type, "label", descriptor.label),
        hint: behaviorKindText(t, descriptor.type, "hint", descriptor.hint),
        group: t("picker.group"),
        value: descriptor,
        icon: Puzzle,
        ...(descriptor.repeatable ? { badge: t("picker.repeatable") } : {}),
      })),
    [available, t],
  );

  const visibleCanvasCenter = useCallback(() => {
    const canvas = canvasRef.current;
    const reactFlow = reactFlowRef.current;
    if (!canvas || !reactFlow) return null;
    const bounds = canvas.getBoundingClientRect();
    return reactFlow.screenToFlowPosition({
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    });
  }, []);

  const openPickerAt = useCallback(
    (anchor: RegionBehaviorAddAnchor | null) => {
      if (disabled) return;
      pickerAnchorRef.current = anchor;
      setPickerOpen(true);
    },
    [disabled],
  );

  const add = useCallback(
    (descriptor: ModuleDescriptor) => {
      if (disabled) return;
      commitRegionBehaviorPickerSelection({
        type: descriptor.type,
        anchor: pickerAnchorRef.current,
        onAdd,
        onSelect: setSelectedId,
      });
      pickerAnchorRef.current = null;
      setPickerOpen(false);
    },
    [disabled, onAdd],
  );

  const remove = useCallback(
    (behavior: RegionBehaviorItem) => {
      if (disabled) return;
      onRemove(behavior.module.id);
      setRemoving(null);
    },
    [disabled, onRemove],
  );
  const selectNode = useCallback<NodeMouseHandler<BehaviorCanvasNode>>(
    (_event, node) => setSelectedId(node.id),
    [],
  );
  const saveNodePosition = useCallback<OnNodeDrag<BehaviorCanvasNode>>(
    (_event, node) => {
      if (disabled) return;
      onMove(node.id, {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      });
    },
    [disabled, onMove],
  );

  return (
    <div
      className="relative flex min-h-0 flex-1 overflow-hidden"
      data-testid="region-behaviors-surface"
    >
      <main
        ref={canvasRef}
        className="bg-surface relative min-w-0 flex-1 overflow-hidden"
        data-testid="region-behavior-canvas"
        aria-label={t("canvasLabel")}
      >

        <header className="pointer-events-none absolute top-5 left-6 z-10 max-w-md">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold">{t("heading")}</h2>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              {t("subtitle", { region: regionLabel })}
            </p>
          </div>
        </header>

        <ReactFlow<BehaviorCanvasNode>
          nodes={nodes}
          edges={EMPTY_BEHAVIOR_EDGES}
          nodeTypes={BEHAVIOR_NODE_TYPES}
          onNodesChange={onNodesChange}
          onNodeClick={selectNode}
          onPaneClick={() => setSelectedId(null)}
          onNodeDragStop={saveNodePosition}
          onPaneContextMenu={(event) => {
            event.preventDefault();
            if (disabled) return;
            const point = reactFlowRef.current?.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            });
            openPickerAt(point
              ? { source: "context-menu", point }
              : null);
          }}
          nodesDraggable={!disabled}
          nodesConnectable={false}
          edgesReconnectable={false}
          connectOnClick={false}
          deleteKeyCode={null}
          fitView
          fitViewOptions={BEHAVIOR_FIT_VIEW_OPTIONS}
          minZoom={0.45}
          maxZoom={1.35}
          proOptions={BEHAVIOR_PRO_OPTIONS}
          onInit={(instance) => {
            reactFlowRef.current = instance;
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--border)" />
          <BehaviorCanvasToolbar
            canAdd={available.length > 0}
            disabled={disabled}
            onAdd={() => {
              const point = visibleCanvasCenter();
              openPickerAt(point
                ? { source: "canvas-center", point }
                : null);
            }}
          />
        </ReactFlow>

        {behaviors.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center">
            <div>
              <span className="bg-surface-raised mx-auto grid size-12 place-items-center rounded-[20px] shadow-lg">
                <Puzzle className="text-primary size-5" aria-hidden />
              </span>
              <p className="mt-3 font-medium">{t("emptyTitle")}</p>
              <p className="text-muted-foreground mt-1 text-sm">
                {t("emptyHint")}
              </p>
            </div>
          </div>
        ) : null}
      </main>

      <BehaviorInspector
        selected={selected}
        region={regionKey ? {
          key: regionKey,
          label: regionLabel,
          populations: behaviors.filter((item) => item.module.type === MODULE_TYPE.POPULATION).length,
        } : undefined}
        issues={issues}
        onUpdate={onUpdate}
        disabled={disabled}
        roleOptions={roleOptions}
      />

      <AuthoringPickerDialog
        open={pickerOpen && !disabled}
        title={t("picker.title")}
        searchPlaceholder={t("picker.search")}
        emptyLabel={t("picker.empty")}
        items={pickerItems}
        onPick={add}
        onClose={() => setPickerOpen(false)}
      />

      <ConfirmDialog
        open={removing !== null && !disabled}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("remove.title", {
          name: removing
            ? removing.descriptor
              ? behaviorKindText(t, removing.module.type, "label", removing.descriptor.label)
              : removing.module.type
            : t("remove.fallbackName"),
        })}
        description={t("remove.description")}
        confirmLabel={t("remove.confirm")}
        onConfirm={() => {
          if (removing && !disabled) remove(removing);
        }}
      />
    </div>
  );
}

function BehaviorNode({ id, data, selected }: NodeProps<BehaviorCanvasNode>) {
  const t = useTranslations("FlowRegionBehaviors");
  return (
    <article
      className={cn(
        "group bg-surface-raised/96 relative h-28 w-96 rounded-[24px] shadow-lg transition-[background-color,box-shadow]",
        selected
          ? "bg-surface-raised shadow-xl"
          : "hover:bg-surface-raised",
      )}
      data-testid="region-behavior-node"
    >
      {data.removable ? (
        <FlowNodeRemoveButton
          label={t("remove.ariaLabel", { name: data.label })}
          selected={selected}
          disabled={data.interactionDisabled}
          onRemove={() => data.onRemove(id)}
        />
      ) : null}
      <div className="flex items-start gap-3 p-4">
        <span className="bg-primary/14 text-primary grid size-11 shrink-0 place-items-center rounded-[16px]">
          <Puzzle className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate text-base font-semibold">
              {data.label}
            </h3>
            {data.readOnly ? (
              <Badge className="shrink-0">
                {t("card.compatibility")}
              </Badge>
            ) : null}
          </div>
          <div className="text-muted-foreground mt-2 flex min-w-0 items-center gap-3 overflow-hidden">
            {data.facts.map((fact, index) => {
              const FactIcon = BEHAVIOR_FACT_ICONS[fact.icon];
              return (
                <span key={`${fact.icon}:${index}`} className="flex min-w-0 items-center gap-1 text-xs">
                  <FactIcon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{fact.text}</span>
                </span>
              );
            })}
          </div>
        </div>
        <Grip className="text-muted-foreground mt-1 size-4 shrink-0" aria-hidden />
      </div>
    </article>
  );
}

function BehaviorCanvasToolbar({
  canAdd,
  disabled,
  onAdd,
}: {
  canAdd: boolean;
  disabled: boolean;
  onAdd: () => void;
}) {
  const t = useTranslations("FlowRegionBehaviors");
  return (
    <Panel position="top-right" className="!m-4">
      <FlowCanvasAddButton
        label={t("addBehavior")}
        onClick={onAdd}
        disabled={disabled || !canAdd}
      />
    </Panel>
  );
}

export function BehaviorInspector({
  selected,
  region,
  issues,
  onUpdate,
  disabled,
  roleOptions,
}: {
  selected: RegionBehaviorItem | null;
  region?: PopulationRegion;
  issues: RegionBehaviorIssue[];
  onUpdate: (id: string, configuration: Record<string, unknown>) => void;
  disabled: boolean;
  roleOptions: ComboboxItem[];
}) {
  return (
    <InspectorReveal
      open={selected !== null}
      contentKey={selected?.module.id}
      width="390px"
      maxWidth="100vw"
      className="absolute inset-y-0 right-0 z-20 shadow-2xl lg:static"
    >
      {selected ? <BehaviorInspectorBody selected={selected} region={region} issues={issues} onUpdate={onUpdate} disabled={disabled} roleOptions={roleOptions} /> : null}
    </InspectorReveal>
  );
}

function BehaviorInspectorBody({
  selected,
  region,
  issues,
  onUpdate,
  disabled,
  roleOptions,
}: {
  selected: RegionBehaviorItem;
  region?: PopulationRegion;
  issues: RegionBehaviorIssue[];
  onUpdate: (id: string, configuration: Record<string, unknown>) => void;
  disabled: boolean;
  roleOptions: ComboboxItem[];
}) {
  const t = useTranslations("FlowRegionBehaviors");
  const RegionModuleConfig = useRegionModuleConfig();
  const { module, descriptor, readOnly, reason } = selected;
  const advisories = issues.filter((issue) => issue.behaviorId === module.id);
  return (
    <aside
      className="bg-surface h-full w-full overflow-y-auto"
      data-testid="region-behavior-inspector"
    >
      <div className="bg-surface-raised/55 flex items-start gap-3 p-6">
        <div className="flex min-w-0 gap-3">
          <span className="bg-primary/14 text-primary grid size-12 shrink-0 place-items-center rounded-[16px]">
            <Puzzle className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h3 className="text-lg font-semibold">
              {descriptor
                ? behaviorKindText(t, module.type, "label", descriptor.label)
                : module.type}
            </h3>
            <p className="text-muted-foreground mt-1 text-sm">
              {descriptor
                ? behaviorKindText(t, module.type, "hint", descriptor.hint)
                : t("card.keptHint")}
            </p>
          </div>
        </div>
      </div>

      <div className="p-6">
        <div className="space-y-4">
          {readOnly ? (
            <div className="bg-warning/10 text-warning-foreground rounded-[20px] p-3 text-sm">
              <p className="font-medium">{t("inspector.compatibilityOnly")}</p>
              <p className="mt-1">{reason}</p>
            </div>
          ) : null}
          {advisories.map((issue) => (
            <div key={issue.id} className="bg-warning/10 text-warning-foreground rounded-[20px] p-3 text-sm">
              {issue.message}
            </div>
          ))}
          {!readOnly && descriptor ? (
            <fieldset
              data-testid="region-behavior-config"
              disabled={disabled}
            >
              <RegionModuleConfig
                descriptor={descriptor}
                moduleId={module.id}
                region={region}
                config={module.config}
                onChange={(config) => {
                  if (!disabled) onUpdate(module.id, config);
                }}
                roleOptions={roleOptions}
              />
            </fieldset>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

const BEHAVIOR_FACT_ICONS: Record<RegionModuleFactIcon, LucideIcon> = {
  creature: PawPrint,
  people: Users,
  clock: Clock3,
  movement: Route,
  gauge: Gauge,
  effect: FlaskConical,
  flight: Wind,
  role: ShieldCheck,
  item: Package,
  inventory: Backpack,
  checkpoint: MapPin,
  waves: Waves,
  particles: Sparkles,
  sound: Volume2,
  chunks: Boxes,
};
