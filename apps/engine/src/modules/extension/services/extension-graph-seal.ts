import { compareCodeUnits, type RuntimeResource } from "@apeyron-engineering/shared-types";
import {
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
  extensionDigest,
  type ExtensionGraphPublicationLock,
  validateExtensionPublicationWire,
} from "@apeyron-engineering/shared-types/extensions";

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

export function contributionSource(lockSha256: string, resources: RuntimeResource[]) {
  return {
    lockSha256,
    graphs: resources
      .filter((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND)
      .map((resource) => ({ key: resource.key, hash: resource.body.graphSha256 }))
      .sort((a, b) => compareCodeUnits(a.key, b.key)),
  };
}
