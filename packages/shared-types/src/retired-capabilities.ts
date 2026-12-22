export const RETIRED_CAPABILITY_CODE = "capability-retired" as const;

export const RETIRED_CAPABILITIES: Readonly<Record<string, string>> = Object.freeze({
  "theatron:placeable": "display placeables are no longer published; make a custom block with theatron:block.",
});

export interface RetiredCapabilityIssue {
  path: string;
  code: typeof RETIRED_CAPABILITY_CODE;
  message: string;
}

export const RETIRED_CAPABILITY_VERSIONS: Readonly<Record<string, Readonly<Record<number, string>>>> = Object.freeze({
  "theatron:furniture": Object.freeze({
    1: "display furniture is no longer published; furniture is a profile, version 2.",
  }),
});

export function retiredCapabilityIssue(id: unknown, path: string): RetiredCapabilityIssue | null {
  if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(RETIRED_CAPABILITIES, id)) return null;
  return { path, code: RETIRED_CAPABILITY_CODE, message: `Capability "${id}" is retired: ${RETIRED_CAPABILITIES[id]}` };
}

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
