import type {
  ItemBaseAttack,
  ItemMechanicPreset,
  ItemMechanicPresetCatalog,
  ItemMechanicPresetPreflight,
} from "@apeyron-engineering/shared-types";
import type { Api } from "@/lib/api-client";

type ItemMechanicsPreflightInput = {
  presets: ItemMechanicPreset[];
  baseAttack?: ItemBaseAttack | null;
  expectedExtensionLockDigest: string;
  itemId?: string;
};

const mechanicsPath = (serverId: string) =>
  `/api/tenants/authoring/servers/${serverId}/item-mechanic-presets`;

export const getItemMechanics = (api: Api, serverId: string) =>
  api.get<ItemMechanicPresetCatalog>(mechanicsPath(serverId));

export const preflightItemMechanics = (api: Api, serverId: string, input: ItemMechanicsPreflightInput) =>
  api.post<ItemMechanicPresetPreflight>(`${mechanicsPath(serverId)}/preflight`, input);
