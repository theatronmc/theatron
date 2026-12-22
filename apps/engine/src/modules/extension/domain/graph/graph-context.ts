import { sameExtensionType, type ExtensionDataType } from "@apeyron-engineering/shared-types/extensions";
import { present } from "engine/shared/present.ts";
import { entryOf, evaluates, nodeOf, portOf, type GraphFailure, type GraphModel } from "./graph-topology.ts";

type Context = Map<string, ExtensionDataType>;
type Frame = { values: Context; ancestors: Set<string> };

function sameExtensionTypeIn(values: Context, key: string, type: ExtensionDataType): boolean {
  const other = values.get(key);
  return other !== undefined && sameExtensionType(type, other);
}

function intersectFrames(inherited: Frame[]): Frame {
  const frame: Frame = { values: new Map(inherited[0]?.values), ancestors: new Set(inherited[0]?.ancestors) };
  for (const parent of inherited.slice(1)) {
    for (const [key, type] of frame.values)
      if (!sameExtensionTypeIn(parent.values, key, type)) frame.values.delete(key);
    for (const ancestor of frame.ancestors) if (!parent.ancestors.has(ancestor)) frame.ancestors.delete(ancestor);
  }
  return frame;
}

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
    const entry = entryOf(entries, nodeOf(nodes, id).entryId);
    const values = new Map(frame.values);
    const configuration = nodeOf(nodes, id).configuration as Record<string, unknown>;
    for (const port of entry.ports) {
      if (port.literalField === undefined) continue;
      const context = present(port.context, `context of port ${port.id}`);
      values.delete(context);
      const literal = Object.hasOwn(configuration, port.literalField);
      const connected = data.some((edge) => edge.to.node === id && edge.to.port === port.id);
      if (literal === connected)
        fail(`nodes.${id}.inputs.${port.id}`, "Choose exactly one literal or connected input source");
      if (literal) values.set(context, present(port.type, `type of port ${port.id}`));
    }
    for (const edge of data.filter((edge) => edge.to.node === id)) {
      const source = entryOf(entries, nodeOf(nodes, edge.from.node).entryId);
      const output = portOf(source, edge.from.port);
      const input = portOf(entry, edge.to.port);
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
      values.set(
        present(input.context, `context of port ${input.id}`),
        present(output.type, `type of port ${output.id}`),
      );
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
    const entry = entryOf(entries, nodeOf(nodes, id).entryId);
    const parents = execution.filter((edge) => edge.to.node === id).map((edge) => edge.from.node);
    const inherited = parents.map((parent) => present(frames.get(parent), `frame of node ${parent}`));
    const frame = intersectFrames(inherited);
    const count = parents.length
      ? Math.min(
          4097,
          parents.reduce((sum, parent) => sum + present(paths.get(parent), `path count of node ${parent}`), 0),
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
    if (evaluates(entryOf(entries, node.entryId)) && !used.has(node.id))
      fail(`nodes.${node.id}`, "Evaluator is not used by executable flow");
}
