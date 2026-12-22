import type { StoryVariableBody } from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";

type Source = { node: string; port: string; type?: "string" | "integer" | "decimal" | "boolean" };
export type CompiledStoryText = { literal: string } | { source: Source };

type TypeTable = ReadonlyMap<string, { type: StoryVariableBody["type"] }>;

class StoryTextGraph {
  private serial = 0;
  private readonly reads = new Map<string, Source>();

  constructor(
    private readonly graph: ExtensionGraph,
    private readonly prefix: string,
    private readonly variables: TypeTable,
    private readonly context: { get(key: string): Source | undefined },
    private readonly externals: TypeTable,
  ) {}

  private node(entryId: string, configuration: Record<string, unknown>): Source {
    const id = `${this.prefix}${this.serial++}`;
    this.graph.nodes.push({ id, entryId, revision: 1, configuration });
    return { node: id, port: "result" };
  }

  placeholder(placeholder: string): Source {
    let source = this.context.get(placeholder);
    if (source?.type && source.type !== "string") {
      const formatted = this.node(`theatron:text.${source.type}`, {});
      this.graph.edges.push({
        from: { node: source.node, port: source.port },
        to: { node: formatted.node, port: "value" },
      });
      source = formatted;
    }
    if (source) source = { node: source.node, port: source.port };
    if (placeholder.startsWith("variable:") || placeholder.startsWith("external:"))
      source = this.storyValue(placeholder);
    if (!source) throw new Error(`Unavailable Story text placeholder: ${placeholder}`);
    return source;
  }

  private storyValue(placeholder: string): Source {
    const external = placeholder.startsWith("external:");
    const key = placeholder.slice(placeholder.indexOf(":") + 1),
      definition = (external ? this.externals : this.variables).get(key);
    if (!definition) throw new Error(`Missing Story text ${external ? "External Value" : "variable"}: ${key}`);
    // ADR-0137 §4: a sentence never prints a yes/no value; publication diagnostics say so first.
    if (definition.type === "boolean") throw new Error(`Story text cannot print the boolean ${key}`);
    let source = this.reads.get(placeholder);
    if (!source) {
      source = external
        ? this.node(`theatron:story.external-${definition.type}`, {
            binding: { kind: `theatron:external.${definition.type}`, key },
          })
        : this.node(`theatron:story.${definition.type}`, {
            variable: { kind: `theatron:variable.${definition.type}`, key },
          });
      if (definition.type !== "enum") {
        const formatted = this.node(`theatron:text.${definition.type}`, {});
        this.graph.edges.push({ from: source, to: { node: formatted.node, port: "value" } });
        source = formatted;
      }
      this.reads.set(placeholder, source);
    }
    return source;
  }

  // A balanced composition keeps long authored messages from creating deep evaluator chains.
  combine(parts: Array<string | Source>): CompiledStoryText {
    if (parts.length === 1) {
      const [only] = parts;
      if (typeof only === "string") return { literal: only };
      if (only) return { source: only };
    }
    const middle = Math.floor(parts.length / 2),
      first = this.combine(parts.slice(0, middle)),
      second = this.combine(parts.slice(middle));
    const configuration: Record<string, unknown> = {};
    const result = this.node("theatron:text.combine", configuration);
    for (const [port, value] of [
      ["first", first],
      ["second", second],
    ] as const) {
      if ("literal" in value) configuration[port] = value.literal;
      else this.graph.edges.push({ from: value.source, to: { node: result.node, port } });
    }
    return { source: result };
  }
}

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
  const compiler = new StoryTextGraph(graph, prefix, variables, context, externals);
  const segments: Array<string | Source> = [];
  let offset = 0;
  for (const match of matches) {
    if (match.index > offset) segments.push(text.slice(offset, match.index));
    segments.push(compiler.placeholder(match[1] ?? ""));
    offset = match.index + match[0].length;
  }
  if (offset < text.length) segments.push(text.slice(offset));
  return compiler.combine(segments);
}
