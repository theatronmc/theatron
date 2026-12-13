package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.content.CustomBlockReference;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.type.TrapDoor;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.PlayerInteractEvent;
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

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Ticket 05 on actual world cells: Extensions' reads of placed custom blocks, one occurrence per committed
 * placement, break and bound interaction, the native-use policy, and what Flow's own block events see beside them. Disk and
 * later ticks are queues the test drives, so no future is ever waited on.
 */
final class ContentBlockEventsTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-block-events-test");
    /** A stone bell: a left click knocks, a right click rings, and a sneaking right click is also a secret. */
    static final String BELL = ContentBlockProfileContractTest.STONE.replace("\"interactions\":[]", "\"interactions\":["
        + "{\"id\":\"knock\",\"click\":\"left\",\"sneaking\":\"any\"},{\"id\":\"ring\",\"click\":\"right\",\"sneaking\":\"any\"},"
        + "{\"id\":\"secret\",\"click\":\"right\",\"sneaking\":\"sneaking\"}]");
    private static final String TRAPDOOR = ContentBlockProfileContractTest.TRAPDOOR.replace("\"interactions\":[]",
        "\"interactions\":[{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\"}]");
    private static final String TRAPDOOR_ALLOWED = TRAPDOOR.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\"");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockEvents");
        world = server.addSimpleWorld("blocks");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void placementsAndBreaksAreObservedOnceEachWhenTheyCommitAndFlowSeesTheSameOnes() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(BELL)); FlowObserver flow = new FlowObserver(server, plugin)) {
            List<Occurrence> seen = subscribe(blocks, Kind.PLACE, Kind.BREAK, Kind.INTERACT);
            Block support = solid(2, 63, 2, Material.STONE);
            Block target = world.getBlockAt(2, 64, 2);
            PlayerMock player = player(blocks.stack(5));

            // Protection refuses the placement: neither Content nor Flow observes anything, and nothing is consumed.
            Listener protection = listen(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockPlaceEvent event) { event.setCancelled(true); }
            });
            click(player, support);
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals(Material.AIR, target.getType());
            assertTrue(seen.isEmpty());
            assertTrue(flow.places.isEmpty(), "a denied placement is never observed");

            // A listener takes the Item out of its slot during Content's own placement event: nothing could be consumed, so
            // the guard refuses the placement before any observer sees it, and the stack is where the listener put it.
            Listener thief = listen(new Listener() {
                @EventHandler(priority = EventPriority.NORMAL) public void take(BlockPlaceEvent event) {
                    var inventory = event.getPlayer().getInventory();
                    inventory.setItem(9, inventory.getItemInMainHand().clone());
                    inventory.setItemInMainHand(null);
                }
            });
            click(player, support);
            blocks.settle();
            HandlerList.unregisterAll(thief);
            assertEquals(Material.AIR, target.getType());
            assertTrue(seen.isEmpty());
            assertTrue(flow.places.isEmpty(), "a placement Content releases is never observed");
            assertEquals(5, player.getInventory().getItem(9).getAmount());
            player.getInventory().setItemInMainHand(player.getInventory().getItem(9));
            player.getInventory().setItem(9, null);

            click(player, support);
            blocks.settle();
            assertEquals(Material.STONE, target.getType());
            assertEquals(4, player.getInventory().getItemInMainHand().getAmount());
            BlockPosition cell = ContentBlockRuntime.position(target);
            assertEquals(List.of(new Occurrence(Kind.PLACE, new CustomBlockReference(cell, cell, ITEM, 0), Optional.of(player.getUniqueId()),
                Optional.empty())), seen);
            assertEquals(1, flow.places.size());
            assertEquals("minecraft:stone", flow.places.get(0).blockKey());
            assertEquals(cell, flow.places.get(0).position());

            // A break protection denies: nothing anywhere.
            Listener denyBreaks = listen(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockBreakEvent event) { event.setCancelled(true); }
            });
            assertFalse(player.breakBlock(target));
            HandlerList.unregisterAll(denyBreaks);
            assertEquals(1, seen.size());
            assertTrue(flow.breaks.isEmpty(), "a denied break is never observed");

            // Flow sees Paper's break event with the backing's key; Content's BREAK comes with the committed removal, once.
            assertTrue(player.breakBlock(target));
            assertEquals(1, flow.breaks.size());
            assertEquals("minecraft:stone", flow.breaks.get(0).blockKey());
            assertEquals(1, seen.size(), "nothing until the removal commits");
            blocks.tick();
            assertEquals(new Occurrence(Kind.BREAK, new CustomBlockReference(cell, cell, ITEM, 0), Optional.of(player.getUniqueId()),
                Optional.empty()), seen.get(1));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(2, seen.size(), "exactly once");
            assertEquals(1, flow.places.size());
            assertEquals(1, flow.breaks.size());
        }
    }

    @Test
    void interactionsAreReportedOncePerMatchingBindingOnlyWhenProtectionAllowsThem() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(BELL))) {
            Block target = placed(blocks);
            BlockPosition cell = ContentBlockRuntime.position(target);
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT);
            PlayerMock clicker = player(null);

            // A right click, standing: "ring". The backing's own use stays denied (the default), and the click is reported.
            PlayerInteractEvent right = interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertEquals(Event.Result.DENY, right.useInteractedBlock());
            assertEquals(List.of(new Occurrence(Kind.INTERACT, new CustomBlockReference(cell, cell, ITEM, 0), Optional.of(clicker.getUniqueId()),
                Optional.of(new CustomBlockEventsContract.Interaction(CustomBlockEventsContract.Hand.MAIN, CustomBlockEventsContract.Click.RIGHT,
                    false, "ring")))), seen);
            // Paper repeats a right click for the off hand in the same tick: the same click, not reported again.
            interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.OFF_HAND);
            assertEquals(1, seen.size());

            // Sneaking: "ring" and "secret", each once, in the profile's order.
            server.getScheduler().performOneTick();
            clicker.setSneaking(true);
            interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertEquals(List.of("ring", "ring", "secret"), bindings(seen));
            assertTrue(seen.get(2).interaction().orElseThrow().sneaking());
            clicker.setSneaking(false);

            // A left click: "knock". A left click has no native use to govern.
            PlayerInteractEvent left = interact(clicker, Action.LEFT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertNotEquals(Event.Result.DENY, left.useInteractedBlock());
            assertEquals(CustomBlockEventsContract.Click.LEFT, seen.get(3).interaction().orElseThrow().click());
            assertEquals(List.of("ring", "ring", "secret", "knock"), bindings(seen));

            // Protection denies the click (below HIGHEST, as protection plugins do): no occurrence, for either button.
            Listener protection = listen(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(PlayerInteractEvent event) { event.setCancelled(true); }
            });
            server.getScheduler().performOneTick();
            interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            interact(clicker, Action.LEFT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            HandlerList.unregisterAll(protection);
            assertEquals(4, seen.size(), "a protection-denied click is no interaction");

            // A spectator never interacts.
            clicker.setGameMode(GameMode.SPECTATOR);
            interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            clicker.setGameMode(GameMode.SURVIVAL);
            assertEquals(4, seen.size());

            // A plugin that denies the block's use after Content read the event is seen where Content left the use allowed
            // (a left click); where Content itself denied it (the deny policy) a later denial cannot be told apart.
            Listener late = listen(new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void deny(PlayerInteractEvent event) {
                    event.setUseInteractedBlock(Event.Result.DENY);
                }
            });
            server.getScheduler().performOneTick();
            interact(clicker, Action.LEFT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertEquals(4, seen.size());
            interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            HandlerList.unregisterAll(late);
            assertEquals(List.of("ring", "ring", "secret", "knock", "ring"), bindings(seen));

            // A vanilla block and a block of a profile with no binding report nothing.
            interact(clicker, Action.RIGHT_CLICK_BLOCK, solid(5, 64, 5, Material.STONE), EquipmentSlot.HAND);
            assertEquals(5, seen.size());
        }
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(ContentBlockProfileContractTest.STONE))) {
            Block target = placed(blocks);
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT);
            PlayerMock clicker = player(null);
            assertEquals(Event.Result.DENY, interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND).useInteractedBlock());
            interact(clicker, Action.LEFT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertTrue(seen.isEmpty());
        }
    }

    @Test
    void nativeUseIsTheProfilesOnePolicyDeniedByDefaultAndAnAllowedTrapdoorStaysItsInstanceOpenOrClosed() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(TRAPDOOR_ALLOWED))) {
            Block trapdoor = placed(blocks);
            assertInstanceOf(TrapDoor.class, trapdoor.getBlockData());
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT);
            PlayerMock clicker = player(null);

            PlayerInteractEvent use = interact(clicker, Action.RIGHT_CLICK_BLOCK, trapdoor, EquipmentSlot.HAND);
            assertNotEquals(Event.Result.DENY, use.useInteractedBlock(), "allowed: Paper runs the trapdoor's own use");
            assertEquals(List.of("use"), bindings(seen));
            // MockBukkit runs no native use: the trapdoor opens here as Paper would open it.
            open(trapdoor, true);
            BlockPosition cell = ContentBlockRuntime.position(trapdoor);
            assertTrue(blocks.blocks.events().at(cell).isPresent(), "open, it is the same instance");
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(trapdoor).kind());
            server.getScheduler().performOneTick();
            interact(clicker, Action.RIGHT_CLICK_BLOCK, trapdoor, EquipmentSlot.HAND);
            assertEquals(List.of("use", "use"), bindings(seen));
            open(trapdoor, false);
            assertTrue(blocks.blocks.events().at(cell).isPresent());
        }
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(TRAPDOOR))) {
            Block trapdoor = placed(blocks);
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT);
            PlayerMock clicker = player(null);
            assertEquals(Event.Result.DENY, interact(clicker, Action.RIGHT_CLICK_BLOCK, trapdoor, EquipmentSlot.HAND).useInteractedBlock());
            assertEquals(List.of("use"), bindings(seen), "denied use, still an interaction");
            // Under the deny policy an opened trapdoor is not the block placed: nothing reads it, and it is no longer Content's to
            // break (Ticket 11: a change no event reported is a conflict, which breaks as its native block).
            open(trapdoor, true);
            assertTrue(blocks.blocks.events().at(ContentBlockRuntime.position(trapdoor)).isEmpty());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(trapdoor).kind());
            server.getScheduler().performOneTick();
            assertEquals(Event.Result.DENY, interact(clicker, Action.RIGHT_CLICK_BLOCK, trapdoor, EquipmentSlot.HAND).useInteractedBlock());
            assertEquals(1, seen.size(), "a cell no profile governs is guarded, not interacted with");
        }
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(TRAPDOOR_ALLOWED))) {
            // A pending placement is no instance yet: its cell is guarded and its use denied whatever the policy.
            Block support = solid(2, 63, 2, Material.STONE);
            click(player(blocks.stack(2)), support);
            Block pending = world.getBlockAt(2, 64, 2);
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT);
            assertEquals(Event.Result.DENY, interact(player(null), Action.RIGHT_CLICK_BLOCK, pending, EquipmentSlot.HAND).useInteractedBlock());
            assertTrue(seen.isEmpty());
            blocks.settle();
        }
    }

    @Test
    void anActionAcceptedUnderAReplacedGenerationOrAnItemThePlanNoLongerPlacesDeliversNothing() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(BELL))) {
            Block target = placed(blocks);
            List<Occurrence> seen = subscribe(blocks, Kind.PLACE, Kind.BREAK, Kind.INTERACT);
            PlayerMock player = player(blocks.stack(3));

            // A break accepted under one generation completes under the next: the block is gone once, nothing is delivered.
            assertTrue(player.breakBlock(target));
            blocks.active.activate(ContentBlockEventsTest.plan(BELL));
            blocks.tick();
            assertEquals(Material.AIR, target.getType());
            assertTrue(blocks.blocks.at(ContentBlockRuntime.position(target)).isEmpty());
            assertTrue(seen.isEmpty(), "a replaced generation delivers nothing");

            // The new generation places and delivers again.
            click(player, solid(2, 63, 2, Material.STONE));
            blocks.settle();
            assertEquals(List.of(Kind.PLACE), seen.stream().map(Occurrence::kind).toList());

            // A plan that no longer holds the Item: the instance stays guarded, but nobody reads or hears it.
            blocks.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            PlayerMock clicker = player(null);
            assertEquals(Event.Result.DENY, interact(clicker, Action.RIGHT_CLICK_BLOCK, target, EquipmentSlot.HAND).useInteractedBlock());
            interact(clicker, Action.LEFT_CLICK_BLOCK, target, EquipmentSlot.HAND);
            assertTrue(blocks.blocks.events().at(ContentBlockRuntime.position(target)).isEmpty());
            assertFalse(player.breakBlock(target));
            blocks.tick();
            assertEquals(1, seen.size());
        }
    }

    @Test
    void readsReportOnlyACommittedInstanceItsProfileGovernsAndNeverWhatIsPendingRemovingOrReplaced() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(BELL))) {
            ContentBlockEvents reads = blocks.blocks.events();
            Block support = solid(2, 63, 2, Material.STONE);
            Block target = world.getBlockAt(2, 64, 2);
            BlockPosition cell = ContentBlockRuntime.position(target);
            PlayerMock player = player(blocks.stack(3));

            click(player, support);
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(cell));
            assertTrue(reads.at(cell).isEmpty(), "a pending placement is not a custom block yet");
            blocks.settle();
            CustomBlockReference reference = new CustomBlockReference(cell, cell, ITEM, 0);
            assertEquals(Optional.of(reference), reads.at(cell));
            assertEquals(Optional.of(reference), reads.byRoot(cell));
            assertTrue(reads.at(ContentBlockRuntime.position(support)).isEmpty());

            // A command replaced the block: not the block placed, so not reported (reconciliation is Ticket 11's).
            target.setType(Material.GLASS);
            assertTrue(reads.at(cell).isEmpty());
            target.setType(Material.STONE);
            assertEquals(Optional.of(reference), reads.at(cell));

            // An accepted break, before its removal commits: already not reported.
            assertTrue(player.breakBlock(target));
            assertTrue(reads.at(cell).isEmpty());
            blocks.tick();
            assertTrue(reads.at(cell).isEmpty());

            // Server thread only; closed with its runtime.
            AtomicReference<Throwable> offThread = new AtomicReference<>();
            Thread reader = new Thread(() -> {
                try { reads.at(cell); } catch (Throwable failure) { offThread.set(failure); }
            });
            reader.start();
            reader.join();
            assertInstanceOf(IllegalStateException.class, offThread.get());
            blocks.blocks.close();
            assertThrows(IllegalStateException.class, () -> reads.at(cell));
            assertThrows(IllegalStateException.class, () -> reads.subscribe(Kind.PLACE, ITEM, occurrence -> {}));
        }
    }

    @Test
    void subscriptionsAreBoundedPerItemAndAFailingCallbackStopsNoOther() throws Exception {
        try (Harness blocks = new Harness(ContentBlockEventsTest.plan(BELL))) {
            ContentBlockEvents events = blocks.blocks.events();
            assertThrows(IllegalArgumentException.class, () -> events.subscribe(Kind.PLACE,
                new RuntimeResourceReference("theatron:quest", KEY), occurrence -> {}));
            List<Registration> held = new ArrayList<>();
            for (int index = 0; index < ContentBlockEvents.MAX_SUBSCRIPTIONS; index++)
                held.add(events.subscribe(Kind.PLACE, ITEM, occurrence -> {}));
            assertThrows(IllegalStateException.class, () -> events.subscribe(Kind.PLACE, ITEM, occurrence -> {}));
            held.forEach(Registration::close);
            held.forEach(Registration::close);
            assertEquals(0, events.subscriptions());

            List<Occurrence> seen = new ArrayList<>();
            List<Occurrence> other = new ArrayList<>();
            events.subscribe(Kind.PLACE, ITEM, occurrence -> { throw new IllegalStateException("a failing Extension"); });
            events.subscribe(Kind.PLACE, ITEM, seen::add);
            events.subscribe(Kind.PLACE, new RuntimeResourceReference("theatron:item", "theatron:other"), other::add);
            placed(blocks);
            assertEquals(1, seen.size());
            assertTrue(other.isEmpty(), "another Item's subscribers never hear this one");
        }
    }

    // ---- Harness ---------------------------------------------------------------------------------------------------

    /** The runtime with its journal on a queue of disk work and a queue of later ticks, both driven by the test. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final BukkitContentBlockListener listener;

        Harness(ContentPlan plan) {
            active = new ActiveContentRuntime(items, plan);
            // Its own directory: a later harness in the same test never reads an earlier one's instances.
            journal = new FileContentBlockJournal(root.resolve(java.util.UUID.randomUUID().toString()), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            listener = new BukkitContentBlockListener(blocks);
            server.getPluginManager().registerEvents(listener, plugin);
            // The world outlives an earlier harness of the same test: the cell every placement here uses starts empty.
            world.getBlockAt(2, 64, 2).setType(Material.AIR);
            blocks.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /** A later tick: what was scheduled runs, then whatever it queued settles. */
        void tick() {
            main.runScheduled();
            settle();
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        @Override public void close() {
            HandlerList.unregisterAll(listener);
            journal.retire();
            io.runAll();
        }
    }

    /**
     * Flow's own block-events listener and runtime, so what is counted is what Extensions would see there. Shared with
     * {@code ContentBlockDoorSlabShapesTest} (Ticket 08's doors and slabs).
     */
    static final class FlowObserver implements AutoCloseable {
        final List<BlockEventsExtensionContract.Occurrence> places = new ArrayList<>();
        final List<BlockEventsExtensionContract.Occurrence> breaks = new ArrayList<>();
        private final Listener listener;
        private final AutoCloseable runtime;

        FlowObserver(ServerMock server, Plugin plugin) throws Exception {
            Class<?> runtimeType = Class.forName("com.apeyron.theatron.module.flow.BlockEventsExtensionRuntime");
            var constructor = runtimeType.getDeclaredConstructor(java.util.function.BooleanSupplier.class, Logger.class);
            constructor.setAccessible(true);
            Object created = constructor.newInstance((java.util.function.BooleanSupplier) () -> true, LOGGER);
            var listenerConstructor = Class.forName("com.apeyron.theatron.module.flow.BlockEventsExtensionListener")
                .getDeclaredConstructor(runtimeType);
            listenerConstructor.setAccessible(true);
            listener = (Listener) listenerConstructor.newInstance(created);
            runtime = (AutoCloseable) created;
            ((BlockEventsExtensionContract) created).subscribe(BlockEventsExtensionContract.Kind.PLACE, places::add);
            ((BlockEventsExtensionContract) created).subscribe(BlockEventsExtensionContract.Kind.BREAK, breaks::add);
            server.getPluginManager().registerEvents(listener, plugin);
        }

        @Override public void close() throws Exception {
            HandlerList.unregisterAll(listener);
            runtime.close();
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
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
        void runScheduled() {
            List<Runnable> due = List.copyOf(scheduled);
            scheduled.clear();
            due.forEach(Runnable::run);
        }
    }

    // ---- Helpers ---------------------------------------------------------------------------------------------------

    static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentBlockProfileContractTest.blockItem(config));
    }

    /** Every occurrence of these kinds for the Item, in delivery order. */
    private static List<Occurrence> subscribe(Harness blocks, Kind... kinds) {
        List<Occurrence> seen = new ArrayList<>();
        for (Kind kind : kinds) blocks.blocks.events().subscribe(kind, ITEM, seen::add);
        return seen;
    }

    private static List<String> bindings(List<Occurrence> seen) {
        return seen.stream().map(occurrence -> occurrence.interaction().orElseThrow().bindingId()).toList();
    }

    /** An instance placed on a stone support at (2, 64, 2) by its own player, committed. */
    private Block placed(Harness blocks) {
        Block support = solid(2, 63, 2, Material.STONE);
        click(player(blocks.stack(2)), support);
        blocks.settle();
        Block target = world.getBlockAt(2, 64, 2);
        assertTrue(blocks.blocks.events().at(ContentBlockRuntime.position(target)).isPresent(), "placed");
        return target;
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerInteractEvent click(Player player, Block support) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), support,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private PlayerInteractEvent interact(Player player, Action action, Block clicked, EquipmentSlot hand) {
        return call(new PlayerInteractEvent(player, action, null, clicked, BlockFace.UP, hand));
    }

    private static void open(Block trapdoor, boolean open) {
        TrapDoor data = (TrapDoor) trapdoor.getBlockData().clone();
        data.setOpen(open);
        trapdoor.setBlockData(data, false);
    }

    private Listener listen(Listener listener) {
        server.getPluginManager().registerEvents(listener, plugin);
        return listener;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }
}
