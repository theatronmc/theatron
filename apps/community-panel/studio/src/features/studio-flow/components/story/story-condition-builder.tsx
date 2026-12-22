"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronsUpDown, Plus, Search } from "lucide-react";
import type { StoryCondition, StoryOperand, StoryScalar } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { COMBOBOX_POPOVER_PROPS } from "@/components/ui/combobox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { StoryNumberInput } from "./story-number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  compatibleStoryOperators,
  defaultStoryCondition,
  initialStoryValue,
  storyPickerResources,
  type StoryAuthoringResource,
  type StoryComparisonOperator,
  type StoryResourceCreationRequest,
} from "./story-authoring-model";

function referencedKey(operand: StoryOperand): string | undefined {
  if (operand.kind === "variable") return operand.variableKey;
  return operand.kind === "external" ? operand.externalKey : undefined;
}

export function StoryConditionBuilder({
  value,
  resources,
  allowExternal = false,
  onChange,
  onCreateResource,
  label: labelProp,
  comparisonOnly = false,
}: Readonly<{
  value?: StoryCondition;
  resources: StoryAuthoringResource[];
  allowExternal?: boolean;
  onChange: (value: StoryCondition | undefined) => void;
  onCreateResource?: (request: StoryResourceCreationRequest) => void;
  label?: string;
  comparisonOnly?: boolean;
}>) {
  const t = useTranslations("StoryConditions");
  const label = labelProp ?? t("condition");
  const compatible = resources.filter((resource) => allowExternal || resource.kind === "variable");
  const createAndUse = () =>
    onCreateResource?.({
      allowExternal,
      allowedTypes: ["boolean", "integer", "decimal", "enum"],
      allowedScopes: ["player", "server"],
      useResource: (resource) => onChange(defaultStoryCondition(resource.key, resource.type, resource.kind)),
    });
  if (!value)
    return (
      <div className="bg-background/30 rounded-sm p-3">
        <ConditionResourcePicker
          resources={compatible}
          label={label}
          onSelect={(resource) => onChange(defaultStoryCondition(resource.key, resource.type, resource.kind))}
          onCreate={onCreateResource ? createAndUse : undefined}
        />
      </div>
    );
  return (
    <div className="bg-background/30 space-y-3 rounded-sm p-3" aria-label={label}>
      <p className="text-muted-foreground text-xs font-medium">{label}</p>
      <ConditionBranch
        value={value}
        resources={compatible}
        path="root"
        comparisonOnly={comparisonOnly}
        onCreateResource={onCreateResource}
        allowExternal={allowExternal}
        onChange={onChange}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => onChange(undefined)}
      >
        {t("removeCondition")}
      </Button>
    </div>
  );
}

function ConditionBranch({
  value,
  resources,
  path,
  onCreateResource,
  allowExternal,
  onChange,
  comparisonOnly = false,
}: Readonly<{
  comparisonOnly?: boolean;
  value: StoryCondition;
  resources: StoryAuthoringResource[];
  path: string;
  onCreateResource?: (request: StoryResourceCreationRequest) => void;
  allowExternal: boolean;
  onChange: (value: StoryCondition) => void;
}>) {
  const t = useTranslations("StoryConditions");
  if (value.op === "and" || value.op === "or")
    return (
      <fieldset className="bg-surface-raised/55 space-y-3 rounded-2xl p-3">
        <legend className="px-1 text-xs font-semibold">{value.op === "and" ? t("allTrue") : t("oneEnough")}</legend>
        {value.conditions.map((child, index) => (
          <ConditionBranch
            key={index}
            value={child}
            resources={resources}
            path={`${path}.${index}`}
            onCreateResource={onCreateResource}
            allowExternal={allowExternal}
            onChange={(next) =>
              onChange({
                ...value,
                conditions: value.conditions.map((item, childIndex) => (childIndex === index ? next : item)),
              })
            }
          />
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-primary"
          onClick={() =>
            resources[0] &&
            onChange({
              ...value,
              conditions: [
                ...value.conditions,
                defaultStoryCondition(resources[0].key, resources[0].type, resources[0].kind),
              ],
            })
          }
        >
          {t("addAnother")}
        </Button>
      </fieldset>
    );
  if (value.op === "not")
    return (
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium">{t("excluded")}</legend>
        <ConditionBranch
          value={value.condition}
          resources={resources}
          path={`${path}.not`}
          onCreateResource={onCreateResource}
          allowExternal={allowExternal}
          onChange={(condition) => onChange({ op: "not", condition })}
        />
      </fieldset>
    );
  const comparison = value as Extract<StoryCondition, { left: StoryOperand }>;
  const selectedKey = referencedKey(comparison.left);
  const selected = resources.find((resource) => resource.key === selectedKey) ?? resources[0];
  const operators = compatibleStoryOperators(selected?.type ?? "boolean");
  const literal =
    comparison.right.kind === "literal" ? comparison.right.value : initialStoryValue(selected?.type ?? "boolean");
  const rightKey = referencedKey(comparison.right);
  const rightResources = resources.filter((resource) => resource.type === selected?.type);
  const rightSource = rightResources[0] ?? selected;
  const rightOperand = rightSource ? operandFor(rightSource) : undefined;
  const selectResource = (key: string) => {
    const resource = resources.find((item) => item.key === key);
    if (!resource) return;
    onChange(defaultStoryCondition(resource.key, resource.type, resource.kind));
  };
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-condition-path={path}>
      <Select value={selectedKey} onValueChange={selectResource}>
        <SelectTrigger className="w-full" aria-label={t("source")}>
          <SelectValue placeholder={t("chooseState")} />
        </SelectTrigger>
        <SelectContent>
          {resources.map((resource) => (
            <SelectItem key={resource.key} value={resource.key}>
              {resource.label}
              {resource.kind === "external" ? t("pluginSuffix") : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={comparison.op}
        onValueChange={(op) => onChange({ ...comparison, op: op as StoryComparisonOperator })}
      >
        <SelectTrigger className="w-full" aria-label={t("operator")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {operators.map((op) => (
            <SelectItem key={op} value={op}>
              {t(`operators.${op}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={comparison.right.kind === "literal" ? "literal" : "resource"}
        onValueChange={(kind) =>
          onChange({
            ...comparison,
            right:
              kind === "literal"
                ? {
                    kind: "literal",
                    value: selected?.enumValues?.[0] ?? initialStoryValue(selected?.type ?? "boolean"),
                  }
                : (rightOperand ?? comparison.right),
          })
        }
      >
        <SelectTrigger className="w-full" aria-label={t("rightType")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="literal">{t("fixedAnswer")}</SelectItem>
          <SelectItem value="resource" disabled={!rightResources.length}>
            {t("anotherState")}
          </SelectItem>
        </SelectContent>
      </Select>
      {comparison.right.kind === "literal" ? (
        <LiteralInput
          type={selected?.type ?? "boolean"}
          value={literal}
          enumValues={selected?.enumValues}
          onChange={(next) => onChange({ ...comparison, right: { kind: "literal", value: next } })}
        />
      ) : (
        <Select
          value={rightKey}
          onValueChange={(key) => {
            const resource = rightResources.find((candidate) => candidate.key === key);
            if (resource) onChange({ ...comparison, right: operandFor(resource) });
          }}
        >
          <SelectTrigger className="w-full" aria-label={t("otherState")}>
            <SelectValue placeholder={t("chooseState")} />
          </SelectTrigger>
          <SelectContent>
            {rightResources.map((resource) => (
              <SelectItem key={resource.key} value={resource.key}>
                {resource.label}
                {resource.kind === "external" ? t("pluginSuffix") : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <div className="flex flex-wrap gap-1 sm:col-span-2">
        {onCreateResource ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-primary"
            onClick={() =>
              onCreateResource({
                allowExternal,
                allowedTypes: ["boolean", "integer", "decimal", "enum"],
                allowedScopes: ["player", "server"],
                useResource: (resource) => onChange(defaultStoryCondition(resource.key, resource.type, resource.kind)),
              })
            }
          >
            {t("createState")}
          </Button>
        ) : null}
        {!comparisonOnly ? (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onChange({ op: "and", conditions: [comparison, comparison] })}
            >
              {t("alsoRequire")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onChange({ op: "or", conditions: [comparison, comparison] })}
            >
              {t("acceptAlternative")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onChange({ op: "not", condition: comparison })}
            >
              {t("excludeCase")}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function ConditionResourcePicker({
  resources,
  onSelect,
  onCreate,
  label: labelProp,
  compact = false,
}: Readonly<{
  resources: StoryAuthoringResource[];
  onSelect: (resource: StoryAuthoringResource) => void;
  onCreate?: () => void;
  label?: string;
  compact?: boolean;
}>) {
  const t = useTranslations("StoryConditions");
  const label = labelProp ?? t("whatMustBeTrue");
  const [search, setSearch] = useState("");
  if (compact)
    return (
      <CompactConditionResourcePicker resources={resources} onSelect={onSelect} onCreate={onCreate} label={label} />
    );

  const normalizedSearch = search.trim().toLowerCase();
  const visible = resources.filter((resource) => resource.label.toLowerCase().includes(normalizedSearch));

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{label}</p>
      {resources.length ? (
        <label className="relative block">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            aria-label={t("searchStatesAria")}
            className="pl-9"
            placeholder={t("searchExisting")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      ) : null}
      {visible.length ? (
        <div className="space-y-2">
          {visible.map((resource) => (
            <button
              key={resource.key}
              type="button"
              className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-16 w-full items-center rounded-2xl p-3 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
              onClick={() => onSelect(resource)}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{resource.label}</span>
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t(`types.${resource.type}`)} · {t(`scopes.${resource.scope}`)}
                  {resource.kind === "external" ? t("pluginSuffix") : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">{resources.length ? t("noMatch") : t("noneCompatible")}</p>
      )}
      {onCreate ? (
        <Button type="button" variant="ghost" className="text-primary" onClick={onCreate}>
          {t("createState")}
        </Button>
      ) : null}
    </div>
  );
}

function CompactConditionResourcePicker({
  resources,
  onSelect,
  onCreate,
  label,
}: Readonly<{
  resources: StoryAuthoringResource[];
  onSelect: (resource: StoryAuthoringResource) => void;
  onCreate?: () => void;
  label: string;
}>) {
  const t = useTranslations("StoryConditions");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const listId = useId();
  const normalizedSearch = search.trim().toLowerCase();
  const visible = storyPickerResources(resources, search);

  const close = () => {
    setOpen(false);
    setSearch("");
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <Popover
        {...COMBOBOX_POPOVER_PROPS}
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            className="bg-surface-raised focus-visible:ring-ring/50 flex h-11 w-full items-center justify-between gap-2 rounded-[28px] px-4 py-2 text-left text-sm outline-none focus-visible:ring-[3px]"
          >
            <span className="text-muted-foreground truncate">{t("chooseStateEllipsis")}</span>
            <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          id={listId}
          align="start"
          className="glass z-[120] w-[var(--radix-popover-trigger-width)] rounded-[28px] border-0 p-2 shadow-float"
        >
          <Command shouldFilter={false} className="rounded-md bg-transparent">
            <CommandInput
              aria-label={t("searchStatesAria")}
              placeholder={t("searchStates")}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              <CommandEmpty>{resources.length ? t("noMatch") : t("noneCompatible")}</CommandEmpty>
              {visible.length ? (
                <CommandGroup heading={normalizedSearch ? t("results") : t("recent")}>
                  {visible.map((resource) => (
                    <CommandItem
                      key={resource.key}
                      value={resource.key}
                      onSelect={() => {
                        onSelect(resource);
                        close();
                      }}
                      className="min-h-14 rounded-sm data-[selected=true]:text-foreground"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{resource.label}</span>
                        <span className="text-muted-foreground mt-0.5 block text-xs">
                          {t(`types.${resource.type}`)} · {t(`scopes.${resource.scope}`)}
                          {resource.kind === "external" ? t("pluginSuffix") : ""}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
              {onCreate ? (
                <CommandGroup className="border-border border-t pt-1">
                  <CommandItem
                    value="__create-story-state__"
                    onSelect={() => {
                      close();
                      onCreate();
                    }}
                    className="text-primary min-h-11 justify-center rounded-sm data-[selected=true]:text-primary"
                  >
                    <Plus className="size-4" /> {t("createState")}
                  </CommandItem>
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function operandFor(resource: StoryAuthoringResource): StoryOperand {
  return resource.kind === "variable"
    ? { kind: "variable", variableKey: resource.key }
    : { kind: "external", externalKey: resource.key };
}

function LiteralInput({
  type,
  value,
  enumValues,
  onChange,
}: Readonly<{
  type: StoryAuthoringResource["type"];
  value: StoryScalar;
  enumValues?: string[];
  onChange: (value: StoryScalar) => void;
}>) {
  const t = useTranslations("StoryConditions");
  if (type === "boolean")
    return (
      <Select value={String(value)} onValueChange={(next) => onChange(next === "true")}>
        <SelectTrigger aria-label={t("value")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="true">{t("true")}</SelectItem>
          <SelectItem value="false">{t("false")}</SelectItem>
        </SelectContent>
      </Select>
    );
  if (type === "enum")
    return (
      <Select value={String(value)} onValueChange={onChange}>
        <SelectTrigger aria-label={t("value")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(enumValues ?? []).map((item) => (
            <SelectItem key={item} value={item}>
              {item}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  return <StoryNumberInput type={type} value={value} onChange={onChange} />;
}
