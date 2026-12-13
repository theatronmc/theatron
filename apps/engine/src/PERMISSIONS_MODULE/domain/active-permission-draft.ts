import type { PermissionDraft } from "@apeyron-engineering/shared-types";
import type { AcquiredDeployment } from "../../AUTHORING_MODULE/database/entities/acquired-deployment.entity.ts";
import { validatePermissionDraft } from "./permission-draft.validator.ts";

export function permissionDraftFromDeployment(deployment: AcquiredDeployment | null): PermissionDraft | null {
  const resource = deployment?.runtimeSnapshot.manifest.resources.find((item) => item.kind === "server-permissions");
  if (!resource) return null;
  return validatePermissionDraft({
    roles: resource.body.roles,
    tracks: resource.body.tracks,
    defaultRoleId: resource.body.defaultRoleId,
  });
}
