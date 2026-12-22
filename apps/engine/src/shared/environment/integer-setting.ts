interface IntegerSetting {
  fallback: number;
  min: number;
  max: number;
  emptyIsUnset: boolean;
  error?: string;
}

export function integerSetting(name: string, { fallback, min, max, emptyIsUnset, error }: IntegerSetting): number {
  const raw = process.env[name];
  const value = Number((emptyIsUnset ? raw || undefined : raw) ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(error ?? `${name} must be between ${min} and ${max}`);
  }
  return value;
}
