"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { LivePlayerPermissionView } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { MultiCombobox } from "@/components/ui/combobox";
import { playerRoleOptions, playerRoleTrackControls } from "./player-permission-model";

type PlayerRoleIntent =
  | "player.permission.assign"
  | "player.permission.promote"
  | "player.permission.demote";

export function PlayerRoleManagement({
  value,
  disabled,
  dispatch,
}: {
  value?: LivePlayerPermissionView;
  disabled: boolean;
  dispatch: (
    type: PlayerRoleIntent,
    params: Record<string, unknown>,
    awaitSettlement?: boolean,
  ) => void;
}) {
  const t = useTranslations("MapPlayerRoles");
  if (!value) return null;

  const assignedRoleIds = new Set(value.directRoleIds);
  const availableRoleOptions = playerRoleOptions(value).filter(
    (role) => !assignedRoleIds.has(role.value),
  );

  return (
    <section className="space-y-3" aria-label={t("section")}>
      <MultiCombobox
        items={availableRoleOptions}
        values={[]}
        onValuesChange={(roleIds) => {
          const roleId = roleIds[0];
          if (roleId) dispatch("player.permission.assign", { roleId }, true);
        }}
        placeholder={t("addRole")}
        searchPlaceholder={t("searchRoles")}
        emptyMessage={t("noOtherRoles")}
        ariaLabel={t("addRole")}
        disabled={disabled || availableRoleOptions.length === 0}
      />

      {value.directRoles.length > 0 ? (
        <div className="space-y-2">
          {value.directRoles.map((role) => {
            const controls = playerRoleTrackControls(value, role.id);
            return (
              <div
                key={role.id}
                data-slot="player-role-row"
                data-role-id={role.id}
                className="bg-surface flex min-h-11 w-full items-center gap-2 rounded-full p-1"
              >
                {controls ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    aria-label={t("demote", { role: role.displayName })}
                    disabled={disabled || !controls.canDemote}
                    onClick={() => dispatch(
                      "player.permission.demote",
                      { trackId: controls.trackId },
                      true,
                    )}
                  >
                    <Minus aria-hidden />
                  </Button>
                ) : null}

                <span className="min-w-0 flex-1 truncate px-3 text-sm font-medium">
                  {role.displayName}
                </span>

                {controls ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    aria-label={t("promote", { role: role.displayName })}
                    disabled={disabled || !controls.canPromote}
                    onClick={() => dispatch(
                      "player.permission.promote",
                      { trackId: controls.trackId },
                      true,
                    )}
                  >
                    <Plus aria-hidden />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="py-5 text-center text-sm text-muted-foreground">
          {t("noDirectRoles")}
        </p>
      )}

      {value.readOnlyReason ? (
        <p className="text-xs text-muted-foreground">
          {t("readOnly")}
        </p>
      ) : null}
    </section>
  );
}
