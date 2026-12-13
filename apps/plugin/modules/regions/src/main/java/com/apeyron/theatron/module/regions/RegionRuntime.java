package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.npc.NpcProvider;


import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.Particle;
import org.bukkit.World;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Animals;
import org.bukkit.entity.Player;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.bukkit.util.Vector;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Consumer;
import java.util.logging.Logger;

/**
 * THE REGION RUNTIME — where authored region modules actually run in game (ADR-0014).
 *
 * <p>A protected runtime deployment hands it {@link DeployedRegion} resources; it applies the
 * ONE-SHOT modules immediately (spawn a population, set the weather) and registers the region for the
 * per-player {@link #tick()} loop, which every half-second works out who is inside which region
 * and applies the CONTINUOUS and ENTER/EXIT modules (effects, flight, game mode, greetings,
 * teleports). Flag-based modules (pvp, build, keep-inventory, natural spawns) are enforced by
 * {@link RegionListener}, which consults this runtime from the relevant Bukkit event.
 *
 * <p><b>Honest coverage.</b> This is the first broad pass: the high-value modules run, and each
 * remaining one is a case in a switch, not new plumbing. What is NOT yet executed is logged once
 * per type via {@link #notePending} so an operator can see exactly what authored-but-not-yet-live
 * looks like, rather than wondering why a block did nothing.
 *
 * <p><b>Main thread only</b> — every method reads or writes the world (ADR-0012). The caller
 * schedules the tick and hops runtime activation onto the main thread.
 */
final class RegionRuntime implements RuntimeRegionRuntime {

    /** Half a second. Frequent enough to feel live, cheap enough for a full player×region scan. */
    public static final long TICK_PERIOD = 10L;

    private final Logger logger;
    private final RegionPopulator populator;
    private final RegionProvider regionProvider;
    private ContentProvider contentProvider;

    private final Map<String, DeployedRegion> regions = new HashMap<>();
    private final Map<String, DeployedRegion> regionsByResource = new HashMap<>();
    /** Which regions each player was inside on the previous tick, to detect enter/exit. */
    private final Map<UUID, Set<String>> membership = new HashMap<>();
    /** Last observed position retained so teardown can publish a deterministic exit even offline. */
    private final Map<UUID, RegionProvider.Position> membershipPositions = new HashMap<>();
    private final List<Consumer<MembershipTransition>> membershipListeners = new ArrayList<>();
    /** Players we granted flight to, so we can take it back on exit. */
    private final Set<UUID> flightGranted = new HashSet<>();
    /** Module types we have already logged as not-yet-executed, to log each once. */
    private final Set<String> pendingLogged = new HashSet<>();

    /** Counts every {@link #tick()} call (one per {@link #TICK_PERIOD} server ticks = 0.5s). The
     *  clock the mob spawner and wave spawner schedule against, so they need no wall clock. */
    private long tickCount = 0;
    /** Per mob-spawner region: the {@link #tickCount} at which it may next top up its mobs. */
    private final Map<String, Long> spawnerNextTick = new HashMap<>();
    /** Per wave-spawner region: how far through its waves it is. */
    private final Map<String, WaveState> waves = new HashMap<>();
    /** Per population region: whether its "fascia oraria" is currently open, to toggle on change. */
    private final Map<String, Boolean> populationActive = new HashMap<>();
    /** Per animal-population region: whether its owned animals are currently materialized. */
    private final Map<String, Boolean> animalPopulationActive = new HashMap<>();
    private final Map<UUID, AnimalControl> animalControls = new HashMap<>();
    private record AnimalControl(String regionKey, boolean canBreed, boolean roams) {}

    /** A wave-spawner's progress in one region. Reset when the region empties, so it re-runs. */
    private static final class WaveState {
        int waveIndex;      // waves already spawned
        long nextWaveTick;  // earliest tickCount for the next wave
        boolean running = true;
    }

    public RegionRuntime(Logger logger, RegionPopulator populator, RegionProvider regionProvider) {
        this.logger = logger;
        this.populator = populator;
        this.regionProvider = regionProvider;
    }

    public void bindContentProvider(ContentProvider contentProvider) {
        this.contentProvider = contentProvider;
    }

    // ---- apply -------------------------------------------------------------

    /**
     * Protected Runtime Snapshot path. Replace-all and no {@code regions.json}: restart recovery
     * comes from the sealed active deployment.
     */
    @Override
    public void replaceAll(List<RuntimeRegion> desired) {
        Set<String> resourceKeys = new HashSet<>();
        Set<String> authoredKeys = new HashSet<>();
        for (RuntimeRegion region : desired) {
            if (!resourceKeys.add(region.resourceKey()) || !authoredKeys.add(region.key()))
                throw new IllegalArgumentException("Duplicate Region publication or authored identity");
        }
        if (regionsByResource.size() == regions.size() && sameDesiredRegions(desired)) return;
        // Read references fail closed while replacing the projection, including on failure.
        regionsByResource.clear();
        clearAllMembership(MembershipCause.REPLACEMENT);
        Set<String> wanted = new HashSet<>();
        for (RuntimeRegion region : desired) wanted.add(region.key());
        for (String existing : List.copyOf(regions.keySet())) {
            if (!wanted.contains(existing)) clear(existing);
        }
        for (RuntimeRegion region : desired) applyRegion(fromRuntimeRegion(region));
        // Establish the new geometry at publication time without synthetic gameplay entries.
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (!player.isDead()) updateMembership(player, player.getLocation(), MembershipCause.BASELINE);
        }
        for (DeployedRegion region : regions.values()) regionsByResource.put(region.resourceKey, region);
    }

    private boolean sameDesiredRegions(List<RuntimeRegion> desired) {
        if (desired.size() != regions.size()) return false;
        Map<String, RuntimeRegion> byKey = new HashMap<>();
        for (RuntimeRegion region : desired) {
            if (byKey.put(region.key(), region) != null) return false;
        }
        for (Map.Entry<String, DeployedRegion> entry : regions.entrySet()) {
            if (!toRuntimeRegion(entry.getValue()).equals(byKey.get(entry.getKey()))) return false;
        }
        return true;
    }

    @Override
    public List<RuntimeRegion> snapshot() {
        return regions.values().stream().map(RegionRuntime::toRuntimeRegion).toList();
    }

    String regionKeyForResource(String resourceKey) {
        DeployedRegion region = regionsByResource.get(resourceKey);
        return region == null ? null : region.key;
    }

    String resourceKeyForRegion(String authoredKey) {
        DeployedRegion region = regions.get(authoredKey);
        return region != null && regionsByResource.get(region.resourceKey) == region ? region.resourceKey : null;
    }

    @Override
    public List<String> containing(RegionProvider.Position position) {
        return regionProvider.containing(position).stream().filter(regions::containsKey).toList();
    }

    List<RegionAuthorizationService.RegionRule> permissionRulesAt(
        RegionProvider.Position position,
        RegionPolicy.StateRule action
    ) {
        List<RegionAuthorizationService.RegionRule> result = new ArrayList<>();
        for (String key : containing(position)) {
            DeployedRegion region = regions.get(key);
            if (region == null) continue;
            RegionPolicy.PermissionRule rule = effectivePermission(region, action, new HashSet<>());
            if (rule.mode() != RegionPolicy.PermissionMode.INHERIT) {
                result.add(new RegionAuthorizationService.RegionRule(region.key, region.priority, rule));
            }
        }
        return List.copyOf(result);
    }

    RegionPolicy.Message permissionDenialMessage(
        String regionKey,
        RegionPolicy.StateRule action
    ) {
        DeployedRegion region = regions.get(regionKey);
        if (region == null) return RegionPolicy.Message.inherited();
        RegionPolicy.MessageRule specific = switch (action) {
            case ENTRY -> RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE;
            case EXIT, EXIT_VIA_TELEPORT -> RegionPolicy.MessageRule.EXIT_DENY_MESSAGE;
            default -> null;
        };
        if (specific != null) {
            RegionPolicy.Message message = effectiveMessage(region, specific, new HashSet<>());
            if (message.mode() != RegionPolicy.MessageMode.INHERIT) return message;
        }
        return effectiveMessage(region, RegionPolicy.MessageRule.DENY_MESSAGE, new HashSet<>());
    }

    private RegionPolicy.Message effectiveMessage(
        DeployedRegion region,
        RegionPolicy.MessageRule rule,
        Set<String> visited
    ) {
        if (!visited.add(region.key)) return RegionPolicy.Message.inherited();
        RegionPolicy.Message direct = region.policy.message(rule);
        if (direct.mode() != RegionPolicy.MessageMode.INHERIT || region.parentKey == null) {
            return direct;
        }
        DeployedRegion parent = regions.get(region.parentKey);
        return parent == null ? direct : effectiveMessage(parent, rule, visited);
    }

    private RegionPolicy.PermissionRule effectivePermission(
        DeployedRegion region,
        RegionPolicy.StateRule action,
        Set<String> visited
    ) {
        if (!visited.add(region.key)) {
            return new RegionPolicy.PermissionRule(RegionPolicy.PermissionMode.NOBODY, Set.of());
        }
        RegionPolicy.PermissionRule direct = region.policy.permission(action);
        if (direct.mode() != RegionPolicy.PermissionMode.INHERIT || region.parentKey == null) {
            return direct;
        }
        DeployedRegion parent = regions.get(region.parentKey);
        return parent == null ? direct : effectivePermission(parent, action, visited);
    }

    @Override
    public com.apeyron.theatron.api.Registration onMembership(Consumer<MembershipTransition> listener) {
        membershipListeners.add(listener);
        return () -> membershipListeners.remove(listener);
    }

    /** Store a region and run its one-shot modules now. The shared body of apply and restore. */
    private void applyRegion(DeployedRegion region) {
        DeployedRegion previous = regions.get(region.key);
        if (previous != null) releaseForcedChunks(region.key, Bukkit.getWorld(previous.world));
        if (previous != null && previous.module("population") != null) {
            populator.removePopulation(region.key);
            populationActive.remove(region.key);
        }
        if (previous != null && previous.module("animal-population") != null
            && (region.module("animal-population") == null || !previous.world.equals(region.world))) {
            World previousWorld = Bukkit.getWorld(previous.world);
            if (previousWorld != null) removeAnimals(region.key, previousWorld);
        }
        animalPopulationActive.remove(region.key);
        regions.put(region.key, region);
        World world = Bukkit.getWorld(region.world);
        if (world == null) world = Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
        if (world == null) {
            logger.warning("[Theatron] region \"" + region.key + "\": no world loaded; skipped.");
            return;
        }

        for (DeployedRegion.Module m : region.modules) {
            JsonObject c = m.config();
            switch (m.type()) {
                case "population" -> {
                    populator.populate(region.key, world, region.vertices,
                        new RegionPopulator.Spec(
                            m.id(),
                            Frames.integer(c, "count", 8),
                            Frames.string(c, "genericName", "Citizen"),
                            Frames.string(c, "character", "mixed"),
                            Frames.string(c, "movement", "roam"),
                            Frames.string(c, "speed", "normal"),
                            parseGoal(c, NpcSpec.Goal.NONE),
                            parseInhabitants(c)));
                    // Fresh crowd spawns roaming; forget any cached schedule so the next tick
                    // re-evaluates and stands them down if their window is currently closed.
                    populationActive.remove(region.key);
                }
                case "animal-population" -> {
                    boolean occupancyScoped = Frames.bool(c, "despawnOnExit", true);
                    boolean occupied = anyPlayerIn(region);
                    if (!occupancyScoped || occupied) {
                        spawnAnimals(region, world, c);
                    }
                    if (occupancyScoped) animalPopulationActive.put(region.key, occupied);
                }
                case "keep-chunks-loaded" -> pinChunks(region, world);
                // These run in the tick loop or the listener, not on apply. `mob-spawner` and
                // `wave-spawner` are time-driven — the tick tops up the crowd and advances the
                // waves — so they do nothing at apply beyond being registered above.
                case "mob-spawner", "wave-spawner",
                     "potion-effects", "allow-flight", "checkpoint", "launch-pad",
                     "ambient-particles", "ambient-sound", "pvp", "build", "keep-inventory",
                     "entry-requirement", "item-use-restriction" -> { /* handled elsewhere */ }
                default -> notePending(m.type());
            }
        }
        logger.info("[Theatron] region \"" + region.key + "\" applied ("
            + region.modules.size() + " module(s)).");
    }

    /**
     * `keep-chunks-loaded` — pin the region's chunks so it keeps ticking with nobody nearby.
     *
     * <h2>Why this one is not cosmetic</h2>
     *
     * Minecraft only ticks loaded chunks, and a chunk is loaded because a player is near it. So a
     * region with nobody in it is a region where NOTHING happens: its crowd stops walking, its
     * spawner stops topping up, and — the case that sent me looking — Citizens DESPAWNS the
     * inhabitants entirely, so a guard cannot fight what it cannot see. An author who wants a town
     * that is alive when you walk up to it needs this block, and until now it did nothing.
     *
     * <h2>The cost, stated plainly</h2>
     *
     * Forced chunks are ticked forever, so a large region is a permanent server cost. That is the
     * author's call to make and the reason this is an opt-in block rather than something the
     * population turns on for you — but it is also why the count is logged: an operator whose TPS
     * drops after a publish deserves to find the number in their log rather than guess.
     */
    private void pinChunks(DeployedRegion region, World world) {
        int minX = region.minX >> 4;
        int maxX = region.maxX >> 4;
        int minZ = region.minZ >> 4;
        int maxZ = region.maxZ >> 4;

        // A guard on the SIZE, not on the author. 1024 chunks is a 512×512 block region — already
        // generous — and beyond it a typo in a coordinate could pin a continent and take the
        // server down. Refusing loudly beats obeying literally.
        Set<Long> intersected = new HashSet<>();
        for (int cx = minX; cx <= maxX; cx++) for (int cz = minZ; cz <= maxZ; cz++) {
            if (intersectsChunk(region.vertices, cx, cz)) intersected.add(chunkKey(cx, cz));
        }
        long chunks = intersected.size();
        if (chunks > MAX_FORCED_CHUNKS) {
            throw new IllegalStateException("Region \"" + region.key + "\" keep-chunks-loaded covers "
                + chunks + " chunks, over the " + MAX_FORCED_CHUNKS + " limit");
        }

        for (long chunk : intersected) {
            int cx = (int) (chunk >> 32), cz = (int) chunk;
            int references = forcedChunkReferences.getOrDefault(chunk, 0);
            if (references == 0) world.setChunkForceLoaded(cx, cz, true);
            forcedChunkReferences.put(chunk, references + 1);
        }
        forcedChunks.put(region.key, Set.copyOf(intersected));

        logger.info("[Theatron] region \"" + region.key + "\": pinned " + chunks + " chunk(s).");
    }

    /** A 512×512-block region. Past this, pinning is more likely a typo than an intent. */
    static final int MAX_FORCED_CHUNKS = 1024;

    /**
     * Which chunk rectangle each region pinned, so {@link #clear(String)} can let go of exactly
     * what it took. Without this, removing a region would leave its chunks ticking forever with
     * nothing left to explain why the server is busy.
     */
    private final Map<String, Set<Long>> forcedChunks = new HashMap<>();
    private final Map<Long, Integer> forcedChunkReferences = new HashMap<>();

    private void releaseForcedChunks(String key, World world) {
        Set<Long> chunks = forcedChunks.remove(key);
        if (chunks == null || world == null) return;
        for (long chunk : chunks) {
            int references = forcedChunkReferences.getOrDefault(chunk, 0) - 1;
            if (references <= 0) {
                forcedChunkReferences.remove(chunk);
                world.setChunkForceLoaded((int) (chunk >> 32), (int) chunk, false);
            } else forcedChunkReferences.put(chunk, references);
        }
    }

    static Set<Long> intersectingChunks(List<RuntimeRegion.Vertex> vertices) {
        int minX = vertices.stream().mapToInt(RuntimeRegion.Vertex::x).min().orElse(0) >> 4;
        int maxX = vertices.stream().mapToInt(RuntimeRegion.Vertex::x).max().orElse(0) >> 4;
        int minZ = vertices.stream().mapToInt(RuntimeRegion.Vertex::z).min().orElse(0) >> 4;
        int maxZ = vertices.stream().mapToInt(RuntimeRegion.Vertex::z).max().orElse(0) >> 4;
        Set<Long> chunks = new HashSet<>();
        for (int cx = minX; cx <= maxX; cx++) for (int cz = minZ; cz <= maxZ; cz++) {
            if (intersectsChunk(vertices, cx, cz)) chunks.add(chunkKey(cx, cz));
        }
        return Set.copyOf(chunks);
    }

    private static boolean intersectsChunk(List<RuntimeRegion.Vertex> vertices, int cx, int cz) {
        int x1 = cx << 4, z1 = cz << 4, x2 = x1 + 15, z2 = z1 + 15;
        for (RuntimeRegion.Vertex vertex : vertices) {
            if (vertex.x() >= x1 && vertex.x() <= x2 && vertex.z() >= z1 && vertex.z() <= z2) return true;
        }
        if (RegionPopulator.inside(vertices, x1, z1) || RegionPopulator.inside(vertices, x2, z1)
            || RegionPopulator.inside(vertices, x2, z2) || RegionPopulator.inside(vertices, x1, z2)) return true;
        RuntimeRegion.Vertex[] corners = {
            new RuntimeRegion.Vertex(x1, z1), new RuntimeRegion.Vertex(x2, z1),
            new RuntimeRegion.Vertex(x2, z2), new RuntimeRegion.Vertex(x1, z2)
        };
        for (int index = 0; index < vertices.size(); index++) {
            RuntimeRegion.Vertex a = vertices.get(index), b = vertices.get((index + 1) % vertices.size());
            for (int edge = 0; edge < 4; edge++) if (segmentsIntersect(a, b, corners[edge], corners[(edge + 1) % 4])) return true;
        }
        return false;
    }

    private static boolean segmentsIntersect(RuntimeRegion.Vertex a, RuntimeRegion.Vertex b,
                                             RuntimeRegion.Vertex c, RuntimeRegion.Vertex d) {
        long abC = orientation(a, b, c), abD = orientation(a, b, d);
        long cdA = orientation(c, d, a), cdB = orientation(c, d, b);
        return Long.signum(abC) != Long.signum(abD) && Long.signum(cdA) != Long.signum(cdB);
    }

    private static long orientation(RuntimeRegion.Vertex a, RuntimeRegion.Vertex b, RuntimeRegion.Vertex c) {
        return (long) (b.x() - a.x()) * (c.z() - a.z()) - (long) (b.z() - a.z()) * (c.x() - a.x());
    }

    private static long chunkKey(int x, int z) { return ((long) x << 32) ^ (z & 0xffffffffL); }

    /** Forget a region. Cleans up its spawned mobs and spawner/wave state as well. */
    private void clear(String key) {
        DeployedRegion r = regions.remove(key);
        if (r != null) regionsByResource.remove(r.resourceKey);
        populator.removePopulation(key);
        populationActive.remove(key);
        animalPopulationActive.remove(key);
        spawnerNextTick.remove(key);
        waves.remove(key);
        if (r != null) {
            World world = Bukkit.getWorld(r.world);
            if (world != null) {
                removeTagged(world, mobTag(r, "spawner"));
                removeTagged(world, mobTag(r, "wave"));
                removeAnimals(key, world);
                // Give the chunks back. A region that is gone must not keep the server ticking a
                // rectangle of the world on its behalf — and nothing else remembers it took them.
                releaseForcedChunks(key, world);
            }
        }
    }

    private static DeployedRegion fromRuntimeRegion(RuntimeRegion region) {
        return new DeployedRegion(
            region.resourceKey(),
            region.key(),
            region.world(),
            region.vertices(),
            region.yMin(),
            region.yMax(),
            region.parentKey(),
            region.priority(),
            region.modules().stream()
                .map(module -> new DeployedRegion.Module(module.id(), module.type(), module.config()))
                .toList(),
            region.policy());
    }

    private static RuntimeRegion toRuntimeRegion(DeployedRegion region) {
        return new RuntimeRegion(
            region.resourceKey,
            region.key,
            region.world,
            region.vertices,
            region.yMin,
            region.yMax,
            region.parentKey,
            region.priority,
            region.modules.stream()
                .map(module -> new RuntimeRegion.RuntimeRegionModule(module.id(), module.type(), module.config()))
                .toList(),
            region.policy);
    }

    // ---- tick --------------------------------------------------------------

    public void tick() {
        tickCount++;
        // The hard confinement leash — one cheap pass that only moves an inhabitant on an actual
        // breach (a shove past the border). Runs regardless of regions/players so a crowd stays
        // penned even in an empty world. Early-returns for free when nothing is populated.
        populator.enforceBounds();
        enforceAnimalControls();
        // Region-driven behaviours run whether or not a player is in the loop below: a mob spawner
        // tops up on its own clock, and a wave spawner needs to notice a region emptying to reset.
        for (DeployedRegion r : regions.values()) {
            tickAnimalPopulation(r);
            tickMobSpawner(r);
            tickWaves(r);
            tickPopulationSchedule(r);
        }

        if (regions.isEmpty() && membership.isEmpty()) return;
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (!player.isDead()) updateMembership(player, player.getLocation());
        }
    }

    void updateMembership(Player player, Location location) {
        updateMembership(player, location, MembershipCause.OBSERVATION);
    }

    private void updateMembership(Player player, Location location, MembershipCause cause) {
        UUID id = player.getUniqueId();
        RegionProvider.Position at = position(location);
        Set<String> current = regions.isEmpty() ? new HashSet<>() : new HashSet<>(containing(at));
        Set<String> previous = membership.getOrDefault(id, Set.of());
        Set<String> entered = new HashSet<>(current); entered.removeAll(previous);
        Set<String> exited = new HashSet<>(previous); exited.removeAll(current);
        for (String key : current) {
            if (cause == MembershipCause.OBSERVATION) {
                if (entered.contains(key)) onEnter(player, regions.get(key));
                onInside(player, regions.get(key));
            }
        }
        membership.put(id, current);
        membershipPositions.put(id, at);
        reconcilePlayerState(player, current);
        publishMembership(new MembershipTransition(id, at, current, entered, exited, cause));
    }

    void clearMembership(Player player, MembershipCause cause) {
        clearMembership(player.getUniqueId(), player, position(player.getLocation()), cause);
    }

    void clearMembershipInWorld(String world) {
        for (Map.Entry<UUID, RegionProvider.Position> entry : List.copyOf(membershipPositions.entrySet())) {
            if (!world.equals(entry.getValue().world())) continue;
            clearMembership(entry.getKey(), Bukkit.getPlayer(entry.getKey()), entry.getValue(), MembershipCause.WORLD_UNLOAD);
        }
    }

    void close() {
        clearAllMembership(MembershipCause.SHUTDOWN);
        for (String key : List.copyOf(regions.keySet())) clear(key);
        animalControls.clear();
    }

    private void clearAllMembership(MembershipCause cause) {
        for (UUID playerId : List.copyOf(membership.keySet())) {
            Player player = Bukkit.getPlayer(playerId);
            RegionProvider.Position at = membershipPositions.get(playerId);
            if (at == null && player != null) at = position(player.getLocation());
            if (at != null) clearMembership(playerId, player, at, cause);
            else membership.remove(playerId);
        }
        membershipPositions.clear();
    }

    private void clearMembership(UUID playerId, Player player, RegionProvider.Position at, MembershipCause cause) {
        Set<String> exited = membership.remove(playerId);
        membershipPositions.remove(playerId);
        if (exited == null || exited.isEmpty()) return;
        if (player != null) {
            reconcilePlayerState(player, Set.of());
        }
        publishMembership(new MembershipTransition(playerId, at, Set.of(), Set.of(), exited, cause));
    }

    private void publishMembership(MembershipTransition transition) {
        for (Consumer<MembershipTransition> listener : List.copyOf(membershipListeners)) listener.accept(transition);
    }

    private void onEnter(Player player, DeployedRegion r) {
        if (r == null) return;
        DeployedRegion.Module cp = r.module("checkpoint");
        if (cp != null && Frames.bool(cp.config(), "setSpawn", true)) {
            player.setRespawnLocation(player.getLocation(), true);
            String msg = Frames.string(cp.config(), "message", null);
            if (msg != null) player.sendMessage(net.kyori.adventure.text.Component.text(msg));
        }
        DeployedRegion.Module pad = r.module("launch-pad");
        if (pad != null) launch(player, pad.config());
    }

    private void onInside(Player player, DeployedRegion r) {
        if (r == null) return;
        DeployedRegion.Module pot = r.module("potion-effects");
        if (pot != null) applyPotion(player, pot.config());
        DeployedRegion.Module par = r.module("ambient-particles");
        if (par != null) particles(player, par.config());
        DeployedRegion.Module snd = r.module("ambient-sound");
        if (snd != null) ambientSound(player, r, snd.config());
    }

    /**
     * `ambient-sound` — a mood sound, repeated on the author's interval.
     *
     * <h2>Per player, not per region</h2>
     *
     * The clock is kept per (region, player) rather than per region, and that is not an oversight:
     * a region-wide clock would fire while a player is halfway through walking in and give them a
     * cave moan at a random offset, or none at all for their whole visit. Per player, everyone
     * hears it on their own interval from the moment they arrive.
     *
     * <p>Played AT the player rather than at a point in the region, so the volume the author set
     * is the volume they hear wherever they stand — a positional sound in a 200-block region is
     * inaudible from most of it, which reads as the block being broken.
     */
    private void ambientSound(Player player, DeployedRegion r, JsonObject c) {
        String clockKey = r.key + "#" + player.getUniqueId();
        long due = soundNextTick.getOrDefault(clockKey, 0L);
        if (tickCount < due) return;

        int seconds = clamp(Frames.integer(c, "intervalSeconds", 30), 1, 600);
        soundNextTick.put(clockKey, tickCount + ticksOf(seconds));

        org.bukkit.Sound sound = switch (Frames.string(c, "sound", "wind")) {
            case "cave" -> org.bukkit.Sound.AMBIENT_CAVE;
            case "water" -> org.bukkit.Sound.AMBIENT_UNDERWATER_LOOP;
            case "fire" -> org.bukkit.Sound.BLOCK_FIRE_AMBIENT;
            case "birds" -> org.bukkit.Sound.ENTITY_PARROT_AMBIENT;
            case "music_box" -> org.bukkit.Sound.BLOCK_NOTE_BLOCK_CHIME;
            default -> org.bukkit.Sound.ITEM_ELYTRA_FLYING; // the closest vanilla has to "wind"
        };
        float volume = clamp(Frames.integer(c, "volume", 50), 0, 100) / 100f;
        player.playSound(player.getLocation(), sound, volume, 1f);
    }

    /** Per (region, player) sound clock — see {@link #ambientSound} for why it is not per region. */
    private final Map<String, Long> soundNextTick = new HashMap<>();

    /** Game mode and flight are computed across ALL the player's current regions, then reconciled. */
    private void reconcilePlayerState(Player player, Set<String> current) {
        UUID id = player.getUniqueId();

        boolean flight = false;
        for (String key : current) {
            DeployedRegion r = regions.get(key);
            if (r == null) continue;
            if (r.module("allow-flight") != null) flight = true;
        }

        if (flight && !flightGranted.contains(id)) {
            player.setAllowFlight(true);
            flightGranted.add(id);
        } else if (!flight && flightGranted.contains(id)) {
            if (player.getGameMode() != GameMode.CREATIVE && player.getGameMode() != GameMode.SPECTATOR) {
                player.setFlying(false);
                player.setAllowFlight(false);
            }
            flightGranted.remove(id);
        }
    }

    /** Whether any region at this location carries a given module (for listener-based modules). */
    public boolean hasModuleAt(Location loc, String type) {
        for (String key : containing(position(loc))) {
            DeployedRegion r = regions.get(key);
            if (r != null && r.module(type) != null) return true;
        }
        return false;
    }

    /**
     * Every region at this location that carries the module, innermost-last.
     *
     * <p>The list matters where {@link #hasModuleAt} does not: two nested regions can both restrict
     * items, and the answer is not "one of them" — a rule that only ever consulted the first region
     * found would behave differently depending on `HashMap` iteration order, which is the kind of
     * bug that reproduces on one server and not another.
     */
    public List<DeployedRegion.Module> modulesAt(Location loc, String type) {
        List<DeployedRegion.Module> out = new ArrayList<>();
        for (String key : containing(position(loc))) {
            DeployedRegion r = regions.get(key);
            if (r == null) continue;
            DeployedRegion.Module m = r.module(type);
            if (m != null) out.add(m);
        }
        return out;
    }

    /**
     * `entry-requirement` — may this player be where they are?
     *
     * <p>Answers with the deny message when they may not, {@code null} when they may. The caller
     * (the listener, on movement) is what pushes them back out; deciding and enforcing are split
     * because the decision is about regions and the enforcement is about a move event.
     *
     * <p>The role group is an OR: membership in any selected server role is sufficient. An item
     * requirement, when present, is combined with that group using AND.
     */
    public String entryDenialFor(Player player, Location loc) {
        for (String key : containing(position(loc))) {
            DeployedRegion region = regions.get(key);
            if (region == null) continue;
            DeployedRegion.Module m = region.module("entry-requirement");
            if (m == null) continue;
            JsonObject c = m.config();
            if (!hasRequiredRole(player, c))
                return entryDenialMessage(region, "You do not have a required role to enter here.");
            String itemKey = Frames.string(c, "requiresItemKey", null);
            if (itemKey != null && !itemKey.isBlank() && !holds(player, itemKey)) {
                return entryDenialMessage(region, "You need an item you do not have to enter here.");
            }
        }
        return null;
    }

    /** Resolve the failed requirement owner's message through its explicit Region parent chain. */
    private String entryDenialMessage(DeployedRegion owner, String fallback) {
        Set<String> visited = new HashSet<>();
        DeployedRegion region = owner;
        while (region != null && visited.add(region.key)) {
            RegionPolicy.Message message = region.policy.message(RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE);
            if (message.mode() == RegionPolicy.MessageMode.CUSTOM) return message.text();
            if (message.mode() == RegionPolicy.MessageMode.SILENT) return "";
            region = region.parentKey == null ? null : regions.get(region.parentKey);
        }
        return fallback;
    }

    static boolean hasRequiredRole(Player player, JsonObject config) {
        JsonElement roles = config.get("requiredRoleKeys");
        if (roles == null || !roles.isJsonArray() || roles.getAsJsonArray().size() == 0) return true;
        for (JsonElement role : roles.getAsJsonArray()) {
            if (role.isJsonPrimitive() && player.hasPermission("group." + role.getAsString()))
                return true;
        }
        return false;
    }

    /** Whether the player has the item ANYWHERE in their inventory, not just in hand. */
    private boolean holds(Player player, String itemKey) {
        for (org.bukkit.inventory.ItemStack stack : player.getInventory().getContents()) {
            if (itemKey.equals(itemKey(stack))) return true;
        }
        return false;
    }

    /**
     * `item-use-restriction` — may this player use this item here?
     *
     * <p>Nested regions COMBINE, and they combine restrictively: if any region covering the spot
     * says no, the answer is no. The alternative — innermost wins — would let an author accidentally
     * punch a hole in a no-weapons zone by dropping a small permissive region inside it, and the
     * hole would be invisible on the map.
     */
    public boolean itemUseDenied(Location loc, org.bukkit.inventory.ItemStack stack) {
        String itemKey = itemKey(stack);
        if (itemKey == null) return false;
        for (DeployedRegion.Module m : modulesAt(loc, "item-use-restriction")) {
            if (restrictionDenies(m.config(), itemKey)) return true;
        }
        return false;
    }

    static boolean restrictionDenies(JsonObject config, String itemKey) {
        String mode = Frames.string(config, "mode", "allow-all");
        if ("allow-all".equals(mode)) return false;
        if ("deny-all".equals(mode)) return true;

        boolean listed = false;
        JsonElement items = config.get("items");
        if (items != null && items.isJsonArray()) {
            for (JsonElement item : items.getAsJsonArray()) {
                if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString()) continue;
                if (itemKey.equals(item.getAsString())) {
                    listed = true;
                    break;
                }
            }
        }
        return "deny-list".equals(mode) ? listed : "allow-list".equals(mode) && !listed;
    }

    private String itemKey(org.bukkit.inventory.ItemStack stack) {
        if (stack == null || stack.getType().isAir()) return null;
        if (contentProvider != null) {
            String customId = contentProvider.itemKey(stack);
            if (customId != null && !customId.isBlank()) return customId;
        }
        return stack.getType().getKey().toString();
    }

    private org.bukkit.inventory.ItemStack createItem(String itemKey, int amount) {
        return createItem(contentProvider, itemKey, amount);
    }

    static org.bukkit.inventory.ItemStack createItem(ContentProvider provider, String itemKey, int amount) {
        if (provider != null) {
            try {
                return provider.createItem(itemKey, amount);
            } catch (IllegalArgumentException ignored) {
                // The key may still identify a vanilla material.
            }
        }
        org.bukkit.Material material = org.bukkit.Material.matchMaterial(itemKey);
        if (material == null || material.isAir() || !material.isItem()) return null;
        return new org.bukkit.inventory.ItemStack(material, amount);
    }

    // ---- executors ---------------------------------------------------------

    private void spawnAnimals(DeployedRegion region, World world, JsonObject config) {
        removeAnimals(region.key, world);
        EntityType type = entityTypeOf(Frames.string(config, "animal", "cow"));
        if (type == null) return;
        boolean canBreed = Frames.bool(config, "canBreed", false);
        boolean roams = Frames.bool(config, "roams", true);
        String tag = animalTag(region.key);
        int count = clamp(Frames.integer(config, "count", 8), 1, 100);
        for (int index = 0; index < count; index++) {
            RegionPopulator.Point point = randomPoint(region);
            int y = world.getHighestBlockYAt(point.x(), point.z()) + 1;
            try {
                Entity entity = world.spawnEntity(
                    new Location(world, point.x() + .5, y, point.z() + .5), type);
                entity.addScoreboardTag(tag);
                if (entity instanceof LivingEntity living) living.setAI(roams);
                animalControls.put(entity.getUniqueId(),
                    new AnimalControl(region.key, canBreed, roams));
            } catch (RuntimeException ignored) {
                // A target may deny a spawn; deployment remains valid and bounded.
            }
        }
    }

    boolean animalBreedingDenied(Entity entity) {
        AnimalControl control = entity == null ? null : animalControls.get(entity.getUniqueId());
        return control != null && !control.canBreed();
    }

    private void enforceAnimalControls() {
        for (var entry : List.copyOf(animalControls.entrySet())) {
            Entity entity = Bukkit.getEntity(entry.getKey());
            AnimalControl control = entry.getValue();
            DeployedRegion region = regions.get(control.regionKey());
            if (entity == null || !entity.isValid() || region == null) {
                animalControls.remove(entry.getKey());
                continue;
            }
            if (!control.roams()) {
                if (entity instanceof LivingEntity living && living.hasAI()) living.setAI(false);
                continue;
            }
            Location location = entity.getLocation();
            if (
                region.world.equals(location.getWorld().getName()) &&
                RegionPopulator.inside(region.vertices, location.getBlockX(), location.getBlockZ())
            )
                continue;
            World world = Bukkit.getWorld(region.world);
            if (world == null) continue;
            RegionPopulator.Point point = randomPoint(region);
            int y = world.getHighestBlockYAt(point.x(), point.z()) + 1;
            entity.teleport(new Location(world, point.x() + .5, y, point.z() + .5));
        }
    }

    private void removeAnimals(String regionKey, World world) {
        String tag = animalTag(regionKey);
        for (Entity entity : List.copyOf(world.getEntities())) {
            if (!entity.getScoreboardTags().contains(tag)) continue;
            animalControls.remove(entity.getUniqueId());
            entity.remove();
        }
        animalControls.entrySet().removeIf(entry -> entry.getValue().regionKey().equals(regionKey));
    }

    private static String animalTag(String regionKey) {
        return "theatron.reg.animal." + regionKey.replaceAll("[^a-zA-Z0-9_.-]", "_");
    }

    /**
     * Materialize an animal population only while its Region is occupied when the author opts in.
     * This is transition-driven: deaths do not cause an eager top-up, while leaving and returning
     * recreates the configured population exactly once.
     */
    private void tickAnimalPopulation(DeployedRegion region) {
        DeployedRegion.Module module = region.module("animal-population");
        if (module == null) return;
        JsonObject config = module.config();
        if (!Frames.bool(config, "despawnOnExit", true)) {
            animalPopulationActive.remove(region.key);
            return;
        }
        World world = Bukkit.getWorld(region.world);
        if (world == null) return;

        boolean occupied = anyPlayerIn(region);
        boolean active = animalPopulationActive.getOrDefault(region.key, true);
        if (!occupied) {
            if (active) removeAnimals(region.key, world);
            animalPopulationActive.put(region.key, false);
            return;
        }
        if (!active) {
            spawnAnimals(region, world, config);
            animalPopulationActive.put(region.key, true);
        }
    }

    private void spawnBatch(DeployedRegion r, World world, String entityName, int count) {
        EntityType type = entityTypeOf(entityName);
        if (type == null) {
            logger.warning("[Theatron] region \"" + r.key + "\": unknown entity \"" + entityName + "\".");
            return;
        }
        String tag = "theatron.reg." + r.key.replaceAll("[^a-zA-Z0-9_.-]", "_") + "." + entityName;
        // Clear this region+type's previous batch so a re-apply replaces rather than stacks.
        for (World w : Bukkit.getWorlds()) {
            for (var e : w.getEntities()) if (e.getScoreboardTags().contains(tag)) e.remove();
        }
        for (int i = 0; i < count; i++) {
            RegionPopulator.Point point = randomPoint(r);
            int x = point.x(), z = point.z();
            int y = world.getHighestBlockYAt(x, z) + 1;
            Location loc = new Location(world, x + 0.5, y, z + 0.5);
            try {
                var e = world.spawnEntity(loc, type);
                e.addScoreboardTag(tag);
            } catch (RuntimeException ignored) {
                // A denied spawn (peaceful difficulty, protected area) is not fatal to the deploy.
            }
        }
    }

    // ---- mob spawner (continuous top-up) -----------------------------------

    /**
     * Keep a region topped up to its mob cap on an interval — the real {@code mob-spawner}, not the
     * one-shot batch it used to be. Honours {@code spawnIntervalSeconds}, {@code maxAlive},
     * {@code onlyAtNight} and {@code despawnOnExit}.
     */
    private void tickMobSpawner(DeployedRegion r) {
        DeployedRegion.Module m = r.module("mob-spawner");
        if (m == null) return;
        World world = Bukkit.getWorld(r.world);
        if (world == null) return;

        JsonObject c = m.config();
        int maxAlive = clamp(Frames.integer(c, "maxAlive", 10), 1, 200);
        boolean onlyAtNight = Frames.bool(c, "onlyAtNight", false);
        boolean despawnOnExit = Frames.bool(c, "despawnOnExit", true);
        String tag = mobTag(r, "spawner");

        // Nobody inside: clear the crowd if asked and hold the timer so it refills on return.
        if (despawnOnExit && !anyPlayerIn(r)) {
            removeTagged(world, tag);
            spawnerNextTick.remove(r.key);
            return;
        }
        if (onlyAtNight && !isNight(world)) return;

        long next = spawnerNextTick.getOrDefault(r.key, 0L);
        if (tickCount < next) return;
        spawnerNextTick.put(r.key, tickCount + ticksOf(Frames.integer(c, "spawnIntervalSeconds", 30)));

        int alive = countTagged(world, tag);
        if (alive >= maxAlive) return;
        EntityType type = entityTypeOf(Frames.string(c, "mob", "zombie"));
        if (type == null) return;
        // Fill toward the cap in modest steps, so a big cap ramps up rather than dumping at once.
        int toSpawn = Math.min(maxAlive - alive, Math.max(1, maxAlive / 4));
        for (int i = 0; i < toSpawn; i++) spawnOne(r, world, type, tag);
    }

    // ---- wave spawner (arena waves) ----------------------------------------

    /**
     * Run successive waves of mobs while a player is in the region — an arena. Each wave is
     * {@code perWave} mobs; the next wave comes only once the current one is cleared AND at least
     * {@code delaySeconds} have passed. Empties reset it, so re-entering starts fresh.
     */
    private void tickWaves(DeployedRegion r) {
        DeployedRegion.Module m = r.module("wave-spawner");
        if (m == null) return;
        World world = Bukkit.getWorld(r.world);
        if (world == null) return;

        JsonObject c = m.config();
        String tag = mobTag(r, "wave");

        if (!anyPlayerIn(r)) {
            WaveState prev = waves.remove(r.key);
            if (prev != null) removeTagged(world, tag); // clear leftovers so the reset is clean
            return;
        }

        int totalWaves = clamp(Frames.integer(c, "waves", 5), 1, 50);
        int perWave = clamp(Frames.integer(c, "perWave", 5), 1, 50);
        long delayTicks = ticksOf(clamp(Frames.integer(c, "delaySeconds", 20), 1, 300));

        WaveState st = waves.computeIfAbsent(r.key, k -> new WaveState());
        if (!st.running) return;                       // finished; waits for the region to empty
        if (tickCount < st.nextWaveTick) return;       // spacing between waves
        if (st.waveIndex > 0 && countTagged(world, tag) > 0) return; // clear the wave to advance
        if (st.waveIndex >= totalWaves) { st.running = false; return; }

        st.waveIndex++;
        String mob = Frames.string(c, "mob", "mixed");
        for (int i = 0; i < perWave; i++) {
            EntityType type = waveMobType(mob, i);
            if (type != null) spawnOne(r, world, type, tag);
        }
        st.nextWaveTick = tickCount + delayTicks;
    }

    // ---- population schedule (fascia oraria) -------------------------------

    /**
     * Open or close a population's active window by world time — the "fascia oraria". When the
     * window closes the whole crowd is paused (they stand where they are); when it opens they roam
     * again. Only acts on a CHANGE, so the bulk toggle runs at dawn/dusk, not every tick.
     */
    private void tickPopulationSchedule(DeployedRegion r) {
        DeployedRegion.Module m = r.module("population");
        if (m == null) return;
        World world = Bukkit.getWorld(r.world);
        if (world == null) return;

        JsonObject c = m.config();
        String activity = Frames.string(c, "activity", "always");
        if ("always".equals(activity)) {
            // No schedule: make sure a previously-closed window is reopened, then stop tracking.
            Boolean prev = populationActive.remove(r.key);
            if (prev != null && !prev) populator.pauseWander(r.key, false);
            return;
        }

        boolean active = scheduleOpen(activity, c, world);
        Boolean prev = populationActive.get(r.key);
        if (prev != null && prev == active) return; // unchanged
        populationActive.put(r.key, active);
        populator.pauseWander(r.key, !active); // window closed → paused → they stand
    }

    private static boolean scheduleOpen(String activity, JsonObject c, World world) {
        long t = world.getTime() % 24000;
        return switch (activity) {
            case "day" -> t < 12300 || t >= 23850;
            case "night" -> t >= 12300 && t < 23850;
            case "dusk_dawn" -> (t >= 11500 && t <= 14000) || t >= 22500 || t <= 1500;
            case "custom" -> inWindow(t,
                Frames.integer(c, "activeFrom", 0), Frames.integer(c, "activeTo", 24000));
            default -> true;
        };
    }

    /** Whether time {@code t} is in [from, to], wrapping past midnight when from > to. */
    private static boolean inWindow(long t, int from, int to) {
        int f = ((from % 24000) + 24000) % 24000;
        int u = ((to % 24000) + 24000) % 24000;
        if (f == u) return true;
        return f <= u ? (t >= f && t <= u) : (t >= f || t <= u);
    }

    // ---- spawn helpers -----------------------------------------------------

    private void spawnOne(DeployedRegion r, World world, EntityType type, String tag) {
        RegionPopulator.Point point = randomPoint(r);
        int x = point.x(), z = point.z();
        int y = world.getHighestBlockYAt(x, z) + 1;
        try {
            var e = world.spawnEntity(new Location(world, x + 0.5, y, z + 0.5), type);
            e.addScoreboardTag(tag);
        } catch (RuntimeException ignored) {
            // A denied spawn (peaceful difficulty, protected area) is not fatal.
        }
    }

    private int countTagged(World world, String tag) {
        int n = 0;
        for (var e : world.getEntities()) if (e.getScoreboardTags().contains(tag)) n++;
        return n;
    }

    private void removeTagged(World world, String tag) {
        for (var e : world.getEntities()) if (e.getScoreboardTags().contains(tag)) e.remove();
    }

    private boolean anyPlayerIn(DeployedRegion r) {
        for (Player p : Bukkit.getOnlinePlayers()) {
            if (containing(position(p.getLocation())).contains(r.key)) return true;
        }
        return false;
    }

    private static RegionProvider.Position position(Location location) {
        return new RegionProvider.Position(location.getWorld().getName(), location.getBlockX(),
            location.getBlockY(), location.getBlockZ());
    }

    private static boolean isNight(World world) {
        long t = world.getTime();
        return t >= 13000 && t <= 23000;
    }

    /** Scoreboard tag namespacing this region's spawned mobs, so top-up and cleanup find only ours. */
    private static String mobTag(DeployedRegion r, String purpose) {
        return "theatron.reg." + r.key.replaceAll("[^a-zA-Z0-9_.-]", "_") + "." + purpose;
    }

    private static EntityType waveMobType(String mob, int i) {
        if (!"mixed".equals(mob)) return entityTypeOf(mob);
        EntityType[] pool = { EntityType.ZOMBIE, EntityType.SKELETON, EntityType.SPIDER };
        return pool[i % pool.length];
    }

    /** Seconds → {@link #tickCount} units (each tick is {@link #TICK_PERIOD} server ticks = 0.5s). */
    private static long ticksOf(int seconds) {
        return Math.max(1, (long) seconds * 20 / TICK_PERIOD);
    }

    private static int clamp(int v, int min, int max) {
        return v < min ? min : Math.min(v, max);
    }

    private void applyPotion(Player player, JsonObject c) {
        PotionEffectType type = PotionEffectType.getByKey(
            NamespacedKey.minecraft(Frames.string(c, "effect", "night_vision")));
        if (type == null) return;
        int amplifier = Frames.integer(c, "amplifier", 0);
        // Duration just longer than the tick period, re-applied while inside, so it fades a
        // moment after the player leaves rather than lingering.
        player.addPotionEffect(new PotionEffect(type, (int) TICK_PERIOD + 15, amplifier, true, false));
    }

    private void launch(Player player, JsonObject c) {
        double strength = Frames.integer(c, "strength", 2);
        String dir = Frames.string(c, "direction", "up");
        Vector v = switch (dir) {
            case "forward" -> player.getLocation().getDirection().multiply(strength * 0.2).setY(0.4);
            case "backward" -> player.getLocation().getDirection().multiply(-strength * 0.2).setY(0.4);
            default -> new Vector(0, strength * 0.2, 0);
        };
        player.setVelocity(v);
    }

    private void particles(Player player, JsonObject c) {
        Particle particle = particleOf(Frames.string(c, "particle", "cloud"));
        if (particle == null) return;
        int density = Frames.integer(c, "density", 20);
        player.getWorld().spawnParticle(particle, player.getLocation().add(0, 1, 0),
            Math.max(1, density / 5), 1.0, 1.0, 1.0, 0.01);
    }

    // ---- helpers -----------------------------------------------------------

    /**
     * Read the population's per-inhabitant overrides out of the module config — the Fase 2 roster.
     * Absent or malformed entries are skipped rather than failing the deploy: an override is an
     * enrichment, and a bad one must not empty a town. Each field defaults to null ("inherit").
     */
    static List<RegionPopulator.Override> parseInhabitants(JsonObject c) {
        List<RegionPopulator.Override> out = new ArrayList<>();
        if (!c.has("inhabitants") || !c.get("inhabitants").isJsonArray()) return out;
        for (JsonElement el : c.getAsJsonArray("inhabitants")) {
            if (!el.isJsonObject()) continue;
            JsonObject o = el.getAsJsonObject();
            int index = Frames.integer(o, "index", -1);
            if (index < 0) continue; // an entry with no target inhabitant overrides nothing
            out.add(new RegionPopulator.Override(
                index,
                Frames.string(o, "name", null),
                Frames.string(o, "skin", null),
                o.has("compiledSkin") && o.get("compiledSkin").isJsonObject() ? o.getAsJsonObject("compiledSkin") : null,
                Frames.string(o, "character", null),
                Frames.string(o, "movement", null),
                Frames.string(o, "speed", null),
                Frames.integer(o, "pauseSeconds", -1),
                parseEquipment(o),
                // `null` fallback and not the crowd's: null MEANS "follow the crowd", and the
                // populator resolves it. Substituting the crowd's here would work today and break
                // the moment the crowd's orders change under a stored override.
                parseGoal(o, null),
                parseInventory(o),
                parseAppearance(o),
                parseProperties(o),
                parsePatrolWaypoints(o)));
        }
        return out;
    }

    private static JsonArray parsePatrolWaypoints(JsonObject owner) {
        if (!owner.has("patrol") || !owner.get("patrol").isJsonObject()) return null;
        JsonObject patrol = owner.getAsJsonObject("patrol");
        if (!Frames.bool(patrol, "enabled", false)) return null;
        if (!patrol.has("points") || !patrol.get("points").isJsonArray()) return null;
        double pauseSeconds = Math.max(0, Math.min(120, Frames.integer(patrol, "pauseSeconds", 2)));
        JsonArray out = new JsonArray();
        for (JsonElement element : patrol.getAsJsonArray("points")) {
            if (!element.isJsonObject() || out.size() >= 24) continue;
            JsonObject point = element.getAsJsonObject();
            if (!point.has("x") || !point.get("x").isJsonPrimitive()
                || !point.has("z") || !point.get("z").isJsonPrimitive()) continue;
            try {
                double x = point.get("x").getAsDouble(), z = point.get("z").getAsDouble();
                if (!Double.isFinite(x) || !Double.isFinite(z)) continue;
                JsonObject compiled = new JsonObject();
                compiled.addProperty("x", x);
                if (point.has("y") && point.get("y").isJsonPrimitive()) {
                    double y = point.get("y").getAsDouble();
                    if (Double.isFinite(y)) compiled.addProperty("y", y);
                    else compiled.add("y", JsonNull.INSTANCE);
                } else compiled.add("y", JsonNull.INSTANCE);
                compiled.addProperty("z", z);
                compiled.addProperty("pauseSeconds", pauseSeconds);
                out.add(compiled);
            } catch (RuntimeException ignored) {
                // Malformed optional patrol points are omitted; fewer than two disables patrol.
            }
        }
        return out.size() >= 2 ? out : null;
    }

    private static Map<String, NpcProvider.PropertyValue> parseProperties(JsonObject owner) {
        if (!owner.has("properties") || !owner.get("properties").isJsonObject()) return Map.of();
        Map<String, NpcProvider.PropertyValue> out = new LinkedHashMap<>();
        for (var entry : owner.getAsJsonObject("properties").entrySet()) {
            if (!entry.getValue().isJsonObject()) continue;
            JsonObject property = entry.getValue().getAsJsonObject();
            if (!property.has("type") || !property.get("type").isJsonPrimitive()) continue;
            String type = property.get("type").getAsString();
            JsonElement value = property.get("value");
            if (value == null && !"flag".equals(type)) continue;
            out.put(entry.getKey(), new NpcProvider.PropertyValue(type, value == null ? JsonNull.INSTANCE : value.deepCopy()));
        }
        return Map.copyOf(out);
    }

    /**
     * Read an objective — the crowd's, or one inhabitant's.
     *
     * <p>{@code fallback} carries the meaning of ABSENCE, which differs by caller and is the whole
     * subtlety here: on the crowd, no objective means {@link NpcSpec.Goal#NONE} ("this town fights
     * nobody"); on an inhabitant it means {@code null} ("whatever the town does"). Same parser, two
     * legitimate readings of a missing key.
     */
    public static NpcSpec.Goal parseGoal(JsonObject owner, NpcSpec.Goal fallback) {
        if (!owner.has("goal") || !owner.get("goal").isJsonObject()) return fallback;
        JsonObject g = owner.getAsJsonObject("goal");

        List<String> targets = new ArrayList<>();
        if (g.has("targets") && g.get("targets").isJsonArray()) {
            for (JsonElement t : g.getAsJsonArray("targets")) {
                if (t.isJsonPrimitive()) targets.add(t.getAsString());
            }
        }
        return new NpcSpec.Goal(
            NpcSpec.Goal.Stance.from(Frames.string(g, "stance", "ignore")),
            targets,
            Frames.integer(g, "rangeBlocks", 12),
            Frames.bool(g, "vulnerable", false),
            Frames.bool(g, "respawnEnabled", false),
            Frames.integer(g, "respawnSeconds", 30));
    }

    /**
     * Read one inhabitant's kit — the six equipment slots, each an item KEY or absent.
     *
     * <p>An ABSENT `equipment` object yields {@link NpcSpec.Equipment#NONE} rather than "leave the
     * slots alone", and that is deliberate: applying a region is an upsert, so a config that no
     * longer mentions a sword has to disarm the character that was holding one. Treating absence as
     * "no change" would make an item impossible to remove once published.
     */
    /**
     * Read one character's BAG — the sparse, positional list the sheet authors.
     *
     * <p>An ABSENT `inventory` yields {@link NpcSpec.Inventory#NONE} rather than "leave the bag
     * alone", for the same upsert reason {@link #parseEquipment} treats an absent kit as empty: a
     * config that no longer mentions a lantern has to take the lantern off the character.
     *
     * <p>Entries that cannot be placed — no key, a slot outside the player layout — are dropped
     * here rather than clamped. Putting a slot-99 entry into slot 0 would silently move an author's
     * item somewhere they never asked for, which is worse than it not appearing.
     */
    public static NpcSpec.Inventory parseInventory(JsonObject owner) {
        if (!owner.has("inventory") || !owner.get("inventory").isJsonArray()) {
            return NpcSpec.Inventory.NONE;
        }
        List<NpcSpec.Inventory.Entry> entries = new ArrayList<>();
        for (JsonElement el : owner.getAsJsonArray("inventory")) {
            if (!el.isJsonObject()) continue;
            JsonObject e = el.getAsJsonObject();
            NpcSpec.Inventory.Entry entry = new NpcSpec.Inventory.Entry(
                Frames.integer(e, "slot", -1),
                Frames.string(e, "key", null),
                Frames.integer(e, "amount", 1));
            if (entry.isPlaceable()) entries.add(entry);
        }
        return new NpcSpec.Inventory(entries);
    }

    /**
     * Read the cosmetic/stance block off an inhabitant or point config; absent keys default. Used
     * by both the region and point paths — one reader for one contract, like the kit and objective.
     */
    public static NpcSpec.Appearance parseAppearance(JsonObject owner) {
        Boolean lookClose = Frames.optionalBool(owner, "lookClose");
        NpcSpec.Appearance.Pose pose = NpcSpec.Appearance.Pose.from(Frames.string(owner, "pose", null));

        NpcSpec.Appearance.Nameplate nameplate = NpcSpec.Appearance.Nameplate.DEFAULT;
        if (owner.has("nameplate") && owner.get("nameplate").isJsonObject()) {
            JsonObject np = owner.getAsJsonObject("nameplate");
            boolean visible = Frames.bool(np, "visible", true);
            List<NpcSpec.Appearance.Line> lines = new ArrayList<>();
            if (np.has("lines") && np.get("lines").isJsonArray()) {
                for (JsonElement el : np.getAsJsonArray("lines")) {
                    if (lines.size() >= 3 || !el.isJsonObject()) continue;
                    JsonObject l = el.getAsJsonObject();
                    String text = Frames.string(l, "text", null);
                    if (text == null || text.isBlank()) continue;
                    lines.add(new NpcSpec.Appearance.Line(text, Frames.string(l, "color", "white")));
                }
            }
            nameplate = new NpcSpec.Appearance.Nameplate(visible, lines);
        }
        return new NpcSpec.Appearance(lookClose, pose, nameplate);
    }

    public static NpcSpec.Equipment parseEquipment(JsonObject inhabitant) {
        if (!inhabitant.has("equipment") || !inhabitant.get("equipment").isJsonObject()) {
            return NpcSpec.Equipment.NONE;
        }
        JsonObject e = inhabitant.getAsJsonObject("equipment");
        return new NpcSpec.Equipment(
            Frames.string(e, "hand", null),
            Frames.string(e, "offhand", null),
            Frames.string(e, "head", null),
            Frames.string(e, "chest", null),
            Frames.string(e, "legs", null),
            Frames.string(e, "feet", null));
    }

    private void notePending(String type) {
        if (pendingLogged.add(type)) {
            logger.info("[Theatron] module \"" + type + "\" is authored but not yet executed in "
                + "game — it will run once its executor lands. Nothing else is affected.");
        }
    }

    private static RegionPopulator.Point randomPoint(DeployedRegion region) {
        return RegionPopulator.samplePoint(ThreadLocalRandom.current(), region.vertices,
            region.minX, region.minZ, region.maxX, region.maxZ);
    }

    private static EntityType entityTypeOf(String name) {
        try {
            return EntityType.valueOf(name.toUpperCase(java.util.Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static Particle particleOf(String name) {
        try {
            return Particle.valueOf(name.toUpperCase(java.util.Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

}
