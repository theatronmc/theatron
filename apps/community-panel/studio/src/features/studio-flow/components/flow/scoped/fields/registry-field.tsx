import { useState } from "react";
import { useTranslations } from "next-intl";
import { AuthoringPickerDialog, type AuthoringPickerItem } from "@/features/authoring-kernel/public";
import { Button } from "@/components/ui/button";

export function RegistryField({
  label,
  pickerTitle,
  value,
  options,
  placeholder,
  onChange,
  showTechnicalId = false,
}: {
  label: string;
  pickerTitle: string;
  value: string;
  options: ReadonlyArray<{ value: string; label?: string }>;
  placeholder: string;
  onChange: (value: string) => void;
  showTechnicalId?: boolean;
}) {
  const t = useTranslations("FlowScoped");
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <div className="space-y-3">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full justify-start rounded-full px-4 py-1 text-left text-sm font-normal hover:bg-surface-raised"
        onClick={() => setOpen(true)}
      >
        <span className="min-w-0">
          <span className="block truncate text-sm">
            {selected?.label ?? selected?.value ?? placeholder}
          </span>
          {showTechnicalId && selected?.label ? (
            <span className="text-muted-foreground block truncate text-[11px]">
              {selected.value}
            </span>
          ) : null}
        </span>
      </Button>
      <AuthoringPickerDialog
        open={open}
        title={pickerTitle}
        searchPlaceholder={placeholder}
        emptyLabel={t("fields.registryEmpty")}
        groupOrder={["Minecraft"]}
        items={options.map(
          (
            option,
          ): AuthoringPickerItem<{ value: string; label?: string }> => ({
            id: option.value,
            label: option.label ?? option.value,
            hint: showTechnicalId
              ? option.label
                ? option.value
                : t("fields.registryEntry")
              : "",
            group: "Minecraft",
            value: option,
          }),
        )}
        onPick={(option) => {
          onChange(option.value);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}
