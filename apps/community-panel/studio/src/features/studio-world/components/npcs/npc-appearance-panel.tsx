"use client";

import type { ReactNode } from "react";
import { X, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Field,
  Segmented,
  ToggleRow,
  POSES,
  NAMEPLATE_COLORS,
  NAMEPLATE_MAX_LINES,
  DEFAULT_NAMEPLATE,
  type Pose,
  type Nameplate,
  type NameplateColor,
} from "@/features/authoring-kernel/public";

const COLOR_HEX: Record<NameplateColor, string> = {
  black: "#000000",
  dark_blue: "#0000AA",
  dark_green: "#00AA00",
  dark_aqua: "#00AAAA",
  dark_red: "#AA0000",
  dark_purple: "#AA00AA",
  gold: "#FFAA00",
  gray: "#AAAAAA",
  dark_gray: "#555555",
  blue: "#5555FF",
  green: "#55FF55",
  aqua: "#55FFFF",
  red: "#FF5555",
  light_purple: "#FF55FF",
  yellow: "#FFFF55",
  white: "#FFFFFF",
};

function Swatch({ color }: { color: NameplateColor }) {
  return (
    <span
      className="border-border/60 inline-block size-3 shrink-0 rounded-full border"
      style={{ background: COLOR_HEX[color] }}
      aria-hidden
    />
  );
}

export function NpcAppearancePanel({
  lookClose,
  pose,
  nameplate,
  glowControl,
  onPatch,
}: {
  lookClose: boolean | null;
  pose: Pose | null;
  nameplate: Nameplate | null;
  glowControl?: ReactNode;
  onPatch: (p: {
    lookClose?: boolean | null;
    pose?: Pose | null;
    nameplate?: Nameplate | null;
  }) => void;
}) {
  const t = useTranslations("NpcAppearance");
  const np = nameplate ?? DEFAULT_NAMEPLATE;
  const setLine = (i: number, patch: Partial<{ text: string; color: NameplateColor }>) => {
    const lines = np.lines.map((l, k) => (k === i ? { ...l, ...patch } : l));
    onPatch({ nameplate: { ...np, lines } });
  };
  const hasLines = np.lines.length > 0;

  return (
    <div className="space-y-4">
      <Field label={t("pose")}>
        <Segmented
          value={pose ?? "stand"}
          columns={3}
          onChange={(v) => onPatch({ pose: v as Pose })}
          options={POSES.map((p) => ({ value: p as string, label: t(`poses.${p}`) }))}
        />
        {(pose ?? "stand") !== "stand" ? (
          <p className="text-muted-foreground mt-1 text-[11px]">{t("posedNoWalk")}</p>
        ) : null}
      </Field>

      <ToggleRow label={t("looksAtPlayers")}>
        <Switch
          aria-label={t("looksAtPlayersAria")}
          checked={!!lookClose}
          onCheckedChange={(v) => onPatch({ lookClose: v })}
        />
      </ToggleRow>

      {glowControl ? (
        <div className="border-border mt-4 border-t pt-4">{glowControl}</div>
      ) : null}

      <Field label={t("hologram")} className="border-border mt-4 border-t pt-4">
        {hasLines ? (
          <div className="space-y-2">
            {np.lines.map((l, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <Input
                  value={l.text}
                  maxLength={64}
                  placeholder={t("linePlaceholder")}
                  className="h-9 flex-1 text-xs"
                  onChange={(e) => setLine(i, { text: e.target.value })}
                />
                <Select
                  value={l.color}
                  onValueChange={(v) => setLine(i, { color: v as NameplateColor })}
                >
                  <SelectTrigger className="h-9 w-32 text-xs" aria-label={t("lineColor")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {NAMEPLATE_COLORS.map((c) => (
                      <SelectItem key={c} value={c}>
                        <span className="flex items-center gap-2">
                          <Swatch color={c} />
                          {t(`colors.${c}`)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  aria-label={t("removeLine")}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  onClick={() =>
                    onPatch({ nameplate: { ...np, lines: np.lines.filter((_, k) => k !== i) } })
                  }
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {np.lines.length < NAMEPLATE_MAX_LINES ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground mt-1 flex w-fit items-center gap-1 text-[11px]"
            onClick={() =>
              onPatch({
                nameplate: {
                  ...np,
                  lines: [...np.lines, { text: "", color: "white" as NameplateColor }],
                },
              })
            }
          >
            <Plus className="size-3.5" aria-hidden /> {t("addLine")}
          </button>
        ) : null}
      </Field>
    </div>
  );
}
