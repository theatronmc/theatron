import { IsIn } from "class-validator";
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

export class DetectedLocaleDto {
  @IsIn(INTERFACE_LANGUAGES)
  locale: InterfaceLanguage;
}
