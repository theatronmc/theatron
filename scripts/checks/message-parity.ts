// Keeps the message files of two locales in step, and keeps every message in use.
//
//   bun scripts/checks/message-parity.ts --root . --pair src/en.json:src/it.json --src src
//
// Per pair, the check refuses
//   - a key that one file has and the other lacks,
//   - a message whose placeholders ({name}, <b> tags) differ between the two locales,
//   - a key in the first file that no source file reads.
// Source files read messages through next-intl: `const t = useTranslations("Namespace")` (or
// `await getTranslations(...)`) and then `t("key")`, `t.rich("key")`, `t.raw("key")`, `t.has("key")`.
// A translator passed around as a parameter typed `ReturnType<typeof useTranslations<"Namespace">>`
// is followed too. A key built from a template (`t(`kind.${kind}.title`)`) counts every key that fits
// the template. For a call whose key the check cannot see (`t(label)`), every string in the same file
// that names a key of that namespace counts as read. Keys that are still unused and are read in a way
// the check cannot follow go into a dynamic entry, with the reason.
//
// Options (every path is relative to --root; --pair, --src, --dynamic and --external may repeat):
//   --pair <a>:<b>      two message files, the first one is the reference
//   --src <dir>         a source folder to read for message calls (test files are skipped)
//   --dynamic <file>    a JSON array of { "prefix": "<Namespace.path>", "reason": "<why>" }: the keys
//                       that start with the prefix are read in a way the check cannot follow
//   --external <name>   a namespace whose messages live in code, not in a message file
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { codeLines, compareCodeUnits, isTestFile, walk } from "./source-files.ts";

interface DynamicEntry {
  prefix: string;
  reason: string;
}

type Messages = Map<string, string>;

interface Reference {
  file: string;
  line: number;
  namespaces: string[];
}

interface Usage {
  /** Full key paths read literally. */
  keys: Set<string>;
  /** Patterns for keys built from a template. */
  patterns: RegExp[];
  /** Keys read through a translator of an unknown namespace: any key that ends with one is read. */
  loose: Set<string>;
  loosePatterns: RegExp[];
  /** Namespaces some translator is bound to. A loose read can only reach a key under one of them. */
  bound: Set<string>;
  /** Literal keys with the place that reads them. A translator may be one of several namespaces, so a read lists each full key it could be. */
  reads: (Reference & { candidates: string[] })[];
}

const SOURCE = /\.(tsx?|mts)$/;
const HOOK = String.raw`(?:useTranslations|getTranslations)`;
/** Stands for "a namespace the check cannot see". */
const ANY_NAMESPACE = "*";

function flatten(value: unknown, prefix: string, into: Messages): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [name, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${name}` : name, into);
    return;
  }
  into.set(prefix, typeof value === "string" ? value : JSON.stringify(value));
}

function load(root: string, file: string): Messages {
  const messages: Messages = new Map();
  flatten(JSON.parse(readFileSync(resolve(root, file), "utf8")), "", messages);
  return messages;
}

/** Parses the message from `start` up to its closing brace (or the end), adding what it names. */
function scanMessage(text: string, start: number, found: Set<string>): number {
  let i = start;
  while (i < text.length) {
    const char = text[i];
    if (char === "}") return i + 1;
    if (char === "'" && (text[i + 1] === "{" || text[i + 1] === "}")) {
      const close = text.indexOf("'", i + 2);
      i = close === -1 ? text.length : close + 1;
    } else if (char === "{") {
      i = scanArgument(text, i + 1, found);
    } else {
      i += 1;
    }
  }
  return i;
}

function scanArgument(text: string, start: number, found: Set<string>): number {
  const end = /[,}]/.exec(text.slice(start));
  if (!end) return text.length;
  found.add(text.slice(start, start + end.index).trim());
  let i = start + end.index;
  if (text[i] === "}") return i + 1;
  const kind = /^,\s*(\w+)\s*[,}]/.exec(text.slice(i));
  if (!kind) return text.length;
  i += kind[0].length - 1;
  if (!/^(plural|select|selectordinal)$/.test(kind[1] ?? "") || text[i] === "}") return skipBraces(text, i);
  i += 1;
  while (i < text.length && text[i] !== "}") {
    const open = text.indexOf("{", i);
    const close = text.indexOf("}", i);
    if (open === -1 || (close !== -1 && close < open)) return close === -1 ? text.length : close + 1;
    i = scanMessage(text, open + 1, found);
  }
  return i + 1;
}

/** The index after the brace that closes the argument `i` is inside. */
function skipBraces(text: string, start: number): number {
  let depth = 1;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    if (text[i] === "}" && --depth === 0) return i + 1;
  }
  return text.length;
}

function placeholders(message: string): string {
  const found = new Set<string>();
  scanMessage(message, 0, found);
  for (const tag of message.matchAll(/<\/?([A-Za-z][\w-]*)\s*\/?>/g)) found.add(`<${tag[1]}>`);
  return [...found].sort(compareCodeUnits).join(" ");
}

function checkPair(root: string, first: string, second: string, problems: string[]): Messages {
  const a = load(root, first);
  const b = load(root, second);
  for (const [key, message] of a) {
    const other = b.get(key);
    if (other === undefined) {
      problems.push(`${second}: missing key ${key}\n    Translate it. ${first} has it.`);
    } else if (placeholders(message) !== placeholders(other)) {
      problems.push(
        `${second}: ${key} has placeholders [${placeholders(other)}], and ${first} has [${placeholders(message)}]\n    Use the same placeholders in both languages.`,
      );
    }
  }
  for (const key of b.keys()) {
    if (!a.has(key)) problems.push(`${first}: missing key ${key}\n    Translate it. ${second} has it.`);
  }
  return a;
}

/** The end of the first argument that starts at `start`, and the text of it. */
function firstArgument(text: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i += 1) {
    const char = text[i] ?? "";
    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if ("([{".includes(char)) {
      depth += 1;
    } else if (")]}".includes(char)) {
      if (depth === 0) return text.slice(start, i);
      depth -= 1;
    } else if (char === "," && depth === 0) {
      return text.slice(start, i);
    }
  }
  return text.slice(start);
}

/** The index of the top-level `?` and `:` of a ternary, if the expression is one. */
function ternary(expression: string): [number, number] | undefined {
  let depth = 0;
  let quote = "";
  let question = -1;
  let nested = 0;
  for (let i = 0; i < expression.length; i += 1) {
    const char = expression[i] ?? "";
    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if ("([{".includes(char)) {
      depth += 1;
    } else if (")]}".includes(char)) {
      depth -= 1;
    } else if (depth === 0 && char === "?" && expression[i + 1] !== "." && expression[i + 1] !== "?") {
      if (question === -1) question = i;
      else nested += 1;
    } else if (depth === 0 && char === ":" && question !== -1) {
      if (nested === 0) return [question, i];
      nested -= 1;
    }
  }
  return undefined;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type Resolved = { key: string } | { pattern: RegExp } | undefined;

/** What key an argument names: a literal, a template that fits a pattern, or nothing the check can see. */
function resolveArgument(argument: string): Resolved[] {
  const text = argument
    .trim()
    .replace(/\sas\s+(?:never|const|"[^"]*"|'[^']*'|[\w.]+)$/, "")
    .trimEnd();
  const branches = ternary(text);
  if (branches) {
    return [
      ...resolveArgument(text.slice(branches[0] + 1, branches[1])),
      ...resolveArgument(text.slice(branches[1] + 1)),
    ];
  }
  const literal = /^(["'])((?:(?!\1)[^\\])*)\1$/.exec(text);
  if (literal) return [{ key: literal[2] ?? "" }];
  if (text.startsWith("`") && text.endsWith("`") && text.length > 1) {
    const body = text.slice(1, -1);
    if (!body.includes("${")) return [{ key: body }];
    const parts = body.split(/\$\{[^}]*\}/);
    if (parts.join("") === "") return [undefined];
    return [{ pattern: new RegExp(`^${parts.map(escapeRegex).join(".+")}$`) }];
  }
  return [undefined];
}

function joinKey(namespace: string, key: string): string {
  return namespace ? `${namespace}.${key}` : key;
}

function markRead(usage: Usage, namespace: string, key: string): void {
  if (namespace === ANY_NAMESPACE) usage.loose.add(key);
  else usage.keys.add(joinKey(namespace, key));
}

function namespaceOf(argument: string): string {
  const object = /namespace\s*:\s*["']([\w.]+)["']/.exec(argument);
  if (object) return object[1] ?? "";
  return /^\s*["'`]([\w.]+)["'`]\s*$/.exec(argument)?.[1] ?? "";
}

/** Every alias of a translator type in the sources: `type EditorT = ReturnType<typeof useTranslations<"Ns">>`. */
function collectAliases(texts: string[]): Map<string, Set<string>> {
  const aliases = new Map<string, Set<string>>();
  const pattern = new RegExp(
    String.raw`\b(\w+)\s*=\s*(?:Awaited<\s*)?ReturnType<\s*typeof\s+${HOOK}<\s*["']([\w.]+)["']\s*>\s*>`,
    "g",
  );
  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1] ?? "";
      aliases.set(name, (aliases.get(name) ?? new Set()).add(match[2] ?? ""));
    }
  }
  return aliases;
}

/** The translator variables of one file, with the namespaces each may read. */
function bindings(text: string, aliases: Map<string, Set<string>>): Map<string, Set<string>> {
  const bound = new Map<string, Set<string>>();
  const add = (name: string, namespace: string) => bound.set(name, (bound.get(name) ?? new Set()).add(namespace));
  const hook = new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?${HOOK}\(([^)]*)\)`, "g");
  for (const match of text.matchAll(hook)) add(match[1] ?? "", namespaceOf(match[2] ?? ""));
  const typed = new RegExp(
    String.raw`\b([A-Za-z_$][\w$]*)\s*\??:\s*(?:Awaited<\s*)?ReturnType<\s*typeof\s+${HOOK}<\s*["']([\w.]+)["']\s*>`,
    "g",
  );
  for (const match of text.matchAll(typed)) add(match[1] ?? "", match[2] ?? "");
  for (const [alias, namespaces] of aliases) {
    for (const match of text.matchAll(new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\s*\??:\s*${alias}\b`, "g"))) {
      for (const namespace of namespaces) add(match[1] ?? "", namespace);
    }
  }
  return bound;
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function readUsage(root: string, sources: string[], problems: string[]): Usage {
  const usage: Usage = {
    keys: new Set(),
    patterns: [],
    loose: new Set(),
    loosePatterns: [],
    bound: new Set(),
    reads: [],
  };
  const files: { label: string; text: string }[] = [];
  for (const source of sources) {
    const dir = resolve(root, source);
    if (!existsSync(dir)) {
      problems.push(`--src ${source}: no such folder under ${root}`);
      continue;
    }
    for (const file of walk(dir, (name) => SOURCE.test(name) && !isTestFile(name))) {
      const text = codeLines(readFileSync(file, "utf8"), false).join("\n");
      files.push({ label: relative(root, file).replaceAll("\\", "/"), text });
    }
  }
  const aliases = collectAliases(files.map((file) => file.text));
  const perFile = files.map((file) => bindings(file.text, aliases));
  const translatorNames = new Set(perFile.flatMap((bound) => [...bound.keys()]));
  for (const bound of perFile)
    for (const namespaces of bound.values()) for (const one of namespaces) usage.bound.add(one);
  files.forEach(({ label, text }, index) => {
    const bound = perFile[index] ?? new Map<string, Set<string>>();
    const unseen = new Set<string>();
    for (const name of translatorNames) {
      // A translator that arrives as a parameter, a prop or a destructured value has no namespace the
      // check can see here, so what it reads counts for any namespace.
      const namespaces = bound.get(name) ?? new Set([ANY_NAMESPACE]);
      const call = new RegExp(
        String.raw`(?:(?<![\w$.])|(?<=[\w$)\]])\.)${escapeRegex(name)}(?:\.(rich|raw|markup|has))?\(`,
        "g",
      );
      for (const match of text.matchAll(call)) {
        const start = match.index + match[0].length;
        const member = match[0].startsWith(".");
        const reference = {
          file: label,
          line: lineOf(text, start),
          namespaces: member ? [ANY_NAMESPACE] : [...namespaces],
        };
        for (const resolved of resolveArgument(firstArgument(text, start))) {
          if (resolved) recordRead(usage, reference, resolved, match[1] === "has");
          else for (const namespace of reference.namespaces) unseen.add(namespace);
        }
      }
    }
    const immediate = new RegExp(String.raw`\b${HOOK}\(([^)]*)\)(?:\.(rich|raw|markup|has))?\(`, "g");
    for (const match of text.matchAll(immediate)) {
      const start = match.index + match[0].length;
      const reference = { file: label, line: lineOf(text, start), namespaces: [namespaceOf(match[1] ?? "")] };
      for (const resolved of resolveArgument(firstArgument(text, start))) {
        if (resolved) recordRead(usage, reference, resolved, match[2] === "has");
      }
    }
    for (const literal of text.matchAll(/(["'`])([\w.-]+)\1/g)) {
      for (const namespace of unseen) markRead(usage, namespace, literal[2] ?? "");
    }
  });
  return usage;
}

function recordRead(usage: Usage, reference: Reference, resolved: NonNullable<Resolved>, probe: boolean): void {
  if ("key" in resolved) {
    for (const namespace of reference.namespaces) markRead(usage, namespace, resolved.key);
    const candidates = reference.namespaces.filter((namespace) => namespace !== ANY_NAMESPACE);
    if (!probe && candidates.length === reference.namespaces.length) {
      usage.reads.push({ ...reference, candidates: candidates.map((namespace) => joinKey(namespace, resolved.key)) });
    }
    return;
  }
  for (const namespace of reference.namespaces) {
    if (namespace === ANY_NAMESPACE) {
      usage.loosePatterns.push(new RegExp(`(^|\\.)${resolved.pattern.source.slice(1)}`));
    } else {
      const prefix = namespace ? `${escapeRegex(namespace)}\\.` : "";
      usage.patterns.push(new RegExp(`^${prefix}${resolved.pattern.source.slice(1)}`));
    }
  }
}

function loadDynamic(root: string, files: string[], problems: string[]): DynamicEntry[] {
  const entries: DynamicEntry[] = [];
  for (const file of files) {
    for (const entry of JSON.parse(readFileSync(resolve(root, file), "utf8")) as Partial<DynamicEntry>[]) {
      if (!entry.prefix || !entry.reason?.trim()) {
        problems.push(`${file}: every entry needs a "prefix" and a non-empty "reason" (${JSON.stringify(entry)})`);
      } else {
        entries.push({ prefix: entry.prefix, reason: entry.reason });
      }
    }
  }
  return entries;
}

function under(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(`${prefix}.`);
}

/** Reports the unused keys no dynamic entry covers, and returns the entries that covered a key. */
function reportUnused(
  first: string,
  messages: Messages,
  usage: Usage,
  dynamic: DynamicEntry[],
  problems: string[],
): Set<DynamicEntry> {
  const reachable = (key: string) =>
    [...usage.bound].some((namespace) => namespace === "" || key.startsWith(`${namespace}.`));
  const covering = new Set<DynamicEntry>();
  for (const key of messages.keys()) {
    const read =
      usage.keys.has(key) ||
      usage.patterns.some((pattern) => pattern.test(key)) ||
      (reachable(key) &&
        ([...usage.loose].some((name) => key === name || key.endsWith(`.${name}`)) ||
          usage.loosePatterns.some((pattern) => pattern.test(key))));
    if (read) continue;
    const entry = dynamic.find((candidate) => key.startsWith(candidate.prefix));
    if (entry) covering.add(entry);
    else problems.push(`${first}: unused key ${key}\n    Delete it from every message file, or read it.`);
  }
  return covering;
}

function reportMissing(usage: Usage, external: string[], all: Map<string, Messages>, problems: string[]): void {
  const known = [...all.values()].flatMap((one) => [...one.keys()]);
  for (const read of usage.reads) {
    const found = read.candidates.some(
      (key) =>
        external.some((name) => under(key, name)) || known.some((have) => have === key || have.startsWith(`${key}.`)),
    );
    if (!found)
      problems.push(`${read.file}:${read.line}  reads ${read.candidates.join(" or ")}, which no message file has`);
  }
}

function main(): number {
  const { values } = parseArgs({
    options: {
      root: { type: "string", default: "." },
      pair: { type: "string", multiple: true, default: [] },
      src: { type: "string", multiple: true, default: [] },
      dynamic: { type: "string", multiple: true, default: [] },
      external: { type: "string", multiple: true, default: [] },
    },
  });
  const root = resolve(values.root);
  const problems: string[] = [];
  const references = new Map<string, Messages>();
  for (const pair of values.pair) {
    const [first, second] = pair.split(":");
    if (!first || !second) {
      problems.push(`--pair ${pair}: write it as <first file>:<second file>`);
      continue;
    }
    references.set(first, checkPair(root, first, second, problems));
  }
  const usage = readUsage(root, values.src, problems);
  const dynamic = loadDynamic(root, values.dynamic, problems);
  const covering = new Set<DynamicEntry>();
  for (const [first, messages] of references) {
    for (const entry of reportUnused(first, messages, usage, dynamic, problems)) covering.add(entry);
  }
  for (const entry of dynamic) {
    if (!covering.has(entry)) problems.push(`dynamic entry "${entry.prefix}" covers no unused key. Remove the entry.`);
  }
  reportMissing(usage, values.external, references, problems);
  if (problems.length > 0) {
    process.stderr.write(`message parity: ${problems.length} problem(s)\n\n${[...new Set(problems)].join("\n")}\n`);
    return 1;
  }
  const keys = [...references.values()].reduce((total, messages) => total + messages.size, 0);
  process.stdout.write(`message parity: ok (${keys} keys in ${references.size} file pairs)\n`);
  return 0;
}

process.exitCode = main();
