"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function SettingSelect({
  id,
  helpId,
  value,
  placeholder,
  options,
  disabled,
  clearLabel,
  onChange,
}: Readonly<{
  id: string;
  helpId?: string;
  value: string | null;
  placeholder: string;
  options: readonly { value: string; label: string }[];
  disabled: boolean;
  clearLabel?: string;
  onChange: (value: string | null) => void;
}>) {
  return (
    <Select
      value={value === null ? "" : `option:${value}`}
      disabled={disabled}
      onValueChange={(next) => onChange(next === "unset" ? null : next.slice("option:".length))}
    >
      <SelectTrigger id={id} aria-describedby={helpId} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent align="start">
        {clearLabel !== undefined ? <SelectItem value="unset">{clearLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={`option:${option.value}`}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
