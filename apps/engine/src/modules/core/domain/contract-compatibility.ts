import semver from "semver";

/** Caret semantics: the same major and a minor at least the pin's; a 0.x minor is breaking. */
export function contractServes(
  provided: { id: string; version: string },
  pin: { id: string; version: string },
): boolean {
  return provided.id === pin.id && semver.satisfies(provided.version, `^${pin.version}`);
}
