package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentBlockPhysicsPolicy.Fluids;
import com.apeyron.theatron.module.content.ContentBlockPhysicsPolicy.Redstone;
import io.papermc.paper.event.block.BlockBreakBlockEvent;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Openable;
import org.bukkit.block.data.Powerable;
import org.bukkit.block.data.Waterlogged;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockDispenseEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockIgniteEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiPredicate;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.util.regex.Matcher;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The merge of Sprint 134 Tickets 09 and 10 on actual world cells: a force a profile's physics lets remove an instance takes
 * the light cells its root's record lists with it, exactly once; a force reaching an instance whose state is changing is
 * refused, as for any cell Content cannot account for, and the change then commits; physics tolerance and state overrides
 * are one governing check; redstone {@code allow} and a state's {@code open} are refused together; and a light cell is never
 * an owned cell, so every force may fill it and what fills it is released, never overwritten.
 *
 * <p>As in Ticket 09's test, MockBukkit runs no pistons, fluids, fire, explosions or redstone: each case raises the event Paper
 * raises and, where the force stands, makes the change Paper makes after it. The server is Ticket 08's
 * {@link ContentBlockDoorSlabShapesTest.DoorServer}, which hands out door data on 1.21.4. Every policy these cases rely on is
 * stated explicitly, never taken from a default.
 */
@org.junit.jupiter.api.Timeout(300)
final class ContentBlockPhysicsStatesTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-block-physics-states-test");
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);
    /** The explosive impact frame World's terrain job breaks in. */
    private static final AbilityCausation BLAST = new AbilityCausation(UUID.randomUUID(), 1, Optional.of("theatron:test.explosive"),
        Optional.empty(), Optional.empty());
    /** One gravel, whatever the tool. */
    private static final String FALLBACK = "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":[{\"material\":"
        + "\"minecraft:gravel\",\"amountMin\":1,\"amountMax\":1," + ContentBlockProfileContractTest.DROP_DEFAULTS + "}]}";
    /** Two states that change only the light: none, then 7. */
    private static final String LIGHT_STATES = "\"states\":[{\"id\":\"off\",\"state\":{},\"light\":0},"
        + "{\"id\":\"on\",\"state\":{},\"light\":7}],\"initialState\":\"off\"";
    /** A trapdoor's two states over its open, lit at 9 while open. */
    private static final String OPEN_STATES = "\"states\":[{\"id\":\"closed\",\"state\":{\"open\":\"false\"}},"
        + "{\"id\":\"open\",\"state\":{\"open\":\"true\"},\"light\":9}],\"initialState\":\"closed\"";
    private static final String STONE = withFallback(ContentBlockProfileContractTest.STONE);
    private static final String STAIR = withFallback(ContentBlockProfileContractTest.STAIR);
    private static final String TRAPDOOR = ContentBlockProfileContractTest.TRAPDOOR;
    private static final String STRING = ContentBlockSupportShapesTest.STRING;
    private static final String DOOR = ContentBlockDoorSlabShapesTest.DOOR;

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new ContentBlockDoorSlabShapesTest.DoorServer());
        plugin = MockBukkit.createMockPlugin("TheatronBlockPhysicsStates");
        world = new DropWorld();
        world.setName("physics-states");
        server.addWorld(world);
        for (int x = 0; x < 4; x++) for (int z = 0; z < 4; z++) world.loadChunk(x, z);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    /** {@code config} with every physics policy stated. */
    private static String physics(String config, boolean immovable, String fluids, boolean blastResistant, boolean flammable,
                                  String redstone) {
        String stated = "\"physics\":{\"immovable\":" + immovable + ",\"fluids\":\"" + fluids + "\",\"blastResistant\":" + blastResistant
            + ",\"flammable\":" + flammable + ",\"redstone\":\"" + redstone + "\"}";
        return config.replaceFirst("\"physics\":\\{[^}]*\\}", Matcher.quoteReplacement(stated));
    }

    private static String withFallback(String config) {
        return config.replace("\"breakRules\":[]", "\"breakRules\":[],\"breakFallback\":" + FALLBACK);
    }

    private static String with(String config, String fields) { return ContentBlockStatesContractTest.with(config, fields); }

    /** The cell of the {@code index}th case: the middle of a chunk of its own, so its light cells are all in that chunk. */
    private Block cell(int index) { return world.getBlockAt(16 * (index % 4) + 6, 64, 16 * (index / 4) + 6); }

    // ---- 1. A force that removes an instance takes its light with it, once.

    /** A force a profile's physics lets remove an instance: what stands beside the cell before placement, and the force. */
    private record Removal(String name, String config, Consumer<Block> beside, BiPredicate<Harness, Block> force) {}

    private List<Removal> removals() {
        String string = with(physics(STRING, false, "break", false, false, "deny"), "\"light\":7");
        String door = with(physics(DOOR, false, "resist", false, false, "allow"), "\"light\":7");
        String stone = with(physics(STONE, true, "resist", false, false, "deny"), "\"light\":7");
        String stair = with(physics(STAIR, true, "waterlog", false, true, "deny"), "\"light\":7");
        return List.of(
            new Removal("string × piston", string, this::piston, (blocks, cell) -> pushes(cell)),
            new Removal("string × water", string, cell -> source(cell, Material.WATER), (blocks, cell) -> flows(cell, Material.WATER)),
            new Removal("string × lava", string, cell -> source(cell, Material.LAVA), (blocks, cell) -> flows(cell, Material.LAVA)),
            new Removal("door × piston", door, this::piston, (blocks, cell) -> pushes(cell)),
            new Removal("stone × entity explosion", stone, cell -> {}, this::entityExplodes),
            new Removal("door × block explosion", door, cell -> {}, this::blockExplodes),
            new Removal("stone × explosion terrain job", stone, cell -> {}, (blocks, cell) -> terrain(cell)),
            new Removal("stair × fire", stair, cell -> {}, (blocks, cell) -> burns(cell)));
    }

    @TestFactory
    List<DynamicTest> everyForceThatRemovesAnInstanceTakesTheLightCellsItsRootListsOnceAndNoOtherLight() {
        List<DynamicTest> tests = new ArrayList<>();
        List<Removal> removals = removals();
        for (int index = 0; index < removals.size(); index++) {
            Removal removal = removals.get(index);
            Block cell = cell(index);
            Path journal = root.resolve("removal-" + index);
            tests.add(DynamicTest.dynamicTest(removal.name() + " → its light goes once, with its record", () -> {
                if (removal.name().startsWith("door")) MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
                takesItsLight(removal, cell, journal);
            }));
        }
        return tests;
    }

    private void takesItsLight(Removal removal, Block cell, Path journal) throws Exception {
        String name = removal.name();
        try (Harness blocks = new Harness(plan(removal.config()), journal)) {
            removal.beside().accept(cell);
            place(blocks, cell);
            List<Block> lit = lightCells(blocks, cell);
            assertFalse(lit.isEmpty(), name);
            for (Block light : lit) assertEquals(Material.LIGHT, light.getType(), name);
            // Only the root's record lists the light (a door's upper half lists none).
            for (ContentBlockInstance record : records(blocks, cell).subList(1, records(blocks, cell).size()))
                assertTrue(record.light().isEmpty(), name);
            Block unrelated = cell.getRelative(BlockFace.EAST, 3);
            unrelated.setType(Material.LIGHT);
            List<Occurrence> seen = subscribe(blocks, Kind.BREAK);

            assertTrue(removal.force().test(blocks, cell), name + ": the force stands");
            for (Block light : lit) assertEquals(Material.LIGHT, light.getType(), name + ": the light waits for the removal to commit");
            blocks.tick();
            for (Block light : lit) assertEquals(Material.AIR, light.getType(), name + ": its light goes with it");
            assertEquals(Material.LIGHT, unrelated.getType(), name + ": a light block the instance never listed stays");
            assertEquals(1, seen.size(), name + ": one BREAK");
            assertNoRecords(blocks, cell);
            // Once: a cell it listed, lit again by someone else, is theirs; nothing takes it away a second time.
            lit.get(0).setType(Material.LIGHT);
            blocks.tick();
            assertEquals(Material.LIGHT, lit.get(0).getType(), name);
        }
    }

    // ---- 2. A force on an instance whose state is changing is refused, and the change then commits.

    /** A force raised on an instance: whether it would change it (not cancelled, still in its list, its current let through). */
    private record Force(String name, BiPredicate<Harness, Block> changes) {}

    @TestFactory
    List<DynamicTest> aForceReachingAnInstanceWhoseStateIsChangingIsRefusedAndTheChangeThenCommits() {
        Force piston = new Force("piston", (blocks, cell) -> pushes(cell));
        Force water = new Force("water flow", (blocks, cell) -> flows(cell, Material.WATER));
        Force entityBlast = new Force("entity explosion", this::entityExplodes);
        Force blockBlast = new Force("block explosion", this::blockExplodes);
        List<DynamicTest> tests = new ArrayList<>();
        tests.add(DynamicTest.dynamicTest("string (immovable false, fluids break, not blast resistant)", () -> changing(
            with(physics(STRING, false, "break", false, false, "deny"), LIGHT_STATES),
            cell -> { piston(cell); source(cell, Material.WATER); },
            List.of(piston, water, new Force("lava flow", (blocks, cell) -> flows(cell, Material.LAVA)), entityBlast,
                new Force("explosion terrain job", (blocks, cell) -> terrain(cell))),
            water, cell(0), root.resolve("string"))));
        tests.add(DynamicTest.dynamicTest("stair (fluids waterlog, flammable, not blast resistant)", () -> changing(
            with(physics(STAIR, true, "waterlog", false, true, "deny"), LIGHT_STATES),
            cell -> { source(cell, Material.WATER); dispenser(cell); },
            List.of(water, new Force("water bucket", (blocks, cell) -> !call(bucket(cell, Material.WATER_BUCKET)).isCancelled()),
                new Force("dispensed water", (blocks, cell) -> !call(new BlockDispenseEvent(cell.getRelative(BlockFace.SOUTH),
                    new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled()),
                new Force("fire", (blocks, cell) -> burns(cell)), blockBlast),
            new Force("fire", (blocks, cell) -> burns(cell)), cell(1), root.resolve("stair"))));
        tests.add(DynamicTest.dynamicTest("door (immovable false, redstone allow, not blast resistant)", () -> {
            MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
            changing(
            with(physics(DOOR, false, "resist", false, false, "allow"), LIGHT_STATES), this::piston,
            List.of(piston, new Force("redstone", (blocks, cell) -> {
                boolean changed = false;
                for (Block half : cells(blocks, cell)) changed |= call(new BlockRedstoneEvent(half, 0, 15)).getNewCurrent() == 15;
                return changed;
            }), entityBlast, blockBlast),
            piston, cell(2), root.resolve("door"));
        }));
        return tests;
    }

    private void changing(String config, Consumer<Block> beside, List<Force> forces, Force removal, Block cell, Path journal) throws Exception {
        try (Harness blocks = new Harness(plan(config), journal)) {
            beside.accept(cell);
            place(blocks, cell);
            // The dynamic tests share one world: what an earlier one dropped is not this one's.
            newDrops(blocks);
            List<Occurrence> seen = subscribe(blocks, Kind.STATE_CHANGED, Kind.BREAK);
            UUID player = breaker().getUniqueId();
            BlockPosition rootCell = position(cell);
            List<String> placed = data(blocks, cell);
            assertTrue(lightCells(blocks, cell).isEmpty(), "off: no light");

            EffectOperation<Changed> change = blocks.blocks.states().change(Request.set(player, rootCell, ITEM, 0, "on"));
            for (ContentBlockInstance record : records(blocks, cell)) assertEquals(ContentBlockInstance.Status.CHANGING, record.status());
            for (Force force : forces) assertFalse(force.changes().test(blocks, cell), force.name() + " while the state changes");
            // A handler after Content's that reopens a force decides (closing review: MONITOR only observes). The force stands, no
            // removal is made and each force but redstone (its one handler is at HIGHEST) records a diagnostic. Each cell is put
            // back as placed afterwards, since the explosion terrain job empties its cell once its break stands.
            List<Block> parts = cells(blocks, cell);
            // MockBukkit 1.21.4 cannot parse a tripwire's or a door's data from its string: the placed data is kept as objects.
            List<BlockData> placedData = parts.stream().map(part -> part.getBlockData().clone()).toList();
            Listener reopening = listen(reopening(parts));
            try (Diagnostics diagnostics = new Diagnostics()) {
                for (Force force : forces) {
                    assertTrue(force.changes().test(blocks, cell), force.name() + " reopened while the state changes: it stands");
                    for (int index = 0; index < parts.size(); index++) parts.get(index).setBlockData(placedData.get(index).clone(), false);
                }
                assertEquals(forces.stream().filter(force -> !force.name().equals("redstone")).count(), diagnostics.lines.size(),
                    diagnostics.lines.toString());
            } finally {
                HandlerList.unregisterAll(reopening);
            }
            assertEquals(0, blocks.blocks.physics().pending(), "no removal was made");
            assertEquals(placed, data(blocks, cell), "every cell as placed");

            // The change then commits as it would have: its cells hold its instance.
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, change);
            for (ContentBlockInstance record : records(blocks, cell)) {
                assertEquals(ContentBlockInstance.Status.COMMITTED, record.status());
                assertEquals(Optional.of("on"), record.state());
                assertEquals(1, record.stateRevision());
            }
            List<Block> lit = lightCells(blocks, cell);
            assertFalse(lit.isEmpty(), "the new state's light");
            assertEquals(List.of(Kind.STATE_CHANGED), kinds(seen), "one change, and nothing broke it");
            assertTrue(newDrops(blocks).isEmpty(), "nothing dropped");

            // Its policy governs again: the force removes the instance, and the light its state gave it, once. A change asked for
            // while that removal is under way finds no instance to change.
            assertTrue(removal.changes().test(blocks, cell), removal.name() + " once the change committed");
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(player, rootCell, ITEM, 1, "off")));
            blocks.tick();
            for (Block light : lit) assertEquals(Material.AIR, light.getType());
            assertEquals(List.of(Kind.STATE_CHANGED, Kind.BREAK), kinds(seen));
            assertNoRecords(blocks, cell);
        }
    }

    /** The runtime's reopened-change diagnostics, captured from the test logger until closed. */
    private static final class Diagnostics extends java.util.logging.Handler implements AutoCloseable {
        final List<String> lines = new ArrayList<>();

        Diagnostics() { LOGGER.addHandler(this); }

        @Override public void publish(java.util.logging.LogRecord record) {
            if (record.getMessage() != null && record.getMessage().contains("against their policy")) lines.add(record.getMessage());
        }

        @Override public void flush() {}

        @Override public void close() { LOGGER.removeHandler(this); }
    }

    /** Protection's opposite: a later handler reopening every force Content refuses at {@code HIGHEST}. */
    private static Listener reopening(List<Block> parts) {
        return new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void bucket(PlayerBucketEmptyEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void dispense(BlockDispenseEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void redstone(BlockRedstoneEvent event) { event.setNewCurrent(15); }
            @EventHandler(priority = EventPriority.HIGHEST) public void piston(BlockPistonExtendEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void fluid(BlockFromToEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void burn(BlockBurnEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void breaking(BlockBreakEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGHEST) public void entityBlast(EntityExplodeEvent event) { readd(event.blockList()); }
            @EventHandler(priority = EventPriority.HIGHEST) public void blockBlast(BlockExplodeEvent event) { readd(event.blockList()); }

            private void readd(List<Block> list) {
                for (Block part : parts) if (!list.contains(part)) list.add(part);
            }
        };
    }

    // ---- 3. Physics tolerance and state overrides are one governing check.

    @Test
    void physicsToleranceAndStateOverridesAreOneGoverningCheck() throws Exception {
        UUID player = breaker().getUniqueId();
        // Water the trapdoor's physics lets in, and the open its states set: one instance, changed while waterlogged.
        Block hatch = cell(0);
        try (Harness blocks = new Harness(plan(with(physics(TRAPDOOR, true, "waterlog", true, false, "deny"), OPEN_STATES)),
            root.resolve("wet"))) {
            place(blocks, hatch);
            assertTrue(flows(hatch, Material.WATER), "its policy lets water in");
            waterlog(hatch, true);
            assertTrue(blocks.blocks.events().at(position(hatch)).isPresent(), "waterlogged, still its instance");
            EffectOperation<Changed> opened = blocks.blocks.states().change(Request.set(player, position(hatch), ITEM, 0, "open"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, opened);
            assertTrue(((Openable) hatch.getBlockData()).isOpen(), "the state's open");
            assertTrue(((Waterlogged) hatch.getBlockData()).isWaterlogged(), "and the water its physics let in");
            ContentBlockInstance open = blocks.blocks.at(position(hatch)).orElseThrow();
            // The new fingerprint is made from the record, never read from the cell: the state's open, the placement's dry flag.
            assertTrue(open.fingerprint().contains("open=true") && open.fingerprint().contains("waterlogged=false"), open.fingerprint());
            assertTrue(blocks.blocks.events().at(position(hatch)).isPresent(), "governed in its new state, waterlogged");
            assertFalse(open.light().isEmpty(), "the open state's light");
            assertEquals(0, call(new BlockRedstoneEvent(hatch, 0, 15)).getNewCurrent(), "redstone never overrides the state's open");
            EffectOperation<Changed> closed = blocks.blocks.states().change(Request.set(player, position(hatch), ITEM, 1, "closed"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, closed);
            assertFalse(((Openable) hatch.getBlockData()).isOpen());
            assertTrue(((Waterlogged) hatch.getBlockData()).isWaterlogged());
            assertTrue(blocks.blocks.at(position(hatch)).orElseThrow().light().isEmpty());
        }

        // The same trapdoor under fluids resist: water it never let in leaves a cell that is not its instance, whatever its state.
        Block dry = cell(1);
        try (Harness blocks = new Harness(plan(with(TRAPDOOR, OPEN_STATES)), root.resolve("dry"))) {
            place(blocks, dry);
            waterlog(dry, true);
            assertTrue(blocks.blocks.events().at(position(dry)).isEmpty());
            // Ticket 11: a change no event reported, read live: conflicted while it lasts, its instance again once drained.
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(dry).kind());
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(player, position(dry), ITEM, 0, "open")));
            waterlog(dry, false);
            EffectOperation<Changed> opened = blocks.blocks.states().change(Request.set(player, position(dry), ITEM, 0, "open"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, opened);
        }

        // A door whose physics lets redstone open it, with states that change only its light: opened by redstone, changed, the
        // same instance, and its light goes with its break. (Reported skipped from here on a lane whose double misnames door halves.)
        MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
        Block gate = cell(2);
        try (Harness blocks = new Harness(plan(with(physics(DOOR, true, "resist", true, false, "allow"), LIGHT_STATES)),
            root.resolve("door"))) {
            place(blocks, gate);
            List<Block> halves = cells(blocks, gate);
            for (Block half : halves) assertEquals(15, call(new BlockRedstoneEvent(half, 0, 15)).getNewCurrent(), "its policy lets redstone open it");
            for (Block half : halves) openAndPower(half, true);
            assertTrue(blocks.blocks.events().at(position(gate)).isPresent());
            EffectOperation<Changed> on = blocks.blocks.states().change(Request.set(player, position(gate), ITEM, 0, "on"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, on);
            for (Block half : halves) assertTrue(((Openable) half.getBlockData()).isOpen(), "redstone's open stays: the state is the light's");
            List<Block> lit = lightCells(blocks, gate);
            assertFalse(lit.isEmpty());
            for (Block half : halves) openAndPower(half, false);
            assertTrue(blocks.blocks.events().at(position(gate)).isPresent(), "closed again by redstone, in its state");
            assertTrue(breaker().breakBlock(gate));
            blocks.tick();
            for (Block light : lit) assertEquals(Material.AIR, light.getType());
            assertNoRecords(blocks, gate);
        }
    }

    @Test
    void aSlabJoinsOnlyWhileItsProfileGovernsItItsPhysicsIncluded() throws Exception {
        String resist = ContentBlockDoorSlabShapesTest.SLAB;
        String waterlog = physics(resist, true, "waterlog", true, false, "deny");
        int index = 0;
        for (boolean tolerated : new boolean[] {true, false}) {
            Block slab = cell(index++);
            try (Harness blocks = new Harness(plan(tolerated ? waterlog : resist), root.resolve("slab-" + tolerated))) {
                place(blocks, slab);
                waterlog(slab, true);
                PlayerMock player = player(blocks.stack(2), 180);
                // A slab of the same Item aimed at the single slab's cell joins it only while its profile governs it: under
                // fluids resist a waterlogged slab is not the block placed, so its cell is simply occupied.
                ContentBlockRuntime.Placement placement = blocks.blocks.place(player, EquipmentSlot.HAND,
                    player.getInventory().getItemInMainHand(), slab.getRelative(BlockFace.DOWN), BlockFace.UP, CENTRE_TOP);
                assertEquals(tolerated ? ContentBlockRuntime.Placement.RESERVED : ContentBlockRuntime.Placement.OCCUPIED, placement);
                blocks.settle();
                ContentBlockInstance record = blocks.blocks.at(position(slab)).orElseThrow();
                assertEquals(tolerated ? 2 : 1, ContentBlockDoorSlabShapes.units(record), record.fingerprint());
            }
        }
    }

    // ---- 4. Redstone allow and a state overriding open are refused together.

    @Test
    void redstoneAllowAndAStateOverridingOpenAreRefusedTogetherAtTheContractAndTheRecord() throws Exception {
        String allowed = physics(TRAPDOOR, true, "resist", true, false, "allow");
        String[][] refused = {
            {with(allowed, OPEN_STATES), "redstone already opens and closes it"},
            // Where both would open it, the native use is the reason given.
            {with(allowed.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), OPEN_STATES), "native use already opens and closes it"},
        };
        for (String[] invalid : refused) {
            String message = assertThrows(InvalidRuntimeResourceException.class, () -> plan(invalid[0]), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\.config\\.states\\[0]\\.state\\.open:.*" + invalid[1] + ".*"), message);
        }
        // Accepted: light-only states under redstone allow (a trapdoor's, a door's), open states under redstone deny, and a bulb's
        // lit states under its native redstone, as Ticket 10 left it.
        for (String config : List.of(with(allowed, LIGHT_STATES), with(TRAPDOOR, OPEN_STATES),
            with(physics(DOOR, true, "resist", true, false, "allow"), LIGHT_STATES), ContentBlockStatesTest.BULB)) {
            assertDoesNotThrow(() -> profile(config), config);
        }
        ContentBlockProfile bulb = profile(ContentBlockStatesTest.BULB);
        assertEquals(Redstone.ALLOW, bulb.physics().redstone());
        assertEquals("true", bulb.states().state("on").orElseThrow().overrides().get("lit"));

        // The record refuses the same without the target, and keeps a bulb's lit states under its native redstone.
        var allow = new ContentBlockPhysicsPolicy(true, Fluids.RESIST, true, false, Redstone.ALLOW);
        ContentBlockProfile hatch = profile(with(TRAPDOOR, OPEN_STATES));
        String reason = assertThrows(IllegalArgumentException.class, () -> withPhysics(hatch, allow)).getMessage();
        assertTrue(reason.contains("redstone"), reason);
        assertDoesNotThrow(() -> withPhysics(profile(with(TRAPDOOR, LIGHT_STATES)), allow));
        assertDoesNotThrow(() -> withPhysics(bulb, bulb.physics()));
        // Physics stays the record's last component.
        var components = ContentBlockProfile.class.getRecordComponents();
        assertEquals("physics", components[components.length - 1].getName());
    }

    private static ContentBlockProfile withPhysics(ContentBlockProfile profile, ContentBlockPhysicsPolicy physics) {
        return new ContentBlockProfile(profile.id(), profile.shape(), profile.orientation(), profile.backing(), profile.state(),
            profile.faces(), profile.supportFilters(), profile.breaking(), profile.interactions(), profile.nativeUse(), profile.states(),
            profile.revision(), profile.mergeable(), physics);
    }

    // ---- 5. A light cell is never an owned cell.

    @Test
    void lightCellsAreNeverOwnedSoEveryForceMayFillThemAndWhatFillsThemIsReleasedNeverOverwritten() throws Exception {
        Block cell = cell(0);
        try (Harness blocks = new Harness(plan(with(STONE, "\"light\":12")), root.resolve("glowing"))) {
            place(blocks, cell);
            Block north = cell.getRelative(BlockFace.NORTH);
            Block east = cell.getRelative(BlockFace.EAST);
            Block south = cell.getRelative(BlockFace.SOUTH);
            Block west = cell.getRelative(BlockFace.WEST);
            Block up = cell.getRelative(BlockFace.UP);
            List<Block> lit = List.of(north, east, south, west, up);
            assertEquals(lit.stream().map(ContentBlockPhysicsStatesTest::position).toList(),
                blocks.blocks.at(position(cell)).orElseThrow().light().cells());
            for (Block light : lit) {
                assertEquals(Material.LIGHT, light.getType());
                assertFalse(blocks.blocks.guards(light), "a light cell is not an owned cell");
                assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(light)));
            }

            // Fluids flow into it, as into any replaceable block.
            Block fluid = north.getRelative(BlockFace.NORTH);
            fluid.setType(Material.WATER);
            assertFalse(call(new BlockFromToEvent(fluid, north)).isCancelled(), "water flows into a light cell");
            fluid.setType(Material.LAVA);
            assertFalse(call(new BlockFromToEvent(fluid, north)).isCancelled(), "lava flows into a light cell");
            // Buckets and dispensers empty into it.
            assertFalse(call(bucket(east, Material.WATER_BUCKET)).isCancelled());
            assertFalse(call(bucket(east, Material.LAVA_BUCKET)).isCancelled());
            Block dispenser = up.getRelative(BlockFace.SOUTH);
            dispenser.setType(Material.DISPENSER);
            assertFalse(call(new BlockDispenseEvent(dispenser, new ItemStack(Material.LAVA_BUCKET), new Vector())).isCancelled());
            // A piston pushes a block into it, or destroys it.
            Block pushed = west.getRelative(BlockFace.WEST);
            pushed.setType(Material.COBBLESTONE);
            assertFalse(call(new BlockPistonExtendEvent(pushed.getRelative(BlockFace.WEST), List.of(pushed), BlockFace.EAST)).isCancelled());
            Block piston = south.getRelative(BlockFace.WEST);
            piston.setType(Material.PISTON);
            assertFalse(call(new BlockPistonExtendEvent(piston, List.of(south), BlockFace.EAST)).isCancelled());
            // Paper's own drops of it stand, an explosion keeps it in its list, and fire is not refused there.
            assertEquals(1, call(new BlockBreakBlockEvent(south, piston, new ArrayList<>(List.of(new ItemStack(Material.STICK))))).getDrops().size());
            assertTrue(call(new EntityExplodeEvent(bystander(), up.getLocation(), new ArrayList<>(List.of(up)), 4, ExplosionResult.DESTROY))
                .blockList().contains(up));
            assertFalse(call(new BlockIgniteEvent(up, BlockIgniteEvent.IgniteCause.SPREAD, (Entity) null)).isCancelled());
            assertFalse(call(new BlockBurnEvent(up, null)).isCancelled());
            // The instance itself still refuses them.
            assertTrue(call(new BlockFromToEvent(north, cell)).isCancelled());

            // What Paper then makes: lava in one, a pushed block in another, a bucket's lava in a third; and where the target has
            // waterlogged light, water in the fourth.
            north.setType(Material.LAVA);
            west.setType(Material.COBBLESTONE);
            east.setType(Material.LAVA);
            boolean wet = up.getBlockData() instanceof Waterlogged;
            if (wet) waterlog(up, true);
            Block unrelated = cell.getRelative(BlockFace.EAST, 3);
            unrelated.setType(Material.LIGHT);
            assertTrue(breaker().breakBlock(cell));
            blocks.tick();
            assertEquals(Material.LAVA, north.getType(), "released, never overwritten");
            assertEquals(Material.COBBLESTONE, west.getType());
            assertEquals(Material.LAVA, east.getType());
            assertEquals(Material.AIR, south.getType(), "its own light still goes");
            assertEquals(wet ? Material.WATER : Material.AIR, up.getType(), "removing waterlogged light leaves the water");
            assertEquals(Material.LIGHT, unrelated.getType());
            assertNoRecords(blocks, cell);
        }
    }

    @Test
    void aStateChangeReleasesALightCellAFluidFilledAndNeverLightsItAgain() throws Exception {
        Block lantern = cell(0);
        try (Harness blocks = new Harness(plan(ContentBlockStatesTest.LANTERN), root.resolve("lantern"))) {
            place(blocks, lantern);
            UUID player = breaker().getUniqueId();
            EffectOperation<Changed> on = blocks.blocks.states().change(Request.set(player, position(lantern), ITEM, 0, "on"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, on);
            List<Block> lit = lightCells(blocks, lantern);
            assertEquals(5, lit.size());
            Block flooded = lit.get(0);
            Block source = flooded.getRelative(BlockFace.NORTH);
            source.setType(Material.LAVA);
            assertFalse(call(new BlockFromToEvent(source, flooded)).isCancelled());
            flooded.setType(Material.LAVA);

            EffectOperation<Changed> off = blocks.blocks.states().change(Request.set(player, position(lantern), ITEM, 1, "off"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, off);
            assertEquals(Material.LAVA, flooded.getType(), "released, never overwritten");
            assertTrue(blocks.blocks.at(position(lantern)).orElseThrow().light().isEmpty());
            for (Block other : lit.subList(1, lit.size())) assertEquals(Material.AIR, other.getType());

            EffectOperation<Changed> again = blocks.blocks.states().change(Request.set(player, position(lantern), ITEM, 2, "on"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, again);
            assertFalse(blocks.blocks.at(position(lantern)).orElseThrow().light().cells().contains(position(flooded)));
            assertEquals(Material.LAVA, flooded.getType());
        }
    }

    // ---- Forces.

    /** A piston west of the cell, placed before the instance so no light takes its cell. */
    private void piston(Block cell) { cell.getRelative(BlockFace.WEST).setType(Material.PISTON); }

    private boolean pushes(Block cell) {
        return !call(new BlockPistonExtendEvent(cell.getRelative(BlockFace.WEST), List.of(cell), BlockFace.EAST)).isCancelled();
    }

    /** A fluid source north of the cell. */
    private static Block source(Block cell, Material fluid) {
        Block source = cell.getRelative(BlockFace.NORTH);
        source.setType(fluid);
        return source;
    }

    private boolean flows(Block cell, Material fluid) { return !call(new BlockFromToEvent(source(cell, fluid), cell)).isCancelled(); }

    /** A dispenser south of the cell, facing it (a dispenser faces north by default). */
    private static void dispenser(Block cell) { cell.getRelative(BlockFace.SOUTH).setType(Material.DISPENSER); }

    private PlayerBucketEmptyEvent bucket(Block cell, Material bucket) {
        return new PlayerBucketEmptyEvent(bystander(), cell, cell, BlockFace.UP, bucket, new ItemStack(bucket), EquipmentSlot.HAND);
    }

    private boolean entityExplodes(Harness blocks, Block cell) {
        List<Block> parts = cells(blocks, cell);
        return call(new EntityExplodeEvent(bystander(), cell.getLocation(), new ArrayList<>(parts), 4, ExplosionResult.DESTROY))
            .blockList().containsAll(parts);
    }

    private boolean blockExplodes(Harness blocks, Block cell) {
        List<Block> parts = cells(blocks, cell);
        Block origin = cell.getRelative(BlockFace.SOUTH, 3);
        return call(new BlockExplodeEvent(origin, origin.getState(), new ArrayList<>(parts), 4, ExplosionResult.DESTROY_WITH_DECAY))
            .blockList().containsAll(parts);
    }

    /** World's ProtectedBlockBreak#blast: a BlockBreakEvent as the player inside an explosive impact's frame, then air. */
    private boolean terrain(Block cell) {
        PlayerMock player = breaker();
        return AbilityCausation.within(BLAST, () -> {
            BlockBreakEvent event = call(new BlockBreakEvent(cell, player));
            if (event.isCancelled()) return false;
            cell.setType(Material.AIR);
            return true;
        });
    }

    private boolean burns(Block cell) { return !call(new BlockBurnEvent(cell, null)).isCancelled(); }

    private static void waterlog(Block cell, boolean wet) {
        BlockData data = cell.getBlockData().clone();
        ((Waterlogged) data).setWaterlogged(wet);
        cell.setBlockData(data, false);
    }

    private static void openAndPower(Block cell, boolean on) {
        BlockData data = cell.getBlockData().clone();
        ((Openable) data).setOpen(on);
        ((Powerable) data).setPowered(on);
        cell.setBlockData(data, false);
    }

    // ---- Fixtures.

    private static ContentPlan plan(String config) throws Exception {
        return ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(config));
    }

    private static ContentBlockProfile profile(String config) throws Exception {
        return plan(config).capability(KEY, ContentBlockProfile.class).orElseThrow();
    }

    /** Placed from the top of a stone support by a player facing north; every cell of the instance committed. */
    private void place(Harness blocks, Block cell) {
        Block support = cell.getRelative(BlockFace.DOWN);
        support.setType(Material.STONE);
        click(player(blocks.stack(1), 180), support, BlockFace.UP);
        blocks.settle();
        for (Block part : cells(blocks, cell))
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(part)).orElseThrow().status(), "placed");
    }

    /** The instance's cells from {@code cell}: a door's two halves, one cell for every other shape. */
    private static List<Block> cells(Harness blocks, Block cell) {
        ContentBlockInstance record = blocks.blocks.at(position(cell)).orElse(null);
        if (record == null) return List.of(cell);
        List<Block> cells = new ArrayList<>();
        for (BlockPosition at : ContentBlockDoorSlabShapes.cells(record)) cells.add(cell.getWorld().getBlockAt(at.x(), at.y(), at.z()));
        return cells;
    }

    private static List<ContentBlockInstance> records(Harness blocks, Block cell) {
        return cells(blocks, cell).stream().map(part -> blocks.blocks.at(position(part)).orElseThrow()).toList();
    }

    private static List<String> data(Harness blocks, Block cell) {
        return cells(blocks, cell).stream().map(part -> part.getBlockData().getAsString()).toList();
    }

    /** The light cells the root's record lists. */
    private static List<Block> lightCells(Harness blocks, Block cell) {
        return blocks.blocks.at(position(cell)).orElseThrow().light().cells().stream()
            .map(at -> cell.getWorld().getBlockAt(at.x(), at.y(), at.z())).toList();
    }

    /** Every record gone once the journal has written it: the cells are vanilla again, nothing orphaned. */
    private void assertNoRecords(Harness blocks, Block cell) {
        blocks.settle();
        for (Block part : List.of(cell, cell.getRelative(BlockFace.UP)))
            assertTrue(blocks.blocks.at(position(part)).isEmpty(), "no orphan record at " + position(part));
        assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(cell)));
        assertEquals(0, blocks.blocks.health().cached());
        assertEquals(0, blocks.blocks.physics().pending());
    }

    private static List<Occurrence> subscribe(Harness blocks, Kind... kinds) {
        List<Occurrence> seen = new ArrayList<>();
        for (Kind kind : kinds) blocks.blocks.events().subscribe(kind, ITEM, seen::add);
        return seen;
    }

    private static List<Kind> kinds(List<Occurrence> seen) { return seen.stream().map(Occurrence::kind).toList(); }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = operation.getCompletion().toCompletableFuture().getNow(null);
        assertNotNull(changed, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    /** The items dropped since the last call. */
    private List<String> newDrops(Harness blocks) {
        List<String> found = new ArrayList<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            ItemStack stack = item.getItemStack();
            String key = blocks.items.itemKey(stack);
            found.add((key != null ? key : stack.getType().getKey().toString()) + " x" + stack.getAmount());
        }
        return found;
    }

    private PlayerMock bystander() { return player(null, 0); }

    /** A survival player with a stick in hand (MockBukkit's empty hand has no item meta to ask about enchantments). */
    private PlayerMock breaker() { return player(new ItemStack(Material.STICK), 0); }

    private PlayerMock player(ItemStack held, float yaw) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 100, 0.5, yaw, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private void click(Player player, Block clicked, BlockFace face) {
        call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND, CENTRE_TOP));
    }

    private Listener listen(Listener listener) {
        server.getPluginManager().registerEvents(listener, plugin);
        return listener;
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    /** The runtime with all three of its listeners and its journal on a queue of disk work; later ticks are the server scheduler's. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final List<Listener> listeners;

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(directory, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            blocks.breaks().recognizeExplosionTerrain(BLAST::equals);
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

        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        @Override public void close() {
            listeners.forEach(HandlerList::unregisterAll);
            blocks.close();
            journal.retire();
            io.runAll();
        }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private final class QueuedMain implements MainThread {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(plugin, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(plugin, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /** Paper makes a drop's {@code Item} without adding it; MockBukkit cannot add one later. This world does both. */
    private final class DropWorld extends WorldMock {
        @Override public <T extends org.bukkit.entity.Entity> T createEntity(Location location, Class<T> type) {
            if (type != Item.class) return super.createEntity(location, type);
            ItemEntityMock item = new ItemEntityMock(server, UUID.randomUUID(), new ItemStack(Material.STONE));
            item.setLocation(location);
            return type.cast(item);
        }

        @Override public <T extends org.bukkit.entity.Entity> T addEntity(T entity) {
            server.registerEntity((EntityMock) entity);
            return entity;
        }
    }
}
