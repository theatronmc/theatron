import { present } from "engine/shared/present.ts";
import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

/** The pinned content of a local extension row; every column is set while the extension is active. */
export function localContent(row: ServerLocalExtension) {
  const named = (column: string) => `${column} of local extension ${row.extensionId}`;
  return {
    manifest: present(row.manifest, named("manifest")),
    version: present(row.version, named("version")),
    manifestSha256: present(row.manifestSha256, named("manifest digest")),
    artifactSha256: present(row.artifactSha256, named("artifact digest")),
  };
}
