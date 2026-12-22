// Refuses raw colors in application source, so every color comes from a design token.
//
// A design system rarely dies in a redesign. It dies of one `#1a1a1a` nobody notices for a sprint.
// A raw color is allowed only in a file listed in an allowlist with a reason, for colors that are
// data (a game palette, a third-party brand mark) and not design.
//
//   bun scripts/checks/design-tokens.ts --root . --src studio/src --allowlist colors.json
//
// Options (every path is relative to --root; --src, --allowlist and --contrast may repeat):
//   --src <dir>         a source folder to scan for .ts, .tsx and .css files
//   --allowlist <file>  a JSON array of { "path": "<file or glob>", "reason": "<why>" }
//   --contrast <file>   a JSON file of { "tokens": "<css file>", "pairs": [{ "fg", "bg", "floor", "why" }] };
//                       every pair of color tokens must reach its WCAG contrast floor
// A CSS custom property declaration (`--name: value`) is where a token is defined, so it may hold a
// raw color. Test files are not scanned. Pure black or white with an alpha channel is a scrim, not a
// palette color.
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { codeLines, isTestFile, walk } from "./source-files.ts";

interface AllowEntry {
  path: string;
  reason: string;
}

interface ContrastPair {
  fg: string;
  bg: string;
  floor: number;
  why: string;
}

interface ContrastConfig {
  tokens: string;
  pairs: ContrastPair[];
}

const SCANNED = /\.(tsx?|css)$/;

const HEX = /(?<![\w&#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(([^)]*)\)/g;
const COLOR_SEPARATOR = String.raw`(?:\s*,\s*|\s+)`;
const channels = (value: number) => [value, value, value].join(COLOR_SEPARATOR);
// A black or white scrim: `0 0 0` or `255 255 255`, followed by the alpha separator.
const SCRIM = new RegExp(String.raw`^\s*(?:${channels(0)}|${channels(255)})\s*[,/]`);
const TAILWIND_UTILITIES = [
  "bg",
  "text",
  "border",
  "ring",
  "fill",
  "stroke",
  "from",
  "via",
  "to",
  "decoration",
  "outline",
  "shadow",
  "accent",
  "caret",
  "divide",
  "placeholder",
];
const TAILWIND_COLORS = [
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
];
const TAILWIND_PALETTE = new RegExp(
  String.raw`\b(?:${TAILWIND_UTILITIES.join("|")})-(?:${TAILWIND_COLORS.join("|")})-\d{2,3}\b`,
  "g",
);
const TOKEN_DECLARATION = /^\s*--[\w-]+\s*:/;

function readJson<T>(root: string, path: string): T {
  return JSON.parse(readFileSync(resolve(root, path), "utf8")) as T;
}

function loadAllowlist(root: string, files: string[], problems: string[]): AllowEntry[] {
  const entries: AllowEntry[] = [];
  for (const file of files) {
    for (const entry of readJson<Partial<AllowEntry>[]>(root, file)) {
      if (!entry.path || !entry.reason?.trim()) {
        problems.push(`${file}: every entry needs a "path" and a non-empty "reason" (${JSON.stringify(entry)})`);
        continue;
      }
      entries.push({ path: entry.path, reason: entry.reason });
    }
  }
  return entries;
}

function rawColorsIn(line: string): string[] {
  const hits: string[] = [];
  for (const match of line.matchAll(HEX)) hits.push(match[0]);
  for (const match of line.matchAll(COLOR_FUNCTION)) {
    const args = match[1] ?? "";
    if (!args.includes("var(") && !SCRIM.test(args)) hits.push(match[0]);
  }
  return hits;
}

function scanFile(file: string, label: string): string[] {
  const css = file.endsWith(".css");
  const found: string[] = [];
  let inTokenDeclaration = false;
  codeLines(readFileSync(file, "utf8"), css).forEach((line, index) => {
    if (css) {
      if (TOKEN_DECLARATION.test(line)) inTokenDeclaration = true;
      if (inTokenDeclaration) {
        if (line.includes(";")) inTokenDeclaration = false;
        return;
      }
    }
    for (const hit of rawColorsIn(line)) {
      const arbitrary = new RegExp(`-\\[[^\\]]*${hit.replace(/[()#.\\]/g, "\\$&")}`).test(line);
      found.push(
        `${label}:${index + 1}  ${arbitrary ? "Tailwind arbitrary color" : "raw color"} ${hit}\n` +
          "    Use a design token. If this color is data and not design, add the file to the allowlist with a reason.",
      );
    }
    for (const [hit] of line.matchAll(TAILWIND_PALETTE)) {
      found.push(`${label}:${index + 1}  Tailwind palette color ${hit}\n    Use a semantic token such as bg-surface.`);
    }
  });
  return found;
}

function checkColors(root: string, sources: string[], allowFiles: string[], problems: string[]): number {
  const allow = loadAllowlist(root, allowFiles, problems);
  const globs = allow.map((entry) => ({ entry, glob: new Bun.Glob(entry.path), used: false }));
  let scanned = 0;
  for (const source of sources) {
    const dir = resolve(root, source);
    if (!existsSync(dir)) {
      problems.push(`--src ${source}: no such folder under ${root}`);
      continue;
    }
    for (const file of walk(dir, (name) => SCANNED.test(name) && !isTestFile(name))) {
      const label = relative(root, file).replaceAll("\\", "/");
      scanned += 1;
      const found = scanFile(file, label);
      const allowed = globs.filter((candidate) => candidate.glob.match(label));
      for (const candidate of allowed) candidate.used ||= found.length > 0;
      if (allowed.length === 0) problems.push(...found);
    }
  }
  for (const { entry, used } of globs) {
    if (!used) problems.push(`allowlist: "${entry.path}" holds no raw color, or no file matches it. Remove the entry.`);
  }
  return scanned;
}

type Triple = [number, number, number];

function tokenValue(css: string, name: string, seen = new Set<string>()): string {
  if (seen.has(name)) throw new Error(`token --${name} aliases itself`);
  seen.add(name);
  const declaration = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!declaration) throw new Error(`token --${name} not found`);
  const value = (declaration[1] ?? "").trim();
  const alias = /^var\(--([\w-]+)\)$/.exec(value);
  return alias ? tokenValue(css, alias[1] ?? "", seen) : value;
}

/** A token as linear sRGB, from an oklch() or a #rrggbb value. */
function linearRgb(value: string, name: string): Triple {
  const oklch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (oklch) {
    const lightness = Number(oklch[1]) / (oklch[2] ? 100 : 1);
    const hue = (Number(oklch[4]) * Math.PI) / 180;
    const a = Number(oklch[3]) * Math.cos(hue);
    const b = Number(oklch[3]) * Math.sin(hue);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const channel = (offset: number) => {
      const c = parseInt((hex[1] ?? "").slice(offset, offset + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return [channel(0), channel(2), channel(4)];
  }
  throw new Error(`token --${name} is "${value}", and only oklch(L C H) and #rrggbb are read`);
}

function luminance(css: string, name: string): number {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const [r, g, b] = linearRgb(tokenValue(css, name), name).map(clamp) as Triple;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function checkContrast(root: string, configFile: string, problems: string[]): number {
  const config = readJson<ContrastConfig>(root, configFile);
  const css = readFileSync(resolve(root, config.tokens), "utf8");
  for (const { fg, bg, floor, why } of config.pairs) {
    try {
      const a = luminance(css, fg);
      const b = luminance(css, bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < floor) {
        problems.push(`contrast: --${fg} on --${bg} is ${ratio.toFixed(2)}:1 and needs ${floor}:1 (${why})`);
      }
    } catch (error) {
      problems.push(`contrast: ${(error as Error).message}`);
    }
  }
  return config.pairs.length;
}

function main(): number {
  const { values } = parseArgs({
    options: {
      root: { type: "string", default: "." },
      src: { type: "string", multiple: true, default: [] },
      allowlist: { type: "string", multiple: true, default: [] },
      contrast: { type: "string", multiple: true, default: [] },
    },
  });
  const root = resolve(values.root);
  const problems: string[] = [];
  const scanned = checkColors(root, values.src, values.allowlist, problems);
  const pairs = values.contrast.reduce((total, file) => total + checkContrast(root, file, problems), 0);
  if (problems.length > 0) {
    process.stderr.write(`design tokens: ${problems.length} problem(s)\n\n${problems.join("\n")}\n`);
    return 1;
  }
  const contrast = values.contrast.length > 0 ? `, ${pairs} contrast pairs` : "";
  process.stdout.write(`design tokens: ok (${scanned} files${contrast})\n`);
  return 0;
}

process.exitCode = main();
