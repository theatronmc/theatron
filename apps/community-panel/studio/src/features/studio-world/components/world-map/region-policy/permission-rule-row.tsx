import { useTranslations } from "next-intl";
import { type PermissionDraft, type RegionPermissionRule } from "@apeyron-engineering/shared-types";
import { MultiCombobox } from "@/components/ui/combobox";
import { type StateSpec } from "@/features/studio-world/components/world-map/region-policy-catalog";
import { RegionPermissionModeSwitch } from "@/features/studio-world/components/world-map/region-policy/permission-mode-switch";
import { PermissionChoiceSwitch } from "@/features/studio-world/components/world-map/region-policy/permission-choice-switch";

export function PermissionRuleRow({
  spec,
  value,
  permissionDraft,
  parentLabel,
  onChange,
}: {
  spec: StateSpec;
  value: RegionPermissionRule;
  permissionDraft?: PermissionDraft;
  parentLabel?: string;
  onChange: (value: RegionPermissionRule) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const label = t(`field.${spec.field}`);
  const roles = permissionDraft?.roles ?? [];
  const tracks = permissionDraft?.tracks ?? [];
  const roleItems = roles.map((role) => ({
    value: role.id,
    label: role.displayName,
  }));
  const minimumRank = value.mode === "roles" ? value.minimumRank : undefined;
  const selectedTrack = tracks.find(
    (track) => track.id === minimumRank?.trackId,
  );
  const rankedRoles = (selectedTrack?.roleIds ?? [])
    .map((roleId) => roles.find((role) => role.id === roleId))
    .filter((role) => role !== undefined);

  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_max-content] md:items-center">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {spec.help ? (
          <p className="text-muted-foreground text-xs">{t(`help.${spec.field}` as never)}</p>
        ) : null}
      </div>
      <RegionPermissionModeSwitch
        label={label}
        value={value.mode}
        parentLabel={parentLabel}
        onChange={(mode) => {
          if (mode === "roles") {
            onChange({ mode, roleIds: [] });
          } else {
            onChange({ mode: mode as "inherit" | "everyone" | "nobody" });
          }
        }}
      />
      {value.mode === "roles" ? (
        <div className="grid gap-3 md:col-span-2">
          <MultiCombobox
            items={roleItems}
            values={value.roleIds}
            onValuesChange={(roleIds) => onChange({ ...value, roleIds })}
            placeholder={t("roles.select")}
            searchPlaceholder={t("roles.search")}
            emptyMessage={t("roles.empty")}
            ariaLabel={t("roles.whoCan", { field: label })}
          />
          {tracks.length > 0 ? (
            <div className="grid gap-3">
              <PermissionChoiceSwitch
                label={t("roles.minimumTrack", { field: label })}
                value={value.minimumRank?.trackId ?? "none"}
                options={[
                  { value: "none", label: t("roles.none") },
                  ...tracks.map((track) => ({
                    value: track.id,
                    label: track.displayName,
                  })),
                ]}
                onChange={(trackId) => {
                  if (trackId === "none") {
                    onChange({ mode: "roles", roleIds: value.roleIds });
                    return;
                  }
                  const minimumRoleId = tracks.find(
                    (track) => track.id === trackId,
                  )?.roleIds[0];
                  onChange(
                    minimumRoleId
                      ? { ...value, minimumRank: { trackId, minimumRoleId } }
                      : value,
                  );
                }}
              />
              {value.minimumRank ? (
                <PermissionChoiceSwitch
                  label={t("roles.minimumRole", { field: label })}
                  value={value.minimumRank.minimumRoleId}
                  options={rankedRoles.map((role) => ({
                    value: role.id,
                    label: role.displayName,
                  }))}
                  onChange={(minimumRoleId) =>
                    onChange({
                      ...value,
                      minimumRank: {
                        trackId: value.minimumRank!.trackId,
                        minimumRoleId,
                      },
                    })
                  }
                />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
