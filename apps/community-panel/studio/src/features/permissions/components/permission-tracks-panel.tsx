"use client";

import type { PermissionRole, PermissionTrack } from "@apeyron-engineering/shared-types";
import { PermissionTrackEditor } from "./permission-track-editor";
import { PermissionTrackList } from "./permission-track-list";

export function PermissionTracksPanel({
  roles,
  tracks,
  selectedTrackId,
  onSelect,
  onChange,
  onCreate,
  onDelete,
}: Readonly<{
  roles: PermissionRole[];
  tracks: PermissionTrack[];
  selectedTrackId: string | null;
  onSelect: (trackId: string) => void;
  onChange: (tracks: PermissionTrack[]) => void;
  onCreate: () => void;
  onDelete?: (track: PermissionTrack) => void;
}>) {
  const selectedTrack = tracks.find((track) => track.id === selectedTrackId) ?? null;
  return (
    <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(20rem,0.62fr)_minmax(0,1fr)]">
      <PermissionTrackList tracks={tracks} selectedTrackId={selectedTrackId} onSelect={onSelect} onCreate={onCreate} />
      <PermissionTrackEditor
        track={selectedTrack}
        roles={roles}
        hasTracks={tracks.length > 0}
        onCreate={onCreate}
        onChange={(nextTrack) => onChange(tracks.map((track) => (track.id === nextTrack.id ? nextTrack : track)))}
        onDelete={(track) => onDelete?.(track)}
      />
    </div>
  );
}
