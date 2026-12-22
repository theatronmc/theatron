import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import {
  EXTENSION_LIMITS,
  validateExtensionGrammar,
  type ExtensionGraph,
  type ExtensionGraphPreflight,
} from "@apeyron-engineering/shared-types/extensions";
import { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import { entryOf } from "engine/modules/extension/domain/graph/graph-topology.ts";
import { compileExtensionGraph } from "engine/modules/extension/domain/graph/compile-extension-graph.ts";
import { availabilityDiagnostic } from "engine/modules/extension/domain/extension-availability.ts";
import { ExtensionResourceValidationService } from "./extension-resource-validation.service.ts";
import type { ValidateExtensionGraphDto } from "engine/modules/extension/dtos/validate-extension-graph.dto.ts";

@Injectable()
export class ExtensionGraphValidationService {
  constructor(
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly resources: ExtensionResourceValidationService,
  ) {}
  async validate(serverId: string, input: ValidateExtensionGraphDto): Promise<ExtensionGraphPreflight> {
    const grammar = validateExtensionGrammar(input.graph, "graph");
    if (grammar.length)
      throw new BadRequestException({ message: "Invalid extension graph grammar", diagnostics: grammar });
    const graph = input.graph as ExtensionGraph;
    const ids = [...new Set(graph.nodes.map((node) => node.entryId))];
    const selected = await this.desired.selectedEntries(serverId, input.expectedLockDigest, ids);
    const entries = new Map(selected.entries.map((row) => [row.entry.id, row.entry]));
    const identity = {
      generation: selected.generation,
      lockDigest: selected.lockDigest,
      target: selected.target,
      dependencyLock: selected.dependencyLock,
    };
    if (selected.unavailable.length) {
      const problems = new Map(selected.unavailable.map((row) => [row.entryId, row.problem]));
      return {
        kind: "graph-preflight" as const,
        valid: false,
        identity,
        diagnostics: graph.nodes
          .flatMap((node) => {
            const problem = problems.get(node.entryId);
            return problem ? [availabilityDiagnostic(problem, node.entryId, `nodes.${node.id}.entryId`)] : [];
          })
          .slice(0, EXTENSION_LIMITS.diagnostics),
      };
    }
    const result = compileExtensionGraph(graph, entries);
    const diagnostics = [...result.diagnostics];
    if (result.valid)
      diagnostics.push(
        ...(await this.resources.validate(
          serverId,
          graph.nodes.map((node) => ({
            entry: entryOf(entries, node.entryId),
            configuration: node.configuration,
            path: `nodes.${node.id}.configuration`,
          })),
        )),
      );
    const current = await this.desired.selectedEntries(serverId, input.expectedLockDigest, ids);
    if (current.generation !== selected.generation)
      throw new ConflictException("Extension selection changed during validation");
    if (!result.valid || diagnostics.length)
      return { kind: "graph-preflight" as const, valid: false, diagnostics, identity };
    return { kind: "graph-preflight" as const, ...result, identity };
  }
}
