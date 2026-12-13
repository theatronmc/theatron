import { useTranslations } from "next-intl";
import { type RegionPolicyMessage } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { ValueSelect } from "@/features/studio-world/components/world-map/region-policy/fields/value-select";

export function MessageField({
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
  value: RegionPolicyMessage;
  parentLabel?: string;
  onChange: (value: RegionPolicyMessage) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  return (
    <div className="min-w-0 space-y-2">
      <ValueSelect
        label={label}
        help={help}
        fullRow={fullRow}
        value={value.mode}
        parentLabel={parentLabel}
        values={{
          inherit: t("mode.inherit"),
          silent: t("message.silent"),
          custom: t("message.custom"),
        }}
        onChange={(mode) =>
          onChange(
            mode === "custom"
              ? { mode, text: "" }
              : ({ mode } as RegionPolicyMessage),
          )
        }
      />
      {value.mode === "custom" ? (
        <Input
          value={value.text}
          maxLength={240}
          onChange={(event) =>
            onChange({ mode: "custom", text: event.target.value })
          }
          aria-label={t("message.textLabel", { field: label })}
        />
      ) : null}
    </div>
  );
}
