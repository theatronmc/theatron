interface IntegerSetting {
  fallback: number;
  min: number;
  max: number;
  /** Whether a variable that is present but empty means "not set" (`||`) or is a value (`??`). */
  emptyIsUnset: boolean;
  /** The message of the error for a value that is not an integer in range. */
  error?: string;
}

/** An integer variable that must lie in `[min, max]`; anything else is a configuration error. */
export function integerSetting(name: string, { fallback, min, max, emptyIsUnset, error }: IntegerSetting): number {
  const raw = process.env[name];
  const value = Number((emptyIsUnset ? raw || undefined : raw) ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(error ?? `${name} must be between ${min} and ${max}`);
  }
  return value;
}
