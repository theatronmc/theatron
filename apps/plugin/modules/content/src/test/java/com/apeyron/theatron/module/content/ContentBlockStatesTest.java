package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.StateChange;
import com.apeyron.theatron.api.content.CustomBlockReference;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.Waterlogged;
import org.bukkit.block.data.type.TrapDoor;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static com.apeyron.theatron.module.content.ContentBlockStatesContractTest.bindings;
import static com.apeyron.theatron.module.content.ContentBlockStatesContractTest.with;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Ticket 10 on actual world cells: state changes from interaction bindings and from Extensions' at-most-once
 * requests, with protection asked first, one STATE_CHANGED per committed change and a state revision that counts them; and
 * the light cells a block owns, placed only where the space is free and protection allows, moved or removed with its state,
 * break, lost support and retirement, and released untouched when someone else fills them. Disk and later ticks are queues
 * the test drives, so no future is ever waited on.
 */
final class ContentBlockStatesTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-block-states-test");
    private static final String TOGGLE_ON_OFF = "{\"id\":\"switch\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"off\",\"on\"]}";

    /** A trapdoor Content opens and shuts: a right click toggles it, a left click shuts it; "shut" is closed too. */
    static final String HATCH = with(bindings(ContentBlockProfileContractTest.TRAPDOOR,
        "{\"id\":\"knock\",\"click\":\"left\",\"sneaking\":\"any\",\"set\":\"closed\"},"
            + "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"closed\",\"open\"]}"),
        "\"states\":[{\"id\":\"closed\",\"state\":{\"open\":\"false\"}},{\"id\":\"open\",\"state\":{\"open\":\"true\"}},"
            + "{\"id\":\"shut\",\"state\":{\"open\":\"false\"}}],\"initialState\":\"closed\"");
    /** Stone giving light 12 in its light cells. */
    static final String GLOWING = with(ContentBlockProfileContractTest.STONE, "\"light\":12");
    /** Stone switched between dark and light 12 by a right click. */
    static final String LANTERN = with(bindings(ContentBlockProfileContractTest.STONE, TOGGLE_ON_OFF),
        "\"states\":[{\"id\":\"off\",\"state\":{},\"light\":0},{\"id\":\"on\",\"state\":{},\"light\":12}],\"initialState\":\"off\"");
    /** A redstone lamp whose lit is its states'. */
    static final String LAMP = with(bindings(ContentBlockProfileContractTest.shaped("full", "fixed", "minecraft:redstone_lamp",
        "{\"lit\":\"false\"}"), TOGGLE_ON_OFF),
        "\"states\":[{\"id\":\"off\",\"state\":{\"lit\":\"false\"}},{\"id\":\"on\",\"state\":{\"lit\":\"true\"}}],\"initialState\":\"off\"");
    /** A copper bulb whose lit is its states'. */
    static final String BULB = with(bindings(ContentBlockProfileContractTest.BULB.replace("\"lit\":\"true\"", "\"lit\":\"false\""),
        TOGGLE_ON_OFF),
        "\"states\":[{\"id\":\"off\",\"state\":{\"lit\":\"false\"}},{\"id\":\"on\",\"state\":{\"lit\":\"true\"}}],\"initialState\":\"off\"");
    /** A string on stone giving light 7. */
    static final String GLOWING_STRING = with(ContentBlockProfileContractTest.shaped("string", "fixed", "minecraft:tripwire", "{}")
        .replace("\"faces\":{\"floor\":true,\"wall\":true,\"ceiling\":true}", "\"faces\":{\"floor\":true,\"wall\":false,\"ceiling\":false}")
        .replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:stone\"}]"), "\"light\":7");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockStates");
        world = server.addSimpleWorld("states");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void bindingsToggleAndSetAStateOnlyOnceTheChangeIsDurableAndEveryChangeIncrementsTheRevision() throws Exception {
        try (Harness blocks = new Harness(plan(HATCH))) {
            Block hatch = placed(blocks, 2, 2);
            BlockPosition cell = position(hatch);
            List<Occurrence> seen = subscribe(blocks, Kind.INTERACT, Kind.STATE_CHANGED);
            PlayerMock player = player(null);
            assertEquals(Optional.of("closed"), blocks.blocks.at(cell).orElseThrow().state());
            assertFalse(open(hatch));

            use(player, Action.RIGHT_CLICK_BLOCK, hatch);
            // The click is reported at once; the change is only recorded, and while it is the block is nobody's to use.
            assertEquals(List.of(Kind.INTERACT), kinds(seen));
            assertEquals(ContentBlockInstance.Status.CHANGING, blocks.blocks.at(cell).orElseThrow().status());
            assertTrue(blocks.blocks.events().at(cell).isEmpty());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(hatch).kind());
            blocks.io.runAll();
            assertEquals("changing", record(journal(blocks, hatch)).get("status").getAsString());
            assertFalse(open(hatch), "the change is durable before the world changes");
            blocks.settle();
            assertTrue(open(hatch));
            CustomBlockReference opened = new CustomBlockReference(cell, cell, ITEM, 1);
            assertEquals(new Occurrence(Kind.STATE_CHANGED, opened, Optional.of(player.getUniqueId()), Optional.empty(),
                Optional.of(new StateChange("closed", "open", Optional.of("use")))), seen.get(1));
            assertEquals(Optional.of(opened), blocks.blocks.events().at(cell));
            JsonObject committed = record(journal(blocks, hatch));
            assertEquals("committed", committed.get("status").getAsString());
            assertEquals("open", committed.get("state").getAsString());
            assertEquals(1, committed.get("stateRevision").getAsInt());

            // Toggled back, at the next revision.
            use(player, Action.RIGHT_CLICK_BLOCK, hatch);
            blocks.settle();
            assertFalse(open(hatch));
            assertEquals(2, revision(blocks, hatch));
            // Set to the state it is in: nothing to change, no revision, no occurrence.
            use(player, Action.LEFT_CLICK_BLOCK, hatch);
            blocks.settle();
            assertEquals(2, revision(blocks, hatch));
            assertEquals(2, count(seen, Kind.STATE_CHANGED));
            use(player, Action.RIGHT_CLICK_BLOCK, hatch);
            blocks.settle();
            use(player, Action.LEFT_CLICK_BLOCK, hatch);
            blocks.settle();
            assertFalse(open(hatch));
            assertEquals(4, revision(blocks, hatch));
            assertEquals(new StateChange("open", "closed", Optional.of("knock")), seen.get(seen.size() - 1).stateChange().orElseThrow());

            // A click protection denies is no interaction and changes nothing.
            Listener protection = listen(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(PlayerInteractEvent event) { event.setCancelled(true); }
            });
            int before = seen.size();
            use(player, Action.RIGHT_CLICK_BLOCK, hatch);
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals(before, seen.size());
            assertFalse(open(hatch));

            // Protection refuses the change itself: the click is reported, the block, its record and its revision stay.
            Listener refusal = listen(refusing(hatch));
            use(player, Action.RIGHT_CLICK_BLOCK, hatch);
            blocks.settle();
            HandlerList.unregisterAll(refusal);
            assertEquals(List.of(Kind.INTERACT), kinds(seen.subList(before, seen.size())));
            assertFalse(open(hatch));
            assertEquals(Optional.of(new CustomBlockReference(cell, cell, ITEM, 4)), blocks.blocks.events().at(cell));
            assertEquals("closed", record(journal(blocks, hatch)).get("state").getAsString());
        }
    }

    @Test
    void anExtensionsChangeAppliesOnlyAtTheExpectedRevisionAndEveryRefusalChangesNothing() throws Exception {
        try (Harness blocks = new Harness(plan(HATCH))) {
            Block hatch = placed(blocks, 2, 2);
            BlockPosition cell = position(hatch);
            List<Occurrence> seen = subscribe(blocks, Kind.STATE_CHANGED);
            PlayerMock player = player(null);
            UUID id = player.getUniqueId();
            ContentBlockStateChanges states = blocks.blocks.states();

            assertOutcome(AbilityOutcome.STALE, states.change(Request.set(id, cell, ITEM, 3, "open")));
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.set(id, cell,
                new RuntimeResourceReference("theatron:item", "theatron:other"), 0, "open")));
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.set(id, position(world.getBlockAt(9, 64, 9)), ITEM, 0, "open")));
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.set(id, cell, ITEM, 0, "closed")));
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.set(id, cell, ITEM, 0, "ajar")));
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.toggle(id, cell, ITEM, 0, "open", "shut")));
            assertOutcome(AbilityOutcome.STALE, states.change(Request.set(UUID.randomUUID(), cell, ITEM, 0, "open")));
            player.setGameMode(GameMode.SPECTATOR);
            assertOutcome(AbilityOutcome.DENIED, states.change(Request.set(id, cell, ITEM, 0, "open")));
            player.setGameMode(GameMode.SURVIVAL);
            assertEquals(0, states.pending());
            blocks.settle();
            assertTrue(seen.isEmpty());
            assertFalse(open(hatch));
            assertEquals(0, revision(blocks, hatch));

            // Protection refuses at the commit, as the player: nothing changes.
            Listener refusal = listen(refusing(hatch));
            EffectOperation<Changed> denied = states.change(Request.set(id, cell, ITEM, 0, "open"));
            assertNull(now(denied), "nothing is decided before the journal holds the change");
            blocks.settle();
            HandlerList.unregisterAll(refusal);
            assertOutcome(AbilityOutcome.DENIED, denied);
            assertFalse(open(hatch));
            assertEquals(0, revision(blocks, hatch));
            assertEquals("committed", record(journal(blocks, hatch)).get("status").getAsString());
            assertTrue(seen.isEmpty());

            EffectOperation<Changed> applied = states.change(Request.toggle(id, cell, ITEM, 0, "open", "closed"));
            blocks.settle();
            Changed result = now(applied);
            assertEquals(AbilityOutcome.APPLIED, result.outcome(), result.detail());
            assertEquals(Optional.of(new CustomBlockReference(cell, cell, ITEM, 1)), result.block());
            assertEquals(Optional.of("open"), result.state());
            assertTrue(open(hatch));
            assertEquals(new StateChange("closed", "open", Optional.empty()), seen.get(0).stateChange().orElseThrow());
            assertEquals(Optional.of(id), seen.get(0).playerId());

            // A publication between the record and the commit: stale, and the block stays.
            EffectOperation<Changed> replaced = states.change(Request.set(id, cell, ITEM, 1, "shut"));
            blocks.active.activate(plan(HATCH));
            blocks.settle();
            assertOutcome(AbilityOutcome.STALE, replaced);
            assertTrue(open(hatch));
            assertEquals(Optional.of(new CustomBlockReference(cell, cell, ITEM, 1)), blocks.blocks.events().at(cell));

            // The journal cannot record the change: failed; the chunk refuses the next change until one of its writes lands.
            blocks.journal.beforeWrite(chunk -> { throw new IllegalStateException("disk full"); });
            EffectOperation<Changed> failed = states.change(Request.set(id, cell, ITEM, 1, "shut"));
            blocks.settle();
            assertOutcome(AbilityOutcome.FAILED, failed);
            assertOutcome(AbilityOutcome.INSUFFICIENT_RESOURCE, states.change(Request.set(id, cell, ITEM, 1, "shut")));
            assertTrue(open(hatch));
            blocks.journal.beforeWrite(chunk -> {});
            blocks.tick();
            EffectOperation<Changed> recovered = states.change(Request.set(id, cell, ITEM, 1, "shut"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, recovered);
            assertFalse(open(hatch));
            assertEquals(2, revision(blocks, hatch));

            // Server thread only.
            AtomicReference<Throwable> offThread = new AtomicReference<>();
            Thread caller = new Thread(() -> {
                try { states.change(Request.set(id, cell, ITEM, 2, "open")); } catch (Throwable failure) { offThread.set(failure); }
            });
            caller.start();
            caller.join();
            assertInstanceOf(IllegalStateException.class, offThread.get());

            // Content stops before a recorded change commits: cancelled, and the record is what it was.
            EffectOperation<Changed> cancelled = states.change(Request.set(id, cell, ITEM, 2, "open"));
            blocks.blocks.close();
            assertOutcome(AbilityOutcome.CANCELLED, cancelled);
            blocks.settle();
            assertFalse(open(hatch));
            ContentBlockInstance kept = blocks.blocks.at(cell).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, kept.status());
            assertEquals(2, kept.stateRevision());
            assertEquals(2, seen.size());
        }
    }

    @Test
    void lightCellsTakeOnlyFreeAirOfItsChunkWhereProtectionAllowsAndLeaveWithTheBreakWithoutAnyOtherLight() throws Exception {
        Block north = world.getBlockAt(2, 64, 1);
        Block east = world.getBlockAt(3, 64, 2);
        Block south = world.getBlockAt(2, 64, 3);
        Block west = world.getBlockAt(1, 64, 2);
        Block up = world.getBlockAt(2, 65, 2);
        try (Harness blocks = new Harness(plan(GLOWING))) {
            east.setType(Material.LIGHT);
            west.setType(Material.GLASS);
            Listener protection = listen(refusing(north));
            Block block = placed(blocks, 2, 2);
            HandlerList.unregisterAll(protection);

            ContentBlockInstance record = blocks.blocks.at(position(block)).orElseThrow();
            assertEquals(List.of(position(south), position(up)), record.light().cells());
            assertEquals(12, record.light().level());
            assertLit(south, 12);
            assertLit(up, 12);
            assertEquals(Material.AIR, north.getType(), "protection refused that cell");
            assertEquals(Material.GLASS, west.getType());
            // Not instance cells: nothing guards or reads them.
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(south)));
            assertTrue(blocks.blocks.events().at(position(south)).isEmpty());
            JsonObject light = record(journal(blocks, block)).getAsJsonObject("light");
            assertEquals(12, light.get("level").getAsInt());
            assertEquals(2, light.getAsJsonArray("cells").size());

            assertTrue(breaker().breakBlock(block));
            blocks.tick();
            assertEquals(Material.AIR, south.getType());
            assertEquals(Material.AIR, up.getType());
            assertEquals(Material.LIGHT, east.getType(), "a light block that is not the instance's stays");
            assertEquals(Material.GLASS, west.getType());
        }
        // At a chunk's edge the next chunk gets no light cell.
        try (Harness blocks = new Harness(plan(GLOWING))) {
            Block edge = placed(blocks, 15, 5);
            ContentBlockInstance record = blocks.blocks.at(position(edge)).orElseThrow();
            assertEquals(4, record.light().cells().size());
            assertFalse(record.light().cells().contains(position(world.getBlockAt(16, 64, 5))));
            assertEquals(Material.AIR, world.getBlockAt(16, 64, 5).getType());
        }
    }

    @Test
    void aStateChangeMovesItsLightAndReleasesACellSomeoneElseFilledWithoutTouchingIt() throws Exception {
        try (Harness blocks = new Harness(plan(LANTERN))) {
            Block lantern = placed(blocks, 2, 2);
            BlockPosition cell = position(lantern);
            assertTrue(blocks.blocks.at(cell).orElseThrow().light().isEmpty(), "off: no light");
            PlayerMock player = player(null);
            Block north = world.getBlockAt(2, 64, 1);
            Block east = world.getBlockAt(3, 64, 2);
            Block south = world.getBlockAt(2, 64, 3);
            Block west = world.getBlockAt(1, 64, 2);
            Block up = world.getBlockAt(2, 65, 2);

            use(player, Action.RIGHT_CLICK_BLOCK, lantern);
            blocks.settle();
            ContentBlockInstance on = blocks.blocks.at(cell).orElseThrow();
            assertEquals(Optional.of("on"), on.state());
            assertEquals(List.of(position(north), position(east), position(south), position(west), position(up)), on.light().cells());
            for (Block lit : List.of(north, east, south, west, up)) assertLit(lit, 12);

            // A vanilla block placed into a light cell takes it; the lantern lets the cell go once the placement stands.
            east.setType(Material.STONE);
            call(new BlockPlaceEvent(east, east.getState(), world.getBlockAt(4, 64, 2), new ItemStack(Material.STONE), player, true,
                EquipmentSlot.HAND));
            blocks.tick();
            assertFalse(blocks.blocks.at(cell).orElseThrow().light().cells().contains(position(east)));
            assertEquals(4, record(journal(blocks, lantern)).getAsJsonObject("light").getAsJsonArray("cells").size());
            // A command replaced another: nothing says so; the next change finds it, and never overwrites it.
            west.setType(Material.GLASS);

            use(player, Action.RIGHT_CLICK_BLOCK, lantern);
            blocks.settle();
            ContentBlockInstance off = blocks.blocks.at(cell).orElseThrow();
            assertEquals(Optional.of("off"), off.state());
            assertEquals(2, off.stateRevision());
            assertTrue(off.light().isEmpty());
            for (Block dark : List.of(north, south, up)) assertEquals(Material.AIR, dark.getType());
            assertEquals(Material.STONE, east.getType());
            assertEquals(Material.GLASS, west.getType());

            use(player, Action.RIGHT_CLICK_BLOCK, lantern);
            blocks.settle();
            assertEquals(List.of(position(north), position(south), position(up)), blocks.blocks.at(cell).orElseThrow().light().cells());
        }
    }

    @Test
    void aCustomBlockMayTakeAnotherInstancesLightCellWhichThenLetsItGo() throws Exception {
        try (Harness blocks = new Harness(plan(GLOWING))) {
            Block first = placed(blocks, 2, 2);
            Block south = world.getBlockAt(2, 64, 3);
            assertLit(south, 12);

            click(player(blocks.stack(2)), solid(2, 63, 3, Material.STONE));
            blocks.settle();
            assertEquals(Material.STONE, south.getType());
            assertTrue(blocks.blocks.events().at(position(south)).isPresent(), "placed into the light cell as into air");
            blocks.tick();
            assertFalse(blocks.blocks.at(position(first)).orElseThrow().light().cells().contains(position(south)));

            // Breaking the first removes only its own light; the second block and its light stay.
            List<BlockPosition> second = blocks.blocks.at(position(south)).orElseThrow().light().cells();
            assertFalse(second.isEmpty());
            assertTrue(breaker().breakBlock(first));
            blocks.tick();
            assertEquals(Material.STONE, south.getType());
            for (BlockPosition lit : second) assertEquals(Material.LIGHT, world.getBlockAt(lit.x(), lit.y(), lit.z()).getType());
        }
    }

    @Test
    void retirementRemovesTheLightOfAnInstanceThePlanNoLongerGovernsAndKeepsTheInstance() throws Exception {
        Path directory = root.resolve("retirement");
        List<BlockPosition> cells;
        try (Harness first = new Harness(plan(GLOWING), directory)) {
            Block block = placed(first, 2, 2);
            cells = first.blocks.at(position(block)).orElseThrow().light().cells();
            assertEquals(5, cells.size());
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }
        // A start runs Content's empty plan until a deployment is published: that is no retirement, and the light stays.
        try (Harness blocks = new Harness(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH), directory)) {
            Block block = world.getBlockAt(2, 64, 2);
            assertEquals(cells, blocks.blocks.at(position(block)).orElseThrow().light().cells());
            blocks.tick();
            for (BlockPosition cell : cells) assertEquals(Material.LIGHT, world.getBlockAt(cell.x(), cell.y(), cell.z()).getType());

            // A publication that no longer holds the Item retires it: its light goes, the instance stays.
            blocks.blocks.afterPublication();
            blocks.tick();
            for (BlockPosition cell : cells) assertEquals(Material.AIR, world.getBlockAt(cell.x(), cell.y(), cell.z()).getType());
            ContentBlockInstance retired = blocks.blocks.at(position(block)).orElseThrow();
            assertTrue(retired.light().isEmpty());
            assertEquals(ContentBlockInstance.Status.COMMITTED, retired.status());
            assertEquals(Material.STONE, block.getType(), "the instance itself stays, owned and guarded");
            // Ticket 12: retired, so its break is its native block's own and closes the record.
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.RETIRED, blocks.blocks.breakCheck(block).kind());
            assertEquals(0, record(journal(blocks, block)).getAsJsonObject("light").getAsJsonArray("cells").size());
        }
    }

    @Test
    void aSupportLossRemovesAStringsLight() throws Exception {
        try (Harness blocks = new Harness(plan(GLOWING_STRING))) {
            Block string = placed(blocks, 2, 2);
            assertEquals(Material.TRIPWIRE, string.getType());
            List<BlockPosition> cells = blocks.blocks.at(position(string)).orElseThrow().light().cells();
            assertEquals(5, cells.size());
            assertTrue(breaker().breakBlock(world.getBlockAt(2, 63, 2)));
            blocks.tick();
            assertEquals(Material.AIR, string.getType());
            for (BlockPosition cell : cells) assertEquals(Material.AIR, world.getBlockAt(cell.x(), cell.y(), cell.z()).getType());
            assertTrue(blocks.blocks.at(position(string)).isEmpty());
        }
    }

    @Test
    void aGracefulRestartResumesStateRevisionAndLightAndAnInterruptedChangeIsEvidence() throws Exception {
        Path directory = root.resolve("restart");
        ContentBlockInstance before;
        try (Harness first = new Harness(plan(LANTERN), directory)) {
            Block lantern = placed(first, 2, 2);
            use(player(null), Action.RIGHT_CLICK_BLOCK, lantern);
            first.settle();
            before = first.blocks.at(position(lantern)).orElseThrow();
            assertEquals(1, before.stateRevision());
            assertEquals(5, before.light().cells().size());
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness second = new Harness(plan(LANTERN), directory)) {
            Block lantern = world.getBlockAt(2, 64, 2);
            assertEquals(before, second.blocks.at(position(lantern)).orElseThrow());
            // The light it listed is still its own: the next change removes exactly those cells.
            use(player(null), Action.RIGHT_CLICK_BLOCK, lantern);
            second.settle();
            assertEquals(2, revision(second, lantern));
            for (BlockPosition cell : before.light().cells())
                assertEquals(Material.AIR, world.getBlockAt(cell.x(), cell.y(), cell.z()).getType());
        }

        // A change interrupted between its record and its commit: kept, guarded and never replayed.
        Path evidence = root.resolve("evidence");
        Block cell = solid(6, 64, 6, Material.STONE);
        Block lit = solid(6, 65, 6, Material.LIGHT);
        writeChunk(evidence, List.of(changingRecord(cell, lit)));
        try (Harness blocks = new Harness(plan(LANTERN), evidence)) {
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(cell)));
            assertEquals(ContentBlockInstance.Status.CHANGING, blocks.blocks.at(position(cell)).orElseThrow().status());
            assertTrue(blocks.blocks.events().at(position(cell)).isEmpty());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(cell).kind());
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(player(null).getUniqueId(),
                position(cell), ITEM, 0, "on")));
            assertEquals(1, blocks.blocks.health().quarantined());
            assertEquals(Material.LIGHT, lit.getType(), "nothing is replayed or cleaned from a journal entry");
        }
    }

    @Test
    void aRedstoneLampOwnsNoLightCellAndRedstoneNeverLightsAnOwnedOne() throws Exception {
        try (Harness blocks = new Harness(plan(LAMP))) {
            Block lamp = placed(blocks, 2, 2);
            assertEquals(Material.REDSTONE_LAMP, lamp.getType());
            assertTrue(blocks.blocks.at(position(lamp)).orElseThrow().light().isEmpty());
            assertEquals(0, call(new BlockRedstoneEvent(lamp, 0, 15)).getNewCurrent(), "the guard keeps the lamp as its state set it");
        }
    }

    @Test
    void aLampOrABulbLightsNativelyFromItsState() throws Exception {
        for (String config : List.of(LAMP, BULB)) {
            String backing = config == LAMP ? "minecraft:redstone_lamp[lit=true]" : "minecraft:waxed_copper_bulb[lit=true,powered=false]";
            try {
                ContentBlockShapes.data(backing);
            } catch (RuntimeException unrepresentable) {
                Assumptions.abort("MockBukkit on this target cannot represent " + backing);
            }
            try (Harness blocks = new Harness(plan(config))) {
                Block block = placed(blocks, 2, 2);
                use(player(null), Action.RIGHT_CLICK_BLOCK, block);
                blocks.settle();
                assertEquals(backing, block.getBlockData().getAsString());
                ContentBlockInstance on = blocks.blocks.at(position(block)).orElseThrow();
                assertEquals(Optional.of("on"), on.state());
                assertTrue(on.light().isEmpty(), "its light is its native lit");
                assertEquals(Material.AIR, world.getBlockAt(2, 65, 2).getType());
                assertTrue(blocks.blocks.events().at(position(block)).isPresent());
                if (config == LAMP) assertEquals(15, call(new BlockRedstoneEvent(block, 15, 0)).getNewCurrent());
                use(player(null), Action.RIGHT_CLICK_BLOCK, block);
                blocks.settle();
                assertEquals(Optional.of("off"), blocks.blocks.at(position(block)).orElseThrow().state());
                assertTrue(block.getBlockData().getAsString().contains("lit=false"));
            }
        }
    }

    @Test
    void removingALightCellSomeoneWaterloggedLeavesItsWater() throws Exception {
        Assumptions.assumeTrue(Material.LIGHT.createBlockData() instanceof Waterlogged,
            "MockBukkit on this target describes no waterlogged light");
        try (Harness blocks = new Harness(plan(GLOWING))) {
            Block block = placed(blocks, 2, 2);
            Block up = world.getBlockAt(2, 65, 2);
            Waterlogged wet = (Waterlogged) up.getBlockData().clone();
            wet.setWaterlogged(true);
            up.setBlockData(wet, false);
            assertTrue(breaker().breakBlock(block));
            blocks.tick();
            assertEquals(Material.WATER, up.getType());
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 3).getType());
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
        final List<Listener> listeners;

        Harness(ContentPlan plan) { this(plan, root.resolve(UUID.randomUUID().toString())); }

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(directory, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            listeners = List.of(new BukkitContentBlockListener(blocks), new BukkitContentBlockSupportListener(blocks),
                new BukkitContentBlockLightListener(blocks));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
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

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentBlockProfileContractTest.blockItem(config));
    }

    /** An instance placed on a stone support at ({@code x}, 64, {@code z}) by its own player, committed. */
    private Block placed(Harness blocks, int x, int z) {
        Block support = solid(x, 63, z, Material.STONE);
        world.getBlockAt(x, 64, z).setType(Material.AIR);
        click(player(blocks.stack(2)), support);
        blocks.settle();
        Block target = world.getBlockAt(x, 64, z);
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(target)).orElseThrow().status(), "placed");
        return target;
    }

    private static List<Occurrence> subscribe(Harness blocks, Kind... kinds) {
        List<Occurrence> seen = new ArrayList<>();
        for (Kind kind : kinds) blocks.blocks.events().subscribe(kind, ITEM, seen::add);
        return seen;
    }

    private static List<Kind> kinds(List<Occurrence> seen) { return seen.stream().map(Occurrence::kind).toList(); }

    private static long count(List<Occurrence> seen, Kind kind) { return seen.stream().filter(occurrence -> occurrence.kind() == kind).count(); }

    private static long revision(Harness blocks, Block block) { return blocks.blocks.at(position(block)).orElseThrow().stateRevision(); }

    private static boolean open(Block trapdoor) { return ((TrapDoor) trapdoor.getBlockData()).isOpen(); }

    private static Changed now(EffectOperation<Changed> operation) {
        return operation.getCompletion().toCompletableFuture().getNow(null);
    }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = now(operation);
        assertNotNull(changed, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    /** A light cell, at {@code level} where this target's light data has one. */
    private static void assertLit(Block cell, int level) {
        assertEquals(Material.LIGHT, cell.getType());
        if (cell.getBlockData() instanceof Levelled levelled) assertEquals(level, levelled.getLevel());
    }

    /** Protection refusing every entity change of {@code block}, as a protection plugin would. */
    private static Listener refusing(Block block) {
        BlockPosition refused = position(block);
        return new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void deny(EntityChangeBlockEvent event) {
                if (position(event.getBlock()).equals(refused)) event.setCancelled(true);
            }
        };
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    /** A survival player breaking with a stick in hand (MockBukkit's empty hand has no item meta to ask about enchantments). */
    private PlayerMock breaker() { return player(new ItemStack(Material.STICK)); }

    private void click(Player player, Block support) {
        call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), support,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private void use(Player player, Action action, Block clicked) {
        call(new PlayerInteractEvent(player, action, null, clicked, BlockFace.UP, EquipmentSlot.HAND));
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

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static JsonObject journal(Harness blocks, Block block) throws Exception {
        Path file = blocks.journal.file(ContentBlockInstance.Chunk.of(position(block)));
        return JsonParser.parseString(Files.readString(file)).getAsJsonObject();
    }

    private static JsonObject record(JsonObject journal) {
        return journal.getAsJsonArray("records").get(0).getAsJsonObject();
    }

    /** A schema 2 record of a lantern turning on when the server stopped, listing one light cell. */
    private JsonObject changingRecord(Block block, Block lit) {
        JsonObject record = new JsonObject();
        record.addProperty("instanceId", UUID.randomUUID().toString());
        record.addProperty("x", block.getX());
        record.addProperty("y", block.getY());
        record.addProperty("z", block.getZ());
        JsonObject rootCell = new JsonObject();
        rootCell.addProperty("x", block.getX());
        rootCell.addProperty("y", block.getY());
        rootCell.addProperty("z", block.getZ());
        record.add("root", rootCell);
        record.addProperty("itemKey", KEY);
        record.addProperty("profileRevision", "c".repeat(64));
        record.addProperty("stateRevision", 0);
        record.addProperty("fingerprint", "minecraft:stone");
        record.addProperty("status", "changing");
        record.addProperty("state", "off");
        JsonObject light = new JsonObject();
        light.addProperty("level", 12);
        JsonArray cells = new JsonArray();
        JsonObject cell = new JsonObject();
        cell.addProperty("x", lit.getX());
        cell.addProperty("y", lit.getY());
        cell.addProperty("z", lit.getZ());
        cells.add(cell);
        light.add("cells", cells);
        record.add("light", light);
        return record;
    }

    private void writeChunk(Path directory, List<JsonObject> records) throws Exception {
        JsonObject file = new JsonObject();
        file.addProperty("schemaVersion", FileContentBlockJournal.SCHEMA_VERSION);
        file.addProperty("worldId", world.getUID().toString());
        file.addProperty("chunkX", 0);
        file.addProperty("chunkZ", 0);
        JsonArray entries = new JsonArray();
        records.forEach(entries::add);
        file.add("records", entries);
        Path target = directory.resolve("journal").resolve(world.getUID().toString()).resolve("0_0.json");
        Files.createDirectories(target.getParent());
        Files.writeString(target, CanonicalJson.serialize(file));
    }
}
