import { extensionStandardSchema } from "@apeyron-engineering/shared-types/extensions";
import { IsIn, IsInt, IsObject, Matches, Max, Min } from "class-validator";

export class ValidateExtensionEntryDto {
  @Matches(/^[a-f0-9]{64}$/) expectedLockDigest: string;
  @Matches(new RegExp(extensionStandardSchema.$defs.entry.properties.id.pattern)) entryId: string;
  @IsInt() @Min(1) @Max(1000000) revision: number;
  @IsIn(["server", "player", "group", "entity"]) scope: "server" | "player" | "group" | "entity";
  @IsObject() configuration: Record<string, unknown>;
}
