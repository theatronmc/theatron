package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.AsyncExecutor;
import com.sk89q.worldedit.bukkit.BukkitAdapter;
import com.sk89q.worldedit.math.BlockVector2;
import com.sk89q.worldedit.math.BlockVector3;
import com.sk89q.worldedit.world.entity.EntityTypes;
import com.sk89q.worldedit.world.weather.WeatherTypes;
import com.sk89q.worldguard.WorldGuard;
import com.sk89q.worldguard.bukkit.WorldGuardPlugin;
import com.sk89q.worldguard.protection.flags.Flags;
import com.sk89q.worldguard.protection.flags.Flag;
import com.sk89q.worldguard.protection.flags.StateFlag;
import com.sk89q.worldguard.protection.managers.RegionManager;
import com.sk89q.worldguard.protection.managers.RemovalStrategy;
import com.sk89q.worldguard.protection.regions.ProtectedPolygonalRegion;
import com.sk89q.worldguard.protection.regions.GlobalProtectedRegion;
import com.sk89q.worldguard.protection.regions.ProtectedRegion;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.io.File;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.GameMode;

/** WorldGuard 7.x implementation of the provider-neutral Region port. */
final class WorldGuardRegionProvider implements RegionProvider {
    private static final String PREFIX = "theatron__";
    private static final Map<RegionPolicy.StateRule, StateFlag> STATE_FLAGS = createStateFlags();
    private final Map<String, String> managedIdsByKey = new LinkedHashMap<>();
    private final Map<String, String> managedWorldsByKey = new LinkedHashMap<>();
    private final Map<String, String> expectedRevisionsByKey = new LinkedHashMap<>();
    private final File ledger;
    private final AsyncExecutor durableAsync;
    private Transition transition;

    private record DesiredPlan(
        ManagedRegion region,
        RegionManager manager,
        RegionManager previousManager,
        String id,
        ProtectedRegion existing,
        ProtectedPolygonalRegion projected
    ) {}

    private record RemovalPlan(String id, RegionManager manager) {}

    /** Detached main-thread capture; no Bukkit or WorldGuard-owned value crosses to async work. */
    record CatalogCapture(String world, List<CapturedRegion> regions, List<String> warnings) {}

    private record CapturedRegion(
        String providerId,
        ObservedType type,
        Ownership ownership,
        String authoredKey,
        String expectedRevision,
        List<Vertex> vertices,
        VerticalBounds verticalBounds,
        boolean fullHeight,
        int priority,
        String parentId,
        Domain domain,
        Map<String, ObservedFlag> flags,
        RegionPolicy policy,
        boolean missing
    ) {}

    WorldGuardRegionProvider() { this(null, Runnable::run); }

    WorldGuardRegionProvider(File ledger) { this(ledger, Runnable::run); }

    WorldGuardRegionProvider(File ledger, AsyncExecutor durableAsync) {
        this.ledger = ledger;
        this.durableAsync = durableAsync;
        loadLedger();
    }

    @Override
    public ApplyResult replace(Deployment deployment) {
        if (transition != null && !transition.durability().isDone()) {
            throw new IllegalStateException("A managed Region persistence operation is already running");
        }
        Map<String, ManagedRegion> desired = new LinkedHashMap<>();
        for (ManagedRegion region : deployment.regions()) {
            if (desired.putIfAbsent(region.key(), region) != null) {
                throw new IllegalStateException("Duplicate managed Region key: " + region.key());
            }
        }

        Set<RegionManager> changedManagers = new HashSet<>();
        Map<RegionManager, Map<String, ProtectedRegion>> before = new LinkedHashMap<>();
        Map<String, String> nextIds = new LinkedHashMap<>();
        Map<String, String> nextWorlds = new LinkedHashMap<>();
        Map<String, String> nextRevisions = new LinkedHashMap<>();
        List<DesiredPlan> desiredPlans = new ArrayList<>();
        Map<String, ProtectedPolygonalRegion> projectedByKey = new LinkedHashMap<>();
        List<RemovalPlan> removalPlans = new ArrayList<>();

        // Complete preflight: resolve every world/manager, collision, projection and removal before
        // touching WorldGuard. A bad final Region must not transiently mutate the first one.
        for (ManagedRegion region : desired.values()) {
            World world = Bukkit.getWorld(region.world());
            if (world == null) throw new IllegalStateException("World is not loaded: " + region.world());
            RegionManager manager = manager(world);
            before.computeIfAbsent(manager, ignored -> new LinkedHashMap<>(manager.getRegions()));
            String id = managedIdsByKey.getOrDefault(region.key(), managedId(region.key()));
            String previousWorldName = managedWorldsByKey.get(region.key());
            RegionManager previousManager = null;
            if (previousWorldName != null && !previousWorldName.equals(region.world())) {
                World previousWorld = Bukkit.getWorld(previousWorldName);
                if (previousWorld == null) {
                    throw new IllegalStateException("Previous Region world is not loaded: " + previousWorldName);
                }
                previousManager = manager(previousWorld);
                if (!before.containsKey(previousManager)) {
                    before.put(previousManager, new LinkedHashMap<>(previousManager.getRegions()));
                }
            }
            ProtectedRegion existing = manager.getRegion(id);
            String ledgerOwner = authoredKey(id, region.world());
            if (nextIds.containsValue(id) || (existing != null && !region.key().equals(ledgerOwner))) {
                throw new IllegalStateException("WorldGuard region id collides with another owner: " + id);
            }
            ProtectedPolygonalRegion projected = polygon(id, region, world);
            nextIds.put(region.key(), id);
            nextWorlds.put(region.key(), region.world());
            projectedByKey.put(region.key(), projected);
            desiredPlans.add(new DesiredPlan(region, manager, previousManager, id, existing, projected));
        }

        linkParents(desired, projectedByKey);
        resolveInheritedTitles(desired, projectedByKey);
        for (DesiredPlan plan : desiredPlans) {
            World world = Bukkit.getWorld(plan.region().world());
            if (world == null) throw new IllegalStateException("World is not loaded: " + plan.region().world());
            CapturedRegion projectedCapture = captureRegion(
                plan.projected(), world, Ownership.MANAGED, plan.region().key(), "", new ArrayList<>());
            nextRevisions.put(
                plan.region().key(), regionRevision(projectedCapture, projectedCapture.flags()));
        }

        for (Map.Entry<String, String> existing : managedIdsByKey.entrySet()) {
            if (desired.containsKey(existing.getKey())) continue;
            String worldName = managedWorldsByKey.get(existing.getKey());
            World world = Bukkit.getWorld(worldName);
            if (world == null) throw new IllegalStateException("Managed Region world is not loaded: " + worldName);
            RegionManager manager = manager(world);
            before.computeIfAbsent(manager, ignored -> new LinkedHashMap<>(manager.getRegions()));
            if (manager.getRegion(existing.getValue()) != null) {
                removalPlans.add(new RemovalPlan(existing.getValue(), manager));
            }
        }

        int created = 0;
        int updated = 0;
        int removed = 0;
        Map<ProtectedRegion, ProtectedRegion> beforeParents = parentSnapshot(before);
        try {
            for (DesiredPlan plan : desiredPlans) {
                if (plan.previousManager() != null && plan.previousManager().getRegion(plan.id()) != null) {
                    plan.previousManager().removeRegion(plan.id(), RemovalStrategy.UNSET_PARENT_IN_CHILDREN);
                    changedManagers.add(plan.previousManager());
                    removed++;
                }
                plan.manager().addRegion(plan.projected());
                changedManagers.add(plan.manager());
                if (plan.existing() == null) created++; else updated++;
            }
            for (RemovalPlan plan : removalPlans) {
                if (plan.manager().getRegion(plan.id()) != null) {
                    plan.manager().removeRegion(plan.id(), RemovalStrategy.UNSET_PARENT_IN_CHILDREN);
                    changedManagers.add(plan.manager());
                    removed++;
                }
            }
        } catch (RuntimeException | Error failure) {
            restoreBefore(before, beforeParents);
            throw failure;
        }

        Map<String, String> beforeIds = new LinkedHashMap<>(managedIdsByKey);
        Map<String, String> beforeWorlds = new LinkedHashMap<>(managedWorldsByKey);
        Map<String, String> beforeRevisions = new LinkedHashMap<>(expectedRevisionsByKey);
        managedIdsByKey.clear();
        managedIdsByKey.putAll(nextIds);
        managedWorldsByKey.clear();
        managedWorldsByKey.putAll(nextWorlds);
        expectedRevisionsByKey.clear();
        expectedRevisionsByKey.putAll(nextRevisions);
        CompletableFuture<ApplyResult> durability = saveAsync(changedManagers, nextIds, nextWorlds, nextRevisions,
            new ApplyResult(created, updated, removed, Durability.DURABLE, List.of()));
        transition = new Transition(before, beforeParents, beforeIds, beforeWorlds, beforeRevisions, durability, null);
        return new ApplyResult(created, updated, removed, Durability.PENDING, List.of());
    }

    @Override
    public ApplyResult awaitDurability() {
        if (transition == null) return durableEmpty();
        return await(transition.durability(), "WorldGuard could not durably save managed Regions");
    }

    @Override
    public void compensate() {
        if (transition == null) return;
        restoreBefore(transition.before(), transition.beforeParents());
        managedIdsByKey.clear();
        managedIdsByKey.putAll(transition.beforeIds());
        managedWorldsByKey.clear();
        managedWorldsByKey.putAll(transition.beforeWorlds());
        expectedRevisionsByKey.clear();
        expectedRevisionsByKey.putAll(transition.beforeRevisions());
        CompletableFuture<ApplyResult> compensation = saveAsync(
            transition.before().keySet(), transition.beforeIds(), transition.beforeWorlds(), transition.beforeRevisions(), durableEmpty());
        transition = new Transition(
            transition.before(), transition.beforeParents(), transition.beforeIds(), transition.beforeWorlds(),
            transition.beforeRevisions(), transition.durability(), compensation);
    }

    @Override
    public ApplyResult awaitCompensationDurability() {
        if (transition == null || transition.compensation() == null) return durableEmpty();
        return await(transition.compensation(), "WorldGuard could not durably restore managed Regions");
    }

    private CompletableFuture<ApplyResult> saveAsync(
        Set<RegionManager> managers,
        Map<String, String> ids,
        Map<String, String> worlds,
        Map<String, String> revisions,
        ApplyResult result
    ) {
        CompletableFuture<ApplyResult> future = new CompletableFuture<>();
        durableAsync.execute(() -> {
            try {
                for (RegionManager manager : managers) manager.save();
                persistLedger(ids, worlds, revisions);
                future.complete(result);
            } catch (Throwable failure) {
                future.completeExceptionally(failure);
            }
        });
        return future;
    }

    private static ApplyResult await(CompletableFuture<ApplyResult> future, String message) {
        try {
            return future.get();
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(message, failure);
        } catch (ExecutionException failure) {
            Throwable cause = failure.getCause();
            String detail = cause == null || cause.getMessage() == null
                ? "unknown persistence failure" : cause.getMessage();
            throw new IllegalStateException(message + ": " + detail, cause);
        }
    }

    private static ApplyResult durableEmpty() {
        return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
    }

    private record Transition(
        Map<RegionManager, Map<String, ProtectedRegion>> before,
        Map<ProtectedRegion, ProtectedRegion> beforeParents,
        Map<String, String> beforeIds,
        Map<String, String> beforeWorlds,
        Map<String, String> beforeRevisions,
        CompletableFuture<ApplyResult> durability,
        CompletableFuture<ApplyResult> compensation
    ) {}

    private static Map<ProtectedRegion, ProtectedRegion> parentSnapshot(
        Map<RegionManager, Map<String, ProtectedRegion>> before
    ) {
        Map<ProtectedRegion, ProtectedRegion> parents = new java.util.IdentityHashMap<>();
        before.values().forEach(regions -> regions.values().forEach(region ->
            parents.put(region, region.getParent())));
        return parents;
    }

    private static void restoreBefore(
        Map<RegionManager, Map<String, ProtectedRegion>> before,
        Map<ProtectedRegion, ProtectedRegion> parents
    ) {
        before.forEach(RegionManager::setRegions);
        parents.forEach((region, parent) -> {
            try {
                if (parent == null) region.clearParent(); else region.setParent(parent);
            } catch (ProtectedRegion.CircularInheritanceException impossible) {
                throw new IllegalStateException("Could not restore WorldGuard Region parent graph", impossible);
            }
        });
    }

    private void loadLedger() {
        RegionOwnershipLedger.read(ledger).forEach((key, entry) -> {
            managedIdsByKey.put(key, entry.providerId());
            managedWorldsByKey.put(key, entry.world());
            expectedRevisionsByKey.put(key, entry.revision());
        });
    }

    private void persistLedger(Map<String, String> values, Map<String, String> worlds, Map<String, String> revisions) {
        Map<String, RegionOwnershipLedger.Entry> entries = new LinkedHashMap<>();
        values.forEach((key, id) -> entries.put(key, new RegionOwnershipLedger.Entry(id, worlds.get(key), revisions.get(key))));
        RegionOwnershipLedger.write(ledger, entries);
    }

    @Override
    public List<String> containing(Position position) {
        World world = Bukkit.getWorld(position.world());
        RegionManager manager = world == null ? null : managerOrNull(world);
        if (manager == null) throw new IllegalStateException("WorldGuard region manager is unavailable for world " + position.world());
        Set<String> matchingIds = WorldGuardSpatialQuery.at(manager,
            BlockVector3.at(position.x(), position.y(), position.z())).getRegions().stream()
            .map(ProtectedRegion::getId).collect(java.util.stream.Collectors.toSet());
        return managedIdsByKey.entrySet().stream()
            .filter(entry -> position.world().equals(managedWorldsByKey.get(entry.getKey())))
            .filter(entry -> matchingIds.contains(entry.getValue()))
            .map(Map.Entry::getKey)
            .sorted()
            .toList();
    }

    @Override
    public boolean nativeAllows(UUID actorId, RegionPolicy.StateRule action, Position position) {
        return nativeAllows(actorId, action, position, null);
    }

    @Override
    public boolean nativeAllows(
        UUID actorId,
        RegionPolicy.StateRule action,
        Position position,
        Set<String> authoredRegionKeys
    ) {
        StateFlag flag = STATE_FLAGS.get(action);
        if (flag == null) return true;
        World world = Bukkit.getWorld(position.world());
        org.bukkit.entity.Player player = Bukkit.getPlayer(actorId);
        if (world == null || player == null) {
            throw new IllegalStateException("WorldGuard authorization context is unavailable");
        }
        var localPlayer = WorldGuardPlugin.inst().wrapPlayer(player);
        if (WorldGuard.getInstance().getPlatform().getSessionManager()
            .hasBypass(localPlayer, BukkitAdapter.adapt(world))) return true;
        RegionManager manager = managerOrNull(world);
        if (manager == null) {
            throw new IllegalStateException("WorldGuard Region manager is unavailable");
        }
        var applicable = WorldGuardSpatialQuery.at(manager,
            BlockVector3.at(position.x(), position.y(), position.z()));
        if (authoredRegionKeys == null) {
            return nativeStateAllows(applicable.queryState(localPlayer, flag));
        }
        java.util.Set<ProtectedRegion> scoped = applicable.getRegions().stream()
            .filter(region -> includeForNativeScope(
                authoredKey(region.getId(), position.world()), authoredRegionKeys))
            .collect(java.util.stream.Collectors.toCollection(java.util.LinkedHashSet::new));
        ProtectedRegion global = manager.getRegion(com.sk89q.worldguard.protection.regions.ProtectedRegion.GLOBAL_REGION);
        scoped.remove(global);
        var scopedResult = new com.sk89q.worldguard.protection.RegionResultSet(scoped, global);
        return nativeStateAllows(scopedResult.queryState(localPlayer, flag));
    }

    static boolean includeForNativeScope(String authoredKey, Set<String> authoredRegionKeys) {
        return authoredKey == null || authoredRegionKeys == null || authoredRegionKeys.contains(authoredKey);
    }

    static boolean nativeStateAllows(StateFlag.State state) {
        return state != StateFlag.State.DENY;
    }

    @Override
    public CatalogSnapshot catalog(String worldName) {
        return finishCatalog(captureCatalog(worldName));
    }

    /** Copies all live WorldGuard/Bukkit state on the primary thread without hashing or encoding it. */
    CatalogCapture captureCatalog(String worldName) {
        World world = Bukkit.getWorld(worldName);
        if (world == null) {
            throw new CatalogUnavailableException("World is not loaded: " + worldName);
        }
        RegionManager manager = managerOrNull(world);
        if (manager == null) {
            throw new CatalogUnavailableException("WorldGuard Region manager is unavailable: " + worldName);
        }
        List<CapturedRegion> captures = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        for (ProtectedRegion region : manager.getRegions().values()) {
            String authoredKey = authoredKey(region.getId(), worldName);
            Ownership ownership = authoredKey != null ? Ownership.MANAGED : Ownership.EXTERNAL;
            captures.add(captureRegion(region, world, ownership, authoredKey,
                authoredKey == null ? null : expectedRevisionsByKey.getOrDefault(authoredKey, ""), warnings));
        }
        for (Map.Entry<String, String> entry : managedIdsByKey.entrySet()) {
            if (!worldName.equals(managedWorldsByKey.get(entry.getKey())) || manager.getRegion(entry.getValue()) != null) continue;
            captures.add(new CapturedRegion(entry.getValue(), ObservedType.POLYGON,
                Ownership.MANAGED, entry.getKey(), expectedRevisionsByKey.getOrDefault(entry.getKey(), ""),
                List.of(), VerticalBounds.fullHeight(), true, 0, null, Domain.empty(), Map.of(),
                RegionPolicy.neutral(), true));
            warnings.add("Managed Region missing from WorldGuard: " + entry.getValue());
        }
        captures.sort(java.util.Comparator.comparing(CapturedRegion::providerId));
        return new CatalogCapture(worldName, List.copyOf(captures), List.copyOf(warnings));
    }

    /** Hashes and assembles already-detached observations away from the primary thread. */
    CatalogSnapshot finishCatalog(CatalogCapture capture) {
        List<ObservedRegion> observations = new ArrayList<>();
        List<String> warnings = new ArrayList<>(capture.warnings());
        for (CapturedRegion region : capture.regions()) {
            Map<String, ObservedFlag> flags = region.flags();
            String observedRevision = region.missing() ? "missing" : regionRevision(region, flags);
            boolean drifted = region.authoredKey() != null
                && !region.expectedRevision().equals(observedRevision);
            observations.add(new ObservedRegion(
                region.providerId(), capture.world(), region.type(), region.ownership(),
                region.authoredKey(), drifted, region.vertices(), region.verticalBounds(),
                region.fullHeight(), region.priority(), region.parentId(), region.domain(), flags,
                observedRevision, region.policy()));
        }
        observations.sort(java.util.Comparator.comparing(ObservedRegion::providerId));
        return new CatalogSnapshot(capture.world(), revision(observations), observations, warnings);
    }

    private static CapturedRegion captureRegion(
        ProtectedRegion region,
        World world,
        Ownership ownership,
        String authoredKey,
        String expectedRevision,
        List<String> warnings
    ) {
        ObservedType type = region instanceof GlobalProtectedRegion
            ? ObservedType.GLOBAL
            : region instanceof ProtectedPolygonalRegion ? ObservedType.POLYGON : ObservedType.CUBOID;
        List<Vertex> points = type == ObservedType.CUBOID
            ? cuboidFootprint(region)
            : region.getPoints().stream().map(point -> new Vertex(point.x(), point.z())).toList();
        Map<String, ObservedFlag> flags = new java.util.TreeMap<>();
        for (Map.Entry<Flag<?>, Object> entry : region.getFlags().entrySet()) {
            ObservedFlag observed = observedFlag(flagType(entry.getKey()), entry.getKey(), entry.getValue());
            flags.put(entry.getKey().getName(), observed);
            if ("unavailable".equals(observed.type())) {
                warnings.add("Flag could not be serialized: " + region.getId() + "/" + entry.getKey().getName());
            }
        }
        return new CapturedRegion(region.getId(), type, ownership, authoredKey, expectedRevision, points,
            new VerticalBounds(region.getMinimumPoint().y(), region.getMaximumPoint().y()),
            region.getMinimumPoint().y() == world.getMinHeight()
                && region.getMaximumPoint().y() == world.getMaxHeight() - 1,
            region.getPriority(), region.getParent() == null ? null : region.getParent().getId(),
            domain(region), java.util.Collections.unmodifiableMap(new LinkedHashMap<>(flags)),
            observedPolicy(region, warnings), false);
    }

    private static RegionPolicy observedPolicy(ProtectedRegion region, List<String> warnings) {
        java.util.EnumMap<RegionPolicy.StateRule, RegionPolicy.State> states =
            new java.util.EnumMap<>(RegionPolicy.StateRule.class);
        stateFlags().forEach((rule, flag) -> {
            StateFlag.State value = region.getFlag(flag);
            if (value != null) states.put(rule, value == StateFlag.State.ALLOW
                ? RegionPolicy.State.ALLOW : RegionPolicy.State.DENY);
        });
        RegionPolicy.GameMode gameMode = RegionPolicy.GameMode.INHERIT;
        var observedGameMode = region.getFlag(Flags.GAME_MODE);
        if (observedGameMode != null) gameMode = switch (observedGameMode.id().replace("minecraft:", "")) {
            case "survival" -> RegionPolicy.GameMode.SURVIVAL;
            case "adventure" -> RegionPolicy.GameMode.ADVENTURE;
            case "creative" -> RegionPolicy.GameMode.CREATIVE;
            case "spectator" -> RegionPolicy.GameMode.SPECTATOR;
            default -> {
                warnings.add("Game mode cannot be copied safely: " + region.getId() + "/" + observedGameMode.id());
                yield RegionPolicy.GameMode.INHERIT;
            }
        };
        RegionPolicy.Weather weather = RegionPolicy.Weather.INHERIT;
        var observedWeather = region.getFlag(Flags.WEATHER_LOCK);
        if (observedWeather != null) weather = switch (observedWeather.id().replace("minecraft:", "")) {
            case "clear" -> RegionPolicy.Weather.CLEAR;
            case "rain" -> RegionPolicy.Weather.RAIN;
            case "thunder_storm" -> RegionPolicy.Weather.THUNDER;
            default -> {
                warnings.add("Weather cannot be copied safely: " + region.getId() + "/" + observedWeather.id());
                yield RegionPolicy.Weather.INHERIT;
            }
        };
        var denied = region.getFlag(Flags.DENY_SPAWN);
        RegionPolicy.EntitySet denySpawn = denied == null ? RegionPolicy.EntitySet.inherited()
            : RegionPolicy.EntitySet.custom(denied.stream().map(entity -> entity.id()).sorted().toList());
        java.util.EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message> messages =
            new java.util.EnumMap<>(RegionPolicy.MessageRule.class);
        messages.put(RegionPolicy.MessageRule.DENY_MESSAGE,
            observedMessage(region.getFlag(Flags.DENY_MESSAGE), region.getId(), "deny-message", warnings));
        messages.put(RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE,
            observedMessage(region.getFlag(Flags.ENTRY_DENY_MESSAGE), region.getId(), "entry-deny-message", warnings));
        messages.put(RegionPolicy.MessageRule.EXIT_DENY_MESSAGE,
            observedMessage(region.getFlag(Flags.EXIT_DENY_MESSAGE), region.getId(), "exit-deny-message", warnings));
        observedTitle(region.getFlag(Flags.GREET_TITLE), RegionPolicy.MessageRule.ENTRY_TITLE,
            RegionPolicy.MessageRule.ENTRY_SUBTITLE, region.getId(), "greet-title", messages, warnings);
        observedTitle(region.getFlag(Flags.FAREWELL_TITLE), RegionPolicy.MessageRule.EXIT_TITLE,
            RegionPolicy.MessageRule.EXIT_SUBTITLE, region.getId(), "farewell-title", messages, warnings);
        return new RegionPolicy(states, gameMode, weather, denySpawn,
            observedHealth(region, warnings), observedHunger(region, warnings), messages);
    }

    private static RegionPolicy.PeriodicEffect observedHealth(ProtectedRegion region, List<String> warnings) {
        Integer delay = region.getFlag(Flags.HEAL_DELAY), amount = region.getFlag(Flags.HEAL_AMOUNT);
        if (delay == null && amount == null) return RegionPolicy.PeriodicEffect.inherited();
        if (delay != null && delay == 0) return RegionPolicy.PeriodicEffect.disabled();
        if (delay == null || amount == null || delay < 0 || amount == 0) {
            warnings.add("Periodic health cannot be copied safely: " + region.getId());
            return RegionPolicy.PeriodicEffect.inherited();
        }
        int signed = amount == null ? 0 : amount;
        boolean damage = signed < 0;
        Double threshold = region.getFlag(damage ? Flags.MIN_HEAL : Flags.MAX_HEAL);
        return new RegionPolicy.PeriodicEffect(damage ? RegionPolicy.PeriodicMode.DAMAGE : RegionPolicy.PeriodicMode.HEAL,
            Math.abs(signed) / 2d, delay, (threshold == null ? (damage ? 0 : 20) : threshold) / 2d);
    }

    private static RegionPolicy.PeriodicEffect observedHunger(ProtectedRegion region, List<String> warnings) {
        Integer delay = region.getFlag(Flags.FEED_DELAY), amount = region.getFlag(Flags.FEED_AMOUNT);
        if (delay == null && amount == null) return RegionPolicy.PeriodicEffect.inherited();
        if (delay != null && delay == 0) return RegionPolicy.PeriodicEffect.disabled();
        if (delay == null || amount == null || delay < 0 || amount == 0) {
            warnings.add("Periodic hunger cannot be copied safely: " + region.getId());
            return RegionPolicy.PeriodicEffect.inherited();
        }
        int signed = amount == null ? 0 : amount;
        boolean drain = signed < 0;
        Integer threshold = region.getFlag(drain ? Flags.MIN_FOOD : Flags.MAX_FOOD);
        return new RegionPolicy.PeriodicEffect(drain ? RegionPolicy.PeriodicMode.DRAIN : RegionPolicy.PeriodicMode.FEED,
            Math.abs(signed), delay, threshold == null ? (drain ? 0 : 20) : threshold);
    }

    private static RegionPolicy.Message observedMessage(
        String text, String regionId, String field, List<String> warnings
    ) {
        if (text == null) return RegionPolicy.Message.inherited();
        if (!isPortablePlainText(text)) {
            warnings.add("Message cannot be copied safely: " + regionId + "/" + field);
            return RegionPolicy.Message.inherited();
        }
        return text.isEmpty() ? RegionPolicy.Message.silent() : RegionPolicy.Message.custom(text);
    }

    static boolean isPortablePlainText(String text) {
        if (text.length() > 240 || text.indexOf('\u00a7') >= 0) return false;
        if (text.matches("(?is).*&[0-9a-fk-orx].*")) return false;
        if (text.matches("(?s).*%[A-Za-z0-9_.-]+%.*")) return false;
        if (text.matches("(?s).*<[^>]+>.*")) return false;
        return text.chars().noneMatch(character -> Character.isISOControl(character));
    }

    private static void observedTitle(
        String value,
        RegionPolicy.MessageRule titleRule,
        RegionPolicy.MessageRule subtitleRule,
        String regionId,
        String field,
        Map<RegionPolicy.MessageRule, RegionPolicy.Message> messages,
        List<String> warnings
    ) {
        if (value == null) return;
        String[] parts = value.split("\\n", 2);
        messages.put(titleRule, observedMessage(parts[0], regionId, field, warnings));
        if (parts.length > 1) {
            messages.put(subtitleRule, observedMessage(parts[1], regionId, field, warnings));
        }
    }

    private static Domain domain(ProtectedRegion region) {
        List<String> owners = new ArrayList<>();
        region.getOwners().getUniqueIds().forEach(value -> owners.add(value.toString()));
        owners.addAll(region.getOwners().getPlayers());
        List<String> members = new ArrayList<>();
        region.getMembers().getUniqueIds().forEach(value -> members.add(value.toString()));
        members.addAll(region.getMembers().getPlayers());
        Set<String> groups = new java.util.TreeSet<>();
        groups.addAll(region.getOwners().getGroups());
        groups.addAll(region.getMembers().getGroups());
        owners.sort(String::compareTo); members.sort(String::compareTo);
        return new Domain(owners, members, List.copyOf(groups));
    }

    static List<Vertex> cuboidFootprint(ProtectedRegion region) {
        int minX = region.getMinimumPoint().x(), minZ = region.getMinimumPoint().z();
        int maxX = region.getMaximumPoint().x(), maxZ = region.getMaximumPoint().z();
        return List.of(new Vertex(minX, minZ), new Vertex(maxX, minZ),
            new Vertex(maxX, maxZ), new Vertex(minX, maxZ));
    }

    static ObservedFlag observedFlag(String type, Flag<?> serializer, Object value) {
        try {
            return new ObservedFlag(type, marshal(serializer, value));
        } catch (RuntimeException failure) {
            return new ObservedFlag("unavailable", "serialization-unavailable");
        }
    }

    static String flagType(Flag<?> flag) {
        if (flag instanceof StateFlag) return "state";
        String simple = flag.getClass().getSimpleName();
        if (simple.endsWith("Flag")) simple = simple.substring(0, simple.length() - 4);
        return simple.isBlank() ? "unknown" : simple.toLowerCase(Locale.ROOT);
    }

    private static String regionRevision(CapturedRegion region, Map<String, ObservedFlag> flags) {
        return shortHash(region.providerId() + "|" + region.type() + "|" + region.vertices() + "|"
            + region.verticalBounds() + "|" + region.fullHeight() + "|" + region.priority() + "|"
            + region.parentId() + "|" + region.domain() + "|" + flags);
    }

    @Override
    public String describe() {
        return "WorldGuard " + WorldGuard.getVersion();
    }

    String authoredKey(String providerId, String world) {
        return managedIdsByKey.entrySet().stream()
            .filter(entry -> entry.getValue().equals(providerId))
            .filter(entry -> world.equals(managedWorldsByKey.get(entry.getKey())))
            .map(Map.Entry::getKey)
            .findFirst().orElse(null);
    }

    boolean drifted(String providerId, String world, String observedRevision) {
        String key = authoredKey(providerId, world);
        return key != null && !expectedRevisionsByKey.getOrDefault(key, "").equals(observedRevision);
    }

    static String managedId(String authoredKey) {
        String normalized = authoredKey == null ? "" : authoredKey.toLowerCase(Locale.ROOT)
            .replaceAll("[^a-z0-9_-]+", "_")
            .replaceAll("_+", "_")
            .replaceAll("^_+|_+$", "");
        if (normalized.isEmpty()) normalized = "region_" + shortHash(String.valueOf(authoredKey));
        String candidate = PREFIX + normalized;
        if (candidate.length() > 60) candidate = candidate.substring(0, 51) + "_" + shortHash(authoredKey);
        if (!ProtectedRegion.isValidId(candidate)) {
            throw new IllegalArgumentException("Authored Region key cannot form a WorldGuard id");
        }
        return candidate;
    }

    private static ProtectedPolygonalRegion polygon(String id, ManagedRegion source, World world) {
        List<BlockVector2> points = source.vertices().stream()
            .map(vertex -> BlockVector2.at(vertex.x(), vertex.z()))
            .toList();
        int minimumY = source.verticalBounds().isFullHeight()
            ? world.getMinHeight() : source.verticalBounds().minimumY();
        int maximumY = source.verticalBounds().isFullHeight()
            ? world.getMaxHeight() - 1 : source.verticalBounds().maximumY();
        ProtectedPolygonalRegion region = new ProtectedPolygonalRegion(id, points, minimumY, maximumY);
        region.setPriority(source.priority());
        region.setFlag(Flags.PASSTHROUGH, StateFlag.State.ALLOW);
        applyPolicy(region, source.policy());
        return region;
    }

    static void applyPolicy(ProtectedRegion region, RegionPolicy regionPolicy) {
        for (Map.Entry<RegionPolicy.StateRule, StateFlag> entry : stateFlags().entrySet()) {
            setState(region, entry.getValue(), regionPolicy.state(entry.getKey()));
        }
        switch (regionPolicy.gameMode()) {
            case SURVIVAL -> region.setFlag(Flags.GAME_MODE, BukkitAdapter.adapt(GameMode.SURVIVAL));
            case ADVENTURE -> region.setFlag(Flags.GAME_MODE, BukkitAdapter.adapt(GameMode.ADVENTURE));
            case CREATIVE -> region.setFlag(Flags.GAME_MODE, BukkitAdapter.adapt(GameMode.CREATIVE));
            case SPECTATOR -> region.setFlag(Flags.GAME_MODE, BukkitAdapter.adapt(GameMode.SPECTATOR));
            case INHERIT -> { }
        }
        switch (regionPolicy.weather()) {
            case CLEAR -> region.setFlag(Flags.WEATHER_LOCK, WeatherTypes.CLEAR);
            case RAIN -> region.setFlag(Flags.WEATHER_LOCK, WeatherTypes.RAIN);
            case THUNDER -> region.setFlag(Flags.WEATHER_LOCK, WeatherTypes.THUNDER_STORM);
            case INHERIT -> { }
        }
        if (!regionPolicy.denySpawn().inherits()) {
            region.setFlag(Flags.DENY_SPAWN, resolveEntityIds(regionPolicy.denySpawn(), EntityTypes::get));
        }
        applyPeriodicHealth(region, regionPolicy.periodicHealth());
        applyPeriodicHunger(region, regionPolicy.periodicHunger());
        setMessage(region, Flags.DENY_MESSAGE, regionPolicy.message(RegionPolicy.MessageRule.DENY_MESSAGE));
        setMessage(region, Flags.ENTRY_DENY_MESSAGE, regionPolicy.message(RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE));
        setMessage(region, Flags.EXIT_DENY_MESSAGE, regionPolicy.message(RegionPolicy.MessageRule.EXIT_DENY_MESSAGE));
        setTitle(region, Flags.GREET_TITLE,
            regionPolicy.message(RegionPolicy.MessageRule.ENTRY_TITLE),
            regionPolicy.message(RegionPolicy.MessageRule.ENTRY_SUBTITLE));
        setTitle(region, Flags.FAREWELL_TITLE,
            regionPolicy.message(RegionPolicy.MessageRule.EXIT_TITLE),
            regionPolicy.message(RegionPolicy.MessageRule.EXIT_SUBTITLE));
    }

    static <T> java.util.Set<T> resolveEntityIds(
        RegionPolicy.EntitySet source,
        java.util.function.Function<String, T> resolver
    ) {
        java.util.Set<T> entities = new java.util.LinkedHashSet<>();
        for (String id : source.entities()) {
            T entity = resolver.apply(id);
            if (entity == null) throw new IllegalStateException("WorldGuard cannot resolve entity type: " + id);
            entities.add(entity);
        }
        return entities;
    }

    static Map<RegionPolicy.StateRule, StateFlag> stateFlags() {
        return STATE_FLAGS;
    }

    private static Map<RegionPolicy.StateRule, StateFlag> createStateFlags() {
        return Map.ofEntries(
        Map.entry(RegionPolicy.StateRule.PVP, Flags.PVP),
        Map.entry(RegionPolicy.StateRule.BUILD, Flags.BUILD),
        Map.entry(RegionPolicy.StateRule.BLOCK_BREAK, Flags.BLOCK_BREAK),
        Map.entry(RegionPolicy.StateRule.BLOCK_PLACE, Flags.BLOCK_PLACE),
        Map.entry(RegionPolicy.StateRule.USE, Flags.USE),
        Map.entry(RegionPolicy.StateRule.INTERACT, Flags.INTERACT),
        Map.entry(RegionPolicy.StateRule.CHEST_ACCESS, Flags.CHEST_ACCESS),
        Map.entry(RegionPolicy.StateRule.ITEM_DROP, Flags.ITEM_DROP),
        Map.entry(RegionPolicy.StateRule.ITEM_PICKUP, Flags.ITEM_PICKUP),
        Map.entry(RegionPolicy.StateRule.EXP_DROPS, Flags.EXP_DROPS),
        Map.entry(RegionPolicy.StateRule.SLEEP, Flags.SLEEP),
        Map.entry(RegionPolicy.StateRule.RIDE, Flags.RIDE),
        Map.entry(RegionPolicy.StateRule.VEHICLE_PLACE, Flags.PLACE_VEHICLE),
        Map.entry(RegionPolicy.StateRule.VEHICLE_DESTROY, Flags.DESTROY_VEHICLE),
        Map.entry(RegionPolicy.StateRule.RESPAWN_ANCHORS, Flags.RESPAWN_ANCHORS),
        Map.entry(RegionPolicy.StateRule.FALL_DAMAGE, Flags.FALL_DAMAGE),
        Map.entry(RegionPolicy.StateRule.DAMAGE_ANIMALS, Flags.DAMAGE_ANIMALS),
        Map.entry(RegionPolicy.StateRule.INVINCIBILITY, Flags.INVINCIBILITY),
        Map.entry(RegionPolicy.StateRule.POTION_SPLASH, Flags.POTION_SPLASH),
        Map.entry(RegionPolicy.StateRule.MOB_SPAWNING, Flags.MOB_SPAWNING),
        Map.entry(RegionPolicy.StateRule.MOB_DAMAGE, Flags.MOB_DAMAGE),
        Map.entry(RegionPolicy.StateRule.TNT, Flags.TNT),
        Map.entry(RegionPolicy.StateRule.CREEPER_EXPLOSION, Flags.CREEPER_EXPLOSION),
        Map.entry(RegionPolicy.StateRule.GHAST_FIREBALL, Flags.GHAST_FIREBALL),
        Map.entry(RegionPolicy.StateRule.OTHER_EXPLOSION, Flags.OTHER_EXPLOSION),
        Map.entry(RegionPolicy.StateRule.WITHER_DAMAGE, Flags.WITHER_DAMAGE),
        Map.entry(RegionPolicy.StateRule.ENDERMAN_GRIEF, Flags.ENDER_BUILD),
        Map.entry(RegionPolicy.StateRule.FIRE_SPREAD, Flags.FIRE_SPREAD),
        Map.entry(RegionPolicy.StateRule.LAVA_FIRE, Flags.LAVA_FIRE),
        Map.entry(RegionPolicy.StateRule.WATER_FLOW, Flags.WATER_FLOW),
        Map.entry(RegionPolicy.StateRule.LAVA_FLOW, Flags.LAVA_FLOW),
        Map.entry(RegionPolicy.StateRule.PISTONS, Flags.PISTONS),
        Map.entry(RegionPolicy.StateRule.LIGHTNING, Flags.LIGHTNING),
        Map.entry(RegionPolicy.StateRule.CROP_GROWTH, Flags.CROP_GROWTH),
        Map.entry(RegionPolicy.StateRule.LEAF_DECAY, Flags.LEAF_DECAY),
        Map.entry(RegionPolicy.StateRule.ICE_FORM, Flags.ICE_FORM),
        Map.entry(RegionPolicy.StateRule.ICE_MELT, Flags.ICE_MELT),
        Map.entry(RegionPolicy.StateRule.SNOW_FALL, Flags.SNOW_FALL),
        Map.entry(RegionPolicy.StateRule.SNOW_MELT, Flags.SNOW_MELT),
        Map.entry(RegionPolicy.StateRule.ENTRY, Flags.ENTRY),
        Map.entry(RegionPolicy.StateRule.EXIT, Flags.EXIT),
        Map.entry(RegionPolicy.StateRule.ENDER_PEARL, Flags.ENDERPEARL),
        Map.entry(RegionPolicy.StateRule.CHORUS_TELEPORT, Flags.CHORUS_TELEPORT),
        Map.entry(RegionPolicy.StateRule.EXIT_VIA_TELEPORT, Flags.EXIT_VIA_TELEPORT),
        Map.entry(RegionPolicy.StateRule.HEALTH_REGEN, Flags.HEALTH_REGEN),
        Map.entry(RegionPolicy.StateRule.HUNGER_DRAIN, Flags.HUNGER_DRAIN),
        Map.entry(RegionPolicy.StateRule.SEND_CHAT, Flags.SEND_CHAT),
        Map.entry(RegionPolicy.StateRule.RECEIVE_CHAT, Flags.RECEIVE_CHAT));
    }

    private static void applyPeriodicHealth(ProtectedRegion region, RegionPolicy.PeriodicEffect effect) {
        switch (effect.mode()) {
            case DISABLED -> region.setFlag(Flags.HEAL_DELAY, 0);
            case HEAL, DAMAGE -> {
                region.setFlag(Flags.HEAL_DELAY, effect.intervalSeconds());
                int amount = (int) Math.round(effect.amount() * 2);
                region.setFlag(Flags.HEAL_AMOUNT, effect.mode() == RegionPolicy.PeriodicMode.DAMAGE ? -amount : amount);
                double threshold = effect.threshold() * 2;
                if (effect.mode() == RegionPolicy.PeriodicMode.DAMAGE) region.setFlag(Flags.MIN_HEAL, threshold);
                else region.setFlag(Flags.MAX_HEAL, threshold);
            }
            default -> { }
        }
    }

    private static void applyPeriodicHunger(ProtectedRegion region, RegionPolicy.PeriodicEffect effect) {
        switch (effect.mode()) {
            case DISABLED -> region.setFlag(Flags.FEED_DELAY, 0);
            case FEED, DRAIN -> {
                region.setFlag(Flags.FEED_DELAY, effect.intervalSeconds());
                int amount = (int) Math.round(effect.amount());
                region.setFlag(Flags.FEED_AMOUNT, effect.mode() == RegionPolicy.PeriodicMode.DRAIN ? -amount : amount);
                int threshold = (int) Math.round(effect.threshold());
                if (effect.mode() == RegionPolicy.PeriodicMode.DRAIN) region.setFlag(Flags.MIN_FOOD, threshold);
                else region.setFlag(Flags.MAX_FOOD, threshold);
            }
            default -> { }
        }
    }

    private static void setMessage(ProtectedRegion region, com.sk89q.worldguard.protection.flags.StringFlag flag, RegionPolicy.Message message) {
        if (message.mode() == RegionPolicy.MessageMode.CUSTOM) region.setFlag(flag, message.text());
        if (message.mode() == RegionPolicy.MessageMode.SILENT) region.setFlag(flag, "");
    }

    private static void setTitle(
        ProtectedRegion region,
        com.sk89q.worldguard.protection.flags.StringFlag flag,
        RegionPolicy.Message title,
        RegionPolicy.Message subtitle
    ) {
        if (title.mode() == RegionPolicy.MessageMode.INHERIT && subtitle.mode() == RegionPolicy.MessageMode.INHERIT) return;
        String first = title.mode() == RegionPolicy.MessageMode.CUSTOM ? title.text() : "";
        String second = subtitle.mode() == RegionPolicy.MessageMode.CUSTOM ? subtitle.text() : "";
        region.setFlag(flag, second.isEmpty() ? first : first + "\n" + second);
    }

    /** WorldGuard stores title and subtitle in one flag, so resolve a partial child override here. */
    static void resolveInheritedTitles(
        Map<String, ManagedRegion> desired,
        Map<String, ProtectedPolygonalRegion> projected
    ) {
        for (ManagedRegion region : desired.values()) {
            resolveInheritedTitle(region, desired, projected, true);
            resolveInheritedTitle(region, desired, projected, false);
        }
    }

    private static void resolveInheritedTitle(
        ManagedRegion region,
        Map<String, ManagedRegion> desired,
        Map<String, ProtectedPolygonalRegion> projected,
        boolean entry
    ) {
        RegionPolicy.Message title = region.policy().message(entry
            ? RegionPolicy.MessageRule.ENTRY_TITLE : RegionPolicy.MessageRule.EXIT_TITLE);
        RegionPolicy.Message subtitle = region.policy().message(entry
            ? RegionPolicy.MessageRule.ENTRY_SUBTITLE : RegionPolicy.MessageRule.EXIT_SUBTITLE);
        if (title.mode() == RegionPolicy.MessageMode.INHERIT
            && subtitle.mode() == RegionPolicy.MessageMode.INHERIT) return;
        String encoded = effectiveTitleValue(region, desired, entry);
        var flag = entry ? Flags.GREET_TITLE : Flags.FAREWELL_TITLE;
        ProtectedRegion target = projected.get(region.key());
        target.setFlag(flag, null);
        if (encoded != null) target.setFlag(flag, encoded);
    }

    static String effectiveTitleValue(ManagedRegion region, Map<String, ManagedRegion> desired, boolean entry) {
        return encodeTitle(effectiveTitle(region, desired, entry, new HashSet<>()));
    }

    private static TitleParts effectiveTitle(
        ManagedRegion region,
        Map<String, ManagedRegion> desired,
        boolean entry,
        Set<String> seen
    ) {
        if (!seen.add(region.key())) throw new IllegalStateException("Circular managed Region title inheritance");
        TitleParts inherited = region.parentKey() == null ? new TitleParts(null, null)
            : effectiveTitle(desired.get(region.parentKey()), desired, entry, seen);
        RegionPolicy.Message title = region.policy().message(entry
            ? RegionPolicy.MessageRule.ENTRY_TITLE : RegionPolicy.MessageRule.EXIT_TITLE);
        RegionPolicy.Message subtitle = region.policy().message(entry
            ? RegionPolicy.MessageRule.ENTRY_SUBTITLE : RegionPolicy.MessageRule.EXIT_SUBTITLE);
        return new TitleParts(messagePart(title, inherited.title()), messagePart(subtitle, inherited.subtitle()));
    }

    private static String messagePart(RegionPolicy.Message message, String inherited) {
        return switch (message.mode()) {
            case INHERIT -> inherited;
            case SILENT -> "";
            case CUSTOM -> message.text();
        };
    }

    private static String encodeTitle(TitleParts parts) {
        if (parts.title() == null && parts.subtitle() == null) return null;
        String title = parts.title() == null ? "" : parts.title();
        return parts.subtitle() == null || parts.subtitle().isEmpty()
            ? title : title + "\n" + parts.subtitle();
    }

    private record TitleParts(String title, String subtitle) {}

    static void linkParents(
        Map<String, ManagedRegion> desired,
        Map<String, ProtectedPolygonalRegion> projected
    ) {
        for (ManagedRegion child : desired.values()) {
            if (child.parentKey() == null) continue;
            ManagedRegion parent = desired.get(child.parentKey());
            if (parent == null) {
                throw new IllegalStateException("Managed Region parent does not exist: " + child.parentKey());
            }
            if (!child.world().equals(parent.world())) {
                throw new IllegalStateException("Managed Region parent must be in the same world: " + child.key());
            }
            if (child.priority() < parent.priority()) {
                throw new IllegalStateException("Managed Region child priority is below its parent: " + child.key());
            }
        }

        Set<String> visiting = new HashSet<>();
        Set<String> visited = new HashSet<>();
        for (String key : desired.keySet()) validateParentChain(key, desired, visiting, visited);

        for (ManagedRegion child : desired.values()) {
            if (child.parentKey() == null) continue;
            ProtectedPolygonalRegion childRegion = projected.get(child.key());
            ProtectedPolygonalRegion parentRegion = projected.get(child.parentKey());
            if (childRegion == null || parentRegion == null) {
                throw new IllegalStateException("Managed Region projection is incomplete");
            }
            try {
                childRegion.setParent(parentRegion);
            } catch (ProtectedRegion.CircularInheritanceException failure) {
                throw new IllegalStateException("Managed Region parent graph is circular", failure);
            }
        }
    }

    private static void validateParentChain(
        String key,
        Map<String, ManagedRegion> desired,
        Set<String> visiting,
        Set<String> visited
    ) {
        if (visiting.contains(key)) throw new IllegalStateException("Managed Region parent graph is circular");
        if (visited.contains(key)) return;
        visiting.add(key);
        String parentKey = desired.get(key).parentKey();
        if (parentKey != null) validateParentChain(parentKey, desired, visiting, visited);
        visiting.remove(key);
        visited.add(key);
    }

    private static void setState(ProtectedRegion region, StateFlag flag, RegionPolicy.State value) {
        switch (value) {
            case ALLOW -> region.setFlag(flag, StateFlag.State.ALLOW);
            case DENY -> region.setFlag(flag, StateFlag.State.DENY);
            case INHERIT -> { }
        }
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static String marshal(Flag flag, Object value) {
        Object marshalled = flag.marshal(value);
        if (marshalled == null) {
            throw new IllegalStateException("WorldGuard flag returned no serializable value: " + flag.getName());
        }
        return String.valueOf(marshalled);
    }

    private static RegionManager manager(World world) {
        RegionManager manager = managerOrNull(world);
        if (manager == null) throw new IllegalStateException("WorldGuard Region manager unavailable: " + world.getName());
        return manager;
    }

    private static RegionManager managerOrNull(World world) {
        return WorldGuard.getInstance().getPlatform().getRegionContainer().get(BukkitAdapter.adapt(world));
    }

    private static String revision(List<ObservedRegion> regions) {
        StringBuilder canonical = new StringBuilder();
        for (ObservedRegion region : regions) canonical.append(region.toString()).append('\n');
        return hex(canonical.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static String shortHash(String value) {
        return hex(String.valueOf(value).getBytes(StandardCharsets.UTF_8)).substring(0, 8);
    }

    private static String hex(byte[] input) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input);
            StringBuilder result = new StringBuilder(digest.length * 2);
            for (byte value : digest) result.append(String.format("%02x", value));
            return result.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }
}
