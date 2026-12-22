import type { ExtensionGraph } from "../extensions/types";
import type { ItemInteractionBinding } from "../item-interactions";

type Node = ExtensionGraph["nodes"][number];
type Edge = ExtensionGraph["edges"][number];

export const ITEM_REF_KIND = "theatron:item";
export const COMMAND_ENTRY = "theatron:player.command";
export const PLAYER_NAME_ENTRY = "theatron:player.name";
export const PLAYER_UUID_ENTRY = "theatron:player.uuid";
export const TEXT_COMBINE_ENTRY = "theatron:text.combine";
export const DROP_ROOT = "theatron:item.drop";
export const PICKUP_ROOT = "theatron:item.pickup";
export const FURNITURE_INTERACT_ROOT = "theatron:item.furniture-interact";

export class ItemGraphBuilder {
  private readonly nodes: Node[] = [];
  private readonly edges: Edge[] = [];
  private last: string | null = null;
  private counter = 0;

  constructor(
    private readonly itemKey: string,
    private readonly bindingId: string,
  ) {}

  private get item() {
    return { kind: ITEM_REF_KIND, key: this.itemKey };
  }

  root(entryId: string, configuration: Record<string, unknown> = {}, admit = true): this {
    this.nodes.push({ id: "observed", entryId, revision: 1, configuration: { item: this.item, ...configuration } });
    if (admit) {
      this.nodes.push({
        id: "admission",
        entryId: "theatron:item.use",
        revision: 1,
        configuration: { item: this.item, bindingId: this.bindingId },
      });
      this.edges.push(
        this.edge("observed", "out", "admission", "in"),
        this.edge("observed", "details", "admission", "details"),
      );
      this.last = "admission";
    } else {
      this.last = "observed";
    }
    return this;
  }

  action(
    entryId: string,
    configuration: Record<string, unknown>,
    inputs: Array<{ port: string; from: string; fromPort?: string }> = [],
  ): string {
    const id = this.nextId("action");
    this.nodes.push({ id, entryId, revision: 1, configuration });
    if (this.last) this.edges.push(this.edge(this.last, "out", id, "in"));
    for (const input of inputs) this.edges.push(this.edge(input.from, input.fromPort ?? "result", id, input.port));
    this.last = id;
    return id;
  }

  value(
    entryId: string,
    configuration: Record<string, unknown> = {},
    inputs: Array<{ port: string; from: string; fromPort?: string }> = [],
  ): string {
    const id = this.nextId("value");
    this.nodes.push({ id, entryId, revision: 1, configuration });
    for (const input of inputs) this.edges.push(this.edge(input.from, input.fromPort ?? "result", id, input.port));
    return id;
  }

  command(line: string, sender: "player" | "console"): string {
    const segments = splitCommandPlaceholders(line);
    if (segments.every((segment) => segment.kind === "literal")) {
      return this.action(COMMAND_ENTRY, { command: line, sender, failure: "stop" });
    }
    let text: string | null = null;
    let pendingLiteral: string | null = null;
    const emit = (literal: string | null, valueNode: string | null) => {
      const configuration: Record<string, unknown> = {};
      const inputs: Array<{ port: string; from: string }> = [];
      if (text === null) {
        configuration.first = literal ?? "";
        if (valueNode) inputs.push({ port: "second", from: valueNode });
        else configuration.second = "";
      } else {
        inputs.push({ port: "first", from: text });
        if (valueNode) inputs.push({ port: "second", from: valueNode });
        else configuration.second = literal ?? "";
      }
      const combined = this.value(TEXT_COMBINE_ENTRY, configuration, inputs);
      text = combined;
      return combined;
    };
    for (const segment of segments) {
      if (segment.kind === "literal") {
        if (text === null && pendingLiteral === null) {
          pendingLiteral = segment.text;
          continue;
        }
        emit(segment.text, null);
        continue;
      }
      const valueNode = this.value(segment.kind === "name" ? PLAYER_NAME_ENTRY : PLAYER_UUID_ENTRY);
      if (text === null) {
        emit(pendingLiteral, valueNode);
        pendingLiteral = null;
      } else emit(null, valueNode);
    }
    const finalText = text === null ? emit(pendingLiteral, null) : text;
    return this.action(COMMAND_ENTRY, { sender, failure: "stop" }, [{ port: "text", from: finalText }]);
  }

  build(options: { cooldownTicks?: number; consumeOne?: boolean; permission?: string } = {}): ItemInteractionBinding {
    return {
      id: this.bindingId,
      cooldownTicks: options.cooldownTicks ?? 0,
      consumeOne: options.consumeOne ?? false,
      ...(options.permission ? { permission: options.permission } : {}),
      program: { protocol: 1, scope: "player", nodes: this.nodes, edges: this.edges },
    };
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}${this.counter}`;
  }

  private edge(from: string, port: string, to: string, input: string): Edge {
    return { from: { node: from, port }, to: { node: to, port: input } };
  }
}

export type CommandSegment = { kind: "literal"; text: string } | { kind: "name" } | { kind: "uuid" };

const NAME_PLACEHOLDERS = new Set([
  "<player>",
  "%player%",
  "%player_name%",
  "<player_name>",
  "{player}",
  "{player_name}",
]);
const UUID_PLACEHOLDERS = new Set(["<player_uuid>", "<uuid>", "%player_uuid%", "%uuid%", "{player_uuid}", "{uuid}"]);
const PLACEHOLDER = /<[a-z0-9_]+>|%[a-z0-9_]+%|\{[a-z0-9_]+\}/gi;

function placeholderKind(token: string): "name" | "uuid" | null {
  if (NAME_PLACEHOLDERS.has(token)) return "name";
  return UUID_PLACEHOLDERS.has(token) ? "uuid" : null;
}

export function splitCommandPlaceholders(line: string): CommandSegment[] {
  const segments: CommandSegment[] = [];
  let cursor = 0;
  for (const match of line.matchAll(PLACEHOLDER)) {
    const token = match[0].toLowerCase();
    const kind = placeholderKind(token);
    if (!kind) continue;
    if (match.index > cursor) segments.push({ kind: "literal", text: line.slice(cursor, match.index) });
    segments.push({ kind });
    cursor = match.index + match[0].length;
  }
  if (cursor < line.length || !segments.length) segments.push({ kind: "literal", text: line.slice(cursor) });
  return segments;
}

export function unknownCommandPlaceholders(line: string): string[] {
  return [...line.matchAll(PLACEHOLDER)]
    .map((match) => match[0])
    .filter((token) => !NAME_PLACEHOLDERS.has(token.toLowerCase()) && !UUID_PLACEHOLDERS.has(token.toLowerCase()));
}
