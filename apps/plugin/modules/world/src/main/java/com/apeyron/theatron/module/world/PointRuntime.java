package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointMembershipTransition;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import com.apeyron.theatron.api.Registration;


import com.google.gson.JsonObject;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Sound;
import org.bukkit.World;
import org.bukkit.entity.Player;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Logger;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * THE POINT RUNTIME — where the map's placed points actually run in game.
 *
 * <p>The sibling of {@link RegionRuntime}, for the half of the map that is not a rectangle. A
 * protected runtime deployment hands it the WHOLE set; it moves the world spawn and registers the
 * places for the per-player {@link #tick()} that announces them on arrival.
 *
 * <h2>Replace, never merge</h2>
 *
 * <p>The desired set carries every point the map has, and applying it makes the world match —
 * including removing points that are gone. A per-point upsert has nowhere to express a deletion,
 * and the result would be yesterday's place still announcing itself in a town that no longer has
 * one, with nothing in the dashboard left to explain it.
 *
 * <h2>Main thread only</h2>
 *
 * <p>Every method reads or writes the world (ADR-0012). The caller hops runtime activation and
 * schedules the tick.
 */
final class PointRuntime implements WorldPointRuntime {

    /** Half a second, matching the region runtime — the same reason: live enough, cheap enough. */
    public static final long TICK_PERIOD = 10L;

    /** How far a player may be from a place and still be told they have arrived. */
    private static final int DEFAULT_POI_RADIUS = 8;
    private static final int MAX_POI_RADIUS = 128;

    private final Logger logger;
    private final PointStore store;

    /** The deployed set, by key. A {@link LinkedHashMap} so the console lists them as authored. */
    private final Map<String, DeployedPoint> points = new LinkedHashMap<>();

    /** Which places each player was inside on the previous tick, to fire arrival once. */
    private final Map<UUID, Set<String>> inside = new HashMap<>();
    private final CopyOnWriteArrayList<MembershipSubscription> membershipSubscriptions = new CopyOnWriteArrayList<>();

    /**
     * Who has already been told about a `once` place, this server run.
     *
     * <p>In memory, and said out loud rather than hidden: persisting it needs a per-player store
     * the plugin does not have, and which belongs on the engine where a player's history already
     * lives. A restart announces the place again — a failure mode an operator can understand,
     * unlike a discovery that silently never fires because a file got corrupted. The same trade
     * {@code reward-on-enter} makes for the same reason.
     */
    private final Set<String> announced = new HashSet<>();

    public PointRuntime(Logger logger, PointStore store) {
        this.logger = logger;
        this.store = store;
    }

    // ---- apply -------------------------------------------------------------

    /**
     * Apply the WHOLE set and persist it. Kept for the local runtime API; protected deployments use
     * {@link #replaceAll}.
     */
    public void apply(List<DeployedPoint> desired) {
        applyAll(desired);
        if (store != null) store.save(points.values());
    }

    /**
     * Protected Runtime Snapshot path. It deliberately does not write {@code points.json}: the
     * sealed deployment in SQLite is the recovery source for this path.
     */
    @Override
    public void replaceAll(List<WorldPoint> desired) {
        applyAll(desired.stream().map(PointRuntime::fromWorldPoint).toList());
    }

    @Override
    public List<WorldPoint> snapshot() {
        return points.values().stream().map(PointRuntime::toWorldPoint).toList();
    }

    @Override
    public Registration onMembership(int radius, Consumer<WorldPointMembershipTransition> listener) {
        if (radius < 1 || radius > MAX_POI_RADIUS) throw new IllegalArgumentException("radius must be between 1 and " + MAX_POI_RADIUS);
        MembershipSubscription subscription = new MembershipSubscription(radius, listener);
        membershipSubscriptions.add(subscription);
        AtomicBoolean open = new AtomicBoolean(true);
        return () -> {
            if (!open.compareAndSet(true, false)) return;
            membershipSubscriptions.remove(subscription);
            subscription.previous.clear();
        };
    }

    /**
     * Re-apply the points persisted from a previous run — the boot path, so a restarted server
     * comes back with its spawn and places without anyone pressing publish. Does NOT re-persist:
     * it is loading what is already on disk.
     */
    public void restore() {
        if (store == null) return;
        List<DeployedPoint> loaded = store.load();
        if (loaded.isEmpty()) return;
        applyAll(loaded);
        logger.info("[Theatron] restored " + loaded.size() + " map point(s) from disk on startup.");
    }

    /**
     * Past this many points, an apply is worth warning about.
     *
     * <p>Resolving a point with no authored Y calls {@code getHighestBlockYAt}, which LOADS the
     * chunk if it is not loaded. That is fine on a deploy — it is an operator action, not a tick —
     * but a few hundred of them in one main-thread pass is a visible hitch, and an operator whose
     * server stutters the moment they press Pubblica deserves to find the number in their log
     * rather than guess. Not a refusal: it is the author's map, and the cost is a one-off.
     */
    private static final int NOISY_APPLY = 64;

    /** The shared body of apply and restore: make the world match {@code desired}. */
    private void applyAll(List<DeployedPoint> desired) {
        if (desired.size() > NOISY_APPLY) {
            logger.warning("[Theatron] applying " + desired.size() + " map points at once. Each one"
                + " without a fixed height loads its chunk to find the ground, so expect a brief"
                + " hitch. This is a one-off per publish, not a running cost.");
        }
        points.clear();
        // Membership is keyed by point; a point that is gone must not leave a player permanently
        // "inside" it, which would suppress the arrival if the author put it back.
        inside.clear();
        membershipSubscriptions.forEach(subscription -> subscription.previous.clear());

        int spawns = 0;
        int places = 0;
        for (DeployedPoint p : desired) {
            points.put(p.key, p);
            switch (p.kind) {
                case SPAWN -> {
                    // Only the FIRST spawn point moves the world spawn. Minecraft has exactly one
                    // per world, so a second one is the author expressing something the game cannot
                    // do — said out loud rather than silently letting the last one win, which would
                    // make the result depend on list order nobody can see.
                    if (spawns == 0) {
                        if (applySpawn(p)) spawns++;
                    } else {
                        logger.warning("[Theatron] point \"" + p.key + "\": a world has exactly one "
                            + "spawn point and another point already set it. This one is ignored — "
                            + "delete one of them on the map.");
                    }
                }
                case POI -> places++;
            }
        }

        logger.info("[Theatron] map points applied: " + spawns + " spawn, " + places + " place(s).");
    }

    /**
     * A `spawn` point — where players appear.
     *
     * <p>This sets the WORLD's spawn, which is also where a player without a bed respawns and where
     * the compass points. It is the whole feature: the tool has been on the map's palette since the
     * map was built and until now placed a dot that reached nothing.
     */
    private boolean applySpawn(DeployedPoint p) {
        Location where = p.resolve();
        if (where == null) {
            logger.warning("[Theatron] point \"" + p.key + "\": no world loaded; spawn not moved.");
            return false;
        }
        // Facing, so an author can decide what a new player is looking at. Absent → due north,
        // which is what the world already does.
        where.setYaw((float) Frames.integer(p.config, "yaw", 0));
        World world = where.getWorld();
        if (world == null) return false;
        world.setSpawnLocation(where);
        // READ BACK, do not echo. Printing `where` would say what we ASKED for, which is true even
        // when the call did nothing; printing what the world reports afterwards is the only line
        // that answers "did the spawn actually move". Same argument as `/theatron npc equip`.
        Location now = world.getSpawnLocation();
        logger.info("[Theatron] point \"" + p.key + "\": world spawn is now "
            + world.getName() + " " + now.getBlockX() + " " + now.getBlockY() + " "
            + now.getBlockZ() + " (asked for " + where.getBlockX() + " " + where.getBlockY()
            + " " + where.getBlockZ() + ").");
        return true;
    }

    private static DeployedPoint fromWorldPoint(WorldPoint point) {
        return new DeployedPoint(
            point.key(),
            DeployedPoint.Kind.from(point.kind()),
            point.label(),
            point.world(),
            point.x(),
            point.z(),
            point.y(),
            point.config());
    }

    private static WorldPoint toWorldPoint(DeployedPoint point) {
        return new WorldPoint(
            point.key,
            point.kind.wire(),
            point.label,
            point.world,
            point.x,
            point.z,
            point.y,
            point.config);
    }

    // ---- tick --------------------------------------------------------------

    /**
     * Announce a `poi` to whoever has just arrived at it.
     *
     * <p>Enter/exit rather than "is inside", so a player standing in a market square is told once
     * and then left alone. The exit half is what re-arms it: walk away and back and you are
     * greeted again, unless the author asked for a one-time discovery.
     */
    public void tick() {
        if (points.isEmpty() && inside.isEmpty() && membershipSubscriptions.stream().allMatch(subscription -> subscription.previous.isEmpty())) return;

        List<DeployedPoint> places = new ArrayList<>();
        for (DeployedPoint p : points.values()) if (p.kind == DeployedPoint.Kind.POI) places.add(p);
        if (places.isEmpty() && inside.isEmpty() && membershipSubscriptions.stream().allMatch(subscription -> subscription.previous.isEmpty())) return;

        Set<UUID> online = new HashSet<>();
        for (Player player : Bukkit.getOnlinePlayers()) {
            UUID id = player.getUniqueId();
            online.add(id);
            Location loc = player.getLocation();
            Set<String> now = new HashSet<>();

            for (DeployedPoint p : places) {
                if (near(loc, p)) {
                    now.add(p.key);
                    if (!inside.getOrDefault(id, Set.of()).contains(p.key)) onArrive(player, p);
                }
            }
            inside.put(id, now);
            for (MembershipSubscription subscription : membershipSubscriptions) {
                Set<String> current = new HashSet<>();
                for (DeployedPoint place : places) if (near(loc, place, subscription.radius)) current.add(place.key);
                Set<String> previous = subscription.previous.getOrDefault(id, Set.of());
                Set<String> entered = new HashSet<>(current); entered.removeAll(previous);
                Set<String> exited = new HashSet<>(previous); exited.removeAll(current);
                subscription.previous.put(id, Set.copyOf(current));
                if (!entered.isEmpty() || !exited.isEmpty()) subscription.listener.accept(
                    new WorldPointMembershipTransition(id, current, entered, exited));
            }
        }
        inside.keySet().removeIf(id -> !online.contains(id));
        membershipSubscriptions.forEach(subscription -> subscription.previous.keySet().removeIf(id -> !online.contains(id)));
    }

    /**
     * Whether a player is at a place — a horizontal distance, not a sphere.
     *
     * <p>Y is deliberately ignored: a point of interest is a PLACE on a top-down map, and an author
     * who put one in a market square means the square, not a disc at Y=64 that stops working when
     * you climb the steps to the well.
     */
    private static boolean near(Location loc, DeployedPoint p) {
        World w = loc.getWorld();
        if (w == null) return false;
        if (p.world != null && !p.world.equals(w.getName())) return false;
        int radius = clamp(Frames.integer(p.config, "radius", DEFAULT_POI_RADIUS), 1, MAX_POI_RADIUS);
        return near(loc, p, radius);
    }

    private static boolean near(Location loc, DeployedPoint p, int radius) {
        World w = loc.getWorld();
        if (w == null) return false;
        if (p.world != null && !p.world.equals(w.getName())) return false;
        double dx = loc.getX() - (p.x + 0.5);
        double dz = loc.getZ() - (p.z + 0.5);
        return dx * dx + dz * dz <= (double) radius * radius;
    }

    private void onArrive(Player player, DeployedPoint p) {
        boolean once = Frames.bool(p.config, "once", false);
        String seenKey = p.key + "#" + player.getUniqueId();
        if (once && !announced.add(seenKey)) return;

        String message = Frames.string(p.config, "message", null);
        if (message == null || message.isBlank()) message = p.label;

        switch (Frames.string(p.config, "display", "actionbar")) {
            case "chat" -> player.sendMessage(Component.text(message));
            case "title" -> player.showTitle(net.kyori.adventure.title.Title.title(
                Component.text(p.label),
                Component.text(message.equals(p.label) ? "" : message),
                // Fade in, hold, fade out. Short: it is an arrival, not a cutscene.
                net.kyori.adventure.title.Title.Times.times(
                    Duration.ofMillis(300), Duration.ofSeconds(2), Duration.ofMillis(600))));
            default -> player.sendActionBar(Component.text(message));
        }

        String sound = Frames.string(p.config, "sound", null);
        if (sound != null && !sound.isBlank() && !"none".equals(sound)) {
            // A small named vocabulary rather than a raw Minecraft sound key, for the reason
            // `ambient-sound` gives: a key is a version-specific fact and an author picking from a
            // list cannot author one that does not exist on the server they sell to.
            Sound resolved = switch (sound) {
                case "chime" -> Sound.BLOCK_NOTE_BLOCK_CHIME;
                case "bell" -> Sound.BLOCK_BELL_USE;
                case "level" -> Sound.ENTITY_PLAYER_LEVELUP;
                case "portal" -> Sound.BLOCK_PORTAL_TRIGGER;
                default -> Sound.ENTITY_EXPERIENCE_ORB_PICKUP;
            };
            player.playSound(player.getLocation(), resolved, 0.6f, 1f);
        }
    }

    // ---- reads -------------------------------------------------------------

    /** The deployed points, for `/theatron points`. In the order the map authored them. */
    public Collection<DeployedPoint> list() {
        return points.values();
    }

    /** Forget every point. Used when a server is unlinked. */
    public int clearAll() {
        points.clear();
        inside.clear();
        membershipSubscriptions.forEach(subscription -> subscription.previous.clear());
        announced.clear();
        if (store != null) store.save(points.values());
        return 0;
    }

    private static int clamp(int v, int min, int max) {
        return v < min ? min : Math.min(v, max);
    }

    private static final class MembershipSubscription {
        private final int radius;
        private final Consumer<WorldPointMembershipTransition> listener;
        private final Map<UUID, Set<String>> previous = new HashMap<>();
        private MembershipSubscription(int radius, Consumer<WorldPointMembershipTransition> listener) {
            this.radius = radius;
            this.listener = listener;
        }
    }
}
