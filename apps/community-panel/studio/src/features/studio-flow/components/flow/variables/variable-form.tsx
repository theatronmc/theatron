import { useTranslations } from "next-intl";
import { Plus, Save, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FlowSelect } from "@/features/studio-flow/components/flow/flow-select";
import type { StoryVariableBody, StoryValueScope, StoryValueType } from "@/features/studio-flow/components/story/story-authoring-model";
import { defaultStoryVariableBody } from "@/features/studio-flow/components/story/story-authoring-model";
import { ExternalVariableForm } from "@/features/studio-flow/components/flow/external-variable-form";
import { type VariableDraft, variableConstraints, validateVariableDraft, hasVariableErrors } from "@/features/studio-flow/components/flow/variables/variable-draft";
import { FieldError, ReadonlyField, VariableNumberField } from "@/features/studio-flow/components/flow/variables/fields";
import { typeLabel } from "@/features/studio-flow/components/flow/variables/variable-model";

export function VariableForm({
  draft,
  creating,
  generated,
  busy,
  dirty,
  onChange,
  onSave,
  onCancel,
}: {
  draft: VariableDraft;
  creating: boolean;
  generated: boolean;
  busy: boolean;
  dirty: boolean;
  onChange: (draft: VariableDraft) => void;
  onSave?: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("FlowVariables");
  if (draft.kind === "external-value") return <ExternalVariableForm
    label={draft.label}
    body={draft.body}
    creating={creating}
    busy={busy}
    dirty={dirty}
    onChange={(label, body) => onChange({ kind: "external-value", label, body })}
    onSave={onSave}
    onCancel={onCancel}
  />;
  const type = draft.body.type as StoryValueType;
  const scope = draft.body.scope as StoryValueScope;
  const constraints = variableConstraints(draft.body);
  const errors = validateVariableDraft(draft, t);
  const updateBody = (key: string, value: unknown) =>
    onChange({
      ...draft,
      body: { ...draft.body, [key]: value } as StoryVariableBody,
    });
  const updateConstraint = (key: string, value: unknown) =>
    updateBody("constraints", { ...constraints, [key]: value });
  const enumValues = Array.isArray(constraints.values)
    ? constraints.values.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hasVariableErrors(errors)) void onSave?.();
      }}
    >
      <fieldset disabled={busy} className="space-y-5">
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.name")}</span>
          <Input
            aria-label={t("form.name")}
            value={draft.label}
            onInput={(event) =>
              onChange({ ...draft, label: event.currentTarget.value })
            }
            autoFocus={creating}
          />
          {errors.name ? <FieldError message={errors.name} /> : null}
        </label>
        {creating ? (
          <label className="grid gap-2 text-sm">
            <span className="font-medium">{t("form.valueType")}</span>
            <FlowSelect
              ariaLabel={t("form.valueType")}
              value={type}
              options={[
                { value: "boolean", label: t("types.boolean") },
                { value: "integer", label: t("types.integer") },
                { value: "decimal", label: t("types.decimal") },
                { value: "enum", label: t("types.enumOption") },
              ]}
              onValueChange={(value) => {
                const nextBody = defaultStoryVariableBody(
                  value as StoryValueType,
                  scope,
                  typeof draft.body.publicAlias === "string"
                    ? draft.body.publicAlias
                    : undefined,
                );
                onChange({ ...draft, body: nextBody });
              }}
            />
            {errors.type ? <FieldError message={errors.type} /> : null}
          </label>
        ) : (
          <ReadonlyField
            label={t("form.valueType")}
            value={typeLabel(String(type), t)}
            locked
            error={errors.type}
          />
        )}
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.scope")}</span>
          <FlowSelect
            ariaLabel={t("form.scope")}
            value={scope}
            options={[
              { value: "player", label: t("scopes.player") },
              { value: "server", label: t("scopes.server") },
            ]}
            disabled={generated}
            onValueChange={(value) => updateBody("scope", value)}
          />
          {errors.scope ? <FieldError message={errors.scope} /> : null}
        </label>
        <label className="grid gap-2 text-xs font-medium">
          <span>{t("form.initialValue")}</span>
          {type === "boolean" ? (
            <FlowSelect
              ariaLabel={t("form.initialValue")}
              value={String(draft.body.initialValue)}
              options={[
                { value: "false", label: t("no") },
                { value: "true", label: t("yes") },
              ]}
              disabled={generated}
              onValueChange={(value) =>
                updateBody("initialValue", value === "true")
              }
            />
          ) : type === "enum" ? (
            <FlowSelect
              ariaLabel={t("form.initialValue")}
              value={String(draft.body.initialValue)}
              placeholder={t("form.chooseInitial")}
              options={enumValues.map((value) => ({ value, label: value }))}
              disabled={generated}
              onValueChange={(value) => updateBody("initialValue", value)}
            />
          ) : (
            <Input
              aria-label={t("form.initialValue")}
              type={type === "integer" ? "number" : "text"}
              value={String(draft.body.initialValue ?? "")}
              disabled={generated}
              onInput={(event) =>
                updateBody(
                  "initialValue",
                  type === "integer"
                    ? Number(event.currentTarget.value)
                    : event.currentTarget.value,
                )
              }
            />
          )}
          {errors.initialValue ? (
            <FieldError message={errors.initialValue} />
          ) : null}
        </label>
        {type === "integer" ? (
          <div className="grid grid-cols-2 gap-2">
            <VariableNumberField
              label={t("form.minimum")}
              value={constraints.min}
              error={errors.min}
              disabled={generated}
              onChange={(value) => updateConstraint("min", Number(value))}
            />
            <VariableNumberField
              label={t("form.maximum")}
              value={constraints.max}
              error={errors.max}
              disabled={generated}
              onChange={(value) => updateConstraint("max", Number(value))}
            />
          </div>
        ) : null}
        {type === "decimal" ? (
          <div className="grid grid-cols-2 gap-2">
            <VariableNumberField
              label={t("form.minimum")}
              value={constraints.min}
              error={errors.min}
              disabled={generated}
              onChange={(value) => updateConstraint("min", value)}
            />
            <VariableNumberField
              label={t("form.maximum")}
              value={constraints.max}
              error={errors.max}
              disabled={generated}
              onChange={(value) => updateConstraint("max", value)}
            />
            <VariableNumberField
              label={t("form.decimalPlaces")}
              value={constraints.scale}
              error={errors.scale}
              disabled={generated}
              onChange={(value) => updateConstraint("scale", Number(value))}
            />
          </div>
        ) : null}
        {type === "enum" ? (
          <EnumFields
            values={enumValues}
            error={errors.enumValues}
            disabled={generated}
            onChange={(values) => {
              onChange({
                ...draft,
                body: {
                  ...draft.body,
                  initialValue: values.includes(String(draft.body.initialValue))
                    ? draft.body.initialValue
                    : (values[0] ?? ""),
                  constraints: { ...constraints, values },
                } as StoryVariableBody,
              });
            }}
          />
        ) : null}
        <div className="flex flex-col gap-2 pt-1">
          <Button
            type="submit"
            className="w-full"
            disabled={busy || hasVariableErrors(errors) || (!creating && !dirty)}
          >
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
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={busy}
              onClick={onCancel}
            >
              {t("form.cancel")}
            </Button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

function EnumFields({
  values,
  error,
  disabled = false,
  onChange,
}: {
  values: string[];
  error?: string;
  onChange: (values: string[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("FlowVariables");
  return (
    <div className="bg-surface-raised/60 space-y-3 rounded-xs p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">{t("form.allowedValues")}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("form.addEnumValue")}
          disabled={disabled}
          onClick={() => onChange([...values, ""])}
        >
          <Plus />
        </Button>
      </div>
      {values.map((value, index) => (
        <div className="flex gap-2" key={`${index}-${value}`}>
          <Input
            aria-label={t("form.enumValue", { number: index + 1 })}
            value={value}
            disabled={disabled}
            onInput={(event) =>
              onChange(
                values.map((current, position) =>
                  position === index ? event.currentTarget.value : current,
                ),
              )
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("form.removeEnumValue", { number: index + 1 })}
            disabled={disabled}
            onClick={() =>
              onChange(values.filter((_, position) => position !== index))
            }
          >
            <X />
          </Button>
        </div>
      ))}
      {error ? <FieldError message={error} /> : null}
    </div>
  );
}
