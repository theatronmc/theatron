import type { StoryVariableBody } from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import { compileStoryText } from "./story-text-graphs.ts";

export type GraphSource = { node: string; port: string; type?: "string" | "integer" | "decimal" | "boolean" };
export type VariableTypes = ReadonlyMap<string, { type: StoryVariableBody["type"] }>;
/** Semantic input bindings become explicit standard value edges, shared by guided editors. */
export class GameplayGraphInputs {
  constructor(
    private readonly graph: ExtensionGraph,
    private readonly variables: VariableTypes,
    private readonly context: { get(key: string, expectedType?: string): GraphSource | undefined },
    private readonly externals: VariableTypes = new Map(),
  ) {}
  text(id: string, field: string, value: unknown, configuration: Record<string, unknown>, port = "text") {
    if (typeof value !== "string") throw new Error(`${field} requires text`);
    const compiled = compileStoryText(this.graph, value, `${id}${field}`, this.variables, this.context, this.externals);
    if ("literal" in compiled) configuration[field] = compiled.literal;
    else this.connect(compiled.source, id, port);
  }
  value(id: string, field: string, raw: unknown, type: string, configuration: Record<string, unknown>, port = field) {
    if (raw && typeof raw === "object") {
      const ref = raw as Record<string, unknown>;
      if (ref.kind === "literal") raw = ref.value;
      else {
        const source = this.adaptedSource(this.referencedSource(id, field, ref, type), id, field, type, ref);
        this.connect(source, id, port);
        return;
      }
    }
    configuration[field] = type === "decimal" ? String(raw) : raw;
  }
  private referencedSource(id: string, field: string, ref: Record<string, unknown>, type: string): GraphSource {
    if (ref.kind === "story-variable") {
      const key = String(ref.variableKey),
        definition = this.variables.get(key);
      if (!definition) throw new Error(`Missing input variable: ${key}`);
      return this.add(
        `${id}${field}`,
        `theatron:story.${definition.type}`,
        { variable: { kind: `theatron:variable.${definition.type}`, key } },
        definition.type === "enum" ? "string" : definition.type,
      );
    }
    if (ref.kind === "context" || ref.kind === "event") {
      const found = this.context.get(`${ref.kind === "event" ? "event." : ""}${ref.key}`, type);
      if (!found) throw new Error(`Unavailable input: ${ref.key}`);
      return found;
    }
    throw new Error("Unsupported value reference");
  }
  private adaptedSource(
    source: GraphSource,
    id: string,
    field: string,
    type: string,
    ref: Record<string, unknown>,
  ): GraphSource {
    const sourceType = source.type ?? "string";
    if (sourceType === "integer" && type === "decimal")
      return this.convert(source, `${id}${field}decimal`, "theatron:logic.integer-decimal", "decimal");
    if (sourceType === "string" && type === "decimal" && ["x", "y", "z"].includes(String(ref.key)))
      return this.convert(source, `${id}${field}decimal`, "theatron:text.parse-decimal", "decimal");
    if (sourceType !== type) throw new Error(`Incompatible input for ${field}: ${sourceType} cannot feed ${type}`);
    return source;
  }
  private add(
    id: string,
    entryId: string,
    configuration: Record<string, unknown>,
    type: GraphSource["type"],
  ): GraphSource {
    this.graph.nodes.push({ id, entryId, revision: 1, configuration });
    return { node: id, port: "result", type };
  }
  private convert(source: GraphSource, id: string, entry: string, type: GraphSource["type"]): GraphSource {
    const converted = this.add(id, entry, {}, type);
    this.connect(source, id, "value");
    return converted;
  }
  private connect(source: GraphSource, node: string, port: string) {
    this.graph.edges.push({ from: { node: source.node, port: source.port }, to: { node, port } });
  }
}
