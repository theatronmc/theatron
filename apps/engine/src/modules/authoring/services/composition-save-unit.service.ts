import {
  PageNodeCommandRepository,
  type NodeCommandExecutionPolicy,
} from "engine/modules/authoring/database/repositories/page-node-command.repository.ts";
import type { PageNodeCommandRequest, PageNodeCommandBatchRequest } from "@apeyron-engineering/shared-types";
import { Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import type {
  SaveCompositionUnitDto,
  SaveCompositionUnitOptions,
} from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import { CompositionSaveUnitRepository } from "engine/modules/authoring/database/repositories/composition-save-unit.repository.ts";
import { CompositionAuthoringSnapshotService } from "./composition-authoring-snapshot.service.ts";

import { USAGE_POLICY, type UsagePolicy } from "engine/modules/tenancy";
import { newNodeFeatureIssues } from "engine/modules/authoring/domain/node-feature-admission.ts";

/** Application seam for one explicit semantic authoring save. */
@Injectable()
export class CompositionSaveUnitService {
  constructor(
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly nodeCommands: PageNodeCommandRepository,
    private readonly saveUnits: CompositionSaveUnitRepository,
    private readonly snapshots: CompositionAuthoringSnapshotService,
  ) {}

  executeNodeCommands(compositionId: string, request: PageNodeCommandRequest) {
    return this.nodeCommands.execute(compositionId, request, this.commandPolicy());
  }

  executeNodeCommandBatch(compositionId: string, request: PageNodeCommandBatchRequest) {
    return this.nodeCommands.executeBatch(compositionId, request, this.commandPolicy());
  }

  private commandPolicy(): NodeCommandExecutionPolicy {
    return {
      saveOptions: { validateFlowReferences: true },
      assertAllowed: async (previous, next) => {
        const diagnostics = await newNodeFeatureIssues({
          nodes: next,
          stored: previous,
          features: () => this.limits.gatedValues(),
        });
        if (diagnostics.length)
          throw new UnprocessableEntityException({
            code: "node-command.node-locked",
            message: "The document adds nodes that the workspace plan does not include.",
            diagnostics,
          });
      },
    };
  }

  async save(compositionId: string, dto: SaveCompositionUnitDto, options: SaveCompositionUnitOptions = {}) {
    const result = await this.saveUnits.save(compositionId, dto, options);
    const snapshot = await this.snapshots.get(compositionId);
    return { ...result, revision: snapshot.revision };
  }
}
