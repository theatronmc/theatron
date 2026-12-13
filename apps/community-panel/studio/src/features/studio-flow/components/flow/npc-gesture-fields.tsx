import { useTranslations } from "next-intl";
import {
  GESTURE_CATALOG,
  GESTURE_LOOP_SECONDS_MAX,
  GESTURE_LOOP_SECONDS_MIN,
  GESTURE_TALK_ID,
  gestureCatalogEntry,
  gestureNodeConfigForClip,
  type GestureClipAvailability,
  type FormatLocale,
} from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { useGestureClips } from "@/features/studio-flow/api/get-gesture-clips";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { InspectorSelect } from "./inspector-select";

function packNames(packs: readonly { title: string }[], locale: FormatLocale): string {
  return new Intl.ListFormat(locale, { type: "disjunction", style: "long" }).format(packs.map((pack) => `“${pack.title}”`));
}

interface NpcGestureFieldsProps {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  conversation?: boolean;
}

export function NpcGestureFields(props: NpcGestureFieldsProps) {
  const clips = useGestureClips();
  return <NpcGestureFieldsView {...props} clips={clips.data} checking={clips.isPending} failed={clips.isError} />;
}

/** A clip selection applies its playback defaults. Conversations fix the audience to the current player. */
export function NpcGestureFieldsView({
  config,
  onChange,
  conversation = false,
  clips,
  checking,
  failed,
}: NpcGestureFieldsProps & { clips: GestureClipAvailability[] | undefined; checking: boolean; failed: boolean }) {
  const t = useTranslations("FlowCanvasNpc");
  const locale = useFormatLocale();
  const lockedBy = new Map((clips ?? []).map((clip) => [clip.id, clip.lockedBy]));
  const clipId = gestureCatalogEntry(config.clipId)?.id ?? GESTURE_TALK_ID;
  const currentLocks = lockedBy.get(clipId) ?? [];
  const mode = config.mode === "loop" ? "loop" : "once";
  const audience = config.audience === "nearby" ? "nearby" : "private";
  return (
    <div className="space-y-4">
      <InspectorSelect
        label={t("gesture")}
        value={clipId}
        options={GESTURE_CATALOG.map((entry) => {
          const packs = entry.id === clipId ? [] : (lockedBy.get(entry.id) ?? []);
          return {
            value: entry.id,
            label: packs.length ? t("gestureLocked", { gesture: entry.label, packs: packNames(packs, locale) }) : entry.label,
            disabled: entry.id !== clipId && (checking || packs.length > 0),
          };
        })}
        onChange={(next) => onChange({ ...config, ...gestureNodeConfigForClip(next) })}
      />
      {currentLocks.length ? (
        <p className="text-sm text-muted-foreground">
          {t("gestureKeptLocked", { packs: packNames(currentLocks, locale) })}
        </p>
      ) : failed ? (
        <p className="text-sm text-muted-foreground">
          {t("gesturePacksUnreadable")}
        </p>
      ) : null}
      {conversation ? (
        <p className="text-sm text-muted-foreground">
          {t("gesturePrivateInConversation")}
        </p>
      ) : (
        <InspectorSelect
          label={t("gestureAudience")}
          value={audience}
          options={[
            { value: "private", label: t("audiencePrivate") },
            { value: "nearby", label: t("audienceNearby") },
          ]}
          onChange={(next) => onChange({ ...config, audience: next })}
        />
      )}
      <InspectorSelect
        label={t("playback")}
        value={mode}
        options={[
          { value: "once", label: t("playOnce") },
          { value: "loop", label: t("playLoop") },
        ]}
        onChange={(next) =>
          onChange({
            ...config,
            mode: next,
            durationSeconds:
              typeof config.durationSeconds === "number"
                ? config.durationSeconds
                : gestureNodeConfigForClip(clipId).durationSeconds,
          })
        }
      />
      {mode === "loop" ? (
        <label className="block space-y-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("loopDuration")}
          </span>
          <Input
            type="number"
            min={GESTURE_LOOP_SECONDS_MIN}
            max={GESTURE_LOOP_SECONDS_MAX}
            step={1}
            value={String(config.durationSeconds ?? "")}
            onChange={(event) =>
              onChange({
                ...config,
                durationSeconds: event.target.value === "" ? "" : Number(event.target.value),
              })
            }
          />
        </label>
      ) : null}
    </div>
  );
}
