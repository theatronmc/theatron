export function mapGridStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(1, raw))));
  const n = raw / pow;
  let mult = 1;
  if (n >= 5) mult = 5;
  else if (n >= 2) mult = 2;
  return mult * pow;
}
