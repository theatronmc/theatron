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

/** The bounds of the NPC triggers' settings (Sprint 154e): the page rules and the editor's fields. */
export const NPC_TRIGGER_LIMITS = {
  clickCooldownSeconds: { min: 0, max: 60 },
  proximityRadius: { min: 1, max: 16 },
  proximityCooldownSeconds: { min: 0, max: 3600 },
} as const;

/** The bounds of a Region's "while inside" interval (Sprint 155): the ones its editor has always offered. */
export const REGION_TRIGGER_LIMITS = {
  insideIntervalSeconds: { min: 1, max: 3600 },
} as const;

export interface PageTriggerIssue {
  path: string;
  message: string;
}

/** A trigger's integer setting: the page rule's bounds and the editor's field. */
export interface PageTriggerField {
  key: string;
  label: string;
  bounds: { readonly min: number; readonly max: number };
}

/**
 * What feeds a trigger (Sprint 155): its character's value on `input`, handed along by a node of one
 * of `families`; `owner` names that character in the page's messages.
 */
export interface PageTriggerSubject {
  input: FlowPortSpec;
  families: readonly string[];
  owner: string;
}

/**
 * A trigger a page may hold (Sprint 154e, Regions, Points and Spawns 155): its node spec — the runtime
 * capability a published program needs among its `requiredCapabilities` — its default settings, its
 * settings with their rule, the fields the editor shows, and the character that feeds it. The page
 * rules, the page editors, MCP's catalog and publication read the one table.
 */
export interface PageTrigger {
  spec: FlowNodeSpec;
  defaultConfig: Readonly<Record<string, unknown>>;
  fields: readonly PageTriggerField[];
  configIssues(config: Readonly<Record<string, unknown>>): PageTriggerIssue[];
  subject: PageTriggerSubject;
  /** The id capture gives its node, which keys its programs (Sprint 154e-3c): `start:npc:right-click`, `start:region:enter`, …. */
  programId: string;
  /** The node type its program's start has at runtime: its own, or a placement flow's start's (`event.region-enter`, …). */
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

/**
 * The characters that feed triggers, by the page kind they make: an NPC or a population's crowd, a
 * Region, a Point, a Spawn. Each character's output port is its triggers' input.
 */
export const PAGE_TRIGGER_SUBJECTS = {
  npc: subject("npc", "NPC", "npc", ["npc", "crowd"], "its NPC"),
  region: subject("region", "Region", "region", ["region"], "its Region"),
  point: subject("point", "Point", "point", ["point"], "its Point"),
  spawn: subject("spawn", "Spawn", "point", ["spawn"], "its Spawn"),
} as const satisfies Record<string, PageTriggerSubject>;

interface IntegerSetting extends PageTriggerField {
  message: string;
}

/** A setting a trigger holds at one value, which is not a field. */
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

/** Each integer field within its bounds. */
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

/** Settings of integer fields only, each within its bounds; an unknown field is refused. */
function integerSettingsIssues(
  config: Readonly<Record<string, unknown>>,
  fields: readonly IntegerSetting[],
): PageTriggerIssue[] {
  const unknown = Object.keys(config)
    .filter((key) => !fields.some((field) => field.key === key))
    .map((key) => ({ path: key, message: "The trigger has no such setting." }));
  return [...unknown, ...invalidSettings(config, fields)];
}

/**
 * The settings of a trigger that was a start node before it was a page trigger — the right-click, and
 * the Regions', Points' and Spawns' starts: its fixed setting first, then its integer fields. Like
 * those start nodes, it has never refused an unknown setting.
 */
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

/**
 * An NPC page's triggers (ADR-0117 §3, amended 2026-09-13): what a player sets off with a click, a
 * blow or a step, at most one of each per page. The player who does it is the program's player.
 */
export const NPC_PAGE_TRIGGERS: readonly PageTrigger[] = [
  {
    // Every NPC's first trigger, which the base NPC runtime runs: it needs no capability of its own.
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

/**
 * A placement flow's start as a page trigger (Sprint 155): today's start node gives its program id,
 * its runtime type and its default settings, today's start spec its label and hint. Starts need no
 * runtime capability of their own.
 */
function startTrigger(
  scope: FlowScope,
  startId: string,
  type: string,
  fixed: FixedSetting | null,
  fields: readonly IntegerSetting[] = [],
): PageTrigger {
  const start = SCOPED_FLOW_START_NODES[scope].find((node) => node.id === startId)!;
  const { label, hint } = flowNodeSpecsFor(scope).find((spec) => spec.type === start.nodeType)!;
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

/**
 * A Region page's triggers (Sprint 155, decision 2): a player entering, leaving, or staying inside at
 * each interval. Their types are the page's own — the global `event.region-enter`/`-exit` keep theirs
 * — and map to today's starts.
 */
export const REGION_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("region", "start:region:enter", "event.region-player-enter", PLAYER_SUBJECT),
  startTrigger("region", "start:region:exit", "event.region-player-exit", PLAYER_SUBJECT),
  startTrigger("region", "start:region:inside", "event.region-player-inside", PLAYER_SUBJECT, [INSIDE_INTERVAL]),
];

/** A Point page's trigger (Sprint 155): a player coming within the point's radius. It keeps today's type. */
export const POINT_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("point", "start:point:proximity", "event.point-proximity", {
    key: "trigger",
    value: "proximity",
    message: "The point fires only on proximity.",
  }),
];

/** A Spawn page's triggers (Sprint 155): a player's first entry, and each respawn. They keep today's types. */
export const SPAWN_PAGE_TRIGGERS: readonly PageTrigger[] = [
  startTrigger("spawn", "start:spawn:first-entry", "event.spawn-first-entry", null),
  startTrigger("spawn", "start:spawn:respawn", "event.spawn-respawn", null),
];

const NPC_TRIGGERS_BY_TYPE = new Map(NPC_PAGE_TRIGGERS.map((entry) => [entry.spec.type, entry]));

/** The NPC trigger of this node type, if it is one. */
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

/**
 * A page's triggers held to one rule (Sprint 154e, Regions, Points and Spawns 155): at most one trigger
 * of each type, its settings valid, and fed a node of `entityType` on its subject's input.
 */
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
