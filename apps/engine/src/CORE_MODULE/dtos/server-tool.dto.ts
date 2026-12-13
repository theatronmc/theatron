import { ArrayUnique, IsArray, IsUUID } from "class-validator";

/**
 * Grant a platform capability to one of the tenant's servers.
 *
 * The set is sent whole rather than one grant at a time: the UI is a checkbox list, and
 * add-one/remove-one round-trips let a half-applied state be observed by the plugin
 * between calls.
 */
export class SetServerToolsDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  toolIds: string[];
}
