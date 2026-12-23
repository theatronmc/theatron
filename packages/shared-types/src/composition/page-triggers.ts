import {
  EVENT_OUTPUT_PORTS,
  SCOPED_FLOW_START_NODES,
  flowNodeSpecsFor,
  type FlowNodeSpec,
  type FlowPageNode,
  type FlowPortSpec,
  type FlowScope,
  type FlowValueType,
} from "../flow";
import { required } from "../required";

export const NPC_TRIGGER_LIMITS = {
  clickCooldownSeconds: { min: 0, max: 60 },
  proximityRadius: { min: 1, max: 16 },
  proximityCooldownSeconds: { min: 0, max: 3600 },
} as const;

export const REGION_TRIGGER_LIMITS = {
  insideIntervalSeconds: { min: 1, max: 3600 },
} as const;

export interface PageTriggerIssue {
  path: string;
  message: string;
}

export interface PageTriggerField {
  key: string;
  label: string;
  bounds: { readonly min: number; readonly max: number };
}

export interface PageTriggerSubject {
  input: FlowPortSpec;
  families: readonly string[];
  owner: string;
}

export interface PageTrigger {
  spec: FlowNodeSpec;
  defaultConfig: Readonly<Record<string, unknown>>;
  fields: readonly PageTriggerField[];
  configIssues(config: Readonly<Record<string, unknown>>): PageTriggerIssue[];
  subject: PageTriggerSubject;
  programId: string;
  runtimeType: string;
}

const subject = (
  id: string,
  label: string,
  valueType: FlowValueType,
  families: readonly string[],
  owner: string,
): PageTriggerSubject => ({
  input: { id, label, direction: "input", kind: "data", valueType, required: true },
  families,
  owner,
});

export const PAGE_TRIGGER_SUBJECTS = {
  npc: subject("npc", "NPC", "npc", ["npc", "crowd"], "its NPC"),
  region: subject("region", "Region", "region", ["region"], "its Region"),
  point: subject("point", "Point", "point", ["point"], "its Point"),
  spawn: subject("spawn", "Spawn", "point", ["spawn"], "its Spawn"),
} as const satisfies Record<string, PageTriggerSubject>;

interface IntegerSetting extends PageTriggerField {
  message: string;
}

interface FixedSetting {
  key: string;
  value: string;
  message: string;
}

const cooldown = (bounds: PageTriggerField["bounds"], what: string): IntegerSetting => ({
  key: "cooldownSeconds",
  label: "Cooldown (seconds)",
  bounds,
  message: `The ${what} cooldown must be an integer between ${bounds.min} and ${bounds.max} seconds.`,
});

const CLICK_COOLDOWN = cooldown(NPC_TRIGGER_LIMITS.clickCooldownSeconds, "click");
const INSIDE_INTERVAL: IntegerSetting = {
  key: "cooldownSeconds",
  label: "Interval (seconds)",
  bounds: REGION_TRIGGER_LIMITS.insideIntervalSeconds,
  message: `The interval must be an integer between ${REGION_TRIGGER_LIMITS.insideIntervalSeconds.min} and ${REGION_TRIGGER_LIMITS.insideIntervalSeconds.max} seconds.`,
};
const PLAYER_SUBJECT: FixedSetting = { key: "subject", value: "player", message: "The Region fires only for players." };

function invalidSettings(
  config: Readonly<Record<string, unknown>>,
  fields: readonly IntegerSetting[],
): PageTriggerIssue[] {
  return fields.flatMap((field) => {
    const value = config[field.key];
    const valid =
      typeof value === "number" && Number.isInteger(value) && value >= field.bounds.min && value <= field.bounds.max;
    return valid ? [] : [{ path: field.key, message: field.message }];
  });
}

function integerSettingsIssues(
  config: Readonly<Record<string, unknown>>,
  fields: readonly IntegerSetting[],
): PageTriggerIssue[] {
  const unknown = Object.keys(config)
    .filter((key) => !fields.some((field) => field.key === key))
    .map((key) => ({ path: key, message: "The trigger has no such setting." }));
  return [...unknown, ...invalidSettings(config, fields)];
}

function startSettingsIssues(fixed: FixedSetting | null, fields: readonly IntegerSetting[]) {
  return (config: Readonly<Record<string, unknown>>): PageTriggerIssue[] => {
    if (fixed && config[fixed.key] !== fixed.value) return [{ path: fixed.key, message: fixed.message }];
    return invalidSettings(config, fields);
  };
}

const fieldOf = ({ key, label, bounds }: IntegerSetting): PageTriggerField => ({ key, label, bounds });

function npcTriggerEntry(
  type: string,
  label: string,
  hint: string,
  capability: string,
  defaultConfig: Record<string, unknown>,
  fields: readonly IntegerSetting[],
): PageTrigger {
  return {
    spec: { type, label, hint, category: "event", ports: EVENT_OUTPUT_PORTS, requiredCapabilities: [capability] },
    defaultConfig,
    fields: fields.map(fieldOf),
    configIssues: (config) => integerSettingsIssues(config, fields),
    subject: PAGE_TRIGGER_SUBJECTS.npc,
    programId: npcProgramId(type),
    runtimeType: type,
  };
}

function npcProgramId(type: string): string {
  return `start:npc:${type.slice("event.npc-".length)}`;
}

export const NPC_PAGE_TRIGGERS: readonly PageTrigger[] = [
  {
    spec: {
      type: "event.npc-right-click",
      label: "Right click",
      hint: "Fires when a player right-clicks this NPC.",
      category: "event",
      ports: EVENT_OUTPUT_PORTS,
    },
    defaultConfig: { trigger: "right-click", cooldownSeconds: 1 },
    fields: [fieldOf(CLICK_COOLDOWN)],
    configIssues: startSettingsIssues(
      { key: "trigger", value: "right-click", message: "Right click fires only with the right mouse button." },
      [CLICK_COOLDOWN],
    ),
    subject: PAGE_TRIGGER_SUBJECTS.npc,
    programId: npcProgramId("event.npc-right-click"),
    runtimeType: "event.npc-right-click",
  },
  npcTriggerEntry(
    "event.npc-left-click",
    "Left click",
    "Fires when a player hits this NPC with a left click, even if the NPC takes no damage.",
    "flow:npc-left-click",
    { cooldownSeconds: 1 },
    [CLICK_COOLDOWN],
  ),
  npcTriggerEntry(
    "event.npc-damaged",
    "When damaged",
    "Fires when a player hurts this NPC, if the NPC can be hurt.",
    "flow:npc-damaged",
    { cooldownSeconds: 1 },
    [cooldown(NPC_TRIGGER_LIMITS.clickCooldownSeconds, "damage")],
  ),
  npcTriggerEntry(
    "event.npc-proximity",
    "Near the NPC",
    "Fires when a player enters the NPC's radius; rearms when they leave it.",
    "flow:npc-proximity",
    { radius: 4, cooldownSeconds: 30 },
    [
      {
        key: "radius",
        label: "Radius (blocks)",
        bounds: NPC_TRIGGER_LIMITS.proximityRadius,
        message: `The radius must be an integer between ${NPC_TRIGGER_LIMITS.proximityRadius.min} and ${NPC_TRIGGER_LIMITS.proximityRadius.max} blocks.`,
      },
      cooldown(NPC_TRIGGER_LIMITS.proximityCooldownSeconds, "proximity"),
    ],
  ),
];

function startTrigger(
  scope: FlowScope,
  startId: string,
  type: string,
  fixed: FixedSetting | null,
  fields: readonly IntegerSetting[] = [],
): PageTrigger {
  const start = required(
    SCOPED_FLOW_START_NODES[scope].find((node) => node.id === startId),
    `start node ${startId}`,
  );
  const { label, hint } = required(
    flowNodeSpecsFor(scope).find((spec) => spec.type === start.nodeType),
    `node spec ${start.nodeType}`,
  );
  return {
    spec: { type, label, hint, category: "event", ports: EVENT_OUTPUT_PORTS },
    defaultConfig: start.config,
    fields: fields.map(fieldOf),
    configIssues: startSettingsIssues(fixed, fields),
    subject: PAGE_TRIGGER_SUBJECTS[scope],
    programId: start.id,
    runtimeType: start.nodeType,
  };
}

export const REGION_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("region", "start:region:enter", "event.region-player-enter", PLAYER_SUBJECT),
  startTrigger("region", "start:region:exit", "event.region-player-exit", PLAYER_SUBJECT),
  startTrigger("region", "start:region:inside", "event.region-player-inside", PLAYER_SUBJECT, [INSIDE_INTERVAL]),
];

export const POINT_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("point", "start:point:proximity", "event.point-proximity", {
    key: "trigger",
    value: "proximity",
    message: "The point fires only on proximity.",
  }),
];

export const SPAWN_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("spawn", "start:spawn:first-entry", "event.spawn-first-entry", null),
  startTrigger("spawn", "start:spawn:respawn", "event.spawn-respawn", null),
];

const TRIGGERS_BY_TYPE = new Map(
  [...NPC_PAGE_TRIGGERS, ...REGION_PAGE_TRIGGERS, ...POINT_PAGE_TRIGGERS, ...SPAWN_PAGE_TRIGGERS].map(
    (entry): [string, PageTrigger] => [entry.spec.type, entry],
  ),
);

export function pageTrigger(type: string): PageTrigger | undefined {
  return TRIGGERS_BY_TYPE.get(type);
}

const NPC_TRIGGERS_BY_TYPE = new Map(NPC_PAGE_TRIGGERS.map((entry) => [entry.spec.type, entry]));

export function npcTrigger(type: string): PageTrigger | undefined {
  return NPC_TRIGGERS_BY_TYPE.get(type);
}

export function isNpcTrigger(type: string): boolean {
  return NPC_TRIGGERS_BY_TYPE.has(type);
}

export interface PageTriggerRuleIssue {
  rule: "count" | "config" | "unbound";
  path: string;
  message: string;
}

export function pageTriggerIssues(
  page: {
    nodes: readonly FlowPageNode[];
    edges: ReadonlyArray<{ source: string; target: string; targetPort?: string }>;
  },
  table: readonly PageTrigger[],
  entityType: string,
): PageTriggerRuleIssue[] {
  const byType = new Map(table.map((entry) => [entry.spec.type, entry]));
  const entities = new Set(page.nodes.filter((node) => node.nodeType === entityType).map((node) => node.id));
  const seen = new Set<string>();
  return page.nodes.flatMap((node, index) => {
    const entry = byType.get(node.nodeType);
    if (!entry) return [];
    const issues: PageTriggerRuleIssue[] = [];
    if (seen.has(node.nodeType))
      issues.push({
        rule: "count",
        path: `nodes.${index}`,
        message: `The page already has a «${entry.spec.label}» trigger.`,
      });
    seen.add(node.nodeType);
    for (const issue of entry.configIssues(node.config))
      issues.push({ rule: "config", path: `nodes.${index}.config.${issue.path}`, message: issue.message });
    if (
      !page.edges.some(
        (edge) => edge.target === node.id && edge.targetPort === entry.subject.input.id && entities.has(edge.source),
      )
    )
      issues.push({
        rule: "unbound",
        path: `nodes.${index}`,
        message: `The «${entry.spec.label}» trigger must receive ${entry.subject.owner}.`,
      });
    return issues;
  });
}
