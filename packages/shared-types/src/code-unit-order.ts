/**
 * Orders strings by UTF-16 code unit, the order of a plain `sort()`. Unlike `localeCompare` it does
 * not depend on the locale, so a canonical form or a hash input stays the same on every machine.
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
