import type { EntityManager } from "typeorm";
import type { RuntimeResource } from "@apeyron-engineering/shared-types";
import {
  extensionDigest,
  type ExtensionEntry,
  type ExtensionGraphPublicationLock,
  type PublishedExtensionGraph,
} from "@apeyron-engineering/shared-types/extensions";
import type { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import type { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import type { SelectedEntries } from "./extension-graph-capture.ts";

type Fail = (path: string, message: string) => void;
type InstalledEntry = { entry: ExtensionEntry; extension: string };
type LocalEntries = Awaited<ReturnType<ServerExtensionDesiredRepository["activeLocalEntries"]>>;

export function checkLocalPins(
  published: ExtensionGraphPublicationLock,
  localEntries: LocalEntries | undefined,
  fail: Fail,
) {
  const currentLocal = new Map(Array.from(localEntries?.values() ?? [], ({ pin }) => [pin.id, pin] as const));
  for (const pin of published.localExtensions ?? []) {
    const actual = currentLocal.get(pin.id);
    if (actual === undefined)
      fail("extensions", `Local extension ${pin.id} is no longer active. Publish again once it is available.`);
    else if (extensionDigest(actual) !== extensionDigest(pin))
      fail("extensions", `Local extension ${pin.id} changed since publication. Publish again to use the new build.`);
  }
}

export function graphEntryIdsOf(graphs: RuntimeResource[]) {
  return [
    ...new Set(
      graphs.flatMap((graph) =>
        (graph.body as unknown as PublishedExtensionGraph).compiled.nodes.map((node) => node.entryId),
      ),
    ),
  ];
}

/** `null` marks an entry that more than one installed extension defines. */
export async function installedEntries(
  releases: ExtensionReleaseRepository,
  transaction: EntityManager,
  selection: SelectedEntries,
  ids: string[],
  published: ExtensionGraphPublicationLock,
  localEntries: LocalEntries | undefined,
) {
  const pins = new Map(selection.dependencyLock.releases.map((pin) => [pin.releaseId, pin]));
  const entries = new Map<string, InstalledEntry | null>();
  for (const row of await releases.entriesInSelection(transaction, [...pins.keys()], ids)) {
    const pin = pins.get(row.releaseId)!;
    // Two installed releases defining one entry: no single program could bind it.
    for (const entry of row.entries)
      entries.set(entry.id, entries.has(entry.id) ? null : { entry, extension: `${pin.extensionId} ${pin.version}` });
  }
  const publishedLocalIds = new Set(published.localExtensions?.map((pin) => pin.id));
  for (const [id, found] of localEntries ?? []) {
    if (!ids.includes(id) || !publishedLocalIds.has(found.pin.id)) continue;
    // A first-party takeover of an entry would change its implementation without an explicit publish.
    entries.set(id, entries.has(id) ? null : found);
  }
  return entries;
}

export function checkPublishedNodes(
  graphs: RuntimeResource[],
  entries: Map<string, InstalledEntry | null>,
  fail: Fail,
) {
  for (const graph of graphs)
    for (const node of (graph.body as unknown as PublishedExtensionGraph).compiled.nodes) {
      const path = `${graph.key}.nodes.${node.id}`;
      const found = entries.get(node.entryId);
      if (found === undefined) fail(path, `${node.entryId} is not in the server's installed extensions any more.`);
      else if (found === null) fail(path, `${node.entryId} is defined by more than one installed extension.`);
      else if (found.entry.revision !== node.revision)
        fail(
          path,
          `${node.entryId} changed in ${found.extension} (revision ${node.revision} to ${found.entry.revision}).`,
        );
      else if (extensionDigest(found.entry) !== node.entrySha256)
        fail(path, `${node.entryId} changed its definition in ${found.extension}.`);
    }
}
