import { IsInt, IsObject, Min } from "class-validator";

export class SavePermissionDraftDto {
  @IsInt()
  @Min(0)
  expectedLockVersion: number;

  @IsObject()
  draft: Record<string, unknown>;
}
