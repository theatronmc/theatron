import type { LivePlayerPermissionView } from "@apeyron-engineering/shared-types";

export function playerRoleOptions(value: Pick<LivePlayerPermissionView, "availableRoles" | "tracks">) {
  const availableRoles = new Map(value.availableRoles.map((role) => [role.id, role]));
  const trackedRoleIds = new Set<string>();
  const options: Array<{ value: string; label: string; group?: string }> = [];

  for (const track of value.tracks) {
    for (const trackRole of track.roles) {
      const role = availableRoles.get(trackRole.id);
      if (!role) continue;
      trackedRoleIds.add(role.id);
      options.push({ value: role.id, label: role.displayName, group: track.displayName });
    }
  }

  for (const role of value.availableRoles) {
    if (!trackedRoleIds.has(role.id)) options.push({ value: role.id, label: role.displayName });
  }

  return options;
}

export function playerRoleTrackControls(
  value: Pick<LivePlayerPermissionView, "tracks">,
  roleId: string,
): { trackId: string; canDemote: boolean; canPromote: boolean } | null {
  const matchingTracks = value.tracks.filter((track) => track.currentRoleId === roleId);
  const [track] = matchingTracks;
  if (matchingTracks.length !== 1 || !track) return null;

  const currentIndex = track.roles.findIndex((role) => role.id === roleId);
  if (currentIndex < 0) return null;

  return {
    trackId: track.id,
    canDemote: currentIndex > 0,
    canPromote: currentIndex < track.roles.length - 1,
  };
}
