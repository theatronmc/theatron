import {
  registerDecorator,
  type ValidationOptions,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";
import { Transform } from "class-transformer";

const SUPPORTED_TIME_ZONES = new Set<string>(Intl.supportedValuesOf("timeZone"));

function namedTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || /^[+-]/.test(value)) return null;
  if (SUPPORTED_TIME_ZONES.has(value)) return value;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    return /^[+-]/.test(resolved) ? null : resolved;
  } catch {
    return null;
  }
}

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
