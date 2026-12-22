import {
  extensionDigest,
  validateExtensionPublicationWire,
  validateExtensionEntryConfiguration,
  type ExtensionEntry,
  type ExtensionGraph,
  type ExtensionDiagnostic,
} from "@apeyron-engineering/shared-types/extensions";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";
import { present } from "engine/shared/present.ts";
import { entryOf, graphTopology, portOf } from "./graph-topology.ts";
import { validateGraphContext } from "./graph-context.ts";

function inputContext(entry: ExtensionEntry, portId: string): string {
  return present(portOf(entry, portId).context, `context of port ${portId} of entry ${entry.id}`);
}

export function compileExtensionGraph(graph: ExtensionGraph, entries: Map<string, ExtensionEntry>) {
  const diagnostics: ExtensionDiagnostic[] = [];
  const fail = (path: string, message: string) => {
    if (diagnostics.length < 64) diagnostics.push({ code: "extension.graph", path, message });
  };
  for (const node of graph.nodes) {
    const entry = entries.get(node.entryId);
    if (!entry) {
      fail(`nodes.${node.id}`, "Entry is not selected");
      continue;
    }
    if (entry.revision !== node.revision) fail(`nodes.${node.id}`, "Entry revision changed");
    const supportedEffect =
      ["none", "ephemeral"].includes(entry.lifecycle.effect) ||
      (entry.lifecycle.effect === "at-most-once" &&
        ["action", "behavior"].includes(entry.family) &&
        entry.lifecycle.thread === "server");
    if (
      entry.scopes.some((scope) => scope !== "player" && scope !== "server") ||
      entry.lifecycle.thread === "async" ||
      !supportedEffect
    )
      fail(`nodes.${node.id}`, "Entry requires an unimplemented runtime execution profile");
    for (const diagnostic of validateExtensionEntryConfiguration(entry, node.configuration))
      if (diagnostics.length < 64)
        diagnostics.push({ ...diagnostic, path: `nodes.${node.id}.configuration.${diagnostic.path}` });
  }
  if (diagnostics.length) return { valid: false as const, diagnostics };
  const model = graphTopology(graph, entries, diagnostics, fail);
  if (model) validateGraphContext(model, fail);
  if (diagnostics.length || !model) return { valid: false as const, diagnostics };
  const compiled = {
    protocol: 1 as const,
    scope: graph.scope,
    executionOrder: model.order,
    nodes: [...graph.nodes]
      .sort((a, b) => compareCodeUnits(a.id, b.id))
      .map((node) => {
        const entry = entryOf(entries, node.entryId);
        return {
          ...node,
          entrySha256: extensionDigest(entry),
          execution: model.execution
            .filter((edge) => edge.from.node === node.id)
            .map((edge) => ({ output: edge.from.port, node: edge.to.node, input: edge.to.port }))
            .sort((a, b) => compareCodeUnits(JSON.stringify(a), JSON.stringify(b))),
          inputs: model.data
            .filter((edge) => edge.to.node === node.id)
            .map((edge) => ({
              context: inputContext(entry, edge.to.port),
              node: edge.from.node,
              output: edge.from.port,
            }))
            .sort((a, b) => compareCodeUnits(a.context, b.context)),
        };
      }),
  };
  try {
    const wire = validateExtensionPublicationWire(compiled, "compiledGraph");
    if (!wire.valid) {
      diagnostics.push(...wire.diagnostics);
      return { valid: false as const, diagnostics };
    }
    return { valid: true as const, diagnostics, compiled: wire.value, graphSha256: extensionDigest(wire.value) };
  } catch {
    fail("nodes", "Compiled graph exceeds canonical transport bounds");
    return { valid: false as const, diagnostics };
  }
}
