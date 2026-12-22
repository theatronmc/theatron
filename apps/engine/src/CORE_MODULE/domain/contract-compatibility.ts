import semver from "semver";

/**
 * Whether a provided public module contract serves an extension's pin (ADR-0114, amended
 * 2026-09-18). A contract's minor version only adds to its surface, so a newer minor of the same
 * major serves every older pin; a new major, or an older version, never does. Caret semantics, so
 * a 0.x contract treats its minor as breaking.
 */
export function contractServes(
  provided: { id: string; version: string },
  pin: { id: string; version: string },
): boolean {
  return provided.id === pin.id && semver.satisfies(provided.version, `^${pin.version}`);
}
