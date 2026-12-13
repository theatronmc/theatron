import { IsUUID } from "class-validator";

export class CreateCompositionScenarioRefDto {
  @IsUUID()
  scenarioVersionId: string;
}
