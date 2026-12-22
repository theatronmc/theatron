import type { z } from "zod";
import type {
  AuthoredReference,
  ContentDependencyDescriptor,
  PublicationScope,
} from "@apeyron-engineering/shared-types";

export interface ExtractedContentDependency extends ContentDependencyDescriptor {
  reference: AuthoredReference;
}

export interface ContentKindSpec {
  kind: string;
  label: string;
  hint: string;
  schemaVersion: number;
  schema: z.ZodType;
  allowedOwners?: Array<"definition" | "placement" | "component">;
  normalize?: (body: Record<string, unknown>) => Record<string, unknown>;
  requiredCapabilities: string[];
  singleton?: boolean;
  usesAsset?: boolean;
  dependencies?: ContentDependencyDescriptor[];
  publicationScope?: PublicationScope;
  extractDependencies?: (body: Record<string, unknown>) => ExtractedContentDependency[];
}
