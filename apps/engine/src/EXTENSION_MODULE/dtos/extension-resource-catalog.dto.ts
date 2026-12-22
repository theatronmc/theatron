import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";
import { extensionStandardSchema } from "@apeyron-engineering/shared-types/extensions";

export class ExtensionResourceCatalogQuery {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(160)
  search?: string;

  @IsOptional() @Matches(new RegExp(extensionStandardSchema.$defs.resourceKey.pattern)) cursor?: string;
}

export class ExtensionResourceNamesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(128)
  @ArrayUnique()
  @Matches(new RegExp(extensionStandardSchema.$defs.resourceKey.pattern), { each: true })
  keys: string[];
}
