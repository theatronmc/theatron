import { CONTENT_KIND, type PlacementDetail, type UpdatePlacementInput } from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";

type PlacementReassignment =
  | { owner: "map"; input: CompositionSaveUnitInput }
  | { owner: "placement"; id: string; input: UpdatePlacementInput };

/** Route the full placement body to its owning save operation. */
export function planPlacementReassignment(
  placement: PlacementDetail,
  targetWorldKey: string,
): PlacementReassignment {
  const body: Record<string, unknown> = { ...placement.body, world: targetWorldKey };
  delete body.worldKey;
  const update = {
    body,
    expectedLockVersion: placement.lockVersion,
    schemaVersion: placement.schemaVersion,
  };
  const mapOwned =
    placement.kind === CONTENT_KIND.REGION ||
    (placement.kind === CONTENT_KIND.WORLD_POINT &&
      placement.authoringMetadata.worldMap === true);
  if (!mapOwned) return { owner: "placement", id: placement.id, input: update };
  return {
    owner: "map",
    input: {
      unit: { type: "map" },
      createComponents: [],
      updateComponents: [],
      deleteComponents: [],
      createPlacements: [],
      updatePlacements: [{ id: placement.id, input: update }],
      deletePlacements: [],
    },
  };
}
