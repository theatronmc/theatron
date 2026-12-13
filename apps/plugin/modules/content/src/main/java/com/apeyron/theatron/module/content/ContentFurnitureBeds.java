package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureBedContract.Request;
import com.apeyron.theatron.api.content.FurnitureBedContract.Rested;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Release;
import com.apeyron.theatron.api.content.FurnitureReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentFurnitureSpotRequests.Refusal;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Statistic;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerTeleportEvent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BiConsumer;
import java.util.function.IntSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Beds on placed furniture, and the runtime behind {@code theatron:furniture-beds}. Server thread; module-scoped with
 * {@link ContentFurnitureRuntime}. A standing admitted click on furniture with beds (beds before seats), or an Extension's request
 * through the same admission, reserves the free bed nearest the player: one player per bed, one bed per player, and a player who
 * holds a seat is refused. On a later tick the player is teleported to the bed cell (where the vanilla client puts a sleeper),
 * looking the way the head points, and the {@link BedPresentation} lays them down. Without a presentation (no PacketEvents) beds
 * load but no one lies down.
 *
 * <p>Every way a sleeper gets up goes through one {@code rise}: the view is restored, flags the bed set are put back, and, where the
 * player stays by the bed, they are put down at a validated safe cell ({@link ContentFurnitureExits}): at once, or from a later tick
 * when the wake is seen inside a Paper event that must not teleport (damage, an unload, a state change). Extensions see each lie
 * down as one {@code BED_ENTERED} and its end as exactly one {@code BED_LEFT}, with why. Nothing is saved: after a restart every bed
 * is free. {@code skipNight} beds count toward {@link FurnitureNightSkip}; {@code resetPhantoms} beds reset the time since rest on
 * lying down and on waking.
 *
 * <p>Beds follow the seats gate: the profile has no state switch of its own for beds, so a state that switches the furniture's seats
 * off switches its beds off too (no one lies down, and a sleeper gets up with {@code FURNITURE_GONE}).
 */
final class ContentFurnitureBeds implements ContentFurnitureBedRequests.Beds, ContentFurnitureOccupancy, AutoCloseable {

    /** Where a waking player goes: put down beside the bed now, from a later tick, or nowhere (they are going elsewhere). */
    private enum Exit { NOW, LATER, NONE }

    private record BedKey(UUID instanceId, int bed) {}

    /** One reservation, then one sleeper once lying down. */
    private static final class Holding {
        final UUID playerId;
        final ContentFurnitureInstance placed;
        final int bed;
        final UUID interactionId;
        final FurnitureReference furniture;
        final ActiveContentRuntime.Generation generation;
        final boolean click;
        final CompletableFuture<Rested> completion = new CompletableFuture<>();
        boolean down;
        int since;
        boolean skipNight;
        boolean resetPhantoms;
        /** Set once the sleeper has lain {@link FurnitureNightSkip#DEEP_SLEEP_TICKS}: vanilla counts them only from then. */
        boolean ignoring;
        boolean ignoredBefore;

        Holding(UUID playerId, ContentFurnitureInstance record, int bed, UUID interactionId, ActiveContentRuntime.Generation generation,
                boolean click) {
            this.playerId = playerId; this.placed = record; this.bed = bed; this.interactionId = interactionId;
            this.furniture = ContentFurnitureEvents.reference(record); this.generation = generation; this.click = click;
        }

        UUID instanceId() { return placed.instanceId(); }

        UUID worldId() { return placed.anchor().worldId(); }
    }

    private final ContentFurnitureRuntime furniture;
    private final ContentFurnitureInteractions interactions;
    private final ContentFurnitureEvents events;
    private final ContentFurnitureOccupancy seats;
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final IntSupplier ticks;
    private final Logger logger;
    private final FurnitureNightSkip nightSkip;
    private final Map<UUID, Holding> byPlayer = new LinkedHashMap<>();
    private final Map<BedKey, Holding> byBed = new HashMap<>();
    private final ArrayDeque<Holding> lays = new ArrayDeque<>();
    private final List<Runnable> putDowns = new ArrayList<>();
    private BedPresentation presentation;
    private BiConsumer<UUID, Release> releases = (player, release) -> {};
    private Registration flush;
    /** The sleeper Content is teleporting onto their bed now: that teleport is not the player moving away. */
    private Holding moving;
    private boolean closed;

    ContentFurnitureBeds(ContentFurnitureRuntime furniture, ContentFurnitureInteractions interactions, ContentFurnitureEvents events,
                         ContentFurnitureOccupancy seats, ActiveContentRuntime content, MainThread main, IntSupplier ticks, Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.interactions = Objects.requireNonNull(interactions, "interactions");
        this.events = Objects.requireNonNull(events, "events");
        this.seats = Objects.requireNonNull(seats, "seats");
        this.content = Objects.requireNonNull(content, "content");
        this.main = Objects.requireNonNull(main, "main");
        this.ticks = Objects.requireNonNull(ticks, "ticks");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.nightSkip = new FurnitureNightSkip(main, ticks, new FurnitureNightSkip.Sleepers() {
            @Override public List<Integer> since(World world) {
                List<Integer> since = new ArrayList<>();
                for (Holding holding : byPlayer.values())
                    if (holding.down && holding.skipNight && holding.worldId().equals(world.getUID())) since.add(holding.since);
                return since;
            }

            @Override public void deep(World world, int now) { ContentFurnitureBeds.this.deep(world, now); }

            @Override public void morning(World world) { ContentFurnitureBeds.this.morning(world); }
        }, logger);
    }

    /** How lying down is shown; without one (no PacketEvents on this server) beds are unavailable. */
    void usePresentation(BedPresentation presentation) { this.presentation = presentation; }

    /** Whether this server can show beds. */
    boolean available() { return presentation != null; }

    /** Told once per sleeper who gets up, with why; diagnostics and tests. */
    void onReleased(BiConsumer<UUID, Release> listener) { this.releases = Objects.requireNonNull(listener, "listener"); }

    /** The player holding (or about to lie on) this bed. */
    Optional<UUID> holder(UUID instanceId, int bed) {
        Holding holding = byBed.get(new BedKey(instanceId, bed));
        return holding == null ? Optional.empty() : Optional.of(holding.playerId);
    }

    /** Whether the player lies (not only reserved) on a bed. */
    boolean lying(UUID playerId) {
        Holding holding = byPlayer.get(playerId);
        return holding != null && holding.down;
    }

    @Override public boolean holds(UUID playerId) { return byPlayer.containsKey(playerId); }

    // ---- Asking for a bed.

    /**
     * A standing admitted click whose state offers seats ({@link ContentFurnitureStates#admitted}), on {@code record} as it is now.
     * True when beds answered it (a bed taken, or a refusal told); false leaves the click to the seats: furniture without beds, or
     * with seats to fall back on when no bed can be had.
     */
    boolean clicked(ContentFurnitureInteractions.Admission admission, ContentFurnitureInstance record, Player player) {
        if (closed || admission.origin() == Origin.REQUEST) return false;
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || profile.beds().isEmpty()) return false;
        if (byPlayer.containsKey(player.getUniqueId())) return true;
        boolean fallBack = !profile.seats().isEmpty();
        if (seats.holds(player.getUniqueId())) {
            player.sendActionBar(ContentFurnitureFeedback.cannotLie());
            return true;
        }
        if (presentation == null) {
            if (fallBack) return false;
            player.sendActionBar(ContentFurnitureFeedback.bedsUnavailable());
            return true;
        }
        Refusal unavailable = availability(record, player, OptionalInt.empty());
        if (unavailable == null) {
            reserve(record, player, choose(record, profile, player, OptionalInt.empty()), admission.interactionId(), true);
            return true;
        }
        if (fallBack) return false;
        if (unavailable.outcome() == AbilityOutcome.DENIED) player.sendActionBar(ContentFurnitureFeedback.bedTaken());
        return true;
    }

    /** The shared admission sequence ({@link ContentFurnitureSpotRequests}), with beds as its spots. */
    @Override public EffectOperation<Rested> request(Request request) {
        return ContentFurnitureSpotRequests.request(furniture, interactions, request.playerId(), request.instanceId(), request.item(),
            request.bed(), new ContentFurnitureSpotRequests.Spots<>() {
                @Override public Rested refused(AbilityOutcome outcome, String detail) { return Rested.refused(outcome, detail); }

                @Override public boolean closed() { return closed; }

                @Override public EffectOperation<Rested> held(Player player, ContentFurnitureInstance record) {
                    return ContentFurnitureBeds.this.held(player, record);
                }

                @Override public Refusal availability(ContentFurnitureInstance record, Player player, OptionalInt requested) {
                    return ContentFurnitureBeds.this.availability(record, player, requested);
                }

                @Override public EffectOperation<Rested> take(ContentFurnitureInstance record, Player player, OptionalInt requested,
                                                              UUID interactionId) {
                    return operation(reserve(record, player, choose(record, furniture.profileOf(record), player, requested),
                        interactionId, false));
                }
            });
    }

    /** The player's bed on this instance (the same one, at most once), a refusal for a bed elsewhere or a seat, null for none. */
    private EffectOperation<Rested> held(Player player, ContentFurnitureInstance record) {
        if (seats.holds(player.getUniqueId())) return done(Rested.refused(AbilityOutcome.DENIED, "the player holds a seat"));
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding == null) return null;
        if (!holding.instanceId().equals(record.instanceId()))
            return done(Rested.refused(AbilityOutcome.DENIED, "the player already holds another bed"));
        return operation(holding);
    }

    /** Null when the bed asked for (or, for none, some bed) is free and can be shown; the reason otherwise. */
    private Refusal availability(ContentFurnitureInstance record, Player player, OptionalInt requested) {
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its Item is no longer furniture");
        if (!profile.revision().equals(record.profileRevision()))
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its profile changed since it was placed");
        if (profile.beds().isEmpty()) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no beds");
        if (requested.isPresent() && requested.getAsInt() >= profile.beds().size())
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no bed " + requested.getAsInt());
        if (presentation == null) return new Refusal(AbilityOutcome.DENIED, "beds unavailable on this server");
        if (!ContentFurnitureStates.allowsSeats(profile, record))
            return new Refusal(AbilityOutcome.DENIED, "the furniture's current state offers no bed");
        if (choose(record, profile, player, requested) < 0)
            return new Refusal(AbilityOutcome.DENIED, requested.isPresent() ? "that bed is taken" : "every bed is taken");
        return null;
    }

    /** The bed asked for if it is free, else the free bed nearest the player; -1 for none. */
    private int choose(ContentFurnitureInstance record, ContentFurnitureProfile profile, Player player, OptionalInt requested) {
        World world = Bukkit.getWorld(record.anchor().worldId());
        if (world == null) return -1;
        List<ContentFurnitureProfile.Bed> beds = profile.beds(record.orientation());
        Location from = player.getLocation();
        int best = -1;
        double nearest = Double.MAX_VALUE;
        for (int index = 0; index < beds.size(); index++) {
            if (requested.isPresent() && requested.getAsInt() != index || byBed.containsKey(new BedKey(record.instanceId(), index))) continue;
            double distance = from.getWorld() == world ? from.distanceSquared(centre(cell(world, record, beds.get(index)))) : 0;
            if (distance < nearest) {
                nearest = distance;
                best = index;
            }
        }
        return best;
    }

    private Holding reserve(ContentFurnitureInstance record, Player player, int bed, UUID interactionId, boolean click) {
        Holding holding = new Holding(player.getUniqueId(), record, bed, interactionId, content.generation(), click);
        byPlayer.put(holding.playerId, holding);
        byBed.put(new BedKey(holding.instanceId(), bed), holding);
        lays.add(holding);
        wake();
        return holding;
    }

    // ---- Lying down, from a later tick.

    private void lie(Holding holding) {
        if (closed || byPlayer.get(holding.playerId) != holding || holding.down) return;
        Player player = Bukkit.getPlayer(holding.playerId);
        ContentFurnitureInstance record = furniture.cached(holding.instanceId());
        String stale = stale(holding, player, record);
        if (stale != null) {
            refuse(holding, AbilityOutcome.STALE, stale, player);
            return;
        }
        ContentFurnitureProfile profile = furniture.profileOf(record);
        ContentFurnitureProfile.Bed bed = profile.beds(record.orientation()).get(holding.bed);
        float yaw = ContentFurnitureProfile.bedYaw(record.orientation(), bed);
        Block cell = cell(player.getWorld(), record, bed);
        // Where the vanilla client puts a sleeper itself: the cell's centre, at a bed's height.
        Location at = new Location(cell.getWorld(), cell.getX() + 0.5, cell.getY() + 0.6875, cell.getZ() + 0.5, yaw, 0f);
        boolean moved;
        moving = holding;
        try {
            moved = player.teleport(at, PlayerTeleportEvent.TeleportCause.PLUGIN);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A player could not be moved onto a furniture bed", failure);
            refuse(holding, AbilityOutcome.FAILED, "the server failed while laying the player down", player);
            return;
        } finally {
            moving = null;
        }
        // A listener may have ended the reservation while the teleport was decided.
        if (byPlayer.get(holding.playerId) != holding) return;
        if (!moved) {
            refuse(holding, AbilityOutcome.DENIED, "the teleport onto the bed was refused", player);
            return;
        }
        try {
            presentation.lie(player, cell, face(yaw));
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A player could not be shown lying on a furniture bed", failure);
            // Whatever part of the view was sent (a client-only block, a pose kept by the rewrite) is taken back.
            try {
                presentation.rise(player);
            } catch (RuntimeException ignored) {
                // Nothing more can be undone.
            }
            refuse(holding, AbilityOutcome.FAILED, "the server failed while laying the player down", player);
            return;
        }
        holding.down = true;
        holding.since = ticks.getAsInt();
        holding.skipNight = bed.skipNight();
        holding.resetPhantoms = bed.resetPhantoms();
        if (holding.resetPhantoms) player.setStatistic(Statistic.TIME_SINCE_REST, 0);
        holding.completion.complete(new Rested(AbilityOutcome.APPLIED, Optional.of(holding.furniture), OptionalInt.of(holding.bed),
            Optional.of(holding.interactionId), "lying"));
        occupancy(holding, FurnitureEventsContract.Kind.BED_ENTERED, Optional.empty());
        if (holding.skipNight) nightSkip.schedule(player.getWorld(), FurnitureNightSkip.DEEP_SLEEP_TICKS);
    }

    /** Null when the reservation can still lie down: the same plan, a usable instance with that bed, the player there. */
    private String stale(Holding holding, Player player, ContentFurnitureInstance record) {
        if (presentation == null) return "beds unavailable on this server";
        if (content.generation() != holding.generation) return "Content's plan changed before the player lay down";
        if (record == null || !furniture.usable(record.instanceId())) return "the furniture is no longer usable";
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || !profile.revision().equals(record.profileRevision())) return "the furniture's profile changed";
        if (holding.bed >= profile.beds().size()) return "the furniture no longer has that bed";
        if (!ContentFurnitureStates.allowsSeats(profile, record)) return "the furniture's state closed its beds";
        if (player == null || !player.isOnline() || player.isDead()) return "the player is not online";
        if (!player.getWorld().getUID().equals(holding.worldId())) return "the player is in another world";
        if (player.getGameMode() == GameMode.SPECTATOR) return "a spectator does not lie down";
        if (player.isInsideVehicle()) return "the player is riding something";
        return null;
    }

    /** A reservation that never lay down ends: told to its click, answered to its request. */
    private void refuse(Holding holding, AbilityOutcome outcome, String detail, Player player) {
        if (byPlayer.get(holding.playerId) != holding) return;
        forget(holding);
        holding.completion.complete(Rested.refused(outcome, detail));
        if (holding.click && player != null && player.isOnline()) player.sendActionBar(ContentFurnitureFeedback.cannotLie());
    }

    // ---- Getting up: the one rise path.

    /** "Leave Bed" (or Esc) from the client, handed back on the server thread. */
    void leaveBed(UUID playerId) {
        Holding holding = byPlayer.get(playerId);
        if (holding != null && holding.down) rise(holding, Release.LEFT, Exit.NOW, null);
    }

    /**
     * {@code MONITOR}: damage that stood wakes the sleeper; they are put down from a later tick, never inside the damage. Damage
     * that kills (the event comes before the death) is the death: {@code DIED}, and nowhere to put them down.
     */
    void damaged(Player player, double finalDamage) {
        if (player.getHealth() - finalDamage <= 0) wake(player, Release.DIED, Exit.NONE);
        else wake(player, Release.DAMAGED, Exit.LATER);
    }

    /** {@code MONITOR}: a death that stood. The player respawns elsewhere. */
    void died(Player player) { wake(player, Release.DIED, Exit.NONE); }

    /** {@code MONITOR}: a teleport that stood and that Content did not make: the player is going elsewhere. */
    void teleported(Player player) {
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding != null && holding != moving) rise(holding, Release.MOVED, Exit.NONE, player);
    }

    /** A world change wakes a sleeper; either world's night may pass with one player fewer or more. */
    void changedWorld(Player player, World from) {
        wake(player, Release.MOVED, Exit.NONE);
        recheck(from);
        recheck(player.getWorld());
    }

    /** Before the server saves the player: up and beside the bed, so they never log in inside it; the others' night is re-checked. */
    void quit(Player player) {
        wake(player, Release.QUIT, Exit.NOW);
        recheck(player.getWorld());
    }

    /** {@code MONITOR}: a game mode change that stood. A sleeper made a spectator gets up (and is never counted); a player
     * entering or leaving spectator changes who is active. */
    void gameModeChanged(Player player, GameMode mode) {
        if (mode == GameMode.SPECTATOR) wake(player, Release.LEFT, Exit.NOW);
        recheck(player.getWorld());
    }

    /** Vanilla skipped the night itself (enough real sleepers): the furniture sleepers there get up too; the time is vanilla's. */
    void nightSkipped(World world) { morning(world); }

    /** A player started tracking another: a sleeper is shown lying to them once the server has sent them the sleeper (next tick). */
    void tracked(Player viewer, Entity entity) {
        if (!(entity instanceof Player sleeper) || !lying(sleeper.getUniqueId())) return;
        UUID viewerId = viewer.getUniqueId();
        UUID sleeperId = sleeper.getUniqueId();
        main.later(1, () -> {
            Player seeing = Bukkit.getPlayer(viewerId);
            Player lying = Bukkit.getPlayer(sleeperId);
            if (closed || seeing == null || lying == null || !lying(sleeperId)) return;
            try {
                presentation.show(seeing, lying);
            } catch (RuntimeException failure) {
                logger.log(Level.FINE, "A sleeper could not be shown to a new viewer", failure);
            }
        });
    }

    /** A player entered or left a vanilla bed in this world: it may change whether the night can be skipped. */
    void vanillaBed(World world) {
        nightSkip.schedule(world, 1);
        nightSkip.schedule(world, FurnitureNightSkip.DEEP_SLEEP_TICKS + 1);
    }

    /** One check of the world's night a tick later, when someone lies on a furniture bed there. */
    private void recheck(World world) {
        for (Holding holding : byPlayer.values()) {
            if (holding.down && holding.skipNight && holding.worldId().equals(world.getUID())) {
                nightSkip.schedule(world, 1);
                return;
            }
        }
    }

    /** Sleepers of {@code skipNight} beds who have lain long enough are counted by vanilla from now on. */
    private void deep(World world, int now) {
        for (Holding holding : byPlayer.values()) {
            if (!holding.down || !holding.skipNight || holding.ignoring || !holding.worldId().equals(world.getUID())
                || now - holding.since < FurnitureNightSkip.DEEP_SLEEP_TICKS) continue;
            Player player = Bukkit.getPlayer(holding.playerId);
            if (player == null) continue;
            holding.ignoredBefore = player.isSleepingIgnored();
            holding.ignoring = true;
            player.setSleepingIgnored(true);
        }
    }

    private void wake(Player player, Release reason, Exit exit) {
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding != null) rise(holding, reason, exit, player);
    }

    @Override public void closed(ContentFurnitureInstance instance, ContentFurnitureRuntime.Closure closure) {
        // An unload is reported inside Paper's event: its sleepers are put down from a later tick.
        Exit exit = closure == ContentFurnitureRuntime.Closure.UNLOADED ? Exit.LATER : Exit.NOW;
        for (Holding holding : holdings(instance.instanceId())) rise(holding, Release.FURNITURE_GONE, exit, null);
    }

    /** Inside the click's (or a write taken back's) pass: released now, put down from a later tick. */
    @Override public void closedByState(ContentFurnitureInstance instance) {
        for (Holding holding : holdings(instance.instanceId())) rise(holding, Release.FURNITURE_GONE, Exit.LATER, null);
    }

    @Override public void afterPublication() {
        var generation = content.generation();
        for (Holding holding : List.copyOf(byPlayer.values())) {
            ContentFurnitureInstance record = furniture.cached(holding.instanceId());
            ContentFurnitureProfile profile = record == null ? null : furniture.profileOf(record);
            if (profile == null || !profile.revision().equals(record.profileRevision()) || holding.bed >= profile.beds().size())
                rise(holding, Release.FURNITURE_GONE, Exit.NOW, null);
            else if (!holding.down && holding.generation != generation)
                refuse(holding, AbilityOutcome.STALE, "Content's plan changed before the player lay down", null);
        }
    }

    /** Sleepers get up beside the bed before it goes; where no safe cell is, they stand where they lay, which the removal clears.
     * Beds never refuse a removal. */
    @Override public boolean vacate(ContentFurnitureInstance record) {
        for (Holding holding : holdings(record.instanceId())) rise(holding, Release.FURNITURE_GONE, Exit.NOW, null);
        return true;
    }

    /** The night was skipped: every furniture sleeper in the world gets up. */
    private void morning(World world) {
        for (Holding holding : List.copyOf(byPlayer.values()))
            if (holding.down && holding.worldId().equals(world.getUID())) rise(holding, Release.MORNING, Exit.NOW, null);
    }

    /**
     * The one way a bed is released. A reservation that never lay down only ends; a sleeper sees themselves (and is seen) standing,
     * gets back the flags the bed set, is put down per {@code exit}, and Extensions get the one {@code BED_LEFT}.
     */
    private void rise(Holding holding, Release reason, Exit exit, Player given) {
        if (byPlayer.get(holding.playerId) != holding) return;
        forget(holding);
        if (!holding.completion.isDone())
            holding.completion.complete(Rested.refused(closed ? AbilityOutcome.CANCELLED : AbilityOutcome.STALE,
                "the bed was released before the player lay down"));
        if (!holding.down) return;
        Player player = given != null ? given : Bukkit.getPlayer(holding.playerId);
        if (player != null) {
            try {
                presentation.rise(player);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "A sleeper's view could not be restored", failure);
            }
            if (holding.ignoring) player.setSleepingIgnored(holding.ignoredBefore);
            if (holding.resetPhantoms) player.setStatistic(Statistic.TIME_SINCE_REST, 0);
            switch (exit) {
                case NOW -> putDown(holding, player);
                case LATER -> {
                    putDowns.add(() -> putDown(holding, Bukkit.getPlayer(holding.playerId)));
                    wake();
                }
                case NONE -> {}
            }
        }
        try {
            releases.accept(holding.playerId, reason);
        } catch (RuntimeException ignored) {
            // A diagnostic observer cannot change a release.
        }
        occupancy(holding, FurnitureEventsContract.Kind.BED_LEFT, Optional.of(reason));
        World world = Bukkit.getWorld(holding.worldId());
        // One fewer player in the world (a quit) may be what lets the others' night pass.
        if (reason != Release.MORNING && world != null) nightSkip.schedule(world, 1);
    }

    /** Beside the bed, at the foot end first, when the player is still there; where it is unsafe everywhere, nowhere. */
    private void putDown(Holding holding, Player player) {
        if (player == null || !player.isOnline() || player.isDead() || !player.getWorld().getUID().equals(holding.worldId())) return;
        ContentFurnitureInstance record = furniture.cached(holding.instanceId());
        if (record == null) record = holding.placed;
        ContentFurnitureProfile profile = furniture.profileOf(record);
        ContentFurnitureProfile.Bed bed = profile != null && holding.bed < profile.beds().size()
            ? profile.beds(record.orientation()).get(holding.bed) : null;
        Location spot = bed == null ? player.getLocation() : centre(cell(player.getWorld(), record, bed));
        spot.setY(Math.floor(spot.getY()));
        // Somebody else moved them meanwhile: they are not by the bed any more.
        if (player.getLocation().distanceSquared(spot) > 4) return;
        float feet = bed == null ? player.getLocation().getYaw() : ContentFurnitureProfile.bedYaw(record.orientation(), bed) + 180f;
        Location exit = ContentFurnitureExits.near(furniture, record, spot, feet);
        if (exit == null) {
            logger.fine("No safe cell beside a furniture bed; its sleeper stands where they lay");
            return;
        }
        if (!player.teleport(exit, PlayerTeleportEvent.TeleportCause.PLUGIN))
            logger.warning("A plugin refused to put a player down beside a furniture bed; they stand where they lay");
    }

    private void forget(Holding holding) {
        byPlayer.remove(holding.playerId);
        byBed.remove(new BedKey(holding.instanceId(), holding.bed), holding);
        lays.remove(holding);
    }

    /** The bed's occurrence, naming the instance as it is now, or as it was reserved when it is gone. */
    private void occupancy(Holding holding, FurnitureEventsContract.Kind kind, Optional<Release> reason) {
        ContentFurnitureInstance record = furniture.cached(holding.instanceId());
        events.occupancy(kind, record == null ? holding.furniture : ContentFurnitureEvents.reference(record), holding.playerId,
            new FurnitureEventsContract.Occupancy(holding.interactionId, holding.bed, reason));
    }

    // ---- Later ticks.

    private void wake() {
        if (closed || flush != null) return;
        flush = main.later(1, this::flush);
    }

    private void flush() {
        flush = null;
        if (closed) return;
        List<Runnable> downs = List.copyOf(putDowns);
        putDowns.clear();
        downs.forEach(Runnable::run);
        while (!lays.isEmpty()) lie(lays.poll());
    }

    // ---- Helpers.

    /** The world block a bed lies in: the anchor plus the bed's cell turned with the furniture. */
    private static Block cell(World world, ContentFurnitureInstance record, ContentFurnitureProfile.Bed bed) {
        BlockPosition anchor = record.anchor();
        return world.getBlockAt(anchor.x() + bed.x(), anchor.y() + bed.y(), anchor.z() + bed.z());
    }

    private static Location centre(Block cell) { return new Location(cell.getWorld(), cell.getX() + 0.5, cell.getY(), cell.getZ() + 0.5); }

    /** A quarter-turn yaw as the block face it points to (0 is south, +z). */
    static BlockFace face(float yaw) {
        return switch (Math.floorMod(Math.round(yaw / 90f), 4)) {
            case 1 -> BlockFace.WEST;
            case 2 -> BlockFace.NORTH;
            case 3 -> BlockFace.EAST;
            default -> BlockFace.SOUTH;
        };
    }

    private List<Holding> holdings(UUID instanceId) {
        List<Holding> found = new ArrayList<>();
        for (Holding holding : byPlayer.values()) if (holding.instanceId().equals(instanceId)) found.add(holding);
        return found;
    }

    private static EffectOperation<Rested> done(Rested rested) { return ContentFurnitureBedRequests.done(rested); }

    private static EffectOperation<Rested> operation(Holding holding) {
        return new EffectOperation<>(UUID.randomUUID(), holding.completion);
    }

    /** Stops: every sleeper gets up beside their bed, pending reservations are cancelled, no check of the night runs again. */
    @Override public void close() {
        if (closed) return;
        closed = true;
        for (Holding holding : List.copyOf(byPlayer.values())) rise(holding, Release.FURNITURE_GONE, Exit.NOW, null);
        if (flush != null) flush.close();
        flush = null;
        // Put-downs a damage or an unload left for a later tick run now: nobody stays inside the model.
        List<Runnable> downs = List.copyOf(putDowns);
        putDowns.clear();
        downs.forEach(Runnable::run);
        lays.clear();
        nightSkip.close();
    }
}
