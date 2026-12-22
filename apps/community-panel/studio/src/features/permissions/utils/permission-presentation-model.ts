import type { PermissionNodePresentation } from "@apeyron-engineering/shared-types";

export interface PermissionPresentationOverlay {
  authoritative: PermissionNodePresentation[];
  transient: PermissionNodePresentation[];
  onSelect: (presentation: PermissionNodePresentation) => void;
}

export function normalizePermissionNode(node: string): string {
  return node.trim().toLowerCase();
}

export function permissionPresentationMap(
  overlay: Pick<PermissionPresentationOverlay, "authoritative" | "transient">,
): Map<string, PermissionNodePresentation> {
  return new Map(
    [...overlay.transient, ...overlay.authoritative].map((presentation) => [
      normalizePermissionNode(presentation.node),
      presentation,
    ]),
  );
}
