import type { ProductRequirement } from "../product-requirement";
import type { PortableChapterDocument } from "./chapter-document";

/** A tenant's library holds at most this many chapters (Sprint 153). */
export const CHAPTER_LIBRARY_MAX_ENTRIES = 200;

/** A chapter in the tenant's library, as the list shows it. */
export interface LibraryChapterSummary {
  id: string;
  label: string;
  pageCount: number;
  requirements: ProductRequirement[];
  createdAt: string;
}

export interface LibraryChapterDetail extends LibraryChapterSummary {
  document: PortableChapterDocument;
}

/** What installing a library chapter made in the server. */
export interface ChapterInstallResult {
  chapter: { id: string; label: string };
  pages: Array<{ id: string; label: string }>;
  /** Story variables created for the chapter; the server's identical ones were reused. */
  createdVariables: string[];
  /** Variables renamed because the server's own of that key differs: original key → new key. */
  renamedVariables: Record<string, string>;
  /** Public aliases left off the copied variables because a variable on the server publishes them. */
  unpublishedAliases: string[];
}
