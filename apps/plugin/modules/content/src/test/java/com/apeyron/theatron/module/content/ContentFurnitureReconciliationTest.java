package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ContentRemovalPreflight;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.EntitiesLoadEvent;
import org.bukkit.event.world.EntitiesUnloadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Handler;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Loaded furniture on actual world cells and entities: entity unload and load (suspension, close hooks, re-association by exact
 * UUID in either order Paper delivers chunks and entities), mismatches derived at every load, interrupted records quarantined with
 * evidence, every record/world transition cut by a graceful restart and by a crash, the reconciliation lane's per-tick counts, a
 * refused break another plugin reopened, and the status view. A crash is simulated by copying the journal directory as it is at
 * that moment and starting the next runtime on the copy while the world stays as it was; nothing of the crashed runtime runs again.
 * Paper saves chunk blocks and chunk entities separately; a crash that lost one of them is staged by changing the world.
 */
@org.junit.jupiter.api.Timeout(300)
final class ContentFurnitureReconciliationTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String TABLE = ContentFurnitureProfileContractTest.TABLE;
    private static final String CHAIR = ContentFurnitureProfileContractTest.CHAIR;
    private static final Logger LOGGER = Logger.getLogger("content-furniture-reconciliation-test");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int harnesses;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronFurnitureReconciliation");
        world = server.addSimpleWorld("furniture");
        world.loadChunk(0, 0);
        world.loadChunk(1, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Entities unload and load.

    @Test
    void anEntityUnloadSuspendsItsInstancesAndRunsTheirCloseHooksOnceAndALoadReassociatesTheSameEntities() throws Exception {
        try (Harness h = new Harness(plan(TABLE), root)) {
            PlayerMock player = player(h.stack(4), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(player, solid(20, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            ContentFurnitureInstance here = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance there = h.furniture.at(at(20, 64, 2)).orElseThrow();
            List<String> closed = new ArrayList<>();
            h.furniture.onClose((instance, closure) -> closed.add(instance.anchor().x() + " " + closure));
            int entities = furnitureEntities();
            assertTrue(h.furniture.usable(here.instanceId()));

            unloadEntities(0, 0);
            assertEquals(List.of("2 UNLOADED"), closed);
            assertFalse(h.furniture.usable(here.instanceId()));
            assertTrue(h.furniture.usable(there.instanceId()), "another chunk's furniture is untouched");
            assertEquals(1, h.furniture.health().suspended());
            assertTrue(ContentFurnitureStatusCommand.render(h.furniture.report()).contains(
                new ContentFurnitureStatusCommand.Line("Suspended", "1")));
            // Suspended: nothing removes it and its barriers stay guarded.
            assertTrue(attack(player, world.getEntity(here.entities().get(1))).isCancelled(), "an owned entity never takes damage");
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(player, block(at(3, 64, 2)), false));
            assertTrue(call(new BlockBreakEvent(block(at(3, 64, 2)), creative())).isCancelled());
            unloadEntities(0, 0);
            h.tick();
            assertEquals(List.of("2 UNLOADED"), closed, "a second unload runs nothing twice");
            assertEquals(here, h.furniture.at(here.anchor()).orElseThrow());

            loadEntities(0, 0);
            assertFalse(h.furniture.usable(here.instanceId()), "compared from the next tick, never inside the event");
            h.tick();
            assertTrue(h.furniture.usable(here.instanceId()));
            assertEquals(entities, furnitureEntities(), "nothing spawned, nothing duplicated");
            assertEquals(here, h.furniture.at(here.anchor()).orElseThrow(), "the same record and entity UUIDs");

            attack(player, world.getEntity(here.entities().get(1)));
            h.tick();
            assertTrue(h.furniture.at(here.anchor()).isEmpty());
            h.stop();
            assertEquals(List.of("2 UNLOADED", "2 REMOVED", "20 STOPPED"), closed);
        }
    }

    @Test
    void recordsReadBeforeTheirEntitiesWaitForThemAndEntitiesLoadedFirstWaitForTheRecords() throws Exception {
        Path directory = root.resolve("ordering");
        ContentFurnitureInstance table;
        try (Harness first = new Harness(plan(TABLE), directory)) {
            click(player(first.stack(2), 180), solid(2, 63, 2, Material.STONE), BlockFace.UP);
            first.settle();
            table = first.furniture.at(at(2, 64, 2)).orElseThrow();
        }
        int entities = furnitureEntities();
        // Paper's usual order: the chunk, and so its records, first; its entities later.
        AtomicBoolean loaded = new AtomicBoolean(false);
        try (Harness h = new Harness(plan(TABLE), directory, false)) {
            h.furniture.useEntityProbe(chunk -> loaded.get());
            h.furniture.start();
            h.settle();
            assertEquals(table, h.furniture.at(table.anchor()).orElseThrow(), "its records are in");
            assertFalse(h.furniture.usable(table.instanceId()));
            assertEquals(0, h.furniture.reconciliation().reconciling(), "nothing is compared before its entities load");
            assertEquals(1, h.furniture.health().suspended());
            PlayerMock player = player(null, 0);
            assertTrue(attack(player, world.getEntity(table.entities().get(1))).isCancelled());
            assertEquals(ContentFurnitureRuntime.Placement.UNAVAILABLE, h.furniture.place(player(h.stack(1), 0), EquipmentSlot.HAND,
                h.stack(1), solid(8, 63, 8, Material.STONE), BlockFace.UP), "its entities cannot be seen yet");
            h.tick();
            assertTrue(h.furniture.at(table.anchor()).isPresent());
            loaded.set(true);
            loadEntities(0, 0);
            h.tick();
            assertTrue(h.furniture.usable(table.instanceId()));
            assertEquals(0, h.furniture.health().conflicted());
        }
        // The other order: the entities are in before the chunk's records are read.
        try (Harness h = new Harness(plan(TABLE), directory, false)) {
            h.furniture.start();
            h.io.runAll();
            h.main.runAll();
            assertTrue(h.furniture.at(table.anchor()).isEmpty(), "the records are still being read");
            loadEntities(0, 0);
            h.settle();
            assertTrue(h.furniture.usable(table.instanceId()), "compared as soon as its records are read");
            assertEquals(entities, furnitureEntities());
        }
    }

    // ---- Mismatches, derived at every load.

    @Test
    void everyMismatchIsDerivedAtLoadNeverStoredAndNeverRespawnedOrUsedToDeleteAnEntity() throws Exception {
        Path directory = root.resolve("mismatch");
        List<ContentFurnitureInstance> tables = new ArrayList<>();
        try (Harness first = new Harness(plan(TABLE), directory)) {
            PlayerMock player = player(first.stack(8), 180);
            for (int x : new int[] {2, 5, 8, 11, 14}) click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP);
            first.settle();
            for (int x : new int[] {2, 5, 8, 11, 14}) tables.add(first.furniture.at(at(x, 64, 2)).orElseThrow());
        }
        // Changed while nothing of Content's ran: an entity killed, retagged or moved by a command, a barrier replaced, a copy.
        world.getEntity(tables.get(0).entities().get(0)).remove();
        tag(world.getEntity(tables.get(1).entities().get(1)), UUID.randomUUID());
        world.getEntity(tables.get(2).entities().get(0)).teleport(new Location(world, 20.5, 64.5, 2.5));
        block(at(12, 64, 2)).setType(Material.STONE);
        Interaction extra = world.spawn(new Location(world, 14.5, 64, 2.5), Interaction.class, entity -> tag(entity, tables.get(4).instanceId()));
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), directory)) {
            List<ContentFurnitureReconciliation.Reason> expected = List.of(ContentFurnitureReconciliation.Reason.MISSING_ENTITY,
                ContentFurnitureReconciliation.Reason.FOREIGN_ENTITY, ContentFurnitureReconciliation.Reason.RECORD_DISAGREES,
                ContentFurnitureReconciliation.Reason.BLOCKING_CHANGED, ContentFurnitureReconciliation.Reason.EXTRA_ENTITY);
            for (int index = 0; index < tables.size(); index++) {
                ContentFurnitureInstance table = tables.get(index);
                assertEquals(expected.get(index), h.furniture.reconciliation().conflict(table.instanceId()).orElseThrow().reason());
                assertFalse(h.furniture.usable(table.instanceId()));
                assertEquals("committed", record(journal(directory, table.anchor()), table.instanceId()).get("status").getAsString(),
                    "a conflict is never a journal status");
            }
            assertEquals(5, h.furniture.health().conflicted());
            assertEquals(entities, furnitureEntities(), "nothing respawned, nothing deleted");
            assertTrue(ContentFurnitureStatusCommand.render(h.furniture.report()).contains(
                new ContentFurnitureStatusCommand.Line("Conflicted", "5")));
            // The changed cell is not kept empty; every barrier still standing stays guarded.
            assertFalse(call(new BlockBreakEvent(block(at(12, 64, 2)), creative())).isCancelled());
            assertTrue(call(new BlockBreakEvent(block(at(11, 64, 2)), creative())).isCancelled());
        }
        // A rollback puts the world back: the next load finds those two matching again, and they resume.
        block(at(12, 64, 2)).setType(Material.BARRIER);
        world.getEntity(tables.get(2).entities().get(0)).teleport(new Location(world, 8.5, 64.5, 2.5));
        try (Harness h = new Harness(plan(TABLE), directory)) {
            assertTrue(h.furniture.usable(tables.get(2).instanceId()));
            assertTrue(h.furniture.usable(tables.get(3).instanceId()));
            assertEquals(3, h.furniture.health().conflicted());
            // A player's removal of what is left closes a conflicted instance with no drop; the entity it does not own stays.
            PlayerMock player = player(null, 0);
            attack(player, world.getEntity(tables.get(4).entities().get(1)));
            h.tick();
            assertTrue(h.furniture.at(tables.get(4).anchor()).isEmpty());
            assertTrue(extra.isValid(), "never an entity the record does not list");
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.CLOSED), h.resolutions);
        }
    }

    @Test
    void interruptedRecordsFoundAtLoadAreQuarantinedWithEvidenceAndNothingAPlayerDoesChangesThem() throws Exception {
        Path directory = root.resolve("interrupted");
        UUID pendingId = UUID.randomUUID();
        UUID spawnedId = UUID.randomUUID();
        UUID removingId = UUID.randomUUID();
        // Pending, never reached the world; pending whose group stood (a commit not durable); removing whose world never changed.
        List<Entity> spawned = group(spawnedId, 6, true);
        List<Entity> removing = group(removingId, 10, true);
        write(directory, List.of(
            table(pendingId, 2, List.of(), ContentFurnitureInstance.Status.PENDING),
            table(spawnedId, 6, List.of(), ContentFurnitureInstance.Status.PENDING),
            table(removingId, 10, removing.stream().map(Entity::getUniqueId).toList(), ContentFurnitureInstance.Status.REMOVING)));
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), directory)) {
            assertEquals(3, h.furniture.health().interrupted());
            List<String> lines = ContentFurnitureStatusCommand.render(h.furniture.report()).stream().map(Object::toString).toList();
            assertTrue(lines.stream().anyMatch(line -> line.contains("pending, found 2 entit(ies) and 2 of 2 barrier(s)")), lines.toString());
            Map<String, JsonObject> evidence = evidence(directory);
            assertEquals(3, evidence.size());
            JsonObject crashedCommit = evidence.get(spawnedId + ".pending");
            assertEquals("pending", crashedCommit.get("interrupted").getAsString());
            JsonObject observed = crashedCommit.getAsJsonObject("observed");
            for (Entity entity : spawned) assertTrue(observed.has("tagged " + entity.getUniqueId()), observed.toString());
            assertEquals("minecraft:air", evidence.get(pendingId + ".pending").getAsJsonObject("observed").get("cell 2 64 2").getAsString());

            // Inert: never replayed, never adopted, never removed, and nothing a player does changes it.
            PlayerMock player = player(h.stack(2), 180);
            assertTrue(attack(player, removing.get(1)).isCancelled(), "a listed entity never takes damage");
            // Nor is it used: a click on its listed hitbox is refused, and reads report nothing.
            assertTrue(call(new org.bukkit.event.player.PlayerInteractEntityEvent(player, removing.get(1), EquipmentSlot.HAND))
                .isCancelled(), "a quarantined instance refuses interaction");
            assertTrue(h.furniture.events().byInstance(removingId).isEmpty());
            assertTrue(h.furniture.events().at(at(10, 64, 2)).isEmpty());
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(player, block(at(7, 64, 2)), false));
            assertTrue(call(new BlockBreakEvent(block(at(11, 64, 2)), creative())).isCancelled());
            assertTrue(call(new BlockPlaceEvent(block(at(2, 64, 2)), block(at(2, 64, 2)).getState(), block(at(2, 63, 2)),
                new ItemStack(Material.DIRT), player, true, EquipmentSlot.HAND)).isCancelled(), "a pending cell stays reserved");
            assertEquals(ContentFurnitureRuntime.Placement.OCCUPIED, h.furniture.place(player, EquipmentSlot.HAND, h.stack(1),
                solid(2, 63, 2, Material.STONE), BlockFace.UP));
            for (int tick = 0; tick < 5; tick++) h.tick();
            assertEquals(entities, furnitureEntities());
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
            assertTrue(Stream.concat(spawned.stream(), removing.stream()).allMatch(Entity::isValid));
            assertEquals(3, h.furniture.health().interrupted());
        }
        // A later start keeps the first observation: evidence is never replaced.
        spawned.get(0).remove();
        try (Harness h = new Harness(plan(TABLE), directory)) {
            assertTrue(evidence(directory).get(spawnedId + ".pending").getAsJsonObject("observed").has("tagged " + spawned.get(0).getUniqueId()));
            assertTrue(h.furniture.report().interrupted().values().stream().anyMatch(line -> line.contains("1 entit(ies)")));
        }
    }

    // ---- Crash windows: placement.

    @Test
    void placementGracefulRestartReleasesAReservationThatNeverStoodAndDrainsACommitNotYetDurable() throws Exception {
        Path released = root.resolve("released");
        PlayerMock player = player(null, 180);
        try (Harness h = new Harness(plan(TABLE), released)) {
            player.getInventory().setItemInMainHand(h.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.io.runAll();
        }
        try (Harness h = new Harness(plan(TABLE), released)) {
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertEquals(5, amount(player), "nothing consumed");
            assertTrue(displays().isEmpty());
        }
        Path drained = root.resolve("drained");
        ContentFurnitureInstance committed;
        try (Harness h = new Harness(plan(TABLE), drained)) {
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP);
            h.io.runAll();
            h.main.runAll();
            committed = h.furniture.at(at(6, 64, 6)).orElseThrow();
            assertEquals(ContentFurnitureInstance.Status.COMMITTED, committed.status());
            assertEquals("pending", record(journal(drained, committed.anchor()), committed.instanceId()).get("status").getAsString());
        }
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), drained)) {
            assertEquals(committed, h.furniture.at(committed.anchor()).orElseThrow());
            assertTrue(h.furniture.usable(committed.instanceId()));
            assertEquals(4, amount(player), "consumed once");
            assertEquals(entities, furnitureEntities());
        }
    }

    @Test
    void placementInterruptedBeforeOrAfterTheWorldChangedIsQuarantinedAndNeverReplayed() throws Exception {
        Path directory = root.resolve("placement-crash");
        PlayerMock first = player(null, 180);
        PlayerMock second = player(null, 180);
        Path crashed;
        try (Harness h = new Harness(plan(TABLE), directory)) {
            first.getInventory().setItemInMainHand(h.stack(5));
            second.getInventory().setItemInMainHand(h.stack(5));
            click(first, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(second, solid(6, 63, 2, Material.STONE), BlockFace.UP);
            // Both reservations reach disk in one snapshot of the chunk; only the second commits, and its commit never lands.
            h.io.runAll();
            h.main.tasks.removeLast().run();
            assertEquals(Material.BARRIER, block(at(6, 64, 2)).getType());
            crashed = h.crash();
        }
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), crashed)) {
            ContentFurnitureInstance never = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance stood = h.furniture.at(at(6, 64, 2)).orElseThrow();
            assertEquals(ContentFurnitureInstance.Status.PENDING, never.status());
            assertEquals(ContentFurnitureInstance.Status.PENDING, stood.status());
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType(), "never placed from the journal");
            assertEquals(5, amount(first), "never consumed");
            assertEquals(Material.BARRIER, block(at(6, 64, 2)).getType(), "never removed");
            assertEquals(4, amount(second), "consumed once, never refunded");
            assertEquals(entities, furnitureEntities(), "its group neither adopted, removed nor spawned again");
            assertEquals(2, h.furniture.health().interrupted());
            Map<String, JsonObject> evidence = evidence(crashed);
            assertEquals(2, evidence.get(stood.instanceId() + ".pending").getAsJsonObject("observed").keySet().stream()
                .filter(key -> key.startsWith("tagged ")).count(), "its entities are found by their tag");
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(second, block(at(6, 64, 2)), false));
            assertTrue(call(new BlockBreakEvent(block(at(7, 64, 2)), creative())).isCancelled());
            h.tick();
            assertEquals(entities, furnitureEntities());
        }
    }

    // ---- Crash windows: removal.

    @Test
    void removalGracefulRestartCompletesItOnceWhetherOrNotItsWritesLanded() throws Exception {
        Path directory = root.resolve("removal-graceful");
        ContentFurnitureInstance table;
        try (Harness h = new Harness(plan(TABLE), directory)) {
            PlayerMock player = player(h.stack(2), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            table = h.furniture.at(at(2, 64, 2)).orElseThrow();
            attack(player, world.getEntity(table.entities().get(1)));
            // The removal runs; neither of its writes has reached disk when the server stops.
            server.getScheduler().performOneTick();
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
        }
        try (Harness h = new Harness(plan(TABLE), directory)) {
            assertTrue(h.furniture.at(table.anchor()).isEmpty());
            assertNull(journal(directory, table.anchor()));
            assertEquals(1, world.getEntitiesByClass(Item.class).size(), "one drop set");
            assertEquals(0, h.furniture.health().conflicted());
        }
    }

    @Test
    void removalInterruptedIsConflictedOrQuarantinedAndNeverDropsAgain() throws Exception {
        // The world changed and nothing of it is durable: the committed record over its missing group is conflicted.
        Path directory = root.resolve("removal-crash");
        ContentFurnitureInstance table;
        Path crashed;
        try (Harness h = new Harness(plan(TABLE), directory)) {
            PlayerMock player = player(h.stack(2), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            table = h.furniture.at(at(2, 64, 2)).orElseThrow();
            attack(player, world.getEntity(table.entities().get(1)));
            server.getScheduler().performOneTick();
            crashed = h.crash();
        }
        try (Harness h = new Harness(plan(TABLE), crashed)) {
            assertEquals(ContentFurnitureReconciliation.Reason.MISSING_ENTITY,
                h.furniture.reconciliation().conflict(table.instanceId()).orElseThrow().reason());
            assertEquals(1, world.getEntitiesByClass(Item.class).size(), "never dropped again");
            assertFalse(call(new BlockPlaceEvent(block(at(2, 64, 2)), block(at(2, 64, 2)).getState(), block(at(2, 63, 2)),
                new ItemStack(Material.DIRT), player(null, 0), true, EquipmentSlot.HAND)).isCancelled(), "its empty cells are not kept");
            h.tick();
            assertEquals(1, world.getEntitiesByClass(Item.class).size());
        }
        // The removing record reached disk and the rest did not: quarantined, never replayed, no second drop.
        Path second = root.resolve("removal-crash-2");
        Path crashedAgain;
        ContentFurnitureInstance other;
        try (Harness h = new Harness(plan(TABLE), second)) {
            PlayerMock player = player(h.stack(2), 180);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP);
            h.settle();
            other = h.furniture.at(at(6, 64, 6)).orElseThrow();
            AtomicBoolean landed = new AtomicBoolean();
            h.furniture.useRemover(entity -> {
                if (landed.compareAndSet(false, true)) h.io.runAll();
                entity.remove();
            });
            attack(player, world.getEntity(other.entities().get(1)));
            server.getScheduler().performOneTick();
            assertEquals("removing", record(journal(second, other.anchor()), other.instanceId()).get("status").getAsString());
            crashedAgain = h.crash();
        }
        try (Harness h = new Harness(plan(TABLE), crashedAgain)) {
            assertEquals(ContentFurnitureInstance.Status.REMOVING, h.furniture.at(other.anchor()).orElseThrow().status());
            assertEquals(1, h.furniture.health().interrupted());
            assertTrue(evidence(crashedAgain).containsKey(other.instanceId() + ".removing"));
            assertEquals(2, world.getEntitiesByClass(Item.class).size(), "one drop set each, none again");
            assertTrue(call(new BlockPlaceEvent(block(at(6, 64, 6)), block(at(6, 64, 6)).getState(), block(at(6, 63, 6)),
                new ItemStack(Material.DIRT), player(null, 0), true, EquipmentSlot.HAND)).isCancelled(), "its cells stay guarded");
        }
    }

    // ---- Crash windows: blocking cells and entities, saved apart by Paper.

    @Test
    void aGracefulRestartResumesEveryInstanceWithItsSameEntitiesAndBarriers() throws Exception {
        Path directory = root.resolve("graceful");
        ContentFurnitureInstance table;
        try (Harness h = new Harness(plan(TABLE), directory)) {
            click(player(h.stack(2), 180), solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            table = h.furniture.at(at(2, 64, 2)).orElseThrow();
        }
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), directory)) {
            assertTrue(h.furniture.usable(table.instanceId()));
            assertEquals(entities, furnitureEntities());
            assertTrue(call(new BlockBreakEvent(block(at(3, 64, 2)), creative())).isCancelled());
        }
    }

    @Test
    void blockingCellsOrEntitiesLostToACrashAreConflictedNeverRespawnedAndClosedByAPlayersRemoval() throws Exception {
        Path directory = root.resolve("cells-crash");
        ContentFurnitureInstance lostEntities;
        ContentFurnitureInstance lostBlocks;
        Path crashed;
        try (Harness h = new Harness(plan(TABLE), directory)) {
            PlayerMock player = player(h.stack(4), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(player, solid(6, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            lostEntities = h.furniture.at(at(2, 64, 2)).orElseThrow();
            lostBlocks = h.furniture.at(at(6, 64, 2)).orElseThrow();
            crashed = h.crash();
        }
        // The chunk's blocks were saved without its entities for one table, its entities without its blocks for the other.
        for (UUID id : lostEntities.entities()) world.getEntity(id).remove();
        for (BlockPosition cell : lostBlocks.blocking()) block(cell).setType(Material.AIR);
        int entities = furnitureEntities();
        try (Harness h = new Harness(plan(TABLE), crashed)) {
            assertEquals(ContentFurnitureReconciliation.Reason.MISSING_ENTITY,
                h.furniture.reconciliation().conflict(lostEntities.instanceId()).orElseThrow().reason());
            assertEquals(ContentFurnitureReconciliation.Reason.BLOCKING_CHANGED,
                h.furniture.reconciliation().conflict(lostBlocks.instanceId()).orElseThrow().reason());
            assertEquals(entities, furnitureEntities(), "nothing respawned");
            assertEquals(Material.AIR, block(at(6, 64, 2)).getType(), "nothing rebuilt");
            // What is left is closed by a player: the barriers of one by a left click, the entities of the other by an attack.
            PlayerMock player = player(null, 0);
            leftClick(player, block(at(3, 64, 2)));
            attack(player, world.getEntity(lostBlocks.entities().get(1)));
            h.tick();
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
            assertTrue(lostBlocks.entities().stream().noneMatch(id -> world.getEntity(id) != null && world.getEntity(id).isValid()));
            assertTrue(h.furniture.cachedRecords().isEmpty());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.CLOSED, ContentFurnitureRuntime.Resolution.CLOSED), h.resolutions);
        }
    }

    // ---- The budget, a reopened change and the status view.

    @Test
    void reconciliationDrawsThirtyTwoInstancesATickFromItsOwnLaneAndHonoursTheTimeTarget() throws Exception {
        Path directory = root.resolve("hundred");
        List<ContentFurnitureInstance> records = new ArrayList<>();
        for (int index = 0; index < 100; index++) records.add(chair(index % 10, 64 + index / 10, 12));
        write(directory, records);
        // A clock that never moves: only the 32-unit ceiling ends a tick.
        try (Harness h = new Harness(plan(CHAIR), directory, false)) {
            h.blocks.budget().useClock(() -> 0L);
            h.furniture.start();
            h.settle();
            while (h.furniture.reconciliation().reconciling() > 0) h.tick();
            List<ContentFurnitureReconciliation.TickReport> reports = h.furniture.reconciliation().reports();
            assertEquals(List.of(32, 32, 32, 4), reports.stream().map(ContentFurnitureReconciliation.TickReport::instances).toList(),
                "the first instances in the tick the records are read, the rest on later ticks");
            assertEquals(100, records.stream().filter(record -> h.furniture.usable(record.instanceId())).count());
            var last = ContentFurnitureStatusCommand.render(h.furniture.report()).stream()
                .filter(line -> line.label().equals("Last reconciliation tick")).findFirst().orElseThrow();
            assertTrue(last.value().startsWith("4 instance(s)"), last.value());
        }
        // The real clock, for the record only: MockBukkit's cost on a developer machine is indicative, never asserted.
        Path measured = root.resolve("measured");
        write(measured, records);
        try (Harness h = new Harness(plan(CHAIR), measured, false)) {
            h.blocks.budget().useClock(System::nanoTime);
            h.furniture.start();
            h.settle();
            while (h.furniture.reconciliation().reconciling() > 0) h.tick();
            List<ContentFurnitureReconciliation.TickReport> reports = h.furniture.reconciliation().reports();
            System.out.println("Furniture reconciliation per tick (instances, elapsed ns): " + reports);
            assertEquals(100, reports.stream().mapToInt(ContentFurnitureReconciliation.TickReport::instances).sum());
            assertTrue(reports.stream().allMatch(report -> report.instances() <= 32));
        }
        Path scripted = root.resolve("scripted");
        write(scripted, records.subList(0, 10));
        try (Harness h = new Harness(plan(CHAIR), scripted, false)) {
            // Each read of the clock moves it 1 ms: a visit takes 1 ms, so two fit the 2 ms target a tick.
            AtomicLong now = new AtomicLong();
            h.blocks.budget().useClock(() -> now.addAndGet(1_000_000));
            h.furniture.start();
            h.settle();
            while (h.furniture.reconciliation().reconciling() > 0) h.tick();
            assertEquals(List.of(2, 2, 2, 2, 2), h.furniture.reconciliation().reports().stream()
                .map(ContentFurnitureReconciliation.TickReport::instances).toList());
        }
    }

    @Test
    void aRefusedBreakAnotherPluginReopenedConflictsItsInstanceWithAFurnitureDiagnosticAndLeavesTheCellFree() throws Exception {
        List<String> warnings = new ArrayList<>();
        Handler capture = new Handler() {
            @Override public void publish(LogRecord record) { warnings.add(record.getMessage()); }
            @Override public void flush() {}
            @Override public void close() {}
        };
        LOGGER.addHandler(capture);
        try (Harness h = new Harness(plan(TABLE), root)) {
            PlayerMock player = player(h.stack(4), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(player, solid(6, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            ContentFurnitureInstance broken = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance kept = h.furniture.at(at(6, 64, 2)).orElseThrow();
            List<String> closed = new ArrayList<>();
            h.furniture.onClose((instance, closure) -> closed.add(instance.anchor().x() + " " + closure));
            // A plugin after Content lets a creative break of a barrier through.
            Listener reopener = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST)
                public void reopen(BlockBreakEvent event) {
                    if (!(event instanceof ContentRemovalPreflight)) event.setCancelled(false);
                }
            };
            server.getPluginManager().registerEvents(reopener, plugin);
            try {
                assertFalse(call(new BlockBreakEvent(block(at(3, 64, 2)), creative())).isCancelled());
                block(at(3, 64, 2)).setType(Material.AIR);
                // The same for the other table, but Paper then refused the break: its cell never changed.
                assertFalse(call(new BlockBreakEvent(block(at(7, 64, 2)), creative())).isCancelled());
            } finally {
                HandlerList.unregisterAll(reopener);
            }
            assertTrue(warnings.stream().anyMatch(message -> message.contains("blocking cell(s)") && message.contains("furniture")),
                warnings.toString());
            assertTrue(warnings.stream().noneMatch(message -> message.contains("custom block cell")), warnings.toString());
            h.tick();
            assertEquals(ContentFurnitureReconciliation.Reason.BLOCKING_CHANGED,
                h.furniture.reconciliation().conflict(broken.instanceId()).orElseThrow().reason());
            assertTrue(h.furniture.usable(kept.instanceId()), "a cell that never changed keeps its instance");
            assertEquals(List.of("2 CONFLICTED"), closed);
            assertFalse(call(new BlockPlaceEvent(block(at(3, 64, 2)), block(at(3, 64, 2)).getState(), block(at(3, 63, 2)),
                new ItemStack(Material.DIRT), player, true, EquipmentSlot.HAND)).isCancelled(), "the emptied cell is not guarded");
            attack(player, world.getEntity(broken.entities().get(1)));
            h.tick();
            assertTrue(h.furniture.at(broken.anchor()).isEmpty());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "no drop for a conflicted instance");
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.CLOSED), h.resolutions);
        } finally {
            LOGGER.removeHandler(capture);
        }
    }

    // ---- Fixtures.

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    /** Both runtimes, their journals on a queue of disk work and later ticks on the server's scheduler, under their own plugin. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureHarness" + ++harnesses);
        final QueuedMain main = new QueuedMain(owner);
        final ContentItemFactory items = StatefulContentFixture.items();
        final Path directory;
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final ContentFurnitureRuntime furniture;
        final List<Listener> listeners = new ArrayList<>();
        final List<ContentFurnitureRuntime.Resolution> resolutions = new ArrayList<>();
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) { this(plan, directory, true); }

        Harness(ContentPlan plan, Path directory, boolean startFurniture) {
            this.directory = directory;
            active = new ActiveContentRuntime(items, plan);
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // Only the change ceiling ends a tick. settle() runs no tick, so work the 2 ms time target put off would never run and
            // a fixture would depend on how fast this machine and the target's MockBukkit are; a test of the target sets its own.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER);
            blocks.share(furniture);
            furniture.onResolved((instance, resolution) -> resolutions.add(resolution));
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, owner));
            blocks.start();
            settle();
            if (startFurniture) {
                furniture.start();
                settle();
            }
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        /** A crash now: what reached disk is copied for the next start; nothing of this runtime runs again. */
        Path crash() throws Exception {
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            server.getScheduler().cancelTasks(owner);
            Path copy = root.resolve("crash-" + harnesses + "-" + directory.getFileName());
            try (Stream<Path> paths = Files.walk(directory)) {
                for (Path path : paths.toList()) {
                    Path target = copy.resolve(directory.relativize(path).toString());
                    if (Files.isDirectory(path)) Files.createDirectories(target);
                    else Files.copy(path, target);
                }
            }
            return copy;
        }

        /** A graceful stop, in Content's order: furniture, then blocks, then both journals drained. */
        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
            server.getScheduler().cancelTasks(owner);
        }

        @Override public void close() { stop(); }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        private final Plugin owner;

        QueuedMain(Plugin owner) { this.owner = owner; }

        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(owner, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(owner, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /** Records written straight to a journal directory, as a crashed or earlier server left them. */
    private static void write(Path directory, List<ContentFurnitureInstance> records) {
        FileContentFurnitureJournal writer = new FileContentFurnitureJournal(directory.resolve("furniture"), Runnable::run, LOGGER, () -> {});
        writer.start().join();
        writer.write(records.get(0).chunk(), records).join();
        writer.retire().join();
    }

    private ContentFurnitureInstance table(UUID id, int x, List<UUID> entities, ContentFurnitureInstance.Status status) {
        BlockPosition anchor = at(x, 64, 2);
        BlockPosition east = at(x + 1, 64, 2);
        return new ContentFurnitureInstance(id, KEY, anchor, 0, "c".repeat(64), 0, entities, List.of(anchor, east), List.of(anchor, east),
            status);
    }

    /** A committed chair with its two tagged entities standing in the world. */
    private ContentFurnitureInstance chair(int x, int y, int z) {
        UUID id = UUID.randomUUID();
        BlockPosition anchor = at(x, y, z);
        ItemDisplay display = world.spawn(new Location(world, x + 0.5, y + 0.5, z + 0.5), ItemDisplay.class, entity -> tag(entity, id));
        Interaction hitbox = world.spawn(new Location(world, x + 0.5, y, z + 0.5), Interaction.class, entity -> tag(entity, id));
        return new ContentFurnitureInstance(id, KEY, anchor, 0, "c".repeat(64), 0, List.of(display.getUniqueId(), hitbox.getUniqueId()),
            List.of(anchor), List.of(), ContentFurnitureInstance.Status.COMMITTED);
    }

    /** A table's display and hitbox tagged with {@code id}, and optionally its two barriers, at x..x+1. */
    private List<Entity> group(UUID id, int x, boolean barriers) {
        if (barriers) {
            block(at(x, 64, 2)).setType(Material.BARRIER);
            block(at(x + 1, 64, 2)).setType(Material.BARRIER);
        }
        Entity display = world.spawn(new Location(world, x + 0.5, 64.5, 2.5), ItemDisplay.class, entity -> tag(entity, id));
        Entity hitbox = world.spawn(new Location(world, x + 1.0, 64, 2.5), Interaction.class, entity -> tag(entity, id));
        return List.of(display, hitbox);
    }

    private static void tag(Entity entity, UUID id) {
        entity.getPersistentDataContainer().set(ContentFurnitureRuntime.INSTANCE_KEY, PersistentDataType.STRING, id.toString());
        entity.getPersistentDataContainer().set(ContentFurnitureRuntime.ITEM_KEY, PersistentDataType.STRING, KEY);
    }

    private void unloadEntities(int x, int z) {
        call(new EntitiesUnloadEvent(world.getChunkAt(x, z), List.of(world.getChunkAt(x, z).getEntities())));
    }

    private void loadEntities(int x, int z) {
        call(new EntitiesLoadEvent(world.getChunkAt(x, z), List.of(world.getChunkAt(x, z).getEntities())));
    }

    private PlayerMock player(ItemStack held, float yaw) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 8.5, 100, 8.5, yaw, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerMock creative() {
        PlayerMock creative = player(null, 0);
        creative.setGameMode(GameMode.CREATIVE);
        return creative;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND));
    }

    private PlayerInteractEvent leftClick(Player player, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Displays and hitboxes standing in the world (players come and go in these tests). */
    private int furnitureEntities() {
        return (int) world.getEntities().stream().filter(Entity::isValid)
            .filter(entity -> entity instanceof ItemDisplay || entity instanceof Interaction).count();
    }

    private List<ItemDisplay> displays() {
        return world.getEntitiesByClass(ItemDisplay.class).stream().filter(Entity::isValid).map(ItemDisplay.class::cast).toList();
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    private JsonObject journal(Path directory, BlockPosition anchor) throws Exception {
        Path file = directory.resolve("furniture/journal/" + anchor.worldId() + "/" + (anchor.x() >> 4) + "_" + (anchor.z() >> 4) + ".json");
        return Files.exists(file) ? JsonParser.parseString(Files.readString(file)).getAsJsonObject() : null;
    }

    private static JsonObject record(JsonObject journal, UUID instanceId) {
        for (var entry : journal.getAsJsonArray("records")) {
            if (entry.getAsJsonObject().get("instanceId").getAsString().equals(instanceId.toString())) return entry.getAsJsonObject();
        }
        throw new AssertionError("no record of " + instanceId);
    }

    /** Evidence files by {@code <instanceId>.<status>}. */
    private static Map<String, JsonObject> evidence(Path directory) throws Exception {
        Path quarantine = directory.resolve("furniture/quarantine");
        java.util.Map<String, JsonObject> found = new java.util.TreeMap<>();
        if (!Files.isDirectory(quarantine)) return found;
        try (Stream<Path> files = Files.list(quarantine)) {
            for (Path file : files.toList()) {
                String name = file.getFileName().toString();
                if (!name.endsWith(".pending.json") && !name.endsWith(".removing.json")) continue;
                String[] parts = name.split("\\.");
                found.put(parts[1] + "." + parts[2], JsonParser.parseString(Files.readString(file)).getAsJsonObject());
            }
        }
        return found;
    }
}
