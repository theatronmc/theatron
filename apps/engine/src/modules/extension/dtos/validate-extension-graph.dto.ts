import { IsObject, Matches } from "class-validator";
export class ValidateExtensionGraphDto {
  @Matches(/^[a-f0-9]{64}$/) expectedLockDigest: string;
  @IsObject() graph: Record<string, unknown>;
}
