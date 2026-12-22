import { IsIn } from "class-validator";

export class PermissionImportDecisionDto {
  @IsIn(["accepted", "declined"])
  decision: "accepted" | "declined";
}
