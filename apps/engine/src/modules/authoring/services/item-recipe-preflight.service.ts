import { Injectable, NotFoundException } from "@nestjs/common";
import {
  evaluateGuidedItemRecipe,
  type GuidedItemRecipePreflightInput,
  type GuidedItemRecipePreflightResult,
} from "@apeyron-engineering/shared-types";
import { CompositionItemRefRepository } from "engine/modules/authoring/database/repositories/composition-item-ref.repository.ts";

@Injectable()
export class ItemRecipePreflightService {
  constructor(private readonly refs: CompositionItemRefRepository) {}

  async preflight(serverId: string, input: GuidedItemRecipePreflightInput): Promise<GuidedItemRecipePreflightResult> {
    const items = await this.refs.listGuidedRecipeCandidatesForServer(serverId);
    if (input.itemId && !items.some((item) => item.id === input.itemId))
      throw new NotFoundException("Item not found on the server.");
    return evaluateGuidedItemRecipe(items, input);
  }
}
