import {
  registerDecorator,
  type ValidationOptions,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";
import { Transform } from "class-transformer";

/** Fast path for primary names; this enumeration does not include every valid IANA alias. */
const SUPPORTED_TIME_ZONES = new Set<string>(Intl.supportedValuesOf("timeZone"));

/** Resolve a named IANA zone, including aliases and UTC, but never a numeric offset. */
function namedTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || /^[+-]/.test(value)) return null;
  if (SUPPORTED_TIME_ZONES.has(value)) return value;
  try {
    // Recent runtimes may preserve a valid alias rather than returning a name in supportedValuesOf.
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    return /^[+-]/.test(resolved) ? null : resolved;
  } catch {
    return null;
  }
}

/** Normalize browser spelling when the runtime can; invalid input remains for DTO validation. */
export function canonicalTimeZone(value: unknown): unknown {
  return namedTimeZone(value) ?? value;
}

export function isIanaTimeZone(value: unknown): value is string {
  return namedTimeZone(value) !== null;
}

@ValidatorConstraint({ name: "ianaTimeZone" })
class IanaTimeZoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isIanaTimeZone(value);
  }

  defaultMessage(): string {
    return "timeZone must be a valid IANA time zone name (e.g. Europe/Rome)";
  }
}

/** `@IsIanaTimeZone()` — a DTO field naming a tenant's day boundary, aliases canonicalized first. */
export function IsIanaTimeZone(options?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    Transform(({ value }) => canonicalTimeZone(value))(object, propertyName);
    registerDecorator({
      target: object.constructor,
      propertyName,
      options,
      constraints: [],
      validator: IanaTimeZoneConstraint,
    });
  };
}
