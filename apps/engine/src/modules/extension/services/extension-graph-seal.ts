import type { RuntimeResource } from "@apeyron-engineering/shared-types";
import {
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
  extensionDigest,
  type ExtensionGraphPublicationLock,
  validateExtensionPublicationWire,
} from "@apeyron-engineering/shared-types/extensions";

/**
 * The lock resource and its graphs, each pinned to `lock` by its digest, with the wire check every published lock and
 * graph passes: shared by a publication's capture and a live publication's re-bind, so both seal alike.
 */
export function pinToLock(
  lock: ExtensionGraphPublicationLock,
  lockResource: Omit<RuntimeResource, "body">,
  graphs: RuntimeResource[],
) {
  const lockSha256 = extensionDigest(lock);
  const resources: RuntimeResource[] = [
    { ...lockResource, body: { ...lock, lockSha256 } },
    ...graphs.map((graph) => ({ ...graph, body: { ...graph.body, lockSha256 } })),
  ];
  const diagnostics = resources.flatMap((resource) => {
    const wire = validateExtensionPublicationWire(
      resource.body,
      resource.kind === EXTENSION_LOCK_RESOURCE_KIND ? "publicationLock" : "publishedGraph",
    );
    return wire.valid
      ? []
      : wire.diagnostics.map((error) => ({ path: `${resource.key}.${error.path}`, message: error.message }));
  });
  return { lockSha256, resources, diagnostics };
}

/** What the contribution adds to a publication's source hash: its lock and each graph's hash, by key. */
export function contributionSource(lockSha256: string, resources: RuntimeResource[]) {
  return {
    lockSha256,
    graphs: resources
      .filter((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND)
      .map((resource) => ({ key: resource.key, hash: resource.body.graphSha256 }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  };
}
