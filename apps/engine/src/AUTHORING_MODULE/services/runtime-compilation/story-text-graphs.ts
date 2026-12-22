import type { StoryVariableBody } from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";

type Source = { node: string; port: string; type?: "string" | "integer" | "decimal" | "boolean" };
export type CompiledStoryText = { literal: string } | { source: Source };

/** Resolve semantic editor placeholders into explicit, typed graph inputs. */
export function compileStoryText(
  graph: ExtensionGraph,
  text: string,
  prefix: string,
  variables: ReadonlyMap<string, { type: StoryVariableBody["type"] }>,
  context: { get(key: string): Source | undefined },
  externals: ReadonlyMap<string, { type: StoryVariableBody["type"] }> = new Map(),
): CompiledStoryText {
  if (text.length > 4096) throw new Error("Story text exceeds its output budget");
  const matches = [...text.matchAll(/\{([^{}]+)}/g)];
  if (!matches.length) return { literal: text };
  let serial = 0,
    offset = 0;
  const node = (entryId: string, configuration: Record<string, unknown>): Source => {
    const id = `${prefix}${serial++}`;
    graph.nodes.push({ id, entryId, revision: 1, configuration });
    return { node: id, port: "result" };
  };
  const segments: Array<string | Source> = [];
  const reads = new Map<string, Source>();
  for (const match of matches) {
    if (match.index! > offset) segments.push(text.slice(offset, match.index));
    const placeholder = match[1]!;
    let source = context.get(placeholder);
    if (source?.type && source.type !== "string") {
      const formatted = node(`theatron:text.${source.type}`, {});
      graph.edges.push({ from: { node: source.node, port: source.port }, to: { node: formatted.node, port: "value" } });
      source = formatted;
    }
    if (source) source = { node: source.node, port: source.port };
    if (placeholder.startsWith("variable:") || placeholder.startsWith("external:")) {
      const external = placeholder.startsWith("external:");
      const key = placeholder.slice(placeholder.indexOf(":") + 1),
        definition = (external ? externals : variables).get(key);
      if (!definition) throw new Error(`Missing Story text ${external ? "External Value" : "variable"}: ${key}`);
      // ADR-0137 §4: a sentence never prints a yes/no value; publication diagnostics say so first.
      if (definition.type === "boolean") throw new Error(`Story text cannot print the boolean ${key}`);
      source = reads.get(placeholder);
      if (!source) {
        source = external
          ? node(`theatron:story.external-${definition.type}`, {
              binding: { kind: `theatron:external.${definition.type}`, key },
            })
          : node(`theatron:story.${definition.type}`, {
              variable: { kind: `theatron:variable.${definition.type}`, key },
            });
        if (definition.type !== "enum") {
          const formatted = node(`theatron:text.${definition.type}`, {});
          graph.edges.push({ from: source, to: { node: formatted.node, port: "value" } });
          source = formatted;
        }
        reads.set(placeholder, source);
      }
    }
    if (!source) throw new Error(`Unavailable Story text placeholder: ${placeholder}`);
    segments.push(source);
    offset = match.index! + match[0].length;
  }
  if (offset < text.length) segments.push(text.slice(offset));
  // A balanced composition keeps long authored messages from creating deep evaluator chains.
  const combine = (parts: Array<string | Source>): string | Source => {
    if (parts.length === 1) return parts[0]!;
    const middle = Math.floor(parts.length / 2),
      first = combine(parts.slice(0, middle)),
      second = combine(parts.slice(middle));
    const configuration: Record<string, unknown> = {};
    const result = node("theatron:text.combine", configuration);
    for (const [port, value] of [
      ["first", first],
      ["second", second],
    ] as const) {
      if (typeof value === "string") configuration[port] = value;
      else graph.edges.push({ from: value, to: { node: result.node, port } });
    }
    return result;
  };
  const result = combine(segments);
  return typeof result === "string" ? { literal: result } : { source: result };
}
