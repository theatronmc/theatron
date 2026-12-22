import {
  Armchair,
  Blocks,
  Crosshair,
  Database,
  DoorOpen,
  Eye,
  FlaskConical,
  GitBranch,
  HeartCrack,
  LogIn,
  LogOut,
  MapPin,
  MapPinned,
  MessageSquare,
  MessagesSquare,
  MousePointer2,
  MousePointerClick,
  PackageMinus,
  PackagePlus,
  PanelTopOpen,
  PersonStanding,
  Pickaxe,
  Puzzle,
  Radar,
  RotateCcw,
  Route,
  ShieldCheck,
  Star,
  Swords,
  TimerReset,
  Terminal,
  Sparkles,
  Users,
  Volume2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  FLOW_PAGE_NODE_SPECS,
  NPC_PAGE_NODE_SPECS,
  npcTrigger,
  flowPageNodeSpec,
  nodeFamily,
  bookNodeSpec,
  globalGameplayEventDescriptor,
  isQuestObjectiveNode,
  SMART_OBJECTIVE_NODE_TYPES,
  isQuestRewardNode,
  type ExtensionEntryNodeConfig,
  type FlowNodeCategory,
  type FlowNodeReferenceInput,
  type FlowPageNodeSpec,
} from "@apeyron-engineering/shared-types";

import { hasFlowInspector } from "./flow-inspector-presentation";
import type { FlowNodesT } from "./flow-node-text";

const PICKER_GROUP_ORDER = [
  "quest",
  "objectives",
  "rewards",
  "trigger",
  "npc",
  "conditions",
  "actions",
  "data",
] as const;
type PickerGroup = (typeof PICKER_GROUP_ORDER)[number];

export function flowNodePickerGroupOrder(t: FlowNodesT): string[] {
  return PICKER_GROUP_ORDER.map((group) => t(`groups.${group}`));
}

const HIDDEN_FLOW_PICKER_NODE_TYPES = new Set([
  ...SMART_OBJECTIVE_NODE_TYPES,
  "event.quest-completed",
  "condition.objective-completed",
]);

const GLOBAL_FLOW_HIDDEN_ACTIONS = new Set(["action.open-gui", "action.npc-world", "action.player-checkpoint"]);

const NPC_PALETTE_SPECS: FlowPageNodeSpec[] = NPC_PAGE_NODE_SPECS.flatMap((spec) => {
  if (spec.type === "npc") return [{ ...spec, defaultConfig: {} }];
  const trigger = npcTrigger(spec.type);
  return trigger ? [{ ...spec, defaultConfig: { ...trigger.defaultConfig } }] : [];
});

/** Internal, system-generated, legacy, and foundation vocabulary remains readable but is not creatable. */
export function visibleFlowPageNodeSpecs(
  specs: readonly FlowPageNodeSpec[] = FLOW_PAGE_NODE_SPECS,
): FlowPageNodeSpec[] {
  return specs.filter(
    (spec) =>
      !HIDDEN_FLOW_PICKER_NODE_TYPES.has(spec.type) &&
      !GLOBAL_FLOW_HIDDEN_ACTIONS.has(spec.type) &&
      hasFlowInspector(spec.type),
  );
}

export function creatableFlowPageNodeSpecs(): FlowPageNodeSpec[] {
  return [...NPC_PALETTE_SPECS, ...visibleFlowPageNodeSpecs()];
}

export function npcOperationLabel(operation: string, t: FlowNodesT): string {
  return t.has(`npcOperations.${operation}` as never) ? t(`npcOperations.${operation}` as never) : operation;
}

/** Keep legacy/forward-compatible nodes visible and editable instead of dropping their canvas card. */
export function flowNodeSpecForEditor(nodeType: string, label?: string): FlowPageNodeSpec {
  const known = flowPageNodeSpec(nodeType);
  if (known) return known;
  const family = nodeFamily(nodeType);
  if (family)
    return {
      type: nodeType,
      label: bookNodeSpec(nodeType)?.label ?? label ?? nodeType,
      hint: "",
      category: nodeType.startsWith("event.") ? "event" : "data",
      defaultConfig: {},
      ports: [...family.ports],
    };
  const descriptor = globalGameplayEventDescriptor(nodeType);
  const isEvent = Boolean(descriptor) || nodeType.startsWith("event.");
  const category = fallbackCategory(nodeType, isEvent);
  return {
    type: nodeType,
    label: label?.trim() || descriptor?.label || nodeType,
    hint: descriptor?.hint ?? "",
    category,
    defaultConfig: { label: label?.trim() || descriptor?.label || nodeType },
    ports: fallbackPorts(category),
  };
}

function fallbackCategory(nodeType: string, isEvent: boolean): FlowNodeCategory {
  if (isEvent) return "event";
  if (nodeType.startsWith("condition.")) return "condition";
  return nodeType.startsWith("data.") ? "data" : "action";
}

function fallbackPorts(category: FlowNodeCategory): FlowPageNodeSpec["ports"] {
  if (category === "event")
    return [
      {
        id: "out",
        label: "When it happens",
        direction: "output",
        kind: "execution",
        valueType: "flow",
        multiple: true,
      },
    ];
  if (category === "condition")
    return [
      { id: "in", label: "Run", direction: "input", kind: "execution", valueType: "flow", multiple: true },
      {
        id: "condition",
        label: "Condition",
        direction: "output",
        kind: "condition",
        valueType: "boolean",
        multiple: true,
      },
    ];
  if (category === "data")
    return [{ id: "value", label: "Value", direction: "output", kind: "data", valueType: "string", multiple: true }];
  return [
    { id: "in", label: "Run", direction: "input", kind: "execution", valueType: "flow", multiple: true },
    { id: "out", label: "Then", direction: "output", kind: "execution", valueType: "flow", multiple: true },
  ];
}

export function flowNodePickerGroup(nodeType: string, category: FlowNodeCategory, t: FlowNodesT): string {
  return t(`groups.${pickerGroup(nodeType, category)}`);
}

function pickerGroup(nodeType: string, category: FlowNodeCategory): PickerGroup {
  if (
    nodeType === "npc" ||
    npcTrigger(nodeType) ||
    nodeType.startsWith("action.npc-") ||
    nodeType === "action.conversation"
  )
    return "npc";
  if (globalGameplayEventDescriptor(nodeType)) return "trigger";
  if (nodeType === "quest" || nodeType === "event.quest-completed" || nodeType === "condition.objective-completed")
    return "quest";
  if (isQuestObjectiveNode(nodeType)) return "objectives";
  if (isQuestRewardNode(nodeType)) return "rewards";
  if (category === "event") return "trigger";
  if (category === "condition") return "conditions";
  if (category === "action") return "actions";
  return "data";
}

/** managedQuestRef is compiler metadata for generated objective groups, not creator input. */
export function visibleFlowNodeReferenceInputs(nodeType: string): FlowNodeReferenceInput[] {
  return (FLOW_PAGE_NODE_SPECS.find((spec) => spec.type === nodeType)?.referenceInputs ?? []).filter(
    (input) => input.configKey !== "managedQuestRef",
  );
}

export interface FlowCategoryPresentation {
  icon: LucideIcon;
  nodeClass: string;
  iconClass: string;
}

const FLOW_NODE_ICON: Readonly<Record<string, LucideIcon>> = {
  "event.npc-right-click": MousePointerClick,
  "event.npc-left-click": MousePointer2,
  "event.npc-damaged": HeartCrack,
  "event.npc-proximity": Radar,
  "event.npc-interaction": MousePointerClick,
  "event.region-enter": LogIn,
  "event.region-exit": LogOut,
  "event.region-inside": TimerReset,
  "event.point-proximity": Radar,
  "event.spawn-first-entry": DoorOpen,
  "event.spawn-respawn": RotateCcw,
  "event.player-join": LogIn,
  "event.player-respawn": RotateCcw,
  "event.block-break": Pickaxe,
  "event.block-place": Blocks,
  "event.block-interaction": MousePointerClick,
  "event.entity-kill": Swords,
  "event.item-pickup": PackagePlus,
  "event.variable-changed": Zap,
  "event.player-quit": LogOut,
  "event.player-death": RotateCcw,
  "event.player-world-change": Route,
  "event.player-teleport": MapPin,
  "event.player-kill-player": Swords,
  "event.player-gamemode-change": RotateCcw,
  "event.player-held-slot-change": PackagePlus,
  "event.item-consume": PackagePlus,
  "event.item-drop": PackagePlus,
  "event.item-craft": Blocks,
  "event.item-equip": PackagePlus,
  "event.item-unequip": PackagePlus,
  "event.player-hit-entity": Swords,
  "event.player-damaged": Swords,
  "event.projectile-hit-block": Pickaxe,
  "event.projectile-hit-entity": Swords,
  "event.quest-started": Route,
  "event.quest-completed": Star,
  "event.quest-status-changed": Route,
  "event.objective-progressed": Star,
  "event.objective-completed": Star,
  "event.npc-attacked": Swords,
  "event.npc-died": Swords,
  "action.message": MessageSquare,
  "action.player-give-item": PackagePlus,
  "action.player-give-experience": Star,
  "action.player-teleport": MapPin,
  "action.player-effect": FlaskConical,
  "action.player-sound": Volume2,
  "action.command": Terminal,
  "action.player-actionbar": MessageSquare,
  "action.player-title": MessageSquare,
  "action.particle": Sparkles,
  "action.damage": Swords,
  "action.heal": Star,
  "action.knockback": Zap,
  "action.velocity": Zap,
  "action.visual-lightning": Zap,
  "action.projectile": Swords,
  "action.player-take-item": PackagePlus,
  "action.player-checkpoint": MapPin,
  "action.open-gui": PanelTopOpen,
  "action.conversation": MessagesSquare,
  "action.npc-presence": Eye,
  "action.npc-movement": Route,
  "action.npc-animation": PersonStanding,
  "action.npc-gesture": Sparkles,
  "action.npc-combat": Swords,
  "action.npc-world": Blocks,
  npc: PersonStanding,
  crowd: Users,
  placement: MapPin,
  population: MapPinned,
};

export function flowCategoryPresentation(category: FlowNodeCategory): FlowCategoryPresentation {
  if (category === "event") {
    return {
      icon: MousePointerClick,
      nodeClass: "border border-flow-trigger/45 bg-flow-trigger/10",
      iconClass: "bg-flow-trigger text-flow-trigger-foreground",
    };
  }
  if (category === "condition") {
    return {
      icon: GitBranch,
      nodeClass: "bg-surface-raised",
      iconClass: "bg-status-warning/15 text-status-warning",
    };
  }
  if (category === "data") {
    return {
      icon: Database,
      nodeClass: "bg-surface-raised",
      iconClass: "bg-status-online/15 text-status-online",
    };
  }
  return {
    icon: Zap,
    nodeClass: "bg-surface-raised",
    iconClass: "bg-primary/15 text-primary",
  };
}

const THEATRON_EXTENSION_NODE_ICON: Readonly<Record<string, LucideIcon>> = {
  "theatron:blocks.break": Pickaxe,
  "theatron:blocks.click": MousePointerClick,
  "theatron:blocks.place": Blocks,
  "theatron:conversation.open": MessagesSquare,
  "theatron:gameplay.wait": TimerReset,
  "theatron:gesture.play": Sparkles,
  "theatron:item.block-interact": MousePointerClick,
  "theatron:item.break": Pickaxe,
  "theatron:item.consume": PackagePlus,
  "theatron:item.drop": PackageMinus,
  "theatron:item.equip": PackagePlus,
  "theatron:item.furniture-interact": MousePointerClick,
  "theatron:item.furniture-occupancy": Users,
  "theatron:item.furniture-state": Armchair,
  "theatron:item.hit": Swords,
  "theatron:item.interact": MousePointerClick,
  "theatron:item.kill": Swords,
  "theatron:item.pickup": PackagePlus,
  "theatron:item.place": Blocks,
  "theatron:item.projectile-hit": Crosshair,
  "theatron:item.unequip": PackageMinus,
  "theatron:npc.animation": PersonStanding,
  "theatron:npc.combat": Swords,
  "theatron:npc.movement": Route,
  "theatron:npc.presence": Eye,
  "theatron:npc.teleport": MapPin,
  "theatron:npc.teleport-point": MapPin,
  "theatron:player.actionbar": MessageSquare,
  "theatron:player.checkpoint": MapPin,
  "theatron:player.command": Terminal,
  "theatron:player.damage": Swords,
  "theatron:player.formatted-actionbar": MessageSquare,
  "theatron:player.formatted-message": MessageSquare,
  "theatron:player.give-experience": Star,
  "theatron:player.give-item": PackagePlus,
  "theatron:player.has-permission": ShieldCheck,
  "theatron:player.heal": Star,
  "theatron:player.heal-binary64": Star,
  "theatron:player.join": LogIn,
  "theatron:player.message": MessageSquare,
  "theatron:player.potion": FlaskConical,
  "theatron:player.projectile": Swords,
  "theatron:player.sound": Volume2,
  "theatron:player.subtitle": MessageSquare,
  "theatron:player.take-item": PackagePlus,
  "theatron:player.teleport-location": MapPin,
  "theatron:player.teleport-point": MapPin,
  "theatron:player.title": MessageSquare,
  "theatron:player.velocity": Zap,
  "theatron:quest.completed": Star,
  "theatron:quest.objective-completed": Star,
  "theatron:quest.objective-progressed": Star,
  "theatron:quest.started": Route,
  "theatron:quest.status-changed": Route,
  "theatron:regions.enter": LogIn,
  "theatron:regions.exit": LogOut,
  "theatron:world.damage-entity": Swords,
  "theatron:world.knockback-entity": Zap,
  "theatron:world.particle": Sparkles,
  "theatron:world.particles": Sparkles,
  "theatron:world.potion-entity": FlaskConical,
  "theatron:world.visual-lightning": Zap,
};

export function flowNodePresentation(
  nodeType: string,
  category: FlowNodeCategory,
  extension?: Pick<ExtensionEntryNodeConfig, "origin" | "entryId">,
): FlowCategoryPresentation {
  const categoryPresentation = flowCategoryPresentation(category);
  const nodeIcon = FLOW_NODE_ICON[nodeType] ?? (nodeType.startsWith("module:") ? Puzzle : categoryPresentation.icon);
  if (!extension) return { ...categoryPresentation, icon: nodeIcon };
  const extensionIcon = extension.origin === "local" ? Puzzle : THEATRON_EXTENSION_NODE_ICON[extension.entryId];
  return { ...categoryPresentation, icon: extensionIcon ?? categoryPresentation.icon };
}

export function insertUnlinkedFlowNode<TNode, TEdge>(
  nodes: TNode[],
  edges: TEdge[],
  node: TNode,
): { nodes: TNode[]; edges: TEdge[] } {
  return { nodes: [...nodes, node], edges };
}

// Include spacing around the 18rem cards when placing nodes.
const CARD_CLEARANCE = { x: 300, y: 180 };

/** Content moved so its top-left node starts at (x, y), keeping its own layout. */
export function flowContentAt<T extends { x: number; y: number }>(nodes: readonly T[], x: number, y: number): T[] {
  const left = Math.min(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  return nodes.map((node) => ({ ...node, x: node.x - left + x, y: node.y - top + y }));
}

/** Find the first position at or below the requested point where the group fits. */
export function freeFlowContentOrigin(
  nodes: readonly { x: number; y: number }[],
  x: number,
  y: number,
  footprint: readonly { x: number; y: number }[] = [{ x: 0, y: 0 }],
): { x: number; y: number } {
  const covers = (top: number) =>
    footprint.some((part) =>
      nodes.some(
        (node) =>
          Math.abs(node.x - (x + part.x)) < CARD_CLEARANCE.x && Math.abs(node.y - (top + part.y)) < CARD_CLEARANCE.y,
      ),
    );
  let top = y;
  while (covers(top)) top += CARD_CLEARANCE.y + 20;
  return { x, y: top };
}
