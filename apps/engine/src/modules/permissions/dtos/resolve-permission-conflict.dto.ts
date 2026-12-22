import { IsIn, IsInt } from "class-validator";
export class ResolvePermissionConflictDto {
  @IsInt() expectedLockVersion: number;
  @IsIn(["draft", "provider"]) choice: "draft" | "provider";
}
