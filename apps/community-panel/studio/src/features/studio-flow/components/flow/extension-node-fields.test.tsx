import { beforeEach, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import {
  applyPageNodeCommands,
  pageNodeCommandsBetween,
  validateCompositionPage,
  type FlowPageBody,
  type FlowPageExtensionCatalogItem,
} from "@apeyron-engineering/shared-types";
import { testMessages } from "@/lib/test-messages";
import { ApiError } from "@/lib/api-transport";
import { present } from "@/lib/test-support";

type Change = (value: unknown) => void;
const changes = new Map<string, Change>();
const sourceSelects = new Map<string, { value: string; options: string[]; change: Change }>();
let namesError: Error | null = null;

const settingPath = (id = "") => id.slice(id.indexOf("settings")).replace(/-label$/, "");

void mock.module("@/components/ui/input", () => ({
  Input: ({ id, value, onChange }: { id?: string; value: string; onChange: Change }) => {
    changes.set(settingPath(id), (next) => onChange({ target: { value: next } }));
    return <input id={id} value={value} readOnly />;
  },
}));
void mock.module("@/components/ui/segmented-control", () => ({
  SegmentedControl: (props: { "aria-labelledby": string; value: string; onValueChange: Change }) => {
    const path = settingPath(props["aria-labelledby"]);
    changes.set(path, props.onValueChange);
    return <i data-choice={path}>{props.value}</i>;
  },
}));
void mock.module("@/features/studio-flow/components/flow/flow-select", () => ({
  FlowSelect: (props: { ariaLabel: string; value: string; options: { value: string }[]; onValueChange: Change }) => {
    sourceSelects.set(props.ariaLabel, {
      value: props.value,
      options: props.options.map((option) => option.value),
      change: props.onValueChange,
    });
    return null;
  },
}));
void mock.module("@/features/studio-flow/api/resource-catalog", () => ({
  useResourceCatalog: () => ({ isPending: true }),
  useResourceNameBatches: (_serverId: string, batches: { keys: string[] }[]) =>
    batches.map(({ keys }) =>
      namesError
        ? { isError: true, error: namesError }
        : { isError: false, isPending: false, data: { items: keys.map((key) => ({ key, label: `Name of ${key}` })) } },
    ),
}));

const { ExtensionNodeFields, entryUpdateLosses } = await import("./extension-node-fields");
const { updateEntryNode } = await import("./flow-extension-editing");

const NODE = "greeter";
const item: FlowPageExtensionCatalogItem = {
  extensionId: "demo:welcome",
  extensionTitle: "Welcome",
  extensionVersion: "1.0.0",
  origin: "local",
  releaseId: null,
  entryId: "demo:greet",
  label: "Greet",
  description: "Greets a player",
  revision: 1,
  entrySha256: "a".repeat(64),
  role: "action",
  scopes: ["player"],
  requiresPlayerEvent: true,
  ports: [
    { id: "in", direction: "input", channel: "execution", label: "Run" },
    { id: "out", direction: "output", channel: "execution", label: "Then" },
    {
      id: "text",
      direction: "input",
      channel: "value",
      type: { kind: "string" },
      context: "demo:message",
      literalField: "message",
      label: "Message",
    },
    { id: "extra", direction: "input", channel: "value", type: { kind: "string" }, context: "demo:x", label: "Extra" },
  ],
  configuration: {
    root: "settings",
    nodes: [
      {
        id: "settings",
        kind: "object",
        fields: [
          { key: "message", schema: "text", required: false },
          { key: "enabled", schema: "flag", required: false },
          { key: "ratio", schema: "ratio", required: false },
          { key: "weight", schema: "ratio", required: false },
          { key: "limit", schema: "count", required: false },
          { key: "amount", schema: "ratio", required: false },
          { key: "style", schema: "style", required: false },
          { key: "tags", schema: "tags", required: false },
          { key: "delivery", schema: "delivery", required: false },
          { key: "state", schema: "state", required: false },
          { key: "secret", schema: "text", required: false },
        ],
      },
      { id: "text", kind: "string", maxLength: 100 },
      { id: "flag", kind: "boolean" },
      { id: "count", kind: "integer", minimum: 1, maximum: 9 },
      { id: "ratio", kind: "decimal" },
      { id: "style", kind: "enum", values: ["plain", "shout"] },
      { id: "tags", kind: "list", items: "text", maxItems: 3 },
      { id: "details", kind: "object", fields: [{ key: "note", schema: "text", required: false }] },
      { id: "delivery", kind: "choice", variants: [{ key: "mail", schema: "details" }] },
      { id: "state", kind: "reference", target: "theatron:variable" },
    ],
  },
  presentation: {
    label: "Greet",
    description: "Greets a player",
    controls: [
      { schema: "settings", field: "message", label: "Greeting" },
      { schema: "settings", field: "enabled", label: "Enabled" },
      { schema: "settings", field: "ratio", label: "Ratio" },
      { schema: "settings", field: "weight", label: "Weight", visibleWhen: { field: "enabled", equals: true } },
      { schema: "settings", field: "limit", label: "Limit" },
      { schema: "settings", field: "amount", label: "Amount" },
      { schema: "settings", field: "style", label: "Style" },
      { schema: "settings", field: "tags", label: "Tags" },
      { schema: "settings", field: "delivery", label: "Delivery" },
      { schema: "settings", field: "state", label: "State" },
      { schema: "details", field: "note", label: "Note" },
    ],
  } as FlowPageExtensionCatalogItem["presentation"],
};

function pageWith(configuration: Record<string, unknown>, extra: Partial<FlowPageBody> = {}, inputs?: object) {
  return {
    schemaVersion: 1,
    pageId: "page",
    viewport: { x: 0, y: 0, zoom: 1 },
    edges: [],
    ...extra,
    nodes: [
      ...(extra.nodes ?? []),
      {
        id: NODE,
        nodeType: "extension.entry",
        x: 0,
        y: 0,
        config: {
          label: "Greet",
          extensionId: item.extensionId,
          entryId: item.entryId,
          revision: item.revision,
          entrySha256: item.entrySha256,
          origin: item.origin,
          scopes: item.scopes,
          configuration,
          ports: item.ports,
          ...(inputs ? { inputs } : {}),
        },
      },
    ],
  } as FlowPageBody;
}

const nodeOf = (page: FlowPageBody) => present(page.nodes.find((node) => node.id === NODE));
const settingsOf = (page: FlowPageBody) => nodeOf(page).config.configuration as Record<string, unknown>;

function saveAndReopen(before: FlowPageBody, after: FlowPageBody): FlowPageBody {
  expect(validateCompositionPage(after)).toEqual([]);
  const commands = JSON.parse(JSON.stringify(pageNodeCommandsBetween(before, after)));
  return JSON.parse(JSON.stringify(applyPageNodeCommands(before, commands)));
}

function open(initial: FlowPageBody, offered: FlowPageExtensionCatalogItem | null = item, failed = false) {
  let edited = initial;
  changes.clear();
  sourceSelects.clear();
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <ExtensionNodeFields
        serverId="server"
        page={initial}
        node={nodeOf(initial)}
        item={offered ?? undefined}
        pending={false}
        failed={failed}
        retry={() => undefined}
        disabled={false}
        onChange={(next) => {
          edited = next;
          return true;
        }}
      />
    </NextIntlClientProvider>,
  );
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const saved = new Map(
    [...document.querySelectorAll('[data-slot="saved-setting"]')].map((node) => {
      const [path, reason] = node.querySelectorAll("p");
      return [path?.textContent ?? "", { reason: reason?.textContent, value: node.querySelector("pre")?.textContent }];
    }),
  );
  return {
    document,
    saved,
    text: document.body.textContent ?? "",
    choice: (path: string) => document.querySelector(`[data-choice="${path}"]`)?.textContent,
    edit(path: string, value: unknown) {
      present(changes.get(path), `field ${path}`)(value);
      return saveAndReopen(initial, edited);
    },
    choose(label: string, value: string) {
      present(sourceSelects.get(label), `source ${label}`).change(value);
      return saveAndReopen(initial, edited);
    },
  };
}

beforeEach(() => {
  namesError = null;
});

const KEPT = "This field or saved value is unsupported here. Its data is kept.";
const UNSUPPORTED = {
  legacy: { z: [1, null, { à: "é " }], a: -7, "": false },
  limit: true,
  amount: 2,
  style: "retired",
  tags: { not: "a list" },
  delivery: { tag: "fax", value: { number: 1 } },
  state: { kind: "demo:other", key: "story:y", extra: [] },
  secret: "no control shows this",
};

test("editing one field saves every value Studio cannot edit back byte for byte", () => {
  const { legacy, ...rest } = UNSUPPORTED;
  const configuration = { legacy, message: "Hello", ...rest, enabled: false, weight: "0.100" };
  const page = pageWith(configuration);
  const before = JSON.stringify(nodeOf(page).config);
  const fields = open(page);

  for (const [key, value] of Object.entries(UNSUPPORTED))
    expect([key, fields.saved.get(`settings.${key}`)]).toEqual([
      key,
      { reason: KEPT, value: JSON.stringify(value, null, 2) },
    ]);
  expect(fields.saved.size).toBe(Object.keys(UNSUPPORTED).length);
  for (const key of Object.keys(UNSUPPORTED)) expect(changes.has(`settings.${key}`)).toBe(false);

  const reopened = fields.edit("settings.message", "Goodbye");
  expect(JSON.stringify(nodeOf(reopened).config)).toBe(before.replace('"Hello"', '"Goodbye"'));

  const again = open(reopened).edit("settings.enabled", "true");
  expect(JSON.stringify(nodeOf(again).config)).toBe(
    before.replace('"Hello"', '"Goodbye"').replace('"enabled":false', '"enabled":true'),
  );
});

test("an unknown value inside a group is read-only at its own path and survives an edit beside it", () => {
  const page = pageWith({ delivery: { tag: "mail", value: { future: { b: 2, a: 1 }, note: "Old" } } });
  const fields = open(page);
  expect(fields.saved.get("settings.delivery.value.future")?.reason).toBe(KEPT);
  const reopened = fields.edit("settings.delivery.value.note", "New");
  expect(JSON.stringify(settingsOf(reopened))).toBe(
    '{"delivery":{"tag":"mail","value":{"future":{"b":2,"a":1},"note":"New"}}}',
  );
});

test("an unreadable list item stays read-only while its neighbours are edited", () => {
  const fields = open(pageWith({ tags: ["one", { broken: true }, "three"] }));
  expect([...fields.saved.keys()]).toEqual(["settings.tags[1]"]);
  expect(settingsOf(fields.edit("settings.tags[2]", "3")).tags).toEqual(["one", { broken: true }, "3"]);
});

test("a schema kind Studio does not know is read-only", () => {
  const future = structuredClone(item);
  future.configuration.nodes = future.configuration.nodes.map((node) =>
    node.id === "style" ? ({ id: "style", kind: "gradient" } as unknown as typeof node) : node,
  );
  const fields = open(pageWith({ style: ["#fff"], message: "Hi" }), future);
  expect(fields.saved.get("settings.style")?.reason).toBe(KEPT);
  expect(settingsOf(fields.edit("settings.message", "Yo"))).toEqual({ style: ["#fff"], message: "Yo" });
});

test("a resource type the server does not offer is read-only, a failed lookup is not", () => {
  const page = pageWith({ state: { kind: "theatron:variable", key: "story:met" } });
  namesError = new ApiError(404, "Resource catalog unavailable");
  expect(open(page).saved.get("settings.state")?.reason).toBe(
    "This resource type is unavailable. The saved value is kept.",
  );
  namesError = new ApiError(503, "Unavailable");
  expect(open(page).saved.size).toBe(0);
  namesError = null;
  expect(open(page).text).toContain("Name of story:met");
});

test("unset and false stay different after save and reopen", () => {
  const unset = open(pageWith({ message: "Hi" }));
  expect(unset.choice("settings.enabled")).toBe("unset");
  const off = unset.edit("settings.enabled", "false");
  expect(settingsOf(off)).toEqual({ message: "Hi", enabled: false });
  const reopened = open(off);
  expect(reopened.choice("settings.enabled")).toBe("false");
  const cleared = reopened.edit("settings.enabled", "unset");
  expect(settingsOf(cleared)).toEqual({ message: "Hi" });
  expect(open(cleared).choice("settings.enabled")).toBe("unset");
});

test("decimals keep their exact text and integers show their bounds", () => {
  const saved = open(pageWith({})).edit("settings.ratio", "123456789012345678.100000000");
  expect(settingsOf(saved).ratio).toBe("123456789012345678.100000000");
  expect(open(saved).document.querySelector('[id$="settings.ratio"]')?.getAttribute("value")).toBe(
    "123456789012345678.100000000",
  );
  const limit = open(pageWith({}));
  expect(limit.text).toContain("Minimum 1 · Maximum 9");
  expect(settingsOf(limit.edit("settings.limit", "7")).limit).toBe(7);
});

test("a conditional value survives while its field is hidden", () => {
  const shown = open(pageWith({ enabled: true, weight: "0.100" }));
  expect(changes.has("settings.weight")).toBe(true);
  const off = shown.edit("settings.enabled", "false");
  const hidden = open(off);
  expect(changes.has("settings.weight")).toBe(false);
  expect(hidden.saved.size).toBe(0);
  const on = hidden.edit("settings.enabled", "true");
  open(on);
  expect(changes.has("settings.weight")).toBe(true);
  expect(settingsOf(on).weight).toBe("0.100");
});

const BLOCK_EVENT = { id: "event", nodeType: "event.block-break", x: 0, y: 0, config: { label: "Block" } };
const run = { id: "run", source: "event", sourcePort: "out", target: NODE, targetPort: "in" };

test("an input takes a typed value or an event value, never both, chosen at its field", () => {
  const page = pageWith({ message: "Hi", ratio: "1.0" }, { nodes: [BLOCK_EVENT], edges: [run] });
  const typed = open(page);
  const source = present(sourceSelects.get("Source for Message"));
  expect([source.value, source.options[0]]).toEqual(["fixed", "fixed"]);
  const event = present(source.options.find((option) => option.startsWith("event:")));
  const fromEvent = typed.choose("Source for Message", event);
  expect(nodeOf(fromEvent).config.inputs).toEqual({ text: { kind: "event", key: event.slice(6) } });
  expect(settingsOf(fromEvent)).toEqual({ ratio: "1.0" });

  const reopened = open(fromEvent);
  expect(changes.has("settings.message")).toBe(false);
  const fixed = reopened.choose("Source for Message", "fixed");
  expect(nodeOf(fixed).config).not.toHaveProperty("inputs");
  open(fixed);
  expect(changes.has("settings.message")).toBe(true);
});

test("a context source keeps its kind", () => {
  const inputs = { extra: { kind: "context", key: "world" } };
  const fields = open(pageWith({ message: "Hi" }, {}, inputs));
  const source = present(sourceSelects.get("Source for Extra"));
  expect(source.value).toBe("context:world");
  expect(source.options).toEqual(["fixed", "context:world"]);
  expect(nodeOf(fields.edit("settings.message", "Yo")).config.inputs).toEqual(inputs);
});

const VALUE_NODE = {
  id: "feeder",
  nodeType: "extension.entry",
  x: 0,
  y: 0,
  config: {
    label: "Name of the day",
    extensionId: item.extensionId,
    entryId: "demo:name",
    revision: 1,
    entrySha256: "b".repeat(64),
    origin: "local",
    scopes: ["server"],
    configuration: {},
    ports: [{ id: "result", direction: "output", channel: "value", type: { kind: "string" }, label: "Result" }],
  },
};
const wire = { id: "wire", source: "feeder", sourcePort: "result", target: NODE, targetPort: "text" };

test("a wired input shows its source in place of the typed field", () => {
  const fields = open(pageWith({ ratio: "1.0" }, { nodes: [VALUE_NODE], edges: [wire] }));
  expect(fields.text).toContain("Connected to Name of the day");
  expect(changes.has("settings.message")).toBe(false);
  expect(changes.has("settings.ratio")).toBe(true);
});

test("settings stay readable when their definition is gone, failed or changed", () => {
  const page = pageWith({ message: "Hi" }, {}, { extra: { kind: "context", key: "world" } });
  const newer = { ...item, revision: 2 };
  for (const [fields, reason] of [
    [open(page, null), "This entry is no longer offered by the server."],
    [open(page, item, true), "Could not load extension entries."],
    [open(page, newer), "A new definition is available for this entry."],
  ] as const) {
    expect(fields.saved.get("settings")).toEqual({ reason, value: JSON.stringify({ message: "Hi" }, null, 2) });
    expect(fields.saved.get("inputs")?.reason).toBe(reason);
    expect(changes.size).toBe(0);
  }
});

test("a node whose saved contract is not valid is shown whole and read-only", () => {
  const page = pageWith({ message: "Hi", ratio: 1.5 });
  const fields = open(page);
  expect(fields.saved.get("config")).toEqual({
    reason: "This node has invalid extension pins.",
    value: JSON.stringify(nodeOf(page).config, null, 2),
  });
  expect(changes.size).toBe(0);
});

test("an update names every setting and input source it would remove", () => {
  const page = pageWith(
    { style: "shout", ratio: "1.50", message: "Hi", legacy: 1, limit: null },
    {
      nodes: [VALUE_NODE],
      edges: [{ ...wire, targetPort: "extra" }],
    },
  );
  const newer = structuredClone(item);
  newer.revision = 2;
  newer.ports = newer.ports.filter((port) => port.id !== "extra");
  newer.configuration.nodes = newer.configuration.nodes.map((node) =>
    node.kind === "enum" ? { ...node, values: ["plain"] } : node,
  );
  const update = present(updateEntryNode(page, NODE, newer));
  const Losses = () => entryUpdateLosses(update, useTranslations("FlowExtensionNodes")).join("|");
  const losses = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <Losses />
    </NextIntlClientProvider>,
  );
  expect(losses.split("|")).toEqual([
    "1 wire will be disconnected: Extra.",
    "Saved settings or input sources will be removed: Style, legacy.",
  ]);
  expect(settingsOf(update.body)).toEqual({ ratio: "1.50", message: "Hi" });
  expect(settingsOf(page).style).toBe("shout");
});

test("an update names a typed value replaced by a wire", () => {
  const older = structuredClone(item);
  const page = pageWith({ message: "Hi" }, { nodes: [VALUE_NODE], edges: [wire] });
  const ports = older.ports.map(({ literalField: _, ...port }) => port);
  nodeOf(page).config.ports = ports;
  const update = present(updateEntryNode(page, NODE, { ...item, revision: 2 }));
  expect(update.removed).toEqual(["Greeting"]);
  expect(settingsOf(update.body)).toEqual({});
});
