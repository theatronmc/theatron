"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Ban, Crosshair, Feather, Gamepad2, Gavel, Globe, Mic, MicOff, Star, VenetianMask, Wifi } from "lucide-react";
import type {
  InventoryItem,
  InventoryItemMeta,
  PlayerInventory,
  PlayerPosition,
  ServerGameMode,
} from "@apeyron-engineering/shared-types";
import { SERVER_GAME_MODES } from "@apeyron-engineering/shared-types";
import { useIsMobile } from "@/components/ui/use-mobile";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { EntitySheetSection } from "@/components/ui/entity-sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLivePlayerPermissions, useServerPlayerInventory } from "@/features/studio-world/api/live-player";
import { useDispatchIntent } from "@/api/control-intents";
import { useServerPlayerHead } from "@/api/server-runtime";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { useItemCatalogue, type Pickable } from "@/components/minecraft/item-picker";
import type { EquipSlot } from "@/features/authoring-kernel/public";
import { Metric } from "@/features/studio-world/components/world-map/metric";
import { PlayerRoleManagement } from "./player-role-management";
import { EntityIdentityHeader, VitalsMeters } from "./entity-stats";

type ModerationT = ReturnType<typeof useTranslations<"MapModeration">>;

export function PlayerDetailsSheet({
  serverId,
  player,
  identity,
  canModerate = false,
  canReadInventory = false,
  loading = false,
  onClose,
}: Readonly<{
  serverId: string;
  /** Latest presence, or null once the player disconnects. */
  player: PlayerPosition | null;
  identity?: { key: string; name: string };
  canModerate?: boolean;
  canReadInventory?: boolean;
  /** Show loading state while the initial player details are pending. */
  loading?: boolean;
  onClose: () => void;
}>) {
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

  function dispatch(
    type: Parameters<typeof moderate.mutate>[0]["type"],
    params: Record<string, unknown>,
    awaitSettlement = false,
  ) {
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
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent
          data-testid="player-details-sheet"
          className="outline-none focus:outline-none focus-visible:outline-none md:glass-strong md:flex md:h-[min(700px,90vh)] md:w-full md:flex-col md:gap-0 md:overflow-hidden md:border-0 md:p-0 md:shadow-2xl md:max-w-6xl"
        >
          <EntityIdentityHeader
            headUrl={headUrl}
            name={displayName}
            fallbackColor="var(--status-online)"
            subtitle={
              loading ? null : (
                <>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-2 rounded-full"
                      style={{ backgroundColor: online ? "var(--status-online)" : "var(--muted-foreground)" }}
                      aria-hidden
                    />
                    {online ? t("online") : t("disconnected")}
                  </span>
                  {muted ? <StatusPill tone="destructive">{t("muted")}</StatusPill> : null}
                  {player?.op ? <StatusPill tone="muted">{t("operator")}</StatusPill> : null}
                </>
              )
            }
          />

          <div className="flex flex-col gap-4 md:min-h-0 md:flex-1 md:flex-row md:overflow-hidden md:px-4 md:pb-4">
            <aside className="flex flex-col md:bg-surface-raised/60 md:w-[21rem] md:shrink-0 md:overflow-y-auto md:rounded-2xl md:p-6">
              <SectionTitle>{t("characterStatus")}</SectionTitle>
              <SkeletonReveal loading={loading} skeleton={<Skeleton className="h-40 rounded-md" />}>
                {player ? (
                  <>
                    <PlayerFacts player={player} />
                    <div className="mt-6">
                      {permissions.data ? <SectionTitle>{t("roles")}</SectionTitle> : null}
                      <PlayerRoleManagement
                        value={permissions.data}
                        disabled={!canAct || permissions.data?.readOnlyReason !== null}
                        dispatch={dispatch}
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground text-sm">{t("playerLeft")}</p>
                )}
              </SkeletonReveal>
            </aside>

            <PlayerInventoryPanel serverId={serverId} uuid={uuid} online={online && canReadInventory} />
          </div>

          {canModerate ? (
            <DialogFooter className="shrink-0 flex-col items-stretch gap-4 pt-2 sm:flex-col sm:justify-start md:flex-row md:flex-wrap md:items-center md:justify-start md:gap-2 md:pt-0 md:px-6 md:py-4">
              <div className="grid grid-cols-3 gap-3 md:contents">
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full md:w-auto"
                  disabled={!canAct}
                  onClick={() => dispatch("player.kick", {})}
                  data-testid="moderate-kick"
                >
                  <Gavel className="size-4" aria-hidden />
                  {t("kick")}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full md:w-auto"
                  disabled={!canAct}
                  onClick={() => setBanOpen(true)}
                  data-testid="moderate-ban"
                >
                  <Ban className="size-4" aria-hidden />
                  {t("banAction")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full md:w-auto"
                  disabled={!canAct}
                  onClick={() => dispatch("player.mute", { muted: !muted })}
                  data-testid={muted ? "moderate-unmute" : "moderate-mute"}
                >
                  {muted ? <Mic className="size-4" aria-hidden /> : <MicOff className="size-4" aria-hidden />}
                  {muted ? t("unmute") : t("mute")}
                </Button>
              </div>
              <div className="md:ml-auto">
                <GamemodeSelect
                  value={player?.gamemode}
                  disabled={!canAct}
                  onChange={(mode) => dispatch("player.gamemode", { mode })}
                />
              </div>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>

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

function SectionTitle({ children }: Readonly<{ children: React.ReactNode }>) {
  return <h3 className="text-muted-foreground mb-4 text-xs font-medium tracking-wide uppercase">{children}</h3>;
}

function StatusPill({ tone, children }: Readonly<{ tone: "destructive" | "muted"; children: React.ReactNode }>) {
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
      style={{
        backgroundColor: tone === "destructive" ? "var(--destructive)" : "var(--surface-raised)",
        color: tone === "destructive" ? "var(--destructive-foreground)" : "var(--muted-foreground)",
      }}
    >
      {children}
    </span>
  );
}

function PlayerFacts({ player }: Readonly<{ player: PlayerPosition }>) {
  const t = useTranslations("MapModeration");
  return (
    <div className="flex flex-1 flex-col gap-6">
      <VitalsMeters
        health={player.health}
        maxHealth={player.maxHealth}
        armor={player.armor}
        foodLevel={player.foodLevel}
      />

      <div className="grid grid-cols-2 gap-x-5 gap-y-5">
        <Metric size="sm" icon={Globe} label={t("world")} value={player.world} />
        {player.gamemode ? (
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
}: Readonly<{
  value?: ServerGameMode;
  disabled: boolean;
  onChange: (mode: ServerGameMode) => void;
}>) {
  const t = useTranslations("MapModeration");
  const [mode, setMode] = useState<ServerGameMode | undefined>(value);
  useEffect(() => {
    if (value) setMode(value);
  }, [value]);

  return (
    <div className="flex w-full items-center gap-2 md:w-auto">
      <span className="text-muted-foreground hidden text-xs md:inline">{t("gameMode")}</span>
      <Select
        value={mode}
        disabled={disabled}
        onValueChange={(v) => {
          const next = v as ServerGameMode;
          setMode(next);
          onChange(next);
        }}
      >
        <SelectTrigger aria-label={t("gameMode")} className="w-full md:w-40" data-testid="moderate-gamemode">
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
    </div>
  );
}

function PlayerInventoryPanel(props: Readonly<React.ComponentProps<typeof InventorySection>>) {
  const t = useTranslations("MapModeration");
  if (useIsMobile()) {
    return (
      <EntitySheetSection title={t("inventory")} collapsible>
        <InventorySection {...props} />
      </EntitySheetSection>
    );
  }
  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-surface-raised/60 p-6">
      <SectionTitle>{t("inventory")}</SectionTitle>
      <div className="flex min-h-0 flex-1 items-center-safe justify-center overflow-y-auto">
        <InventorySection {...props} />
      </div>
    </section>
  );
}

function InventorySection({
  serverId,
  uuid,
  online,
}: Readonly<{ serverId: string; uuid: string | undefined; online: boolean }>) {
  const t = useTranslations("MapModeration");
  const query = useServerPlayerInventory(serverId, uuid, { enabled: online && !!uuid });
  const { byKey } = useItemCatalogue(serverId);
  const inv = query.data?.inventory ?? null;

  const unavailable = !online || !uuid || (inv !== null && !inv.online);

  let content: React.ReactNode;
  if (unavailable) content = <p className="text-muted-foreground text-sm">{t("inventoryUnavailable")}</p>;
  else if (inv === null) content = <p className="text-muted-foreground text-sm">{t("inventoryLoading")}</p>;
  else content = <InventoryContent inv={inv} byKey={byKey} />;

  return (
    <div className="min-w-0" data-testid="inventory-grid">
      {content}
    </div>
  );
}

const ARMOR_SLOTS: EquipSlot[] = ["head", "chest", "legs", "feet"];

function InventoryContent({ inv, byKey }: Readonly<{ inv: PlayerInventory; byKey: Map<string, Pickable> }>) {
  const t = useTranslations("MapModeration");
  const bySlot = new Map(inv.slots.map((s) => [s.slot, s]));
  const hotbar = Array.from({ length: 9 }, (_, i) => i);
  const backpack = Array.from({ length: 27 }, (_, i) => i + 9);

  return (
    <div className="flex gap-5">
      <div className="flex shrink-0 flex-col gap-1.5">
        <LabeledSlot item={inv.equip.hand} label={t("equip.hand")} byKey={byKey} />
        <LabeledSlot item={inv.equip.offhand} label={t("equip.offhand")} byKey={byKey} />
        <div className="h-2" aria-hidden />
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

function LabeledSlot({
  item,
  label,
  byKey,
}: Readonly<{
  item: InventoryItem | null;
  label: string;
  byKey: Map<string, Pickable>;
}>) {
  return (
    <div className="flex items-center gap-2">
      <ItemSlot item={item} byKey={byKey} />
      <span className="text-muted-foreground text-caption">{label}</span>
    </div>
  );
}

function GreyGrid({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div
      className="grid w-fit grid-cols-[repeat(9,max-content)] gap-1.5 rounded-xs bg-(--minecraft-ui-panel) p-2"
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

function DurabilityBar({ meta }: Readonly<{ meta?: InventoryItemMeta }>) {
  const damage = meta?.damage;
  const max = meta?.maxDurability;
  if (typeof damage !== "number" || typeof max !== "number" || max <= 0) return null;
  const remaining = Math.max(0, Math.min(1, (max - damage) / max));
  if (remaining >= 1) return null;
  const color = durabilityColor(remaining);
  return (
    <div className="absolute inset-x-0.5 bottom-0.5 h-1 overflow-hidden rounded-xs bg-black/60">
      <div className="h-full rounded-xs" style={{ width: `${remaining * 100}%`, backgroundColor: color }} />
    </div>
  );
}

function durabilityColor(remaining: number): string {
  if (remaining > 0.5) return "var(--primary)";
  return remaining > 0.25 ? "var(--status-warning)" : "var(--destructive)";
}

function ItemSlot({
  item,
  held,
  byKey,
}: Readonly<{ item: InventoryItem | null; held?: boolean; byKey: Map<string, Pickable> }>) {
  const t = useTranslations("MapModeration");
  const custom = item?.customKey ? byKey.get(item.customKey) : undefined;
  const displayKey = item?.customKey ?? item?.key ?? "";
  return (
    <div
      className="relative flex size-12 items-center justify-center border-2 border-black/40 bg-(--minecraft-ui-slot)"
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
