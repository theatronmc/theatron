import { z } from "zod";
import {
  CHAPTER_COLORS,
  CHAPTER_ICONS,
  CONTENT_KIND,
  FLOW_BOOK_MAX_ALL_PAGES,
  FLOW_BOOK_MAX_CHAPTERS,
  RESERVED_CHAPTER_LABELS,
  RESERVED_CHAPTERS,
} from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const page = z
  .object({
    id: z.string().uuid(),
    label: z.string().min(1).max(160),
    chapterId: z.string().uuid().nullable(),
  })
  .strict();

const chapter = z
  .object({
    id: z.string().uuid(),
    label: z.string().min(1).max(160),
    reserved: z.enum(RESERVED_CHAPTERS).optional(),
    color: z.enum(CHAPTER_COLORS).optional(),
    icon: z.enum(CHAPTER_ICONS).optional(),
  })
  .strict();

const schema = z
  .object({
    schemaVersion: z.literal(1),
    chapters: z.array(chapter).max(FLOW_BOOK_MAX_CHAPTERS),
    pages: z.array(page).max(FLOW_BOOK_MAX_ALL_PAGES),
  })
  .strict()
  .superRefine((book, context) => {
    const chapterIds = new Set<string>();
    book.chapters.forEach((entry, index) => {
      if (chapterIds.has(entry.id)) {
        context.addIssue({
          code: "custom",
          path: ["chapters", index, "id"],
          message: "Flow Chapter ids must be unique.",
        });
      }
      chapterIds.add(entry.id);
      if (entry.reserved && book.chapters.findIndex((other) => other.reserved === entry.reserved) !== index) {
        context.addIssue({
          code: "custom",
          path: ["chapters", index, "reserved"],
          message: `The Flow Book has only one ${RESERVED_CHAPTER_LABELS[entry.reserved]} chapter.`,
        });
      }
      if (entry.reserved && (entry.color || entry.icon)) {
        context.addIssue({
          code: "custom",
          path: ["chapters", index, entry.color ? "color" : "icon"],
          message: `The ${RESERVED_CHAPTER_LABELS[entry.reserved]} chapter has a fixed colour and icon.`,
        });
      }
    });
    const pageIds = new Set<string>();
    book.pages.forEach((entry, index) => {
      if (pageIds.has(entry.id)) {
        context.addIssue({
          code: "custom",
          path: ["pages", index, "id"],
          message: "Flow Page ids must be unique.",
        });
      }
      if (entry.chapterId !== null && !chapterIds.has(entry.chapterId)) {
        context.addIssue({
          code: "custom",
          path: ["pages", index, "chapterId"],
          message: "The given Flow Chapter does not exist.",
        });
      }
      pageIds.add(entry.id);
    });
  });

export const flowBookKind: ContentKindSpec = {
  kind: CONTENT_KIND.FLOW_BOOK,
  label: "Flow Book",
  hint: "Server-scoped index of independent Flow Pages",
  schemaVersion: 1,
  requiredCapabilities: [],
  allowedOwners: ["component"],
  schema,
};
