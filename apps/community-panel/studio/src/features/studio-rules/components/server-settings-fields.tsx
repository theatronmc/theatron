"use client";

import { useId, useState, type ReactNode } from "react";
import { Collapsible, CollapsibleChevron, NumberSubtle, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { type Control, type FieldPath } from "react-hook-form";
import { useTranslations } from "next-intl";
import type {
  Difficulty,
  ServerGameMode,
  ServerGameRules,
  ServerOperationalSettings,
} from "@apeyron-engineering/shared-types";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ResolvedCuratedRule } from "./curated-server-settings";

/** The base pack is edited through its own composition component. */
export interface ServerSettingsFormValues {
  difficulty: Difficulty;
  defaultGameMode: ServerGameMode;
  gameRules: ServerGameRules;
  operationalSettings: ServerOperationalSettings;
  bedrockSupport: boolean;
}

export function RuleSelect({
  control,
  name,
  label,
  options,
}: {
  control: Control<ServerSettingsFormValues>;
  name: FieldPath<ServerSettingsFormValues>;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="space-y-1.5">
          <p className="text-sm font-medium">{label}</p>
          <Select onValueChange={field.onChange} value={field.value as string}>
            <FormControl>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormItem>
      )}
    />
  );
}

export function RuleToggleTile({
  control,
  name,
  label,
}: {
  control: Control<ServerSettingsFormValues>;
  name: FieldPath<ServerSettingsFormValues>;
  label: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <div className="glass flex h-full min-h-[92px] items-center justify-between gap-4 rounded-2xl p-5">
          <span className="min-w-0 text-sm font-medium">{label}</span>
          <Switch
            checked={Boolean(field.value)}
            onCheckedChange={field.onChange}
            aria-label={label}
          />
        </div>
      )}
    />
  );
}

export function RuleNumberTile({
  control,
  name,
  label,
  min,
  max,
}: {
  control: Control<ServerSettingsFormValues>;
  name: FieldPath<ServerSettingsFormValues>;
  label: string;
  min?: number;
  max?: number;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <div className="glass flex h-full min-h-[92px] items-center justify-between gap-4 rounded-2xl p-5">
          <span className="min-w-0 text-sm font-medium">{label}</span>
          <Input
            type="number"
            step={1}
            min={min}
            max={max}
            value={Number(field.value)}
            onChange={(event) =>
              field.onChange(event.currentTarget.valueAsNumber)
            }
            aria-label={label}
            className="w-28"
          />
        </div>
      )}
    />
  );
}

export function CuratedRuleTile({
  control,
  rule,
}: {
  control: Control<ServerSettingsFormValues>;
  rule: ResolvedCuratedRule;
}) {
  const t = useTranslations("GameRules");
  const label = t(`rules.${rule.id}` as never);
  const name = `gameRules.${rule.key}` as FieldPath<ServerSettingsFormValues>;
  return rule.type === "boolean" ? (
    <RuleToggleTile control={control} name={name} label={label} />
  ) : (
    <RuleNumberTile control={control} name={name} label={label} />
  );
}

export function ServerSettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-background/40 rounded-[28px] p-4 sm:p-5">
      <div className="mb-4">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

export function CollapsibleSettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  return (
    <section className="bg-background/40 overflow-hidden rounded-[28px]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
        className="hover:bg-background/30 flex w-full items-center justify-between gap-4 p-4 text-left transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] sm:p-5"
      >
        <span className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-muted-foreground text-sm">{description}</p>
        </span>
        <CollapsibleChevron open={open} className="text-muted-foreground shrink-0" />
      </button>
      {/* Lazy: a closed section mounts no tiles, as with the old unmount, and the body grows with the
          shared accordion instead of framer. */}
      <Collapsible
        id={bodyId}
        open={open}
        lazy
        innerClassName="grid grid-cols-1 gap-4 px-4 pb-4 sm:grid-cols-2 sm:px-5 sm:pb-5 lg:grid-cols-3"
      >
        {children}
      </Collapsible>
    </section>
  );
}

export function HeroStat({
  label,
  value,
  number,
}: {
  label: string;
  value?: string;
  number?: { value: number; format: (n: number) => string };
}) {
  return (
    <div className="space-y-0.5">
      <p className="text-foreground/60 text-[11px] tracking-[0.14em] uppercase">
        {label}
      </p>
      <p className="text-foreground text-2xl font-semibold">
        {number ? <NumberSubtle value={number.value} format={number.format} /> : <TextSwap variant="soft" value={value} />}
      </p>
    </div>
  );
}

export function GameRulesSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 [&_[data-slot=skeleton]]:animate-none">
      <Skeleton className="-mx-4 -mt-8 h-[360px] shrink-0 rounded-none sm:-mx-8 sm:-mt-10 md:mx-0 md:mt-0 md:rounded-[28px]" />
      <Skeleton className="h-[152px] shrink-0 rounded-[28px]" />
      <Skeleton className="min-h-[240px] flex-1 rounded-[28px]" />
    </div>
  );
}
