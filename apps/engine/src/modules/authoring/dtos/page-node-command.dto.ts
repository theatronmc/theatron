import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  IsUUID,
  IsString,
  IsOptional,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { z } from "zod";
import {
  CHAPTER_COLORS,
  CHAPTER_ICONS,
  FLOW_BOOK_CANVAS_LIMITS,
  PAGE_NODE_COMMAND_LIMIT,
  type BookCommand,
  type PageNodeCommandRequest,
  type PageNodeCommand,
} from "@apeyron-engineering/shared-types";

const identity = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() === value);
const coordinate = z.number().min(-FLOW_BOOK_CANVAS_LIMITS.coordinate).max(FLOW_BOOK_CANVAS_LIMITS.coordinate);
const authoringMetadata = z
  .object({ expandedObjective: z.object({ questNodeId: identity, objectiveNodeId: identity }).strict() })
  .strict();
const config = z.record(z.string(), z.unknown());
const chapterStyle = { color: z.enum(CHAPTER_COLORS).optional(), icon: z.enum(CHAPTER_ICONS).optional() };

export const pageNodeCommandsSchema = z
  .array(
    z.discriminatedUnion("type", [
      z
        .object({
          type: z.literal("node.instantiate"),
          temporaryId: z.string().regex(/^\$[a-zA-Z0-9_-]{1,64}$/),
          nodeType: identity,
          config,
          x: coordinate,
          y: coordinate,
        })
        .strict(),
      z
        .object({
          type: z.literal("node.create"),
          node: z
            .object({
              id: identity,
              nodeType: identity,
              config,
              authoringMetadata: authoringMetadata.optional(),
              x: coordinate,
              y: coordinate,
            })
            .strict(),
        })
        .strict(),
      z.object({ type: z.literal("node.configure"), nodeId: identity, config }).strict(),
      z
        .object({ type: z.literal("node.metadata"), nodeId: identity, authoringMetadata: authoringMetadata.nullable() })
        .strict(),
      z.object({ type: z.literal("node.position"), nodeId: identity, x: coordinate, y: coordinate }).strict(),
      z.object({ type: z.literal("node.remove"), nodeId: identity }).strict(),
      z
        .object({
          type: z.literal("edge.instantiate"),
          temporaryId: z.string().regex(/^\$[a-zA-Z0-9_-]{1,64}$/),
          edge: z
            .object({
              source: identity,
              target: identity,
              sourcePort: identity,
              targetPort: identity,
              waitSeconds: z.number().min(0).optional(),
            })
            .strict(),
        })
        .strict(),
      z
        .object({
          type: z.literal("edge.connect"),
          edge: z
            .object({
              id: identity,
              source: identity,
              target: identity,
              sourcePort: identity,
              targetPort: identity,
              waitSeconds: z.number().min(0).optional(),
            })
            .strict(),
        })
        .strict(),
      z.object({ type: z.literal("edge.remove"), edgeId: identity }).strict(),
      z
        .object({
          type: z.literal("page.viewport"),
          viewport: z
            .object({
              x: coordinate,
              y: coordinate,
              zoom: z.number().min(FLOW_BOOK_CANVAS_LIMITS.minZoom).max(FLOW_BOOK_CANVAS_LIMITS.maxZoom),
            })
            .strict(),
        })
        .strict(),
    ]),
  )
  .min(1)
  .max(PAGE_NODE_COMMAND_LIMIT);

export const pageNodeCreationCommandsSchema = z.array(pageNodeCommandsSchema.element).max(PAGE_NODE_COMMAND_LIMIT);

export class PageNodeCommandDto implements PageNodeCommandRequest {
  @IsUUID()
  requestId: string;

  @IsUUID()
  pageId: string;

  @IsInt()
  @Min(1)
  expectedPageRevision: number;

  @IsInt()
  @Min(1)
  expectedBookRevision: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PAGE_NODE_COMMAND_LIMIT)
  @Type(() => Object)
  @IsObject({ each: true })
  commands: PageNodeCommand[];
}

class PageCommandBatchEntryDto {
  @IsUUID() pageId: string;
  @IsInt() @Min(1) expectedPageRevision: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PAGE_NODE_COMMAND_LIMIT)
  @Type(() => Object)
  @IsObject({ each: true })
  commands: PageNodeCommand[];
}

class PageCommandCreateDto {
  @IsString() @MaxLength(128) temporaryId: string;
  @IsString() @MaxLength(160) label: string;
  @IsOptional() @IsString() @MaxLength(128) chapterId: string | null;
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Object)
  @IsInt()
  @Min(0)
  @Max(1024)
  index?: number;
  @IsArray()
  @ArrayMaxSize(PAGE_NODE_COMMAND_LIMIT)
  @Type(() => Object)
  @IsObject({ each: true })
  commands: PageNodeCommand[];
}

export const bookCommandsSchema = z
  .array(
    z.discriminatedUnion("type", [
      z
        .object({
          type: z.literal("chapter.create"),
          temporaryId: identity,
          label: z.string().trim().min(1).max(160),
          ...chapterStyle,
        })
        .strict(),
      z
        .object({ type: z.literal("chapter.rename"), chapterId: identity, label: z.string().trim().min(1).max(160) })
        .strict(),
      z.object({ type: z.literal("chapter.style"), chapterId: identity, ...chapterStyle }).strict(),
      z
        .object({ type: z.literal("chapter.move"), chapterId: identity, index: z.number().int().min(0).max(1024) })
        .strict(),
      z.object({ type: z.literal("chapter.remove"), chapterId: identity }).strict(),
      z
        .object({
          type: z.literal("page.remove"),
          pageId: z.uuid(),
          expectedPageRevision: z.number().int().min(1),
        })
        .strict(),
      z
        .object({
          type: z.literal("page.rename"),
          pageId: z.uuid(),
          label: z.string().trim().min(1).max(160),
          expectedPageRevision: z.number().int().min(1),
        })
        .strict(),
      z
        .object({
          type: z.literal("page.move"),
          pageId: z.uuid(),
          chapterId: identity.nullable(),
          index: z.number().int().min(0).max(1024),
        })
        .strict(),
    ]),
  )
  .max(256);

export class PageNodeCommandBatchDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(256)
  @Type(() => Object)
  @IsObject({ each: true })
  bookCommands?: BookCommand[];
  @IsUUID() requestId: string;
  @IsInt() @Min(0) expectedBookRevision: number;
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => PageCommandBatchEntryDto)
  pages: PageCommandBatchEntryDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => PageCommandCreateDto)
  createPages?: PageCommandCreateDto[];
}
