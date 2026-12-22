import type { StoryCondition, StoryOperand, StoryVariableBody } from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";

type Target = { node: string; port: string } | Array<{ node: string; port: string }> | undefined;
type ScalarType = StoryVariableBody["type"];
type Source = { node: string; port: string };

function targetList(target: Target): Array<{ node: string; port: string }> {
  if (!target) return [];
  return Array.isArray(target) ? target : [target];
}

export function compileBranch(graph: ExtensionGraph, id: string, predicate: Source, yes: Target, no: Target): string {
  graph.nodes.push({ id, entryId: "theatron:logic.branch", revision: 1, configuration: {} });
  graph.edges.push({ from: predicate, to: { node: id, port: "value" } });
  for (const [port, targets] of [
    ["yes", yes],
    ["no", no],
  ] as const) {
    for (const target of targetList(targets)) {
      graph.edges.push({ from: { node: id, port }, to: target });
    }
  }
  return id;
}

type Comparison = Extract<StoryCondition, { left: StoryOperand }>;

function literalOf(operand: StoryOperand): Extract<StoryOperand, { kind: "literal" }> | undefined {
  return operand.kind === "literal" ? operand : undefined;
}
type BranchExits = { accepted: Target; rejected: Target };
type TypeTable = ReadonlyMap<string, { type: ScalarType }>;

class StoryBranchCompiler {
  private serial = 0;

  constructor(
    private readonly graph: ExtensionGraph,
    private readonly prefix: string,
    private readonly variables: TypeTable,
    private readonly externals: TypeTable,
  ) {}

  private node(entryId: string, configuration: Record<string, unknown>): string {
    const id = `${this.prefix}${this.serial++}`;
    this.graph.nodes.push({ id, entryId, revision: 1, configuration });
    return id;
  }

  private connect(from: Source, to: Target) {
    for (const target of targetList(to)) this.graph.edges.push({ from, to: target });
  }

  private typeOf(operand: StoryOperand): ScalarType | undefined {
    return operand.kind === "literal" ? undefined : this.definitionType(operand);
  }

  private definitionType(operand: Exclude<StoryOperand, { kind: "literal" }>): ScalarType {
    const key = operand.kind === "variable" ? operand.variableKey : operand.externalKey;
    const definition = (operand.kind === "variable" ? this.variables : this.externals).get(key);
    if (!definition) throw new Error(`Missing Story operand: ${key}`);
    return definition.type;
  }

  private source(operand: StoryOperand): Source {
    if (operand.kind === "literal") {
      if (typeof operand.value !== "boolean") throw new Error("A Boolean condition needs a Boolean literal");
      return { node: this.node("theatron:logic.boolean", { value: operand.value }), port: "result" };
    }
    const type = this.definitionType(operand);
    return {
      node: this.node(
        `theatron:story.${operand.kind === "external" ? "external-" : ""}${type}`,
        operand.kind === "variable"
          ? { variable: { kind: `theatron:variable.${type}`, key: operand.variableKey } }
          : { binding: { kind: `theatron:external.${type}`, key: operand.externalKey } },
      ),
      port: "result",
    };
  }

  private unary(input: Source): Source {
    const id = this.node("theatron:logic.not", {});
    this.connect(input, { node: id, port: "value" });
    return { node: id, port: "result" };
  }

  private binary(operation: "all" | "any", left: Source, right: Source): Source {
    const id = this.node(`theatron:logic.${operation}`, {});
    this.connect(left, { node: id, port: "left" });
    this.connect(right, { node: id, port: "right" });
    return { node: id, port: "result" };
  }

  branch(current: StoryCondition, exits: BranchExits): string {
    if (current.op === "not")
      return this.branch(current.condition, { accepted: exits.rejected, rejected: exits.accepted });
    if (current.op === "and" || current.op === "or") return this.groupBranch(current, exits);
    if (!("left" in current)) throw new Error("Unsupported Story condition");
    const leftType = this.typeOf(current.left),
      rightType = this.typeOf(current.right);
    const type = leftType ?? rightType;
    if (!type || (leftType && rightType && leftType !== rightType))
      throw new Error("Incompatible Story condition operands");
    const predicate = type === "boolean" ? this.booleanPredicate(current) : this.comparisonPredicate(current, type);
    return compileBranch(this.graph, `${this.prefix}${this.serial++}`, predicate, exits.accepted, exits.rejected);
  }

  private groupBranch(current: Extract<StoryCondition, { conditions: StoryCondition[] }>, exits: BranchExits): string {
    if (!current.conditions.length) throw new Error("A Story condition group must not be empty");
    let next = current.op === "and" ? exits.accepted : exits.rejected;
    for (const child of [...current.conditions].reverse())
      next = {
        node:
          current.op === "and"
            ? this.branch(child, { accepted: next, rejected: exits.rejected })
            : this.branch(child, { accepted: exits.accepted, rejected: next }),
        port: "in",
      };
    if (!next || Array.isArray(next)) throw new Error("Missing Story branch entry");
    return next.node;
  }

  private booleanPredicate(current: Comparison): Source {
    if (current.op !== "eq" && current.op !== "neq") throw new Error("Boolean conditions do not support ordering");
    const literal = current.left.kind === "literal" ? current.left : literalOf(current.right);
    if (literal) {
      if (typeof literal.value !== "boolean") throw new Error("A Boolean condition needs a Boolean literal");
      const predicate = this.source(current.left === literal ? current.right : current.left);
      return literal.value === (current.op === "neq") ? this.unary(predicate) : predicate;
    }
    const left = this.source(current.left),
      right = this.source(current.right);
    const predicate = this.binary(
      "any",
      this.binary("all", left, right),
      this.binary("all", this.unary(left), this.unary(right)),
    );
    return current.op === "neq" ? this.unary(predicate) : predicate;
  }

  private comparisonPredicate(current: Comparison, type: ScalarType): Source {
    const wireType = type === "enum" ? "string" : type;
    const configuration: Record<string, unknown> = { operator: current.op };
    const id = this.node(`theatron:logic.compare_${wireType}`, configuration);
    for (const [port, operand] of [
      ["left", current.left],
      ["right", current.right],
    ] as const) {
      if (operand.kind === "literal") configuration[port] = type === "decimal" ? String(operand.value) : operand.value;
      else this.connect(this.source(operand), { node: id, port });
    }
    return { node: id, port: "result" };
  }
}

export function compileStoryBranch(
  graph: ExtensionGraph,
  condition: StoryCondition,
  prefix: string,
  variables: ReadonlyMap<string, { type: ScalarType }>,
  externals: ReadonlyMap<string, { type: ScalarType }>,
  yes: Target,
  no: Target,
): string {
  return new StoryBranchCompiler(graph, prefix, variables, externals).branch(condition, {
    accepted: yes,
    rejected: no,
  });
}
