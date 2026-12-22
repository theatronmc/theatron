export function plainRuntimeSnapshotNumbers(json: string): string {
  const chunks: string[] = [];
  let quoted = false,
    escaped = false,
    copied = 0;
  const digit = (index: number) => {
    const code = json.charCodeAt(index);
    return code >= 48 && code <= 57;
  };
  let i = 0;
  while (i < json.length) {
    const char = json[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      i++;
      continue;
    }
    if (char === '"') {
      quoted = true;
      i++;
      continue;
    }
    // JSON.stringify uses lowercase e. The e in true/false is not preceded by a digit.
    if (char !== "e" || !digit(i - 1)) {
      i++;
      continue;
    }
    let start = i - 1,
      end = i + 1;
    while (start > 0 && (digit(start - 1) || json[start - 1] === "." || json[start - 1] === "-")) start--;
    if (json[end] === "+" || json[end] === "-") end++;
    while (digit(end)) end++;
    chunks.push(json.slice(copied, start), expandNumber(json.slice(start, i), Number(json.slice(i + 1, end))));
    copied = end;
    i = end;
  }
  return chunks.length ? chunks.concat(json.slice(copied)).join("") : json;
}

function placePoint(digits: string, point: number): string {
  if (point <= 0) return `0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + "0".repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

function expandNumber(mantissa: string, exponent: number): string {
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const digits = unsigned.replace(".", "");
  const point = (unsigned.includes(".") ? unsigned.indexOf(".") : unsigned.length) + exponent;
  return (negative ? "-" : "") + placePoint(digits, point);
}
