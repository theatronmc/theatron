import {
  extensionDigest,
  validateExtensionPublicationWire,
  validateExtensionEntryConfiguration,
  type ExtensionEntry,
  type ExtensionGraph,
  type ExtensionDiagnostic,
} from "@apeyron-engineering/shared-types/extensions";
import { graphTopology } from "./graph-topology.ts";
import { validateGraphContext } from "./graph-context.ts";

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Platform-owned compilation only. Entries must come from the selected admitted closure. */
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
      .sort((a, b) => compare(a.id, b.id))
      .map((node) => ({
        ...node,
        entrySha256: extensionDigest(entries.get(node.entryId)),
        execution: model.execution
          .filter((edge) => edge.from.node === node.id)
          .map((edge) => ({ output: edge.from.port, node: edge.to.node, input: edge.to.port }))
          .sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b))),
        inputs: model.data
          .filter((edge) => edge.to.node === node.id)
          .map((edge) => ({
            context: entries.get(node.entryId)!.ports.find((port) => port.id === edge.to.port)!.context!,
            node: edge.from.node,
            output: edge.from.port,
          }))
          .sort((a, b) => compare(a.context, b.context)),
      })),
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
