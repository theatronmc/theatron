import { Transform } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsOptional, Matches, MaxLength } from "class-validator";
import { extensionStandardSchema } from "@apeyron-engineering/shared-types/extensions";

const entryRules = extensionStandardSchema.$defs.entry.properties;

const ENTRY_IDS_MAX = 64;

export class FlowPageExtensionCatalogQueryDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedLockDigest?: string;
  @IsOptional()
  @MaxLength(128)
  @Matches(new RegExp(entryRules.id.pattern))
  cursor?: string;

  @IsOptional()
  @Transform(({ value }) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((item) => String(item).split(","))
      .map((item) => item.trim())
      .filter(Boolean),
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(ENTRY_IDS_MAX)
  @MaxLength(128, { each: true })
  @Matches(new RegExp(entryRules.id.pattern), { each: true })
  entryIds?: string[];
}
