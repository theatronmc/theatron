"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Crosshair, HeartPulse, Info, Search, Swords } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { RangeSlider } from "@/components/ui/range-slider";
import { Field, Panel, Segmented, ToggleRow } from "./sheet-parts";
import { cn } from "@/components/ui/utils";
import { MINECRAFT_MOBS, minecraftMobName } from "@/config/minecraft/minecraft-mobs";
import { ANY_HOSTILE, PLAYERS, STANCES, isArmed, type Goal } from "@/features/authoring-kernel/domain/inhabitant";

const AQUATIC_MOBS = new Set([
  "axolotl",
  "cod",
  "dolphin",
  "drowned",
  "elder_guardian",
  "glow_squid",
  "guardian",
  "nautilus",
  "pufferfish",
  "salmon",
  "squid",
  "tadpole",
  "tropical_fish",
  "turtle",
  "zombie_nautilus",
]);
const FLYING_MOBS = new Set([
  "allay",
  "bee",
  "blaze",
  "breeze",
  "ender_dragon",
  "ghast",
  "happy_ghast",
  "parrot",
  "phantom",
  "vex",
  "wither",
]);
const GOLEM_MOBS = new Set(["copper_golem", "iron_golem", "snow_golem"]);
const BOSS_MOBS = new Set(["ender_dragon", "warden", "wither"]);

const MOB_CATEGORY_ORDER = ["hostile", "animals", "aquatic", "flying", "bosses", "golem"] as const;

export function NpcGoalPanel({
  goal,
  crowdGoal,
  onChange,
  allowInherit = true,
  bare = false,
  title,
  collapsible = false,
  defaultOpen = true,
}: Readonly<{
  bare?: boolean;
  title?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** A null goal follows the crowd's orders. */
  goal: Goal | null;
  /** Crowd orders displayed while the NPC inherits them. */
  crowdGoal: Goal;
  onChange: (next: Goal | null) => void;
  /** Enable inheritance for NPCs that belong to a crowd. */
  allowInherit?: boolean;
}>) {
  const t = useTranslations("NpcGoal");
  const inheriting = allowInherit && goal === null;
  const effective = goal ?? crowdGoal;
  const armed = isArmed(effective);

  const set = <K extends keyof Goal>(key: K, value: Goal[K]) => onChange({ ...effective, [key]: value });

  const toggleTarget = (selector: string) => {
    const has = effective.targets.includes(selector);
    set("targets", has ? effective.targets.filter((target) => target !== selector) : [...effective.targets, selector]);
  };

  return (
    <Panel
      icon={Crosshair}
      title={title ?? t("objectives")}
      badge={armed ? t(`stances.${effective.stance}`) : undefined}
      bare={bare}
      collapsible={collapsible}
      defaultOpen={defaultOpen}
    >
      {allowInherit ? (
        <ToggleRow label={t("ownOrders")} hint={inheriting ? t("followsRegion") : t("notFollowsRegion")}>
          <Switch
            aria-label={t("ownOrdersAria")}
            checked={!inheriting}
            onCheckedChange={(own) => onChange(own ? { ...crowdGoal } : null)}
          />
        </ToggleRow>
      ) : null}

      <div className={cn("space-y-3", inheriting && "pointer-events-none opacity-50")}>
        <Field label={t("stance")}>
          <Segmented
            value={effective.stance}
            columns={3}
            onChange={(v) => {
              const stance = v;
              onChange({
                ...effective,
                stance,
                targets: effective.targets,
              });
            }}
            options={STANCES.map((s) => ({ value: s, label: t(`stances.${s}`) }))}
          />
        </Field>

        {effective.stance !== "ignore" ? (
          <>
            <TargetPicker selected={effective.targets} onToggle={toggleTarget} />

            <Field
              label={t("engagementRange", { count: effective.rangeBlocks })}
              hint={effective.stance === "defend" ? undefined : t("engagementHint")}
            >
              <RangeSlider
                min={1}
                max={48}
                step={1}
                value={effective.rangeBlocks}
                aria-label={t("rangeAria")}
                onChange={(e) => set("rangeBlocks", Number(e.target.value))}
              />
            </Field>

            <div className="border-border border-t pt-1">
              <ToggleRow label={t("canBeHurt")}>
                <Switch
                  aria-label={t("canBeHurt")}
                  checked={effective.vulnerable}
                  onCheckedChange={(v) => set("vulnerable", v)}
                />
              </ToggleRow>
              {effective.vulnerable ? (
                <>
                  <ToggleRow label={t("canRespawn")} hint={t("afterKilled")}>
                    <Switch
                      aria-label={t("canRespawn")}
                      checked={effective.respawnEnabled}
                      onCheckedChange={(v) => set("respawnEnabled", v)}
                    />
                  </ToggleRow>
                  {effective.respawnEnabled ? (
                    <Field label={t("respawnTime")}>
                      <Input
                        type="number"
                        min={1}
                        max={3600}
                        value={effective.respawnSeconds}
                        onChange={(event) =>
                          set("respawnSeconds", Math.max(1, Math.min(3600, Number(event.target.value) || 1)))
                        }
                      />
                    </Field>
                  ) : null}
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      {inheriting ? (
        <p className="text-muted-foreground mt-2 flex items-start gap-1.5 text-[10px]">
          <Info className="mt-px size-3 shrink-0" aria-hidden />
          <span>
            {isArmed(crowdGoal)
              ? t("followsRegionDetail", {
                  stance: t(`stances.${crowdGoal.stance}`).toLowerCase(),
                  targets: crowdGoal.targets.length,
                  range: crowdGoal.rangeBlocks,
                })
              : t("regionNoOrders")}
          </span>
        </p>
      ) : null}
    </Panel>
  );
}

function TargetPicker({ selected, onToggle }: Readonly<{ selected: string[]; onToggle: (selector: string) => void }>) {
  const t = useTranslations("NpcGoal");
  const [query, setQuery] = useState("");

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MINECRAFT_MOBS;
    return MINECRAFT_MOBS.filter((m) => m.key.includes(q) || minecraftMobName(m.key).toLowerCase().includes(q));
  }, [query]);
  const groupedMatches = useMemo(() => {
    const groups = new Map<string, (typeof MINECRAFT_MOBS)[number][]>();
    for (const category of MOB_CATEGORY_ORDER) groups.set(category, []);
    for (const mob of matches) {
      const category = mobCategory(mob);
      groups.set(category, [...(groups.get(category) ?? []), mob]);
    }
    return MOB_CATEGORY_ORDER.map((category) => ({ category, mobs: groups.get(category) ?? [] })).filter(
      (group) => group.mobs.length > 0,
    );
  }, [matches]);
  const selectedCategories = useMemo(
    () => new Set(MINECRAFT_MOBS.filter((mob) => selected.includes(mob.key)).map(mobCategory)),
    [selected],
  );
  const hasQuery = query.trim().length > 0;

  return (
    <Field label={t("targets")}>
      <div className="mb-2 grid grid-cols-2 gap-1">
        <Chip
          label={t("categories.hostile")}
          title={t("hostileTitle")}
          icon={Swords}
          active={selected.includes(ANY_HOSTILE)}
          onClick={() => onToggle(ANY_HOSTILE)}
        />
        <Chip
          label={t("players")}
          title={t("playersTitle")}
          icon={HeartPulse}
          active={selected.includes(PLAYERS)}
          onClick={() => onToggle(PLAYERS)}
        />
      </div>

      <div className="relative mb-2">
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchMob")}
          className="h-9 pl-8 text-xs"
        />
      </div>

      <div className="bg-surface/80 max-h-56 overflow-y-auto rounded-2xl p-1.5">
        {groupedMatches.length === 0 ? (
          <p className="text-muted-foreground px-1 py-2 text-[11px]">{t("noMob")}</p>
        ) : (
          <div className="divide-border/70 divide-y">
            {groupedMatches.map(({ category, mobs }, index) => (
              <details
                key={category}
                className="t-details group py-1.5"
                open={hasQuery || index === 0 || selectedCategories.has(category)}
              >
                <summary className="hover:bg-surface-raised flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-full px-2 text-xs transition-colors duration-[var(--duration-quick)]">
                  <span className="min-w-0 flex-1 truncate font-medium">{t(`categories.${category}`)}</span>
                  <span className="text-muted-foreground text-[10px]">{mobs.length}</span>
                  <ChevronDown
                    className="text-muted-foreground size-4 -rotate-90 transition-transform group-open:rotate-0"
                    aria-hidden
                  />
                </summary>
                <div className="grid grid-cols-2 gap-1.5 px-0.5 pb-1 pt-1.5">
                  {mobs.map((m) => (
                    <Chip
                      key={m.key}
                      label={minecraftMobName(m.key)}
                      title={m.key}
                      active={selected.includes(m.key)}
                      tone={m.kind}
                      onClick={() => onToggle(m.key)}
                    />
                  ))}
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </Field>
  );
}

function mobCategory(mob: (typeof MINECRAFT_MOBS)[number]): (typeof MOB_CATEGORY_ORDER)[number] {
  if (BOSS_MOBS.has(mob.key)) return "bosses";
  if (GOLEM_MOBS.has(mob.key)) return "golem";
  if (AQUATIC_MOBS.has(mob.key)) return "aquatic";
  if (FLYING_MOBS.has(mob.key)) return "flying";
  if (mob.kind === "hostile") return "hostile";
  return "animals";
}

function inactiveToneClass(tone: "hostile" | "passive" | undefined): string {
  return tone === "hostile"
    ? "bg-surface-raised text-status-offline hover:text-foreground"
    : "bg-surface-raised text-muted-foreground hover:text-foreground";
}

function Chip({
  label,
  title,
  icon: Icon,
  active,
  tone,
  onClick,
}: Readonly<{
  label: string;
  title?: string;
  icon?: typeof Swords;
  active: boolean;
  tone?: "hostile" | "passive";
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-left text-[11px]",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        active ? "bg-primary text-primary-foreground font-medium" : inactiveToneClass(tone),
      )}
    >
      {Icon ? <Icon className="size-3 shrink-0" aria-hidden /> : null}
      <span className="truncate">{label}</span>
    </button>
  );
}
