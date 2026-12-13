import { useTranslations } from "next-intl";
import { type RegionEntitySet } from "@apeyron-engineering/shared-types";
import { MultiCombobox } from "@/components/ui/combobox";
import { REGION_POLICY_ENTITY_OPTIONS } from "@/features/studio-world/components/world-map/region-policy-catalog";
import { ValueSelect } from "@/features/studio-world/components/world-map/region-policy/fields/value-select";

export function EntitySetField({
  label,
  help,
  fullRow = false,
  value,
  parentLabel,
  onChange,
}: {
  label: string;
  help?: string;
  fullRow?: boolean;
  value: RegionEntitySet;
  parentLabel?: string;
  onChange: (value: RegionEntitySet) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const selected = value.mode === "custom" ? value.entities : [];
  return (
    <div className="min-w-0 space-y-2">
      <ValueSelect
        label={label}
        help={help}
        fullRow={fullRow}
        value={value.mode}
        parentLabel={parentLabel}
        values={{ inherit: t("mode.inherit"), custom: t("entities.custom") }}
        onChange={(mode) =>
          onChange(
            mode === "custom"
              ? { mode, entities: selected }
              : { mode: "inherit" },
          )
        }
      />
      {value.mode === "custom" ? (
        <MultiCombobox
          items={REGION_POLICY_ENTITY_OPTIONS}
          values={selected}
          onValuesChange={(entities) =>
            onChange({ mode: "custom", entities: entities.toSorted() })
          }
          placeholder={t("entities.none")}
          searchPlaceholder={t("entities.search")}
          emptyMessage={t("entities.empty")}
          ariaLabel={label}
        />
      ) : null}
    </div>
  );
}
