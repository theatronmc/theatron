/** Every language the engine stores and the catalogs carry. English is the source. */
export const INTERFACE_LANGUAGES = ["en", "it"] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

export const DEFAULT_INTERFACE_LANGUAGE: InterfaceLanguage = "en";

/**
 * The languages a client may resolve to and offer in its picker, and an email or an order may be
 * written in. A language added
 * to `INTERFACE_LANGUAGES` stays out of this list until its catalogs are complete.
 */
export const OFFERED_INTERFACE_LANGUAGES: readonly InterfaceLanguage[] = ["en", "it"];

/**
 * The cookie that carries the account's language to the web server. The engine sets it next to the
 * session cookies; it is readable on purpose — it is a display preference, not a credential.
 */
export const INTERFACE_LANGUAGE_COOKIE = "interface_locale";

export function isInterfaceLanguage(value: unknown): value is InterfaceLanguage {
  return typeof value === "string" && (INTERFACE_LANGUAGES as readonly string[]).includes(value);
}

export interface InterfaceLanguageInputs {
  account?: string | null;
  /** The locale cookie (web only): the last account language this device saw. */
  cookie?: string | null;
  /** The system's preferred languages, most preferred first (BCP 47 tags). */
  system?: readonly string[];
  /** Defaults to `OFFERED_INTERFACE_LANGUAGES`. */
  offered?: readonly InterfaceLanguage[];
}

/**
 * Account → cookie → the first system language whose primary subtag is offered → `en`. A value
 * outside the offered set is skipped, never thrown on: a stale cookie or an exotic system tag must
 * still render a screen.
 */
export function resolveInterfaceLanguage(inputs: InterfaceLanguageInputs): InterfaceLanguage {
  const offered = inputs.offered ?? OFFERED_INTERFACE_LANGUAGES;
  const pick = (value: string | null | undefined): InterfaceLanguage | null =>
    isInterfaceLanguage(value) && offered.includes(value) ? value : null;

  const chosen = pick(inputs.account) ?? pick(inputs.cookie);
  if (chosen) return chosen;
  for (const tag of inputs.system ?? []) {
    const language = pick(primarySubtag(tag));
    if (language) return language;
  }
  return DEFAULT_INTERFACE_LANGUAGE;
}

/**
 * The tags of an `Accept-Language` header, most preferred first: `q` weights honoured, `q=0`
 * dropped, `*` ignored. Malformed entries are skipped.
 */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag !== "" && entry.tag !== "*" && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.tag);
}

function primarySubtag(tag: string): string {
  const [primary = ""] = tag.trim().split(/[-_]/);
  return primary.toLowerCase();
}

export function recipientLanguage(stored: string | null | undefined): InterfaceLanguage {
  return resolveInterfaceLanguage({ account: stored });
}

const FORMAT_LOCALES = { en: "en-US", it: "it-IT" } as const satisfies Record<InterfaceLanguage, string>;

export type FormatLocale = (typeof FORMAT_LOCALES)[InterfaceLanguage];

export function interfaceLanguageFormatLocale(language: InterfaceLanguage): FormatLocale {
  return FORMAT_LOCALES[language];
}

/**
 * A translated catalog with the source's shape: every key the translation lacks takes the source's
 * string, so a missing translation renders in English, never as its key.
 */
export function withCatalogFallback<T>(translation: unknown, source: T): T {
  if (!isCatalog(source)) return (typeof translation === "string" ? translation : source) as T;
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    merged[key] = withCatalogFallback(isCatalog(translation) ? translation[key] : undefined, value);
  }
  return merged as T;
}

function isCatalog(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
