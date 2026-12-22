import { IsOptional, Matches, MaxLength } from "class-validator";
import { extensionStandardSchema } from "@apeyron-engineering/shared-types/extensions";

export class ExtensionNodeCatalogQuery {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedLockDigest?: string;
  @IsOptional()
  @MaxLength(128)
  @Matches(new RegExp(extensionStandardSchema.$defs.entry.properties.id.pattern))
  cursor?: string;
}

export class ExtensionEntryDetailQuery {
  @Matches(/^[a-f0-9]{64}$/) expectedLockDigest: string;
}
