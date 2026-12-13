import { IsIn } from "class-validator";
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

/** `PUT /auth/me/detected-locale` — the language a client resolved from the system (ADR-0155 §9). */
export class DetectedLocaleDto {
  @IsIn(INTERFACE_LANGUAGES)
  locale: InterfaceLanguage;
}
