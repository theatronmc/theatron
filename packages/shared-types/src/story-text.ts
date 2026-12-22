/**
 * Story values in player-facing text (ADR-0137). One grammar for every surface: `{variable:<key>}`
 * names a Story Variable, `{external:<key>}` an External Value, any other `{name}` a context value
 * the surface declares. Publication compiles text into ordered segments; the plugin renders them
 * from memory and never scans text on a render path.
 */

export type StoryTextSurface = "conversation" | "quest-title" | "quest-display" | "hud";

/** The context names each surface resolves itself. Flow actions keep their event-driven vocabulary. */
export const STORY_TEXT_CONTEXT: Readonly<Record<StoryTextSurface, readonly string[]>> = {
  conversation: ["player", "npc"],
  "quest-title": [],
  "quest-display": ["value", "target"],
  hud: ["player", "health", "max_health", "world", "time", "x", "y", "z"],
};

export const STORY_TEXT_LIMITS = { text: 4096, refs: 32 } as const;

export type StoryTextSegment =
  | { kind: "literal"; text: string }
  | { kind: "variable"; key: string }
  | { kind: "external"; key: string }
  | { kind: "context"; name: string };

export interface StoryTextTemplate {
  segments: StoryTextSegment[];
}

export interface StoryTextToken {
  /** The token as written, braces included. */
  raw: string;
  start: number;
  end: number;
  kind: "variable" | "external" | "context";
  /** The Variable or External key, or the context name. */
  name: string;
}

export type StoryTextIssueCode =
  | "story-text.too-long"
  | "story-text.too-many-references"
  | "story-text.unbalanced"
  | "story-text.invalid-key"
  | "story-text.unknown-context"
  | "story-text.variable-missing"
  | "story-text.external-missing"
  | "story-text.boolean-unsupported";

export interface StoryTextIssue {
  code: StoryTextIssueCode;
  message: string;
  /** The offending token, braces included, when the issue names one. */
  token?: string;
}

/** The Story rows a template is checked against: key → declared type. */
export interface StoryTextCatalog {
  variables: ReadonlyMap<string, { type?: unknown }>;
  externals: ReadonlyMap<string, { type?: unknown }>;
}

const TOKEN = /\{([^{}]*)\}/g;
const SEMANTIC_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;

/** Every `{…}` token in authored text, in order. Unbalanced braces are left to `storyTextIssues`. */
export function storyTextTokens(text: string): StoryTextToken[] {
  return [...text.matchAll(TOKEN)].map((match) => {
    const body = match[1] ?? "";
    const start = match.index;
    const token = { raw: match[0], start, end: start + match[0].length };
    if (body.startsWith("variable:"))
      return { ...token, kind: "variable" as const, name: body.slice("variable:".length) };
    if (body.startsWith("external:"))
      return { ...token, kind: "external" as const, name: body.slice("external:".length) };
    return { ...token, kind: "context" as const, name: body };
  });
}

/** The Variable and External keys a text reads, for usage tracking and refresh subscriptions. */
export function storyTextKeys(text: unknown): { variableKeys: string[]; externalKeys: string[] } {
  const variableKeys = new Set<string>(),
    externalKeys = new Set<string>();
  if (typeof text === "string") {
    for (const token of storyTextTokens(text)) {
      if (!SEMANTIC_KEY.test(token.name)) continue;
      if (token.kind === "variable") variableKeys.add(token.name);
      if (token.kind === "external") externalKeys.add(token.name);
    }
  }
  return { variableKeys: [...variableKeys], externalKeys: [...externalKeys] };
}

/**
 * Structural and, when a catalog is given, typed issues of one text on one surface. Drafts pass no
 * catalog (a half-typed key never blocks a save); publication passes the published Story rows.
 */
export function storyTextIssues(
  text: string,
  context: readonly string[],
  catalog?: StoryTextCatalog,
): StoryTextIssue[] {
  if (text.length > STORY_TEXT_LIMITS.text) return [{ code: "story-text.too-long", message: "The text is too long." }];
  const issues: StoryTextIssue[] = [];
  const tokens = storyTextTokens(text);
  if (tokens.length > STORY_TEXT_LIMITS.refs)
    issues.push({
      code: "story-text.too-many-references",
      message: `At most ${STORY_TEXT_LIMITS.refs} values per text.`,
    });
  if (!balanced(text)) issues.push({ code: "story-text.unbalanced", message: "A curly brace is not closed." });
  for (const token of tokens) {
    if (token.kind === "context") {
      if (!context.includes(token.name))
        issues.push({
          code: "story-text.unknown-context",
          token: token.raw,
          message: `${token.raw} is not available in this text.`,
        });
      continue;
    }
    if (!SEMANTIC_KEY.test(token.name)) {
      issues.push({ code: "story-text.invalid-key", token: token.raw, message: `${token.raw} is not a valid key.` });
      continue;
    }
    if (!catalog) continue;
    const row = (token.kind === "variable" ? catalog.variables : catalog.externals).get(token.name);
    if (!row) {
      issues.push(
        token.kind === "variable"
          ? {
              code: "story-text.variable-missing",
              token: token.raw,
              message: `The Variable of ${token.raw} does not exist.`,
            }
          : {
              code: "story-text.external-missing",
              token: token.raw,
              message: `The External Value of ${token.raw} does not exist.`,
            },
      );
    } else if (row.type === "boolean") {
      issues.push({
        code: "story-text.boolean-unsupported",
        token: token.raw,
        message: `${token.raw} is yes/no and cannot be printed: use a condition.`,
      });
    }
  }
  return issues;
}

/** Compile validated text into segments. Invalid text is a bug here and throws. */
export function compileStoryTextTemplate(
  text: string,
  context: readonly string[],
  catalog?: StoryTextCatalog,
): StoryTextTemplate {
  const issue = storyTextIssues(text, context, catalog)[0];
  if (issue) throw new Error(`${issue.code}: ${issue.message}`);
  const segments: StoryTextSegment[] = [];
  let offset = 0;
  for (const token of storyTextTokens(text)) {
    if (token.start > offset) segments.push({ kind: "literal", text: text.slice(offset, token.start) });
    segments.push(
      token.kind === "context" ? { kind: "context", name: token.name } : { kind: token.kind, key: token.name },
    );
    offset = token.end;
  }
  if (offset < text.length) segments.push({ kind: "literal", text: text.slice(offset) });
  return { segments };
}

/** Whether a compiled template reads Story state (and so needs the surface's story-text capability). */
export function storyTextReadsStory(template: StoryTextTemplate): boolean {
  return template.segments.some((segment) => segment.kind === "variable" || segment.kind === "external");
}

/**
 * The tokens a field highlights: Story tokens with a well-formed key and the context names the field
 * supports. A token the field does not support stays plain, so the author sees it is not understood.
 */
export function storyTextHighlightRanges(
  text: string,
  context: readonly string[],
  story = true,
): Array<{ start: number; end: number }> {
  return storyTextTokens(text)
    .filter((token) =>
      token.kind === "context" ? context.includes(token.name) : story && SEMANTIC_KEY.test(token.name),
    )
    .map(({ start, end }) => ({ start, end }));
}

/** Rewrite `{variable:…}` and `{external:…}` tokens whose key was renamed; everything else is kept. */
export function renameStoryTextKeys(text: string, renamed: ReadonlyMap<string, string>): string {
  return text.replace(/\{(variable|external):([^{}]+)\}/g, (match, kind: string, key: string) =>
    renamed.has(key) ? `{${kind}:${renamed.get(key)}}` : match,
  );
}

/** The token the Variables page copies for a row. */
export function storyTextToken(kind: "variable" | "external-value", key: string): string {
  return kind === "variable" ? `{variable:${key}}` : `{external:${key}}`;
}

function balanced(text: string): boolean {
  let open = false;
  for (const character of text) {
    if (character === "{") {
      if (open) return false;
      open = true;
    } else if (character === "}") {
      if (!open) return false;
      open = false;
    }
  }
  return !open;
}
