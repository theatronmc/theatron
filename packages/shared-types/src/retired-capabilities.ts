/**
 * Capabilities no layer accepts any more, each refused with its own code and message: authoring, projection and the runtime
 * contract share this one list, and the plugin's `ContentItemRuntimeContract.RETIRED_CAPABILITIES` mirrors it. Display
 * placeables already in worlds are the plugin's to remove. Retired versions of a live capability are listed below it.
 */
export const RETIRED_CAPABILITY_CODE = "capability-retired" as const;

export const RETIRED_CAPABILITIES: Readonly<Record<string, string>> = Object.freeze({
  "theatron:placeable": "display placeables are no longer published; make a custom block with theatron:block.",
});

export interface RetiredCapabilityIssue {
  path: string;
  code: typeof RETIRED_CAPABILITY_CODE;
  message: string;
}

/**
 * Versions of a capability that lives on under a later version, refused with the same code at the version's own path; the
 * plugin's `ContentItemRuntimeContract.RETIRED_VERSIONS` mirrors it. Version 1 display furniture already in worlds is left as
 * it is, inert.
 */
export const RETIRED_CAPABILITY_VERSIONS: Readonly<Record<string, Readonly<Record<number, string>>>> = Object.freeze({
  "theatron:furniture": Object.freeze({
    1: "display furniture is no longer published; furniture is a profile, version 2.",
  }),
});

/** The issue for a retired capability id, reported at `path` (the id's own path), or null for any other id. */
export function retiredCapabilityIssue(id: unknown, path: string): RetiredCapabilityIssue | null {
  if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(RETIRED_CAPABILITIES, id)) return null;
  return { path, code: RETIRED_CAPABILITY_CODE, message: `Capability "${id}" is retired: ${RETIRED_CAPABILITIES[id]}` };
}

/** The issue for a retired version of a capability, reported at `path` (the version's own path), or null for any other. */
export function retiredCapabilityVersionIssue(
  id: unknown,
  version: unknown,
  path: string,
): RetiredCapabilityIssue | null {
  if (typeof id !== "string" || typeof version !== "number") return null;
  const versions = Object.prototype.hasOwnProperty.call(RETIRED_CAPABILITY_VERSIONS, id)
    ? RETIRED_CAPABILITY_VERSIONS[id]
    : undefined;
  if (!versions || !Object.prototype.hasOwnProperty.call(versions, version)) return null;
  return {
    path,
    code: RETIRED_CAPABILITY_CODE,
    message: `Capability "${id}" version ${version} is retired: ${versions[version]}`,
  };
}
