import { extensionDigest } from "./canonical";
import { validateExtensionGrammar } from "./grammar-validation";
import type {
  CompiledExtensionGraph,
  ExtensionDependencyLock,
  ExtensionValidation,
  PublishedExtensionGraph,
  PublishedExtensionLock,
} from "./types";

type Wire = {
  dependencyLock: ExtensionDependencyLock;
  compiledGraph: CompiledExtensionGraph;
  publicationLock: PublishedExtensionLock;
  publishedGraph: PublishedExtensionGraph;
};
/** Wire integrity only; admitted metadata, topology/context and activation still require host preflight. */
export function validateExtensionPublicationWire<K extends keyof Wire>(
  input: unknown,
  root: K,
): ExtensionValidation<Wire[K]> {
  const diagnostics = validateExtensionGrammar(input, root);
  if (diagnostics.length) return { valid: false, diagnostics };
  const fail = (message: string) => {
    if (diagnostics.length < 64) diagnostics.push({ code: "extension.publication-wire", path: "$", message });
  };
  const unique = (values: string[]) => new Set(values).size === values.length;
  function lock(value: ExtensionDependencyLock) {
    if (
      !unique(value.releases.map((row) => row.releaseId)) ||
      !unique(value.releases.map((row) => row.extensionId)) ||
      !unique(value.modules.map((row) => row.id))
    )
      fail("Duplicate installation identity");
    if (value.roots.some((id) => !value.releases.some((row) => row.releaseId === id))) fail("Root missing from lock");
    if (!value.roots.length && (value.releases.length || value.modules.length))
      fail("Empty selection has dependencies");
  }
  function graph(value: CompiledExtensionGraph) {
    const ids = new Set(value.nodes.map((node) => node.id));
    if (ids.size !== value.nodes.length) fail("Duplicate graph node identity");
    if (value.executionOrder.some((id) => !ids.has(id))) fail("Execution order names missing node");
    if (value.nodes.reduce((sum, node) => sum + node.execution.length + node.inputs.length, 0) > 1024)
      fail("Graph exceeds 1024 edges");
    for (const node of value.nodes) {
      if (!unique(node.inputs.map((input) => input.context))) fail("Duplicate input context binding");
      if ([...node.execution, ...node.inputs].some((edge) => !ids.has(edge.node)))
        fail("Graph edge names missing node");
    }
  }
  if (root === "dependencyLock") lock(input as ExtensionDependencyLock);
  if (root === "compiledGraph") graph(input as CompiledExtensionGraph);
  if (root === "publicationLock") {
    const value = input as PublishedExtensionLock;
    lock(value.dependencyLock);
    const localIds = value.localExtensions?.map((pin) => pin.id) ?? [];
    const releaseIds = new Set(value.dependencyLock.releases.map((release) => release.extensionId));
    if (!unique(localIds) || localIds.some((id) => releaseIds.has(id))) fail("Duplicate local extension identity");
    if (!unique(value.resources.map((row) => JSON.stringify([row.kind, row.key]))))
      fail("Duplicate frozen resource identity");
    const { lockSha256, ...body } = value;
    if (extensionDigest(body) !== lockSha256) fail("Publication lock digest mismatch");
  }
  if (root === "publishedGraph") {
    const value = input as PublishedExtensionGraph;
    graph(value.compiled);
    if (extensionDigest(value.compiled) !== value.graphSha256) fail("Compiled graph digest mismatch");
  }
  return diagnostics.length ? { valid: false, diagnostics } : { valid: true, value: structuredClone(input) as Wire[K] };
}
