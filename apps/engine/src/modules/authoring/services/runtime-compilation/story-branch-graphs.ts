import type { StoryCondition, StoryOperand, StoryVariableBody } from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";

type Target = { node: string; port: string } | Array<{ node: string; port: string }> | undefined;
type ScalarType = StoryVariableBody["type"];
type Source = { node: string; port: string };

export function compileBranch(graph: ExtensionGraph, id: string, predicate: Source, yes: Target, no: Target): string {
  graph.nodes.push({ id, entryId: "theatron:logic.branch", revision: 1, configuration: {} });
  graph.edges.push({ from: predicate, to: { node: id, port: "value" } });
  for (const [port, targets] of [
    ["yes", yes],
    ["no", no],
  ] as const) {
    for (const target of targets ? (Array.isArray(targets) ? targets : [targets]) : []) {
      graph.edges.push({ from: { node: id, port }, to: target });
    }
  }
  return id;
}

/** Keep authored short-circuit behavior: later predicates are read only on the chosen path. */
export function compileStoryBranch(
  graph: ExtensionGraph,
  condition: StoryCondition,
  prefix: string,
  variables: ReadonlyMap<string, { type: ScalarType }>,
  externals: ReadonlyMap<string, { type: ScalarType }>,
  yes: Target,
  no: Target,
): string {
  let serial = 0;
  const node = (entryId: string, configuration: Record<string, unknown>): string => {
    const id = `${prefix}${serial++}`;
    graph.nodes.push({ id, entryId, revision: 1, configuration });
    return id;
  };
  const connect = (from: Source, to: Target) => {
    for (const target of to ? (Array.isArray(to) ? to : [to]) : []) graph.edges.push({ from, to: target });
  };
  const typeOf = (operand: StoryOperand): ScalarType | undefined => {
    if (operand.kind === "literal") return undefined;
    const key = operand.kind === "variable" ? operand.variableKey : operand.externalKey;
    const definition = (operand.kind === "variable" ? variables : externals).get(key);
    if (!definition) throw new Error(`Missing Story operand: ${key}`);
    return definition.type;
  };
  const source = (operand: StoryOperand): Source => {
    if (operand.kind === "literal") {
      if (typeof operand.value !== "boolean") throw new Error("A Boolean condition needs a Boolean literal");
      return { node: node("theatron:logic.boolean", { value: operand.value }), port: "result" };
    }
    const type = typeOf(operand)!;
    return {
      node: node(
        `theatron:story.${operand.kind === "external" ? "external-" : ""}${type}`,
        operand.kind === "variable"
          ? { variable: { kind: `theatron:variable.${type}`, key: operand.variableKey } }
          : { binding: { kind: `theatron:external.${type}`, key: operand.externalKey } },
      ),
      port: "result",
    };
  };
  const unary = (input: Source): Source => {
    const id = node("theatron:logic.not", {});
    connect(input, { node: id, port: "value" });
    return { node: id, port: "result" };
  };
  const binary = (operation: "all" | "any", left: Source, right: Source): Source => {
    const id = node(`theatron:logic.${operation}`, {});
    connect(left, { node: id, port: "left" });
    connect(right, { node: id, port: "right" });
    return { node: id, port: "result" };
  };
  const branch = (current: StoryCondition, accepted: Target, rejected: Target): string => {
    if (current.op === "not") return branch(current.condition, rejected, accepted);
    if (current.op === "and" || current.op === "or") {
      if (!current.conditions.length) throw new Error("A Story condition group must not be empty");
      let next = current.op === "and" ? accepted : rejected;
      for (const child of [...current.conditions].reverse())
        next = {
          node: current.op === "and" ? branch(child, next, rejected) : branch(child, accepted, next),
          port: "in",
        };
      if (!next || Array.isArray(next)) throw new Error("Missing Story branch entry");
      return next.node;
    }
    if (!("left" in current)) throw new Error("Unsupported Story condition");
    const leftType = typeOf(current.left),
      rightType = typeOf(current.right);
    const type = leftType ?? rightType;
    if (!type || (leftType && rightType && leftType !== rightType))
      throw new Error("Incompatible Story condition operands");
    let predicate: Source;
    if (type === "boolean") {
      if (current.op !== "eq" && current.op !== "neq") throw new Error("Boolean conditions do not support ordering");
      const literal =
        current.left.kind === "literal" ? current.left : current.right.kind === "literal" ? current.right : undefined;
      if (literal) {
        if (typeof literal.value !== "boolean") throw new Error("A Boolean condition needs a Boolean literal");
        predicate = source(current.left === literal ? current.right : current.left);
        if (literal.value === (current.op === "neq")) predicate = unary(predicate);
      } else {
        const left = source(current.left),
          right = source(current.right);
        predicate = binary("any", binary("all", left, right), binary("all", unary(left), unary(right)));
        if (current.op === "neq") predicate = unary(predicate);
      }
    } else {
      const wireType = type === "enum" ? "string" : type;
      const configuration: Record<string, unknown> = { operator: current.op };
      const id = node(`theatron:logic.compare_${wireType}`, configuration);
      for (const [port, operand] of [
        ["left", current.left],
        ["right", current.right],
      ] as const) {
        if (operand.kind === "literal")
          configuration[port] = type === "decimal" ? String(operand.value) : operand.value;
        else connect(source(operand), { node: id, port });
      }
      predicate = { node: id, port: "result" };
    }
    return compileBranch(graph, `${prefix}${serial++}`, predicate, accepted, rejected);
  };
  return branch(condition, yes, no);
}
