import type { z } from "zod";
import type {
  AuthoredReference,
  ContentDependencyDescriptor,
  ContentKind,
  PublicationScope,
} from "@apeyron-engineering/shared-types";

export interface ExtractedContentDependency extends ContentDependencyDescriptor {
  reference: AuthoredReference;
}

/**
 * The definition of ONE content kind — a name, some copy for the palette, and a zod schema.
 *
 * This is the whole vocabulary a kind adds to the system. Everything downstream (the
 * packager, the version validator, the web editor) reads a definition's `body` and this
 * `schema`, and never needs to know what a "quest" or a "gamemode" actually is. That is what
 * makes a new kind a single file instead of a sprint.
 */
export interface ContentKindSpec {
  kind: ContentKind;
  /** Shown to the author, Italian. */
  label: string;
  /** One line under the label — a kind is rarely self-evident from one word. */
  hint: string;
  /** Bumped when `schema` changes incompatibly. Stored on every definition of this kind. */
  schemaVersion: number;
  /** The single source of truth for a definition body of this kind. */
  schema: z.ZodType;
  /** Authoring owners that may hold this kind. Omitted means every existing owner. */
  allowedOwners?: Array<"definition" | "placement" | "component">;
  /** Canonicalizes compatible authored values after schema validation. */
  normalize?: (body: Record<string, unknown>) => Record<string, unknown>;
  /**
   * Abstract capabilities a definition of this kind needs at play-time (ADR-0017).
   * **Never plugin names.**
   */
  requiredCapabilities: string[];
  /** At most one definition of this kind per scenario. */
  singleton?: boolean;
  /** A definition of this kind binds an asset by content hash. */
  usesAsset?: boolean;
  /** First-class references this kind can contain, discoverable without field-name guesses. */
  dependencies?: ContentDependencyDescriptor[];
  /** Optional atomic publication scope; omitted kinds remain full-publication-only. */
  publicationScope?: PublicationScope;
  /** Extract concrete references from a parsed body for save and publish validation. */
  extractDependencies?: (body: Record<string, unknown>) => ExtractedContentDependency[];
}
