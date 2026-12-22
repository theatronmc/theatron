import { ArrayUnique, IsArray, IsUUID } from "class-validator";

export class SetServerToolsDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  toolIds: string[];
}
