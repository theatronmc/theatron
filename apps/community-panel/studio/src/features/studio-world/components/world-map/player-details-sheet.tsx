"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Ban,
  Crosshair,
  Feather,
  Gamepad2,
  Gavel,
  Globe,
  Mic,
  MicOff,
  Star,
  VenetianMask,
  Wifi,
} from "lucide-react";
import type {
  InventoryItem,
  InventoryItemMeta,
  PlayerInventory,
  PlayerPosition,
  ServerGameMode,
} from "@apeyron-engineering/shared-types";
import { SERVER_GAME_MODES } from "@apeyron-engineering/shared-types";
import { Presence, SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { destructiveOutline } from "@/components/ui/destructive-action";
import { EntitySheet, EntitySheetSection } from "@/components/ui/entity-sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLivePlayerPermissions, useServerPlayerInventory } from "@/features/studio-world/api/live-player";
import { useDispatchIntent } from "@/api/control-intents";
import { useServerPlayerHead } from "@/api/server-runtime";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { useItemCatalogue, type Pickable } from "@/components/minecraft/item-picker";
import type { EquipSlot } from "@/features/authoring-kernel/public";
import { Metric } from "@/features/studio-world/components/world-map/metric";
import { PlayerRoleManagement } from "./player-role-management";
import { VitalsMeters } from "./entity-stats";

type ModerationT = ReturnType<typeof useTranslations<"MapModeration">>;

export function PlayerDetailsSheet({
  serverId,
  player,
  identity,
  canModerate = false,
  canReadInventory = false,
  modal = true,
  loading = false,
  onClose,
}: {
  serverId: string;
  /** Latest presence, or null once the player disconnects. */
  player: PlayerPosition | null;
  identity?: { key: string; name: string };
  canModerate?: boolean;
  canReadInventory?: boolean;
  modal?: boolean;
  /** Show loading state while the initial player details are pending. */
  loading?: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("MapModeration");
  const online = !!player;
  const [banOpen, setBanOpen] = useState(false);
  const [banReason, setBanReason] = useState("");

  const headKeyRef = useRef<string | undefined>(identity?.key);
  const nameRef = useRef<string>(identity?.name ?? "");
  if (player) {
    headKeyRef.current = player.uuid ?? player.name;
    nameRef.current = player.name;
  }
  const headKey = headKeyRef.current;
  const displayName = player?.name ?? nameRef.current;

  const head = useServerPlayerHead(serverId, headKey, displayName || undefined);
  const headUrl = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;

  const moderate = useDispatchIntent();
  const uuid = player?.uuid;
  const permissions = useLivePlayerPermissions(serverId, uuid, { enabled: canModerate && online });
  const canAct = canModerate && online && !!uuid && !moderate.isPending;

  function dispatch(type: Parameters<typeof moderate.mutate>[0]["type"], params: Record<string, unknown>, awaitSettlement = false) {
    if (!uuid) return;
    moderate.mutate(
      { serverId, type, targetUuid: uuid, params, awaitSettlement },
      {
        onSuccess: (res) => {
          if (res.status === "rejected") {
            toast.error(intentFailure(res.result?.error, t));
          } else {
            toast.success(res.result?.outcome ? permissionOutcome(res.result.outcome, t) : t("commandSent"));
            if (type.startsWith("player.permission.")) void permissions.refetch();
          }
        },
        onError: () => toast.error(t("commandFailed")),
      },
    );
  }

  const muted = player?.muted === true;

  return (
    <>
      <EntitySheet
        open
        onOpenChange={(open) => { if (!open) onClose(); }}
        size="lg"
        modal={modal}
        data-testid="player-details-sheet"
        title={displayName}
        tile={
          headUrl ? (
            <img src={headUrl} alt="" width={48} height={48} className="size-12" style={{ imageRendering: "pixelated" }} />
          ) : (
            <span className="size-full" style={{ backgroundColor: "var(--status-online)" }} aria-hidden />
          )
        }
        badges={
          loading ? null : (
          <>
            <Badge tone={online ? "success" : "neutral"}>{online ? t("online") : t("disconnected")}</Badge>
            {muted ? <Badge tone="danger">{t("muted")}</Badge> : null}
            {player?.op ? <Badge tone="neutral" appearance="outline">{t("operator")}</Badge> : null}
          </>
          )
        }
        footerStart={
          canModerate ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={!canAct}
                onClick={() => dispatch("player.kick", {})}
                data-testid="moderate-kick"
              >
                <Gavel aria-hidden />
                {t("kick")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={!canAct}
                onClick={() => dispatch("player.mute", { muted: !muted })}
                data-testid={muted ? "moderate-unmute" : "moderate-mute"}
              >
                {muted ? <Mic aria-hidden /> : <MicOff aria-hidden />}
                {muted ? t("unmute") : t("mute")}
              </Button>
            </>
          ) : null
        }
        footerEnd={
          canModerate ? (
            <Button
              type="button"
              variant="outline"
              className={destructiveOutline}
              disabled={!canAct}
              onClick={() => setBanOpen(true)}
              data-testid="moderate-ban"
            >
              <Ban aria-hidden />
              {t("banAction")}
            </Button>
          ) : null
        }
      >
        <EntitySheetSection title={t("characterStatus")}>
          <SkeletonReveal loading={loading} skeleton={<Skeleton className="h-40 rounded-md" />}>
            {player ? (
              <PlayerFacts
                player={player}
                gamemode={
                  canModerate ? (
                    <GamemodeSelect
                      value={player.gamemode}
                      disabled={!canAct}
                      onChange={(mode) => dispatch("player.gamemode", { mode })}
                    />
                  ) : null
                }
              />
            ) : (
              <p className="text-muted-foreground text-sm">{t("playerLeft")}</p>
            )}
          </SkeletonReveal>
        </EntitySheetSection>

        <Presence show={!!player} initial={false}>
          <EntitySheetSection title={t("roles")}>
            <PlayerRoleManagement
              value={permissions.data}
              disabled={!canAct || permissions.data?.readOnlyReason !== null}
              dispatch={dispatch}
            />
          </EntitySheetSection>
        </Presence>

        <EntitySheetSection title={t("inventory")} collapsible defaultOpen={false}>
          <InventorySection serverId={serverId} uuid={uuid} online={online && canReadInventory} />
        </EntitySheetSection>
      </EntitySheet>

      <ConfirmDialog
        open={banOpen}
        onOpenChange={(open) => {
          setBanOpen(open);
          if (!open) setBanReason("");
        }}
        title={t("banTitle", { name: displayName })}
        description={t("banDescription")}
        consequences={[t("banConsequenceNow"), t("banConsequencePermanent"), t("banConsequenceAudit")]}
        confirmLabel={t("banConfirm")}
        confirmDisabled={!canAct}
        onConfirm={() => {
          const reason = banReason.trim();
          dispatch("player.ban", reason ? { reason } : {});
        }}
      >
        <Field label={t("banReasonLabel")} help={t("banReasonHelp")}>
          <Input
            value={banReason}
            maxLength={256}
            onChange={(event) => setBanReason(event.target.value)}
            data-testid="ban-reason"
          />
        </Field>
      </ConfirmDialog>
    </>
  );
}

function PlayerFacts({ player, gamemode }: { player: PlayerPosition; gamemode?: React.ReactNode }) {
  const t = useTranslations("MapModeration");
  return (
    <div className="flex flex-col gap-6">
      <VitalsMeters
        health={player.health}
        maxHealth={player.maxHealth}
        armor={player.armor}
        foodLevel={player.foodLevel}
      />

      <div className="grid grid-cols-2 gap-x-5 gap-y-5">
        <Metric size="sm" icon={Globe} label={t("world")} value={player.world} />
        {player.gamemode && !gamemode ? (
          <Metric size="sm" icon={Gamepad2} label={t("mode")} value={t(`gamemode.${player.gamemode}`)} />
        ) : null}
        {typeof player.ping === "number" ? (
          <Metric size="sm" icon={Wifi} label={t("ping")} value={player.ping} hint={t("milliseconds")} />
        ) : null}
        {typeof player.xpLevel === "number" ? (
          <Metric size="sm" icon={Star} label={t("xpLevel")} value={player.xpLevel} />
        ) : null}
        {typeof player.flying === "boolean" ? (
          <Metric size="sm" icon={Feather} label={t("flying")} value={player.flying ? t("yes") : t("no")} />
        ) : null}
        {typeof player.sneaking === "boolean" ? (
          <Metric size="sm" icon={VenetianMask} label={t("sneaking")} value={player.sneaking ? t("yes") : t("no")} />
        ) : null}
        <Metric
          size="sm"
          icon={Crosshair}
          label={t("position")}
          className="col-span-2"
          value={
            `X ${Math.round(player.x)}` +
            (typeof player.y === "number" ? ` · Y ${Math.round(player.y)}` : "") +
            ` · Z ${Math.round(player.z)}`
          }
        />
      </div>

      {gamemode}
    </div>
  );
}

const PERMISSION_OUTCOME = {
  "added-to-first-group": "addedToFirstGroup",
  "removed-from-first-group": "removedFromFirstGroup",
  "end-of-track": "endOfTrack",
  "not-on-track": "notOnTrack",
  "ambiguous-call": "ambiguousCall",
  success: "success",
} as const;

function permissionOutcome(outcome: string, t: ModerationT): string {
  const key = PERMISSION_OUTCOME[outcome as keyof typeof PERMISSION_OUTCOME];
  return t(key ? `outcome.${key}` : "outcome.updated");
}

const INTENT_FAILURE = {
  "server-offline": "serverOffline",
  "module-unavailable": "moduleUnavailable",
  "permission-baseline-required": "baselineRequired",
  "permission-repair-required": "repairRequired",
  "permission-operation-active": "operationActive",
  "permission-conflict": "conflict",
  "permission-module-disabled": "moduleDisabled",
  "permission-provider-unavailable": "providerUnavailable",
} as const;

function intentFailure(error: string | null | undefined, t: ModerationT): string {
  const key = INTENT_FAILURE[(error ?? "") as keyof typeof INTENT_FAILURE];
  return t(key ? `failure.${key}` : "failure.rejected");
}

function GamemodeSelect({
  value,
  disabled,
  onChange,
}: {
  value?: ServerGameMode;
  disabled: boolean;
  onChange: (mode: ServerGameMode) => void;
}) {
  const t = useTranslations("MapModeration");
  const [mode, setMode] = useState<ServerGameMode | undefined>(value);
  useEffect(() => {
    if (value) setMode(value);
  }, [value]);

  return (
    <Field label={t("gameMode")}>
      <Select
        value={mode}
        disabled={disabled}
        onValueChange={(v) => {
          const next = v as ServerGameMode;
          setMode(next);
          onChange(next);
        }}
      >
        <SelectTrigger className="w-full" data-testid="moderate-gamemode">
          <SelectValue placeholder={t("choose")} />
        </SelectTrigger>
        <SelectContent>
          {SERVER_GAME_MODES.map((m) => (
            <SelectItem key={m} value={m}>
              {t(`gamemode.${m}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function InventorySection({
  serverId,
  uuid,
  online,
}: {
  serverId: string;
  uuid: string | undefined;
  online: boolean;
}) {
  const t = useTranslations("MapModeration");
  const query = useServerPlayerInventory(serverId, uuid, { enabled: online && !!uuid });
  const { byKey } = useItemCatalogue(serverId);
  const inv = query.data?.inventory ?? null;

  const unavailable = !online || !uuid || (inv !== null && !inv.online);
  const loading = !unavailable && inv === null;

  return (
    <div data-testid="inventory-grid">
      {unavailable ? (
        <p className="text-muted-foreground text-sm">{t("inventoryUnavailable")}</p>
      ) : loading ? (
        <p className="text-muted-foreground text-sm">{t("inventoryLoading")}</p>
      ) : (
        <InventoryContent inv={inv!} byKey={byKey} />
      )}
    </div>
  );
}

const ARMOR_SLOTS: EquipSlot[] = ["head", "chest", "legs", "feet"];

function InventoryContent({ inv, byKey }: { inv: PlayerInventory; byKey: Map<string, Pickable> }) {
  const t = useTranslations("MapModeration");
  const bySlot = new Map(inv.slots.map((s) => [s.slot, s]));
  const hotbar = Array.from({ length: 9 }, (_, i) => i);
  const backpack = Array.from({ length: 27 }, (_, i) => i + 9);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <LabeledSlot item={inv.equip.hand} label={t("equip.hand")} byKey={byKey} />
        <LabeledSlot item={inv.equip.offhand} label={t("equip.offhand")} byKey={byKey} />
        {ARMOR_SLOTS.map((slot) => (
          <LabeledSlot key={slot} item={inv.equip[slot]} label={t(`equip.${slot}`)} byKey={byKey} />
        ))}
      </div>

      <div className="min-w-0 space-y-2">
        <GreyGrid>
          {backpack.map((slot) => (
            <ItemSlot key={slot} item={bySlot.get(slot) ?? null} byKey={byKey} />
          ))}
        </GreyGrid>
        <GreyGrid>
          {hotbar.map((slot) => (
            <ItemSlot key={slot} item={bySlot.get(slot) ?? null} held={slot === inv.heldSlot} byKey={byKey} />
          ))}
        </GreyGrid>
      </div>
    </div>
  );
}

function LabeledSlot({ item, label, byKey }: { item: InventoryItem | null; label: string; byKey: Map<string, Pickable> }) {
  return (
    <div className="flex items-center gap-2">
      <ItemSlot item={item} byKey={byKey} />
      <span className="text-muted-foreground text-caption">{label}</span>
    </div>
  );
}

function GreyGrid({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="grid w-fit grid-cols-9 gap-1.5 rounded-xs bg-[#c6c6c6] p-2"
      style={{ overflowX: "auto", maxWidth: "100%" }}
    >
      {children}
    </div>
  );
}

function itemTitle(item: InventoryItem, t: ModerationT, customLabel?: string): string {
  const name = item.meta?.displayName ?? customLabel ?? item.customKey ?? item.key;
  const lines: string[] = [item.amount > 1 ? `${name} ×${item.amount}` : name];
  const enchants = item.meta?.enchants;
  if (enchants) {
    for (const [id, level] of Object.entries(enchants)) lines.push(`${id} ${level}`);
  }
  const { damage, maxDurability } = item.meta ?? {};
  if (typeof damage === "number" && typeof maxDurability === "number" && maxDurability > 0) {
    lines.push(t("durability", { remaining: String(maxDurability - damage), max: String(maxDurability) }));
  }
  return lines.join("\n");
}

function DurabilityBar({ meta }: { meta?: InventoryItemMeta }) {
  const damage = meta?.damage;
  const max = meta?.maxDurability;
  if (typeof damage !== "number" || typeof max !== "number" || max <= 0) return null;
  const remaining = Math.max(0, Math.min(1, (max - damage) / max));
  if (remaining >= 1) return null;
  const color =
    remaining > 0.5
      ? "var(--primary)"
      : remaining > 0.25
        ? "var(--status-warning)"
        : "var(--destructive)";
  return (
    <div className="absolute inset-x-0.5 bottom-0.5 h-1 overflow-hidden rounded-xs bg-black/60">
      <div className="h-full rounded-xs" style={{ width: `${remaining * 100}%`, backgroundColor: color }} />
    </div>
  );
}

function ItemSlot({ item, held, byKey }: { item: InventoryItem | null; held?: boolean; byKey: Map<string, Pickable> }) {
  const t = useTranslations("MapModeration");
  const custom = item?.customKey ? byKey.get(item.customKey) : undefined;
  const displayKey = item?.customKey ?? item?.key ?? "";
  return (
    <div
      className="relative flex size-12 items-center justify-center border-2 border-black/40 bg-[#8b8b8b]"
      style={held ? { boxShadow: "0 0 0 2px var(--primary)" } : undefined}
      title={item ? itemTitle(item, t, custom?.label) : undefined}
    >
      {item ? (
        <>
          <MinecraftItemIcon
            itemKey={displayKey}
            textureHash={custom?.textureHash}
            modelHash={custom?.modelHash}
            fallbackItemKey={custom?.material ?? item.key}
            className="size-9"
          />
          {item.amount > 1 ? (
            <span className="absolute right-0.5 bottom-0 font-mono text-[9px] leading-none font-semibold text-white [text-shadow:0_1px_0_rgba(0,0,0,0.7)]">
              {item.amount}
            </span>
          ) : null}
          <DurabilityBar meta={item.meta} />
        </>
      ) : null}
    </div>
  );
}
