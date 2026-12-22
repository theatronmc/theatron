import { sameExtensionType, type ExtensionDataType } from "@apeyron-engineering/shared-types/extensions";
import { evaluates, type GraphFailure, type GraphModel } from "./graph-topology.ts";

type Context = Map<string, ExtensionDataType>;
type Frame = { values: Context; ancestors: Set<string> };

function intersectFrames(inherited: Frame[]): Frame {
  const frame: Frame = { values: new Map(inherited[0]?.values), ancestors: new Set(inherited[0]?.ancestors) };
  for (const parent of inherited.slice(1)) {
    for (const [key, type] of frame.values)
      if (!parent.values.has(key) || !sameExtensionType(type, parent.values.get(key)!)) frame.values.delete(key);
    for (const ancestor of frame.ancestors) if (!parent.ancestors.has(ancestor)) frame.ancestors.delete(ancestor);
  }
  return frame;
}

/** Merges are separate invocations, so only guarantees shared by every incoming path survive. */
export function validateGraphContext(model: GraphModel, fail: GraphFailure): void {
  const { nodes, entries, execution, data, order } = model;
  const frames = new Map<string, Frame>(),
    paths = new Map<string, number>(),
    used = new Set<string>();
  let work = 0;
  const budget = () => {
    if (++work > 4096) {
      if (work === 4097) fail("nodes", "Expanded evaluation budget exceeds 4096");
      return false;
    }
    return true;
  };
  function inputs(id: string, frame: Frame, visiting: Set<string>, memo: Set<string>): Context {
    const entry = entries.get(nodes.get(id)!.entryId)!;
    const values = new Map(frame.values);
    const configuration = nodes.get(id)!.configuration as Record<string, unknown>;
    for (const port of entry.ports.filter((port) => port.literalField !== undefined)) {
      values.delete(port.context!); // Bound inputs are explicit sources, never inherited fallbacks.
      const literal = Object.hasOwn(configuration, port.literalField!);
      const connected = data.some((edge) => edge.to.node === id && edge.to.port === port.id);
      if (literal === connected)
        fail(`nodes.${id}.inputs.${port.id}`, "Choose exactly one literal or connected input source");
      if (literal) values.set(port.context!, port.type!);
    }
    for (const edge of data.filter((edge) => edge.to.node === id)) {
      const source = entries.get(nodes.get(edge.from.node)!.entryId)!;
      const output = source.ports.find((port) => port.id === edge.from.port)!;
      const input = entry.ports.find((port) => port.id === edge.to.port)!;
      if (evaluates(source)) {
        used.add(edge.from.node);
        if (!memo.has(edge.from.node) && !visiting.has(edge.from.node) && budget()) {
          visiting.add(edge.from.node);
          inputs(edge.from.node, frame, visiting, memo);
          visiting.delete(edge.from.node);
          memo.add(edge.from.node);
        }
      } else if (!frame.ancestors.has(edge.from.node)) {
        fail(`nodes.${id}`, "Data source must execute earlier on every incoming path");
      }
      values.set(input.context!, output.type!);
    }
    for (const consumed of entry.consumes) {
      const actual = values.get(consumed.key);
      if (!actual || !sameExtensionType(actual, consumed.type))
        fail(`nodes.${id}.context.${consumed.key}`, "Consumed context is not guaranteed with the required type");
    }
    if (values.size > 64) fail(`nodes.${id}`, "Invocation context exceeds 64 keys");
    return values;
  }
  let totalPaths = 0;
  for (const id of order) {
    const entry = entries.get(nodes.get(id)!.entryId)!;
    const parents = execution.filter((edge) => edge.to.node === id).map((edge) => edge.from.node);
    const inherited = parents.map((parent) => frames.get(parent)!);
    const frame = intersectFrames(inherited);
    const count = parents.length
      ? Math.min(
          4097,
          parents.reduce((sum, parent) => sum + paths.get(parent)!, 0),
        )
      : 1;
    paths.set(id, count);
    totalPaths += count;
    if (totalPaths > 4096) {
      fail("edges", "Expanded execution budget exceeds 4096");
      return;
    }
    const memo = new Set<string>();
    frame.values = inputs(id, frame, new Set(), memo);
    totalPaths += count * memo.size;
    if (totalPaths > 4096) {
      fail("edges", "Expanded invocation budget exceeds 4096");
      return;
    }
    for (const produced of entry.produces) frame.values.set(produced.key, produced.type);
    if (frame.values.size > 64) fail(`nodes.${id}`, "Produced context exceeds 64 keys");
    frame.ancestors.add(id);
    frames.set(id, frame);
  }
  for (const node of nodes.values())
    if (evaluates(entries.get(node.entryId)!) && !used.has(node.id))
      fail(`nodes.${node.id}`, "Evaluator is not used by executable flow");
}
