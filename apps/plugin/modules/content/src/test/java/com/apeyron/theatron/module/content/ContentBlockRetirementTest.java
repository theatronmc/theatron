package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * Sprint 134 Ticket 12 on actual world cells. A published plan that no longer places an instance (its Item removed, or an
 * incompatible revision) retires it: block and records stay, custom behaviour stops, its break is its native block's own and
 * closes the record, and the same definition back resumes it through reconciliation. Only a landed publication decides this.
 * A failed activation keeps the last-good generation, and its compensation never removes or rewrites an instance. A display
 * placeable the retired capability left in the world is never buried or claimed by a custom block.
 */
final class ContentBlockRetirementTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String STONE = ContentBlockProfileContractTest.STONE;
    /** Another revision of the same block, one face fewer: it still places the recorded stone. */
    private static final String FLOOR_ONLY = STONE.replace("\"wall\":true,\"ceiling\":true", "\"wall\":false,\"ceiling\":false");
    /** An incompatible revision: its backing changed, so it no longer places a stone instance. */
    private static final String COBBLE = STONE.replace("minecraft:stone", "minecraft:cobblestone");
    /** Ticket 10: the stone block giving light 12 from light cells. */
    private static final String GLOWING = STONE.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"deny\",\"light\":12");
    private static final Logger LOGGER = Logger.getLogger("content-block-retirement-test");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronRetirement");
        world = server.addSimpleWorld("blocks");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void publishingAPlanWithoutTheItemRetiresItsInstancesWhichThenBreakAsTheirNativeBlockAndCloseTheirRecords() throws Exception {
        try (Harness h = new Harness(plan(STONE))) {
            h.published();
            PlayerMock player = player(h.stack(5));
            Block owned = place(h, player, 2, 2);
            ContentBlockInstance placed = h.blocks.at(position(owned)).orElseThrow();
            String onDisk = Files.readString(h.journal.file(chunk(owned)));

            h.publish(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));

            // A publication never erases the world: the block, its record and the journal are as they were.
            assertEquals(Material.STONE, owned.getType());
            assertEquals(placed, h.blocks.at(position(owned)).orElseThrow());
            assertEquals(onDisk, Files.readString(h.journal.file(chunk(owned))), "no record is rewritten");
            // Retired, with its reason; nothing reads, governs or removes it by force.
            assertEquals(1, h.blocks.health().retired());
            assertEquals(Map.of("blocks 2 64 2", "its Item is no longer in the active plan (" + KEY + ")"), h.blocks.report().retired());
            assertTrue(h.blocks.governed(owned).isEmpty());
            assertTrue(h.blocks.events().at(position(owned)).isEmpty());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.RETIRED, h.blocks.breakCheck(owned).kind());
            Block water = solid(3, 64, 2, Material.WATER);
            assertTrue(call(new BlockFromToEvent(water, owned)).isCancelled(), "no physics policy is left to let a force in");
            assertTrue(call(new BlockFadeEvent(owned, owned.getState())).isCancelled());
            water.setType(Material.AIR);
            // New placement is disabled: the stack is no block Item any more.
            PlayerInteractEvent click = click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, click.useInteractedBlock());
            h.drain();
            assertEquals(Material.AIR, world.getBlockAt(6, 64, 6).getType());
            assertEquals(4, amount(player));

            // Its break is Paper's own native break: Content turns nothing off and drops nothing of its own.
            List<BlockDropItemEvent> drops = drops();
            BlockBreakEvent broken = call(new BlockBreakEvent(owned, player));
            assertFalse(broken.isCancelled());
            assertTrue(broken.isDropItems(), "the native block's own drops");
            owned.setType(Material.AIR);
            h.drain();
            assertTrue(drops.isEmpty(), "no custom drops from an unresolved definition");
            assertTrue(h.blocks.at(position(owned)).isEmpty(), "the break closed its record");
            assertEquals(ContentBlockRuntime.Ownership.NONE, h.blocks.ownership(position(owned)));
            assertFalse(Files.exists(h.journal.file(chunk(owned))), "its chunk has no record left");
            assertEquals(0, h.blocks.health().retired());
        }
    }

    @Test
    void aCompatibleRevisionKeepsGoverningAnIncompatibleOneRetiresAndNoActivationRewritesAnExistingShape() throws Exception {
        try (Harness h = new Harness(plan(STONE))) {
            h.published();
            PlayerMock player = player(h.stack(5));
            Block owned = place(h, player, 2, 2);
            ContentBlockInstance placed = h.blocks.at(position(owned)).orElseThrow();

            // Another revision that still places the recorded native block governs it, whatever its revision.
            ContentPlan floorOnly = plan(FLOOR_ONLY);
            h.publish(floorOnly);
            assertNotEquals(placed.profileRevision(), floorOnly.capability(KEY, ContentBlockProfile.class).orElseThrow().revision());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, h.blocks.breakCheck(owned).kind());
            assertTrue(h.blocks.governed(owned).isPresent());
            assertEquals(0, h.blocks.health().retired());
            assertEquals(placed, h.blocks.at(position(owned)).orElseThrow(), "its record keeps the revision it was placed under");

            // One whose backing changed no longer places it: retired, and never rewritten into the new backing.
            h.publish(plan(COBBLE));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.RETIRED, h.blocks.breakCheck(owned).kind());
            String reason = h.blocks.report().retired().get("blocks 2 64 2");
            assertTrue(reason.startsWith("its Item's active profile (revision "), reason);
            assertTrue(reason.contains("no longer places it (placed under revision " + placed.profileRevision().substring(0, 12)
                + " as minecraft:stone)"), reason);
            assertEquals(Material.STONE, owned.getType());
            assertEquals(placed, h.blocks.at(position(owned)).orElseThrow());
            // New placements follow the active profile; the retired instance keeps its stone.
            Block fresh = place(h, player, 6, 6);
            assertEquals(Material.COBBLESTONE, fresh.getType());
            assertEquals(Material.STONE, owned.getType());
        }
    }

    @Test
    void reactivatingTheSameDefinitionResumesMatchingInstancesThroughReconciliation() throws Exception {
        try (Harness h = new Harness(plan(STONE))) {
            h.published();
            PlayerMock player = player(h.stack(5));
            Block kept = place(h, player, 2, 2);
            Block emptied = place(h, player, 4, 4);
            ContentBlockInstance emptiedRecord = h.blocks.at(position(emptied)).orElseThrow();
            h.publish(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertEquals(2, h.blocks.health().retired());
            // While retired, another plugin empties one cell without any event.
            emptied.setType(Material.AIR);

            h.publish(plan(STONE));
            assertEquals(0, h.blocks.health().retired());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, h.blocks.breakCheck(kept).kind(), "resumed");
            assertTrue(h.blocks.events().at(position(kept)).isPresent());
            assertEquals(ContentBlockReconciliation.Reason.MISSING,
                h.blocks.reconciliation().conflict(emptiedRecord.instanceId()).orElseThrow().reason());
            assertEquals(Material.AIR, emptied.getType(), "never rebuilt");
        }
    }

    @Test
    void onlyALandedPublicationRetiresAnythingAndARetiredInstanceLosesItsLightOnlyThen() throws Exception {
        try (Harness h = new Harness(plan(GLOWING))) {
            h.published();
            Block owned = place(h, player(h.stack(1)), 2, 2);
            List<BlockPosition> lit = h.blocks.at(position(owned)).orElseThrow().light().cells();
            assertFalse(lit.isEmpty());

            // A plan made active without its publication landing (a candidate before its finalization completes, the empty plan a
            // failed rollback leaves) decides nothing: the instance is only guarded, and keeps its light, across a chunk read too.
            h.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            h.drain();
            assertFalse(h.blocks.decided());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, h.blocks.breakCheck(owned).kind());
            reloadChunk(h);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, h.blocks.breakCheck(owned).kind());
            assertEquals(0, h.blocks.health().retired());
            for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType());
            assertEquals(lit, h.blocks.at(position(owned)).orElseThrow().light().cells());

            // Its publication lands: now the instance retires, and its light goes (Ticket 10's rule); the block stays.
            h.blocks.afterPublication();
            h.drain();
            assertTrue(h.blocks.decided());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.RETIRED, h.blocks.breakCheck(owned).kind());
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            assertTrue(h.blocks.at(position(owned)).orElseThrow().light().isEmpty());
            assertEquals(Material.STONE, owned.getType());
        }
    }

    /**
     * Compensation through {@link ContentRuntimeMaterializer}, as the kernel drives it: a candidate is applied (or even finalized)
     * and then compensated with the last-good resources. The last-good generation is back and decides again; the instance, its
     * light and the journal are exactly as they were.
     */
    @Test
    void aFailedActivationKeepsTheLastGoodGenerationAndItsCompensationNeverRemovesOrRewritesAnInstance() throws Exception {
        try (Harness h = new Harness(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH))) {
            var deployments = new ContentDeploymentRuntime(ContentBlockRetirementTest::inert, h.active::activate);
            var materializer = new ContentRuntimeMaterializer(new ImmediateMainThread(), deployments, ContentRuntimeFixture::resolveTag,
                h.blocks::afterPublication, h.blocks::restored);
            RuntimeResourceView lastGood = ContentRuntimeFixture.resource(ContentBlockProfileContractTest.blockItem(GLOWING));
            var first = materializer.prepare(ContentRuntimeFixture.context(), List.of(lastGood));
            first.apply();
            first.publish();
            first.finalizePublication();
            first.afterPublish();
            h.drain();
            Block owned = place(h, player(h.stack(2)), 2, 2);
            ContentBlockInstance placed = h.blocks.at(position(owned)).orElseThrow();
            List<BlockPosition> lit = placed.light().cells();
            assertFalse(lit.isEmpty());
            String onDisk = Files.readString(h.journal.file(chunk(owned)));

            // A candidate that would retire it (its backing changed) is applied; another module then fails before finalization.
            var incompatible = materializer.prepare(ContentRuntimeFixture.context(), List.of(ContentRuntimeFixture.resource(
                ContentBlockProfileContractTest.blockItem(GLOWING.replace("minecraft:stone", "minecraft:cobblestone")))));
            incompatible.apply();
            incompatible.compensate(ContentRuntimeFixture.context(), List.of(lastGood));
            h.drain();
            assertKept(h, owned, placed, lit, onDisk);

            // A candidate that removes the Item is even made visible before it is compensated: meanwhile it retires nothing.
            var removal = materializer.prepare(ContentRuntimeFixture.context(), List.of());
            removal.apply();
            removal.publish();
            removal.finalizePublication();
            h.drain();
            assertFalse(h.blocks.decided());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, h.blocks.breakCheck(owned).kind(), "guarded, not retired");
            reloadChunk(h);
            assertEquals(0, h.blocks.health().retired());
            removal.compensate(ContentRuntimeFixture.context(), List.of(lastGood));
            h.drain();
            assertKept(h, owned, placed, lit, onDisk);
        }
    }

    /**
     * Compensation inside {@link ContentDeploymentRuntime}: a candidate whose own install fails brings back the last-good plan
     * itself, which still decides; when that rollback fails too, Content runs an empty plan no publication decided, and still
     * nothing retires, nothing is removed and no light goes.
     */
    @Test
    void aCandidateThatFailsToInstallRestoresTheLastGoodPlanAndARollbackThatFailsTooRetiresNothing() throws Exception {
        Set<ContentPlan> failing = Collections.newSetFromMap(new IdentityHashMap<>());
        try (Harness h = new Harness(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH))) {
            var deployments = new ContentDeploymentRuntime(plan -> new ContentDeployment() {
                @Override public ContentPlan plan() { return plan; }
                @Override public void apply() { if (failing.contains(plan)) throw new IllegalStateException("install failed"); }
                @Override public void close() {}
            }, h.active::activate);
            ContentPlan lastGood = plan(GLOWING);
            var first = deployments.prepare(lastGood);
            first.apply();
            first.publish();
            h.published();
            Block owned = place(h, player(h.stack(2)), 2, 2);
            ContentBlockInstance placed = h.blocks.at(position(owned)).orElseThrow();
            List<BlockPosition> lit = placed.light().cells();
            String onDisk = Files.readString(h.journal.file(chunk(owned)));

            ContentPlan removal = ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH);
            failing.add(removal);
            var candidate = deployments.prepare(removal);
            assertThrows(IllegalStateException.class, candidate::apply);
            h.drain();
            assertSame(lastGood, h.active.snapshot(), "the last-good plan itself is published again");
            assertKept(h, owned, placed, lit, onDisk);

            failing.add(lastGood);
            var doomed = deployments.prepare(removal);
            assertThrows(IllegalStateException.class, doomed::apply);
            h.drain();
            assertTrue(h.active.snapshot().items().isEmpty(), "the empty plan a failed rollback leaves");
            assertFalse(h.blocks.decided());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, h.blocks.breakCheck(owned).kind(), "guarded, not retired");
            assertEquals(0, h.blocks.health().retired());
            assertEquals(placed, h.blocks.at(position(owned)).orElseThrow());
            assertEquals(Material.STONE, owned.getType());
            for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType());
            assertEquals(onDisk, Files.readString(h.journal.file(chunk(owned))));
        }
    }

    @Test
    void aDisplayPlaceableLeftInTheWorldIsNeverBuriedOrClaimedByACustomBlock() throws Exception {
        try (Harness h = new Harness(plan(STONE))) {
            h.published();
            PlayerMock player = player(h.stack(5));
            Block support = solid(2, 63, 2, Material.STONE);
            Block cell = world.getBlockAt(2, 64, 2);
            LegacyDisplayFixture.stage(new org.bukkit.Location(world, cell.getX() + .5, cell.getY() + .5, cell.getZ() + .5),
                new ItemStack(Material.PAPER), BukkitLegacyPlaceableRemover.CONTENT_KEY, KEY);

            assertEquals(ContentBlockRuntime.Placement.ENTITY, h.blocks.place(player, EquipmentSlot.HAND,
                player.getInventory().getItemInMainHand(), support, BlockFace.UP, null));
            click(player, support, BlockFace.UP);
            h.drain();
            assertEquals(Material.AIR, cell.getType());
            assertEquals(ContentBlockRuntime.Ownership.NONE, h.blocks.ownership(position(cell)));
            assertEquals(5, amount(player));
            assertEquals(1, world.getEntitiesByClass(ItemDisplay.class).size(), "the placeable is left as it is");
            assertEquals(1, world.getEntitiesByClass(Interaction.class).size());

            // A display entity without Content's placement tags is nothing of Content's: it blocks nothing and stays.
            world.spawn(world.getBlockAt(6, 64, 6).getLocation().add(.5, .5, .5), ItemDisplay.class);
            assertEquals(Material.STONE, place(h, player, 6, 6).getType());
            assertEquals(2, world.getEntitiesByClass(ItemDisplay.class).size());
        }
    }

    @Test
    void theStatusViewReportsRetiredInstancesAndThePolicy() {
        var lines = ContentBlockStatusCommand.render(new ContentBlockRuntime.Report(
            new ContentBlockRuntime.Health("ready", 3, 0, 0, 0, 0, 1), 0, 0, List.of(), Map.of(), Map.of(), Map.of(), Map.of(),
            Map.of("blocks 2 64 2", "its Item is no longer in the active plan (" + KEY + ")")));
        List<String> text = lines.stream().map(line -> line.label() + " " + line.value()).toList();
        assertTrue(text.contains("Retired 1"), text.toString());
        assertTrue(text.contains("  blocks 2 64 2 its Item is no longer in the active plan (" + KEY + ")"));
        assertTrue(text.contains("Retirement policy " + ContentBlockStatusCommand.RETIREMENT_POLICY));
    }

    // ---- Harness.

    private void assertKept(Harness h, Block owned, ContentBlockInstance placed, List<BlockPosition> lit, String onDisk)
        throws IOException {
        assertTrue(h.blocks.decided(), "the last-good generation decides again");
        assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, h.blocks.breakCheck(owned).kind());
        assertTrue(h.blocks.governed(owned).isPresent());
        assertEquals(placed, h.blocks.at(position(owned)).orElseThrow());
        assertEquals(Material.STONE, owned.getType());
        for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType());
        assertEquals(onDisk, Files.readString(h.journal.file(chunk(owned))), "nothing is rewritten");
        assertEquals(0, h.blocks.health().retired());
        assertEquals(0, h.blocks.health().conflicted());
    }

    /** The runtime with its three listeners, its journal on a queue of disk work and a queue of later ticks, both driven here. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final List<Listener> listeners;

        Harness(ContentPlan plan) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            listeners = List.of(new BukkitContentBlockListener(blocks), new BukkitContentBlockSupportListener(blocks),
                new BukkitContentBlockLightListener(blocks));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
            blocks.start();
            drain();
        }

        /** The plan it runs is a published one: its publication has landed. */
        void published() {
            blocks.afterPublication();
            drain();
        }

        /** A deployment is published: its plan becomes active, then its publication lands. */
        void publish(ContentPlan plan) {
            active.activate(plan);
            published();
        }

        /** Disk, the server thread and later ticks, until nothing is left to run. */
        void drain() {
            for (int round = 0; round < 64; round++) {
                while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                    io.runAll();
                    main.runAll();
                }
                if (main.scheduled.isEmpty()) return;
                main.runScheduled();
            }
            fail("work kept scheduling itself");
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        @Override public void close() {
            listeners.forEach(HandlerList::unregisterAll);
            journal.retire();
            io.runAll();
        }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private static final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        final List<Runnable> scheduled = new ArrayList<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            scheduled.add(task);
            return () -> scheduled.remove(task);
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
        void runScheduled() {
            List<Runnable> due = List.copyOf(scheduled);
            scheduled.clear();
            due.forEach(Runnable::run);
        }
    }

    /** The materializer's own hop to the server thread: the test already is it. */
    private static final class ImmediateMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
    }

    private static ContentDeployment inert(ContentPlan plan) {
        return new ContentDeployment() {
            @Override public ContentPlan plan() { return plan; }
            @Override public void apply() {}
            @Override public void close() {}
        };
    }

    // ---- Helpers.

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentBlockProfileContractTest.blockItem(config));
    }

    /** Placed as a player places it on a stone support at ({@code x}, 63, {@code z}), committed: the cell at y 64. */
    private Block place(Harness h, Player player, int x, int z) {
        Block support = solid(x, 63, z, Material.STONE);
        click(player, support, BlockFace.UP);
        h.drain();
        Block placed = world.getBlockAt(x, 64, z);
        assertEquals(ContentBlockInstance.Status.COMMITTED, h.blocks.at(position(placed)).orElseThrow().status());
        return placed;
    }

    /** Paper unloads and loads the chunk again: its records leave the cache and are read (and reconciled) again. */
    private void reloadChunk(Harness h) {
        server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 0)));
        server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(0, 0), false));
        h.drain();
    }

    private List<BlockDropItemEvent> drops() {
        List<BlockDropItemEvent> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockDropItemEvent event) { seen.add(event); }
        }, plugin);
        return seen;
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            face, EquipmentSlot.HAND));
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private Block block(BlockPosition at) { return world.getBlockAt(at.x(), at.y(), at.z()); }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static ContentBlockInstance.Chunk chunk(Block block) { return ContentBlockInstance.Chunk.of(position(block)); }
}
