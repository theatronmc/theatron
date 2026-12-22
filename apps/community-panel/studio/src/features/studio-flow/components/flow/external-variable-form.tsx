"use client";

import type { ExternalValueBody } from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Plus, Save } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { PlaceholderSuggestionInput } from "@/features/studio-flow/components/story/placeholder-suggestion-input";
import { FlowSelect } from "./flow-select";

export type FlowVariablesT = ReturnType<typeof useTranslations<"FlowVariables">>;

export type ExternalVariableFieldErrors = {
  name?: string;
  placeholder?: string;
  type?: string;
  scope?: string;
};

export function externalVariableFieldErrors(
  label: string,
  body: ExternalValueBody,
  t: FlowVariablesT,
): ExternalVariableFieldErrors {
  const errors: ExternalVariableFieldErrors = {};
  if (!label.trim()) errors.name = t("errors.nameRequired");
  if (!/^%[^%\r\n]{1,126}%$/.test(body.papiToken)) {
    errors.placeholder = t("errors.invalidPlaceholder");
  }
  if (!["boolean", "integer", "decimal"].includes(body.type)) {
    errors.type = t("errors.invalidType");
  }
  if (!["player", "server"].includes(body.scope)) {
    errors.scope = t("errors.invalidScope");
  }
  return errors;
}

export function validateExternalVariable(label: string, body: ExternalValueBody, t: FlowVariablesT): string | null {
  const errors = externalVariableFieldErrors(label, body, t);
  return errors.name ?? errors.placeholder ?? errors.type ?? errors.scope ?? null;
}

export function ExternalVariableForm({
  label,
  body,
  creating,
  busy,
  dirty = true,
  onChange,
  onSave,
  onCancel,
}: {
  label: string;
  body: ExternalValueBody;
  creating: boolean;
  busy: boolean;
  dirty?: boolean;
  onChange: (label: string, body: ExternalValueBody) => void;
  onSave?: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("FlowVariables");
  const [templatePending, setTemplatePending] = useState(false);
  const errors = externalVariableFieldErrors(label, body, t);
  const hasErrors = Object.keys(errors).length > 0 || templatePending;
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hasErrors) void onSave?.();
      }}
    >
      <fieldset disabled={busy} className="space-y-5">
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.name")}</span>
          <Input
            aria-label={t("form.name")}
            value={label}
            autoFocus={creating}
            onInput={(event) => onChange(event.currentTarget.value, body)}
          />
          {errors.name ? <p className="text-destructive-text text-xs">{errors.name}</p> : null}
        </label>
        <div className="grid gap-2 text-xs font-medium">
          <span>{t("form.placeholder")}</span>
          <PlaceholderSuggestionInput
            ariaLabel={t("form.placeholder")}
            placeholder="%player_level%"
            value={body.papiToken}
            error={errors.placeholder}
            onChange={(papiToken) => onChange(label, { ...body, papiToken })}
            onTemplatePendingChange={setTemplatePending}
          />
        </div>
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.valueType")}</span>
          <FlowSelect
            ariaLabel={t("form.valueType")}
            value={body.type}
            disabled={!creating}
            options={[
              { value: "boolean", label: t("types.boolean") },
              { value: "integer", label: t("types.integer") },
              { value: "decimal", label: t("types.decimal") },
            ]}
            onValueChange={(type) => onChange(label, { ...body, type: type as ExternalValueBody["type"] })}
          />
          {errors.type ? <p className="text-destructive-text text-xs">{errors.type}</p> : null}
        </label>
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.scope")}</span>
          <FlowSelect
            ariaLabel={t("form.scope")}
            value={body.scope}
            options={[
              { value: "player", label: t("scopes.player") },
              { value: "server", label: t("scopes.server") },
            ]}
            onValueChange={(scope) => onChange(label, { ...body, scope: scope as ExternalValueBody["scope"] })}
          />
          {errors.scope ? <p className="text-destructive-text text-xs">{errors.scope}</p> : null}
        </label>
        <div className="flex flex-col gap-2 pt-1">
          <Button type="submit" className="w-full" disabled={busy || hasErrors || (!creating && !dirty)}>
            {creating ? (
              <>
                <Plus /> {t("form.create")}
              </>
            ) : (
              <>
                <Save /> {t("form.save")}
              </>
            )}
          </Button>
          {creating && onCancel ? (
            <Button type="button" variant="ghost" className="w-full" onClick={onCancel}>
              {t("form.cancel")}
            </Button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}
