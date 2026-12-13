import { GraphPublicationRepository } from "../database/repositories/graph-publication.repository.ts";
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import {
  CONTENT_KIND,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import { ExtensionResourceRegistry } from "../../CORE_MODULE/services/extension-resource.registry.ts";
import { ServerCompositionRepository } from "../database/repositories/server-composition.repository.ts";
import { CompositionComponentRepository } from "../database/repositories/composition-component.repository.ts";

/** Authoring owns resource semantics; the extension validator sees only the public kind/key contract. */
@Injectable()
export class ExtensionAuthoringResourcesProvider
  implements OnModuleInit, OnModuleDestroy
{
  private readonly unregister: Array<() => void> = [];
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly graphs: GraphPublicationRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly components: CompositionComponentRepository,
  ) {}

  onModuleInit() {
    const kinds: Record<string, StoryVariableBody["type"] | undefined> = {
      "theatron:variable": undefined,
      "theatron:variable.boolean": "boolean",
      "theatron:variable.integer": "integer",
      "theatron:variable.decimal": "decimal",
      "theatron:variable.enum": "enum",
      "theatron:external.boolean": "boolean",
      "theatron:external.integer": "integer",
      "theatron:external.decimal": "decimal",
    };
    for (const [kind, type] of Object.entries(kinds)) {
      const contentKind = kind.startsWith("theatron:external.") ? CONTENT_KIND.EXTERNAL_VALUE : CONTENT_KIND.VARIABLE;
      this.unregister.push(
        this.registry.register(kind, {
          resolve: async (serverId, keys) => {
            const composition =
              await this.compositions.findByServerId(serverId);
            if (!composition) return new Set();
            const rows = await this.components.findByCompositionKeys(
              composition.id,
              keys,
            );
            return new Set(
              rows
                .filter(
                  (row) =>
                    row.kind === contentKind &&
                    (type === undefined || row.body.type === type),
                )
                .map((row) => row.key),
            );
          },
          freeze: (serverId, keys, manager) =>
            this.graphs.freezeStoryResources(serverId, keys, manager, contentKind, type),
          catalog: async (serverId, query) => {
            const composition =
              await this.compositions.findByServerId(serverId);
            return composition
              ? this.components.findExtensionResourceChoices(
                  composition.id,
                  contentKind,
                  { ...query, type },
                )
              : [];
          },
        }),
      );
    }
  }
  onModuleDestroy() {
    this.unregister
      .splice(0)
      .reverse()
      .forEach((unregister) => unregister());
  }
}
