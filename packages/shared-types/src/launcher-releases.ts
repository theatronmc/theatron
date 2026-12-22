/**
 * Launcher Releases (Sprint 180, ADR-0136): the versions of the desktop launcher the platform owner
 * publishes and workspace users download. A release is a Draft until published, then never changes;
 * each platform's Installer can be withdrawn on its own. Terms: `specs/launcher/CONTEXT.md`.
 */

export const LAUNCHER_PLATFORMS = ["macos", "windows"] as const;
export type LauncherPlatform = (typeof LAUNCHER_PLATFORMS)[number];

export const LAUNCHER_RELEASE_STATUSES = ["draft", "published"] as const;
export type LauncherReleaseStatus = (typeof LAUNCHER_RELEASE_STATUSES)[number];

/** A draft's version is fixed, its notes and Installers can change; a published release never changes. */
export function isLauncherReleaseDraft(release: { status: LauncherReleaseStatus }): boolean {
  return release.status === "draft";
}

/** A release's Installer for one platform — engine rows and API summaries alike carry `platform`. */
export function launcherInstallerFor<T extends { platform: LauncherPlatform }>(
  installers: readonly T[],
  platform: LauncherPlatform,
): T | undefined {
  return installers.find((installer) => installer.platform === platform);
}

/** The file extension an Installer must carry, per platform. */
export const LAUNCHER_INSTALLER_EXTENSIONS: Record<LauncherPlatform, string> = { macos: ".dmg", windows: ".exe" };

/** Today's Installers are about 220 MiB (DMG) and 110 MiB (NSIS); nothing larger than this is taken. */
export const MAX_LAUNCHER_INSTALLER_BYTES = 512 * 1024 * 1024;

export const MAX_LAUNCHER_RELEASE_NOTES_LENGTH = 10_000;

/** The Microsoft Store packages `X.Y.Z.0` with 16-bit parts, so no component may exceed this. */
const MAX_VERSION_COMPONENT = 65_535;

/** Plain `MAJOR.MINOR.PATCH`: no leading zeros, no pre-release, no build metadata, no `v`. */
export function isLauncherVersion(version: string): boolean {
  const match = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.exec(version);
  return !!match && match.slice(1).every((part) => Number(part) <= MAX_VERSION_COMPONENT);
}

/**
 * Why an Installer's original file name is refused, or `null` when it is accepted. The name must end
 * in the platform's extension and contain the release version as a whole number: `…-0.2.0-….dmg`
 * names `0.2.0`, while `10.2.0` and `0.2.01` do not. It guards against publishing last week's build
 * under this week's version; the admin page checks before uploading and the engine checks again.
 */
export function launcherInstallerFilenameError(
  platform: LauncherPlatform,
  version: string,
  filename: string,
): "extension" | "version" | null {
  if (!filename.toLowerCase().endsWith(LAUNCHER_INSTALLER_EXTENSIONS[platform])) return "extension";
  const escaped = version.replace(/\./g, "\\.");
  return new RegExp(`(?<![0-9.])${escaped}(?![0-9]|\\.[0-9])`).test(filename) ? null : "version";
}

export interface AdminLauncherInstaller {
  platform: LauncherPlatform;
  originalFilename: string;
  /** The name a download is saved under: `Theatron-Launcher-<version>-macos-universal.dmg`, … */
  downloadFilename: string;
  url: string;
  sizeBytes: number;
  sha256: string;
  withdrawnAt: string | null;
  uploadedAt: string;
}

export interface AdminLauncherRelease {
  id: string;
  version: string;
  notes: string;
  status: LauncherReleaseStatus;
  publishedAt: string | null;
  createdAt: string;
  installers: AdminLauncherInstaller[];
}

export interface CreateLauncherReleaseInput {
  version: string;
  notes?: string;
}

/** Publishing a draft; `notes`, when sent, replaces the draft's notes in the same step. */
export interface PublishLauncherReleaseInput {
  notes?: string;
}

export interface RequestLauncherInstallerUploadInput {
  filename: string;
  sizeBytes: number;
}

/**
 * Where the browser PUTs an Installer: a presigned URL and the headers it must send with it, then
 * `key` goes back to the engine to attach the stored object to the draft.
 */
export interface LauncherInstallerUploadTicket {
  key: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
}

export interface AttachLauncherInstallerInput {
  key: string;
  filename: string;
}

export interface LauncherInstallerDownload {
  platform: LauncherPlatform;
  filename: string;
  url: string;
  sizeBytes: number;
  sha256: string;
}

export interface LauncherReleaseDownload {
  version: string;
  notes: string;
  publishedAt: string;
  installers: LauncherInstallerDownload[];
}

export interface LatestLauncherInstaller extends LauncherInstallerDownload {
  version: string;
  notes: string;
  publishedAt: string;
}

/** `GET /api/tenants/launcher-releases/latest`: the download page's hero. */
export interface LatestLauncherRelease {
  /** The highest-version published release still offering an Installer, or `null` when there is none. */
  newest: LauncherReleaseDownload | null;
  /** Per platform, the Installer of the highest-version published release still offering it. */
  latest: Record<LauncherPlatform, LatestLauncherInstaller | null>;
}

/**
 * `GET /api/tenants/launcher-releases`: the version table, filtered and paged by the engine. It lists
 * published releases with at least one offered Installer, newest version first, and answers a
 * `PagedResult<LauncherReleaseDownload>`.
 */
export interface LauncherReleaseQuery {
  /** Part of a version, `0.2` or `v0.2`. */
  search?: string;
  /** Only releases offering this platform. */
  platform?: LauncherPlatform;
  limit?: number;
  offset?: number;
}
