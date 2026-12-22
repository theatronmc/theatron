import { compareCodeUnits } from "./code-unit-order";

export const AUTHORED_RESOURCE = {
  DEFINITION: "definition",
  PLACEMENT: "placement",
  COMPONENT: "component",
} as const;

export type AuthoredResource = (typeof AUTHORED_RESOURCE)[keyof typeof AUTHORED_RESOURCE];

export interface AuthoredReference {
  resource: AuthoredResource;
  kind: string;
  key: string;
}

export interface AuthoredReferenceDiagnostic {
  code: "reference.shape";
  path: string;
  message: string;
  details: unknown;
}

export type AuthoredReferenceParseResult =
  { valid: true; reference: AuthoredReference } | { valid: false; diagnostics: AuthoredReferenceDiagnostic[] };

const RESOURCES = new Set<string>(Object.values(AUTHORED_RESOURCE));
const KEY = /^[a-z0-9_.-]{1,32}:[a-z0-9_./-]{1,96}$/;

export function isAuthoredReference(value: unknown): value is AuthoredReference {
  return parseAuthoredReference(value).valid;
}

export function parseAuthoredReference(value: unknown, path = ""): AuthoredReferenceParseResult {
  if (!isRecord(value)) return invalid(value, path);
  const keys = Object.keys(value).sort(compareCodeUnits);
  if (keys.join(",") !== "key,kind,resource") return invalid(value, path);
  if (!RESOURCES.has(value.resource as string)) return invalid(value, path);
  if (typeof value.kind !== "string" || value.kind.trim().length === 0) return invalid(value, path);
  if (typeof value.key !== "string" || !KEY.test(value.key)) return invalid(value, path);
  return {
    valid: true,
    reference: {
      resource: value.resource as AuthoredResource,
      kind: value.kind,
      key: value.key,
    },
  };
}

export function explainAuthoredReference(value: unknown, ownerLabel: string, path = ""): AuthoredReferenceDiagnostic {
  return {
    code: "reference.shape",
    path,
    message: `${ownerLabel} contains an invalid reference.`,
    details: value,
  };
}

function invalid(value: unknown, path: string): AuthoredReferenceParseResult {
  return {
    valid: false,
    diagnostics: [
      {
        code: "reference.shape",
        path,
        message: "This reference is not in the correct format.",
        details: value,
      },
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
