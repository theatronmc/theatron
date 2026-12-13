package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.api.world.BlockPosition;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Predicate;
import org.bukkit.Bukkit;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.Ageable;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.type.Farmland;
import org.bukkit.event.block.CauldronLevelChangeEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;

/**
 * World's block-operation contract: admission, capture and lifecycle. Admission checks the player,
 * the origin's world, causation and the job budget, then captures the selected blocks' materials
 * from loaded chunks only. The job itself runs on {@link BlockOperationJobs}, visiting one block at
 * a time through {@link ProtectedBlockBreak}. Before every block it asks again whether the player is
 * online, alive and in the same world, whether the execution that asked is still live (the host's
 * captured authority, so generation retirement and provider loss stop it) and whether the same tool
 * is still in the same slot. Public only for fixtures in other Gradle projects.
 */
public final class WorldBlockOperationsRuntime implements WorldBlockOperationsContract,
    com.apeyron.theatron.api.world.WorldBedrockBreakContract, Listener, AutoCloseable {
    private final Function<UUID, Player> players;
    private final Function<UUID, World> worlds;
    private final BooleanSupplier serverThread;
    private final ProtectedBlockBreak.ToolRule tools;
    private final BlockOperationJobs jobs;
    /** Whether a crop is ripe: Paper's {@code Ageable} at its maximum age. */
    private final Predicate<Block> mature;
    private boolean active = true;

    public WorldBlockOperationsRuntime(MainThread mainThread, Function<UUID, Player> players, Function<UUID, World> worlds,
                                       BooleanSupplier serverThread, LongSupplier clock, ProtectedBlockBreak.ToolRule tools,
                                       Consumer<BlockOperationJobs.TickReport> reports) {
        this(mainThread, players, worlds, serverThread, clock, tools, reports, WorldBlockOperationsRuntime::ripe);
    }

    /** With a maturity rule of its own, for a server mock that models no crop ages. */
    WorldBlockOperationsRuntime(MainThread mainThread, Function<UUID, Player> players, Function<UUID, World> worlds,
                                BooleanSupplier serverThread, LongSupplier clock, ProtectedBlockBreak.ToolRule tools,
                                Consumer<BlockOperationJobs.TickReport> reports, Predicate<Block> mature) {
        this.mature = Objects.requireNonNull(mature);
        this.players = Objects.requireNonNull(players);
        this.worlds = Objects.requireNonNull(worlds);
        this.serverThread = Objects.requireNonNull(serverThread);
        this.tools = Objects.requireNonNull(tools);
        this.jobs = new BlockOperationJobs(mainThread, clock, reports);
    }

    @Override public EffectOperation<Outcome> breakArea(AreaBreak request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, admit(request)); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    @Override public EffectOperation<Harvested> harvest(Harvest request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, admit(request)); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    @Override public EffectOperation<Outcome> water(Water request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, admit(request)); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    /** One immediate change, not a bulk job: it takes no job slot and no share of the tick. */
    @Override public EffectOperation<Refilled> refill(Refill request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(refilled(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    private Refilled refilled(Refill request) {
        Player actor = players.apply(request.playerId());
        if (actor == null || !actor.isOnline() || actor.isDead()) return Refilled.refused(AbilityOutcome.STALE, "The player is unavailable");
        Optional<AbilityCausation> frame = AbilityCausation.current().map(parent -> parent.generate(request.ability()))
            .orElseGet(() -> Optional.of(new AbilityCausation(UUID.randomUUID(), 1, Optional.of(request.ability()),
                Optional.empty(), Optional.empty())));
        if (frame.isEmpty()) return Refilled.refused(AbilityOutcome.DENIED,
            "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was filled");
        var eye = actor.getEyeLocation();
        // Fluid sources only: a flowing stream is no source, and a source never runs dry.
        var hit = actor.getWorld().rayTraceBlocks(eye, eye.getDirection(), REFILL_REACH, FluidCollisionMode.SOURCE_ONLY, true);
        Block block = hit == null ? null : hit.getHitBlock();
        if (block != null && block.getType() == Material.WATER)
            return new Refilled(AbilityOutcome.APPLIED, Optional.of(Source.WATER), "Filled from a water source");
        if (block == null || block.getType() != Material.WATER_CAULDRON || !(block.getBlockData() instanceof Levelled level))
            return Refilled.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No water source or water cauldron within " + REFILL_REACH + " blocks");
        BlockState lowered = block.getState();
        // A copy: the cauldron keeps its level until protection allows the change.
        if (level.getLevel() > 1) { var lower = (Levelled) level.clone(); lower.setLevel(level.getLevel() - 1); lowered.setBlockData(lower); }
        else lowered.setType(Material.CAULDRON);
        var event = new CauldronLevelChangeEvent(block, actor, CauldronLevelChangeEvent.ChangeReason.BOTTLE_FILL, lowered);
        AbilityCausation.within(frame.get(), () -> { Bukkit.getPluginManager().callEvent(event); return null; });
        if (event.isCancelled()) return Refilled.refused(AbilityOutcome.DENIED, "Protection kept the cauldron's water");
        requireActive();
        EffectInvocation.requireActive();
        event.getNewState().update(true, false);
        return new Refilled(AbilityOutcome.APPLIED, Optional.of(Source.CAULDRON), "Filled from a water cauldron");
    }

    /**
     * One bedrock block, for Content's explicitly enabled tools only: this capability is never bound to
     * Extensions. The same gate, budget and lifecycle as every job; {@code current} is the asker's own
     * liveness, asked every tick and immediately before the break.
     */
    @Override public java.util.concurrent.CompletionStage<Outcome> breakBedrock(BreakBedrock request, BooleanSupplier current) {
        try {
            requireActive();
            Objects.requireNonNull(request, "request"); Objects.requireNonNull(current, "current");
            var gate = gate(request.playerId(), request.position(), request.ability());
            if (gate.refusal() != null) return CompletableFuture.completedFuture(gate.refusal());
            World world = gate.world();
            var position = request.position();
            if (position.y() < world.getMinHeight() || position.y() >= world.getMaxHeight()
                || !world.isChunkLoaded(position.x() >> 4, position.z() >> 4)
                || world.getBlockAt(position.x(), position.y(), position.z()).getType() != Material.BEDROCK)
                return refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The block is not loaded bedrock");
            if (jobs.queuedBlocks() + 1 > BlockOperationJobs.MAX_QUEUED_BLOCKS)
                return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full");
            return jobs.admit(new BedrockJob(gate.actor().getUniqueId(), world.getUID(), gate.actor().getInventory().getHeldItemSlot(),
                gate.tool(), new AreaSelection.Cell(position.x(), position.y(), position.z()), gate.frame(), current));
        } catch (RuntimeException failure) { return CompletableFuture.failedFuture(failure); }
    }

    /** What every job kind checks first: a refusal, or the player, world, frame and tool it works with. */
    private record Gate(Player actor, World world, AbilityCausation frame, Material tool, Outcome refusal) {
        static Gate refused(AbilityOutcome outcome, String detail) { return new Gate(null, null, null, null, Outcome.refused(outcome, detail)); }
    }

    private Gate gate(UUID playerId, BlockPosition origin, String ability) {
        Player actor = players.apply(playerId);
        if (actor == null || !actor.isOnline() || actor.isDead()) return Gate.refused(AbilityOutcome.STALE, "The player is unavailable");
        World world = worlds.apply(origin.worldId());
        if (world == null || !actor.getWorld().getUID().equals(world.getUID()))
            return Gate.refused(AbilityOutcome.STALE, "The origin is not in the player's world");
        // A break this ability generated cannot start it again anywhere down the same chain; other
        // players and other chains are unaffected.
        Optional<AbilityCausation> parent = AbilityCausation.current();
        if (parent.filter(frame -> frame.descendsFrom(ability)).isPresent())
            return Gate.refused(AbilityOutcome.DENIED, ability + " cannot start from breaks it generated");
        // Work admitted by a native observation is depth 0, so its breaks are depth 1; with no frame at
        // all the job starts its own chain at depth 1, as confirmed damage does.
        Optional<AbilityCausation> frame = parent.map(current -> current.generate(ability))
            .orElseGet(() -> Optional.of(new AbilityCausation(UUID.randomUUID(), 1, Optional.of(ability),
                Optional.empty(), Optional.empty())));
        if (frame.isEmpty()) return Gate.refused(AbilityOutcome.DENIED,
            "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was broken");
        if (jobs.busy(playerId)) return Gate.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The player already has a bulk block job");
        if (jobs.size() >= MAX_JOBS) return Gate.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server already runs " + MAX_JOBS + " bulk block jobs");
        Material tool = actor.getInventory().getItemInMainHand().getType();
        if (tool.isAir()) return Gate.refused(AbilityOutcome.STALE, "No tool is held");
        return new Gate(actor, world, frame.get(), tool, null);
    }

    private CompletableFuture<Outcome> admit(AreaBreak request) {
        var gate = gate(request.playerId(), request.origin(), request.ability());
        if (gate.refusal() != null) return CompletableFuture.completedFuture(gate.refusal());
        Player actor = gate.actor();
        World world = gate.world();
        var inventory = actor.getInventory();
        Material tool = gate.tool();
        var selectable = selectable(request.mineable());
        if (selectable.isEmpty()) return refused(AbilityOutcome.FAILED,
            "The server has no mineable/" + request.mineable().name().toLowerCase(Locale.ROOT) + " block tag");

        var eye = actor.getEyeLocation();
        var look = eye.getDirection();
        var origin = request.origin();
        var plane = AreaSelection.plane(eye.getX(), eye.getY(), eye.getZ(), look.getX(), look.getY(), look.getZ(),
            origin.x(), origin.y(), origin.z());
        var targets = new ArrayList<Target>();
        for (var cell : AreaSelection.cells(origin.x(), origin.y(), origin.z(), plane, request.radius(), request.layers())) {
            if (cell.y() < world.getMinHeight() || cell.y() >= world.getMaxHeight()) continue;
            // Never load a chunk: an unloaded cell is kept, without a material, and skipped as unloaded.
            if (!world.isChunkLoaded(cell.x() >> 4, cell.z() >> 4)) { targets.add(new Target(cell, null)); continue; }
            Material material = world.getBlockAt(cell.x(), cell.y(), cell.z()).getType();
            if (ProtectedBlockBreak.candidate(material)) targets.add(new Target(cell, material));
        }
        if (targets.isEmpty()) return refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "Nothing around the origin can be broken");
        if (jobs.queuedBlocks() + targets.size() > BlockOperationJobs.MAX_QUEUED_BLOCKS)
            return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full");
        requireActive();
        EffectInvocation.requireActive();
        return jobs.admit(new AreaJob(actor.getUniqueId(), world.getUID(), inventory.getHeldItemSlot(), tool, List.copyOf(targets),
            selectable.get(), gate.frame(), EffectInvocation.capture()));
    }

    private CompletableFuture<Harvested> admit(Harvest request) {
        var gate = gate(request.playerId(), request.origin(), request.ability());
        if (gate.refusal() != null)
            return CompletableFuture.completedFuture(Harvested.refused(gate.refusal().outcome(), gate.refusal().detail()));
        World world = gate.world();
        var origin = request.origin();
        var kinds = new HashMap<Material, CropKind>();
        for (Crop crop : request.crops()) { var kind = CROPS.get(crop); kinds.put(kind.block(), kind); }
        var cells = new ArrayList<AreaSelection.Cell>();
        for (int dy = -request.height(); dy <= request.height(); dy++)
            for (int dx = -request.radius(); dx <= request.radius(); dx++)
                for (int dz = -request.radius(); dz <= request.radius(); dz++)
                    cells.add(new AreaSelection.Cell(origin.x() + dx, origin.y() + dy, origin.z() + dz));
        // Nearest first, so a harvest that reaches the cap takes the crops around the one clicked.
        cells.sort(Comparator.comparingInt((AreaSelection.Cell cell) -> Math.max(Math.abs(cell.x() - origin.x()), Math.abs(cell.z() - origin.z())))
            .thenComparingInt(cell -> Math.abs(cell.y() - origin.y())));
        var targets = new ArrayList<Ripe>();
        for (var cell : cells) {
            if (targets.size() == MAX_SELECTED) break;
            if (cell.y() < world.getMinHeight() || cell.y() >= world.getMaxHeight()) continue;
            // Never load a chunk: a crop in an unloaded chunk is not known, so it is not taken.
            if (!world.isChunkLoaded(cell.x() >> 4, cell.z() >> 4)) continue;
            Block block = world.getBlockAt(cell.x(), cell.y(), cell.z());
            var kind = kinds.get(block.getType());
            if (kind != null && mature.test(block)) targets.add(new Ripe(cell, kind));
        }
        if (targets.isEmpty()) return CompletableFuture.completedFuture(Harvested.refused(AbilityOutcome.NO_ELIGIBLE_TARGET,
            "No mature crop of the chosen kinds around the origin"));
        if (jobs.queuedBlocks() + targets.size() > BlockOperationJobs.MAX_QUEUED_BLOCKS)
            return CompletableFuture.completedFuture(Harvested.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full"));
        requireActive();
        EffectInvocation.requireActive();
        var job = new HarvestJob(gate.actor().getUniqueId(), world.getUID(), gate.actor().getInventory().getHeldItemSlot(), gate.tool(),
            List.copyOf(targets), request.replant(), gate.frame(), EffectInvocation.capture());
        return jobs.admit(job).thenApply(job::report);
    }

    private CompletableFuture<Outcome> admit(Water request) {
        var gate = gate(request.playerId(), request.origin(), request.ability());
        if (gate.refusal() != null) return CompletableFuture.completedFuture(gate.refusal());
        World world = gate.world();
        var origin = request.origin();
        var targets = new ArrayList<AreaSelection.Cell>();
        // The clicked block's layer and the one below it, so a click on a crop reaches the farmland under it.
        for (int dy = 0; dy >= -1; dy--)
            for (int dx = -request.radius(); dx <= request.radius(); dx++)
                for (int dz = -request.radius(); dz <= request.radius(); dz++) {
                    int x = origin.x() + dx, y = origin.y() + dy, z = origin.z() + dz;
                    if (y < world.getMinHeight() || y >= world.getMaxHeight() || !world.isChunkLoaded(x >> 4, z >> 4)) continue;
                    if (world.getBlockAt(x, y, z).getBlockData() instanceof Farmland farmland && farmland.getMoisture() < request.moisture())
                        targets.add(new AreaSelection.Cell(x, y, z));
                }
        if (targets.isEmpty()) return refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No dry farmland around the origin");
        if (jobs.queuedBlocks() + targets.size() > BlockOperationJobs.MAX_QUEUED_BLOCKS)
            return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full");
        requireActive();
        EffectInvocation.requireActive();
        return jobs.admit(new WaterJob(gate.actor().getUniqueId(), world.getUID(), gate.actor().getInventory().getHeldItemSlot(), gate.tool(),
            List.copyOf(targets), request.moisture(), gate.frame(), EffectInvocation.capture()));
    }

    /** A crop's block, the plain seed that plants it and the soil it grows on. */
    private record CropKind(Material block, Material seed, Material soil) {}
    private static final Map<Crop, CropKind> CROPS = Map.of(
        Crop.WHEAT, new CropKind(Material.WHEAT, Material.WHEAT_SEEDS, Material.FARMLAND),
        Crop.CARROTS, new CropKind(Material.CARROTS, Material.CARROT, Material.FARMLAND),
        Crop.POTATOES, new CropKind(Material.POTATOES, Material.POTATO, Material.FARMLAND),
        Crop.BEETROOTS, new CropKind(Material.BEETROOTS, Material.BEETROOT_SEEDS, Material.FARMLAND),
        Crop.NETHER_WART, new CropKind(Material.NETHER_WART, Material.NETHER_WART, Material.SOUL_SAND));

    private static boolean ripe(Block block) {
        return block.getBlockData() instanceof Ageable age && age.getAge() >= age.getMaximumAge();
    }

    /**
     * Explosion terrain (Ticket 10): World's explosions admit the blocks an impact reached as one job on
     * this budget and lifecycle, broken through {@link ProtectedBlockBreak#blast}. It takes the player's
     * one job and one of the server's 32, and is refused like any job when either is taken.
     */
    CompletableFuture<Outcome> breakBlast(Player actor, World world, List<BlastSelection.Cell> cells, AbilityCausation frame,
                                          BooleanSupplier owner) {
        requireActive();
        if (cells.isEmpty()) return refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The explosion reached no block it could break");
        if (jobs.busy(actor.getUniqueId())) return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The player already has a bulk block job");
        if (jobs.size() >= MAX_JOBS) return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server already runs " + MAX_JOBS + " bulk block jobs");
        if (jobs.queuedBlocks() + cells.size() > BlockOperationJobs.MAX_QUEUED_BLOCKS)
            return refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full");
        return jobs.admit(new ExplosionTerrainJob(players, actor.getUniqueId(), world.getUID(), cells, frame, owner));
    }

    /**
     * A tool family is the server's own {@code minecraft:mineable/<family>} block tag, read per request
     * from its registry. Paper always has these; a server without one refuses rather than guessing.
     */
    private static Optional<Predicate<Material>> selectable(Mineable mineable) {
        if (mineable == Mineable.ANY) return Optional.of(material -> true);
        Tag<Material> tag = Bukkit.getTag(Tag.REGISTRY_BLOCKS,
            NamespacedKey.minecraft("mineable/" + mineable.name().toLowerCase(Locale.ROOT)), Material.class);
        return Optional.ofNullable(tag).map(found -> found::isTagged);
    }

    private static CompletableFuture<Outcome> refused(AbilityOutcome outcome, String detail) {
        return CompletableFuture.completedFuture(Outcome.refused(outcome, detail));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void quit(PlayerQuitEvent event) { if (active) jobs.cancel(event.getPlayer().getUniqueId(), "the player left"); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void changedWorld(PlayerChangedWorldEvent event) {
        if (active) jobs.cancel(event.getPlayer().getUniqueId(), "the player changed world");
    }

    /** Package-visible for tests: whether the module-owned tick task exists. */
    boolean ticking() { return jobs.ticking(); }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("Block operations require the active server thread");
    }

    /** Provider loss: every job ends cancelled and nothing retained can change a block. */
    @Override public void close() {
        active = false;
        jobs.close();
    }

    /** A selected cell and the material captured at admission; null when its chunk was not loaded. */
    private record Target(AreaSelection.Cell cell, Material material) {}

    /** A mature crop captured at admission; its kind names the seed and soil a replant needs. */
    private record Ripe(AreaSelection.Cell cell, CropKind kind) {}

    /** A job that works as one player, with one tool in one slot, for one live execution, in one world. */
    private abstract class PlayerJob extends BlockOperationJobs.Job {
        final UUID worldId;
        final int slot;
        final Material tool;
        final AbilityCausation frame;
        final BooleanSupplier live;

        PlayerJob(UUID playerId, UUID worldId, int slot, Material tool, AbilityCausation frame, BooleanSupplier live) {
            super(playerId);
            this.worldId = worldId; this.slot = slot; this.tool = tool; this.frame = frame; this.live = live;
        }

        @Override Optional<Outcome> interrupted(long tick) {
            Player player = players.apply(playerId);
            if (player == null || !player.isOnline()) return Optional.of(cancelled("the player left"));
            if (player.isDead()) return Optional.of(cancelled("the player died"));
            if (!player.getWorld().getUID().equals(worldId)) return Optional.of(cancelled("the player changed world"));
            if (!live.getAsBoolean()) return Optional.of(cancelled("the execution that asked was retired"));
            if (expired(tick)) return Optional.of(stopped(AbilityOutcome.CANCELLED, "the job ran out of time"));
            return Optional.empty();
        }

        /** The player, when the job may touch another block with the same tool; otherwise it has finished the job. */
        final Player current(long tick) {
            var interruption = interrupted(tick);
            if (interruption.isPresent()) { finish(interruption.get()); return null; }
            Player player = players.apply(playerId);
            var inventory = player.getInventory();
            if (inventory.getHeldItemSlot() != slot || inventory.getItemInMainHand().getType() != tool) {
                finish(stopped(AbilityOutcome.STALE, "the tool is no longer held"));
                return null;
            }
            return player;
        }
    }

    private final class AreaJob extends PlayerJob {
        private final List<Target> targets;
        private final Predicate<Material> selectable;
        private int next;

        AreaJob(UUID playerId, UUID worldId, int slot, Material tool, List<Target> targets,
                Predicate<Material> selectable, AbilityCausation frame, BooleanSupplier live) {
            super(playerId, worldId, slot, tool, frame, live);
            this.targets = targets; this.selectable = selectable;
        }

        @Override int remaining() { return targets.size() - next; }

        @Override int visit(long tick) {
            Player player = current(tick);
            if (player == null) return 0;
            var held = player.getInventory().getItemInMainHand();
            var target = targets.get(next++);
            var cell = target.cell();
            var result = target.material() == null ? ProtectedBlockBreak.Result.UNLOADED
                : ProtectedBlockBreak.attempt(player, player.getWorld(), cell.x(), cell.y(), cell.z(), target.material(),
                    held, tools, selectable, frame);
            count(result);
            if (next == targets.size()) finish(finished());
            else if (result == ProtectedBlockBreak.Result.CHANGED && broke(player)) finish(stopped(AbilityOutcome.PARTIAL, "the tool broke"));
            return result == ProtectedBlockBreak.Result.CHANGED ? 1 : 0;
        }

        /** Paper empties the hand when a break uses up the tool's durability. */
        private boolean broke(Player player) {
            var held = player.getInventory().getItemInMainHand();
            return held.getType() != tool || held.getAmount() < 1;
        }
    }

    /** Moistens farmland block by block; each change asks protection as the player's own block change. */
    private final class WaterJob extends PlayerJob {
        private final List<AreaSelection.Cell> targets;
        private final int moisture;
        private int next;

        WaterJob(UUID playerId, UUID worldId, int slot, Material tool, List<AreaSelection.Cell> targets, int moisture,
                 AbilityCausation frame, BooleanSupplier live) {
            super(playerId, worldId, slot, tool, frame, live);
            this.targets = targets; this.moisture = moisture;
        }

        @Override int remaining() { return targets.size() - next; }
        @Override String verb() { return "moistened"; }

        @Override int visit(long tick) {
            Player player = current(tick);
            if (player == null) return 0;
            var result = moisten(player, player.getWorld(), targets.get(next++));
            count(result);
            if (next == targets.size()) finish(finished());
            return result == ProtectedBlockBreak.Result.CHANGED ? 1 : 0;
        }

        private ProtectedBlockBreak.Result moisten(Player player, World world, AreaSelection.Cell cell) {
            if (!world.isChunkLoaded(cell.x() >> 4, cell.z() >> 4)) return ProtectedBlockBreak.Result.UNLOADED;
            Block block = world.getBlockAt(cell.x(), cell.y(), cell.z());
            if (!(block.getBlockData() instanceof Farmland farmland)) return ProtectedBlockBreak.Result.STALE;
            // Rain or another can got there first.
            if (farmland.getMoisture() >= moisture) return ProtectedBlockBreak.Result.INELIGIBLE;
            // A copy: the block keeps its data until protection allows the change.
            var wet = (Farmland) farmland.clone();
            wet.setMoisture(moisture);
            var event = new EntityChangeBlockEvent(player, block, wet);
            AbilityCausation.within(frame, () -> { Bukkit.getPluginManager().callEvent(event); return null; });
            if (event.isCancelled()) return ProtectedBlockBreak.Result.DENIED;
            block.setBlockData(wet, false);
            return ProtectedBlockBreak.Result.CHANGED;
        }
    }

    /** Harvests crop by crop; a replant is a second change in the same visit, so it counts against the tick. */
    private final class HarvestJob extends PlayerJob {
        private final List<Ripe> targets;
        private final boolean replant;
        private int next, replanted, seedless, unsown, refused;

        HarvestJob(UUID playerId, UUID worldId, int slot, Material tool, List<Ripe> targets, boolean replant,
                   AbilityCausation frame, BooleanSupplier live) {
            super(playerId, worldId, slot, tool, frame, live);
            this.targets = targets; this.replant = replant;
        }

        @Override int remaining() { return targets.size() - next; }
        @Override int changesPerVisit() { return replant ? 2 : 1; }

        @Override int visit(long tick) {
            Player player = current(tick);
            if (player == null) return 0;
            var target = targets.get(next++);
            var cell = target.cell();
            World world = player.getWorld();
            ProtectedBlockBreak.Result result;
            if (!world.isChunkLoaded(cell.x() >> 4, cell.z() >> 4)) result = ProtectedBlockBreak.Result.UNLOADED;
            else if (world.getBlockAt(cell.x(), cell.y(), cell.z()).getType() == target.kind().block()
                && !mature.test(world.getBlockAt(cell.x(), cell.y(), cell.z()))) result = ProtectedBlockBreak.Result.INELIGIBLE;
            else result = ProtectedBlockBreak.attempt(player, world, cell.x(), cell.y(), cell.z(), target.kind().block(),
                player.getInventory().getItemInMainHand(), tools, material -> true, frame);
            count(result);
            int changes = result == ProtectedBlockBreak.Result.CHANGED ? 1 : 0;
            if (changes == 1 && replant && replant(player, world, cell, target.kind())) changes++;
            if (next == targets.size()) finish(finished());
            return changes;
        }

        /**
         * One plain seed, on the crop's own soil, where a real placement is allowed. The crop is placed first
         * and then asked about, as a player's own placement is; a refusal puts back what was there and no
         * seed is taken. False leaves the crop harvested and not replanted.
         */
        private boolean replant(Player player, World world, AreaSelection.Cell cell, CropKind kind) {
            Block block = world.getBlockAt(cell.x(), cell.y(), cell.z());
            Block soil = block.getRelative(BlockFace.DOWN);
            if (!block.getType().isAir() || soil.getType() != kind.soil()) { unsown++; return false; }
            var inventory = player.getInventory();
            var seed = new ItemStack(kind.seed());
            int slot = -1;
            for (int index = 0; index < inventory.getSize() && slot < 0; index++)
                if (plain(inventory.getItem(index), kind.seed())) slot = index;
            if (slot < 0) { seedless++; return false; }
            BlockState replaced = block.getState();
            block.setType(kind.block(), false);
            var event = new BlockPlaceEvent(block, replaced, soil, seed, player, true, EquipmentSlot.HAND);
            AbilityCausation.within(frame, () -> { Bukkit.getPluginManager().callEvent(event); return null; });
            ItemStack stack = inventory.getItem(slot);
            if (event.isCancelled() || !event.canBuild() || !plain(stack, kind.seed())) {
                replaced.update(true, false);
                if (event.isCancelled() || !event.canBuild()) refused++; else seedless++;
                return false;
            }
            stack.setAmount(stack.getAmount() - 1);
            inventory.setItem(slot, stack.getAmount() > 0 ? stack : null);
            replanted++;
            return true;
        }

        /**
         * Only a plain seed, like a fresh stack in every component: a stack carrying a name, lore or
         * persistent data may be another plugin's or Content's own item.
         */
        private static boolean plain(ItemStack stack, Material seed) {
            return stack != null && stack.getType() == seed && stack.isSimilar(new ItemStack(seed));
        }

        /** The job's outcome as a harvest: a finished harvest that left crops unplanted is partial. */
        Harvested report(Outcome outcome) {
            var result = outcome.outcome();
            if (result == AbilityOutcome.APPLIED && replant && replanted < changed) result = AbilityOutcome.PARTIAL;
            String detail = outcome.detail() + (replant ? "; replanted " + replanted + " (" + seedless + " without a seed, "
                + unsown + " off their soil, " + refused + " refused placing)" : "");
            return new Harvested(result, changed, replanted, outcome.skipped(), detail.length() <= 256 ? detail : detail.substring(0, 256));
        }
    }

    /** One bedrock block for a tool whose Item enables it: the only job World lets past bedrock. */
    private final class BedrockJob extends PlayerJob {
        private final AreaSelection.Cell cell;
        private boolean visited;

        BedrockJob(UUID playerId, UUID worldId, int slot, Material tool, AreaSelection.Cell cell, AbilityCausation frame,
                   BooleanSupplier current) {
            super(playerId, worldId, slot, tool, frame, current);
            this.cell = cell;
        }

        @Override int remaining() { return visited ? 0 : 1; }

        @Override int visit(long tick) {
            Player player = current(tick);
            if (player == null) return 0;
            visited = true;
            var result = ProtectedBlockBreak.attemptBedrock(player, player.getWorld(), cell.x(), cell.y(), cell.z(), frame);
            count(result);
            finish(finished());
            return result == ProtectedBlockBreak.Result.CHANGED ? 1 : 0;
        }
    }
}
