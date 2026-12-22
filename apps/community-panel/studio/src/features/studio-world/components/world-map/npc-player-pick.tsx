"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronsUpDown, MapPin, RefreshCw, TriangleAlert, UserRound } from "lucide-react";
import type { PlayerPosition } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { COMBOBOX_POPOVER_PROPS, COMBOBOX_TRIGGER_CLASS } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { MapMarker } from "@/features/authoring-kernel/public";
import { useServerPositions } from "@/features/studio-world/api/live-positions";
import { useServerLink } from "@/api/server-runtime";
import { useServerPlayerHead } from "@/api/server-runtime";
import { focusOnMount } from "@/lib/focus-on-mount";
import { EntityIdentityHeader } from "./entity-stats";
import { playerKey } from "./map-legend/legend-model";
import {
  PLAYER_PICK_DRIFT_WARNING,
  captureDrift,
  capturePatch,
  capturePlayer,
  extendPickOrder,
  freezePickOrder,
  pickReason,
  pickRows,
  stillnessLabel,
  trackStillness,
  type PlayerCapture,
  type PlayerPickRow,
  type Stillness,
} from "./player-pick-model";
import { useLatestCallback } from "@/hooks/use-latest-callback";

const EMPTY: PlayerPosition[] = [];

function useOnPlayersPolled(
  poll: { active: boolean; openedAt: number; data: unknown; polledAt: number },
  sync: () => void,
) {
  const syncPlayers = useLatestCallback(sync);
  useEffect(() => {
    syncPlayers();
  }, [poll.active, poll.openedAt, poll.data, poll.polledAt, syncPlayers]);
}

export function NpcPlayerPick({
  serverId,
  world,
  marker,
  onApply,
}: Readonly<{
  serverId: string;
  world: string;
  marker: Pick<MapMarker, "label" | "x" | "z">;
  onApply: (patch: Pick<MapMarker, "x" | "y" | "z" | "orientation">) => void;
}>) {
  const t = useTranslations("MapPlayerPick");
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ key: string; name: string; capture: PlayerCapture } | null>(null);
  const active = open || confirm !== null;

  const [openedAt, setOpenedAt] = useState(0);

  const link = useServerLink(serverId);
  const positions = useServerPositions(serverId, { enabled: active });
  const online = positions.data?.players ?? EMPTY;
  const polledAt = positions.dataUpdatedAt;

  const [order, setOrder] = useState<string[] | null>(null);
  const [known, setKnown] = useState<ReadonlyMap<string, PlayerPosition>>(new Map());
  const [stillness, setStillness] = useState<Stillness>(new Map());
  const [query, setQuery] = useState("");

  const target = useMemo(() => ({ world, x: marker.x, z: marker.z }), [world, marker.x, marker.z]);

  useOnPlayersPolled({ active, openedAt, data: positions.data, polledAt }, () => {
    if (!active) {
      setOrder(null);
      setKnown(new Map());
      setStillness(new Map());
      setQuery("");
      setOpenedAt(0);
      return;
    }
    if (openedAt === 0) {
      setOpenedAt(Date.now());
      return;
    }
    if (!positions.data || polledAt < openedAt) return;
    const players = positions.data.players;
    setOrder((prev) => (prev === null ? freezePickOrder(players, target) : extendPickOrder(prev, players)));
    setKnown((prev) => new Map([...prev, ...players.map((p) => [playerKey(p), p] as const)]));
    setStillness((prev) => trackStillness(prev, players, polledAt));
  });

  const { rows, more } = useMemo(
    () => pickRows({ order: order ?? [], online, known, target, query }),
    [order, online, known, target, query],
  );

  let emptyMessage = t("empty.noMatch");
  if (link.data && link.data.status !== "online") emptyMessage = t("empty.notConnected");
  else if (positions.isError) emptyMessage = t("empty.readFailed");
  else if (order === null) emptyMessage = t("empty.loading");
  else if (online.length === 0 && known.size === 0) emptyMessage = t("empty.noneOnline");

  function choose(row: PlayerPickRow) {
    const capture = row.reason === null ? capturePlayer(row.player) : null;
    if (!capture) return;
    setConfirm({ key: row.key, name: row.player.name, capture });
    setOpen(false);
  }

  const listId = useId();
  const livePlayer = confirm ? online.find((p) => playerKey(p) === confirm.key) : undefined;

  return (
    <>
      <Popover {...COMBOBOX_POPOVER_PROPS} open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            data-testid="npc-player-pick"
            className={COMBOBOX_TRIGGER_CLASS}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <UserRound className="size-4 shrink-0" aria-hidden />
              <span className="text-muted-foreground truncate">{t("trigger")}</span>
            </span>
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          id={listId}
          className="glass z-[120] w-[var(--radix-popover-trigger-width)] min-w-72 rounded-[28px] border-0 p-2 shadow-float"
          align="start"
        >
          {/* cmdk uses its label as the input’s accessible name. */}
          <Command shouldFilter={false} label={t("searchLabel")} className="rounded-md bg-transparent">
            <CommandInput
              ref={focusOnMount}
              value={query}
              onValueChange={setQuery}
              placeholder={t("searchPlaceholder")}
            />
            <CommandList data-testid="npc-player-pick-list" className="overscroll-contain">
              {rows.length === 0 ? <CommandEmpty>{emptyMessage}</CommandEmpty> : null}
              {rows.map((row) => (
                <PlayerRow
                  key={row.key}
                  serverId={serverId}
                  row={row}
                  still={row.online ? stillnessLabel(stillness, row.key, polledAt, t) : null}
                  onSelect={() => choose(row)}
                />
              ))}
              {more > 0 ? (
                <p data-testid="npc-player-pick-more" className="text-muted-foreground px-3 py-2 text-xs">
                  {t("more", { count: more })}
                </p>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {confirm ? (
        <PlayerPickConfirm
          serverId={serverId}
          npcLabel={marker.label}
          name={confirm.name}
          playerKey={confirm.key}
          capture={confirm.capture}
          drift={captureDrift(confirm.capture, livePlayer)}
          recaptureReason={pickReason(livePlayer, world)}
          onRecapture={() => {
            const capture = livePlayer ? capturePlayer(livePlayer) : null;
            if (capture) setConfirm({ ...confirm, capture });
          }}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onApply(capturePatch(confirm.capture));
            setConfirm(null);
          }}
        />
      ) : null}
    </>
  );
}

function PlayerHead({ serverId, player }: { serverId: string; player: PlayerPosition }) {
  const head = useServerPlayerHead(serverId, player.uuid ?? player.name, player.name);
  const url = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;
  return url ? (
    <RawImage src={url} alt="" className="size-7 shrink-0 rounded-xs [image-rendering:pixelated]" />
  ) : (
    <span className="bg-surface-raised size-7 shrink-0 rounded-xs" aria-hidden />
  );
}

function PlayerRow({
  serverId,
  row,
  still,
  onSelect,
}: Readonly<{
  serverId: string;
  row: PlayerPickRow;
  still: string | null;
  onSelect: () => void;
}>) {
  const t = useTranslations("MapPlayerPick");
  const detail = row.reason
    ? t(`reason.${row.reason}`)
    : [`Y ${row.player.y}`, row.distance === null ? null : t("blocksAway", { count: row.distance }), still]
        .filter(Boolean)
        .join(" · ");
  return (
    <CommandItem
      value={row.key}
      disabled={row.reason !== null}
      onSelect={onSelect}
      data-testid="npc-player-pick-row"
      className="gap-3 rounded-sm data-[selected=true]:text-foreground"
    >
      <PlayerHead serverId={serverId} player={row.player} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{row.player.name}</span>
        <span className="text-muted-foreground truncate text-xs">{detail}</span>
      </span>
    </CommandItem>
  );
}

function PlayerPickConfirm({
  serverId,
  npcLabel,
  name,
  playerKey: key,
  capture,
  drift,
  recaptureReason,
  onRecapture,
  onCancel,
  onConfirm,
}: Readonly<{
  serverId: string;
  npcLabel: string;
  name: string;
  playerKey: string;
  capture: PlayerCapture;
  drift: number | null;
  recaptureReason: ReturnType<typeof pickReason>;
  onRecapture: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  const t = useTranslations("MapPlayerPick");
  const head = useServerPlayerHead(serverId, key, name);
  const headUrl = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
    >
      <DialogContent
        data-testid="npc-player-pick-confirm"
        className="outline-none focus:outline-none focus-visible:outline-none md:glass-strong md:flex md:w-full md:flex-col md:gap-0 md:overflow-hidden md:border-0 md:p-0 md:shadow-2xl md:max-w-md"
      >
        <EntityIdentityHeader
          headUrl={headUrl}
          name={name}
          fallbackColor="var(--status-online)"
          subtitle={<span className="text-muted-foreground text-xs">{t("positionOf", { name })}</span>}
        />

        <div className="flex flex-col gap-3 px-6 py-2">
          <p className="text-sm">
            {t.rich("moveQuestion", {
              npc: npcLabel,
              strong: (chunks) => <span className="font-medium">{chunks}</span>,
            })}
          </p>
          <div className="flex items-center gap-2 rounded-xs bg-surface-raised/60 px-3 py-2.5 text-sm">
            <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="tabular-nums" data-testid="npc-player-pick-coords">
              X {capture.x} · Y {capture.y} · Z {capture.z}
            </span>
            <span className="text-muted-foreground">{t("inWorld", { world: capture.world })}</span>
          </div>
          {drift !== null && drift > PLAYER_PICK_DRIFT_WARNING ? (
            <p className="flex items-center gap-2 text-warning text-xs" role="status">
              <TriangleAlert className="size-4 shrink-0" aria-hidden />
              {t("moved", { name, count: drift })}
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs">{t("faceNote")}</p>
        </div>

        <DialogFooter className="shrink-0 flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end md:px-6 md:py-4">
          <Button
            type="button"
            variant="secondary"
            onClick={onRecapture}
            disabled={recaptureReason !== null}
            title={recaptureReason ? t(`reason.${recaptureReason}`) : undefined}
            data-testid="npc-player-pick-recapture"
          >
            <RefreshCw className="size-4" aria-hidden />
            {t("recapture")}
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button type="button" onClick={onConfirm} data-testid="npc-player-pick-apply">
            <MapPin className="size-4" aria-hidden />
            {t("move")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
