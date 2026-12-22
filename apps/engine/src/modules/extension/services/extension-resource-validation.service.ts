import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  type ExtensionEntry,
  type ExtensionDiagnostic,
  type FrozenExtensionResource,
} from "@apeyron-engineering/shared-types/extensions";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { entryResourceReferences } from "engine/modules/extension/domain/entry-resource-references.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

type Input = { entry: ExtensionEntry; configuration: unknown; path?: string }[];

@Injectable()
export class ExtensionResourceValidationService {
  constructor(private readonly resources: ExtensionResourceRegistry) {}
  async validate(serverId: string, values: Input): Promise<ExtensionDiagnostic[]> {
    const { references, kinds, diagnostics } = this.references(values);
    if (diagnostics.length) return diagnostics;
    const available = new Map(
      await Promise.all(
        [...kinds].map(
          async ([kind, keys]) => [kind, await this.resources.available(serverId, kind, [...keys])] as const,
        ),
      ),
    );
    return references
      .filter((ref) => !available.get(ref.kind)?.has(ref.key))
      .slice(0, 64)
      .map((ref) => ({
        code: "extension.resource-unavailable",
        path: ref.path,
        message: "Resource is unavailable in this server",
      }));
  }

  async freeze(serverId: string, values: Input, manager: EntityManager) {
    const { references, kinds, diagnostics } = this.references(values);
    const identities: FrozenExtensionResource[] = [];
    if (diagnostics.length) return { diagnostics, identities };
    // One transaction/connection and deterministic module order; never parallel row locks.
    for (const kind of [...kinds.keys()].sort(compareCodeUnits)) {
      const frozen = await this.resources.freeze(serverId, kind, [...kinds.get(kind)!], manager);
      for (const ref of references.filter((ref) => ref.kind === kind)) {
        if ((!frozen || !frozen.has(ref.key)) && diagnostics.length < 64)
          diagnostics.push({
            code: "extension.resource-unavailable",
            path: ref.path,
            message: "Resource cannot be frozen in this server",
          });
      }
      if (frozen)
        for (const [key, sha256] of [...frozen].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          identities.push({ kind, key, sha256 });
    }
    return { diagnostics, identities };
  }

  private references(values: Input) {
    const references = values.flatMap((value) =>
      entryResourceReferences(value.entry.configuration, value.configuration).map((ref) => ({
        ...ref,
        path: value.path ? `${value.path}.${ref.path}` : ref.path,
      })),
    );
    const kinds = new Map<string, Set<string>>();
    for (const ref of references) {
      if (!kinds.has(ref.kind)) kinds.set(ref.kind, new Set());
      kinds.get(ref.kind)!.add(ref.key);
    }
    const diagnostics: ExtensionDiagnostic[] =
      [...kinds.values()].reduce((count, keys) => count + keys.size, 0) > 128
        ? [
            {
              code: "extension.reference-limit",
              path: "$",
              message: "A validation request can reference at most 128 distinct resources",
            },
          ]
        : [];
    return { references, kinds, diagnostics };
  }
}
