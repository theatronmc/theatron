package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import io.papermc.paper.event.block.BlockBreakBlockEvent;
import org.bukkit.Bukkit;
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
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFertilizeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockGrowEvent;
import org.bukkit.event.block.BlockIgniteEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.block.BlockSpreadEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.TestFactory;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EndermanMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.FallingBlockMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.entity.RavagerMock;
import org.mockbukkit.mockbukkit.entity.WitherMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.lang.reflect.Method;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.logging.Logger;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Ticket 134.09 on actual world cells: every shape under every native force, through the real event Paper raises for it,
 * meets its profile's {@code physics} policy. The defaults keep every instance exactly as placed while a vanilla block of
 * the same backing is left to vanilla, with one exception: an explosion destroys a non-resistant instance by default
 * (2026-09-11, matching Oraxen and vanilla), so entity/block explosions and the explosion terrain job are proven under
 * "explosions" below rather than in the generic default matrix. Every other opt-in (a piston destroying a string, chorus
 * or door; water or lava washing a string or chorus away; water waterlogging a stair, slab, trapdoor or grate; blast
 * resistance opting an instance out; fire; redstone opening a door or trapdoor) removes the instance exactly once, with
 * the drops its cause gives and one BREAK, or keeps its identity.
 *
 * <p>MockBukkit runs no pistons, fluids, fire, explosions or redstone: each test raises the event Paper raises and, where the
 * force stands, makes the change Paper makes after it (the explosion finds air; Paper's own drops arrive in its
 * {@code BlockBreakBlockEvent}). The real tick-driven behaviour is Sprint 135's live evidence. MockBukkit 1.21.4 has no door
 * data, so this test's server is {@link ContentBlockDoorSlabShapesTest.DoorServer}; a state MockBukkit cannot represent on a
 * target is skipped there by name.
 */
@org.junit.jupiter.api.Timeout(300)
final class ContentBlockPhysicsTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final Logger LOGGER = Logger.getLogger("content-block-physics-test");
    private static final String DROP = ContentBlockProfileContractTest.DROP_DEFAULTS;
    /** One gravel, whatever the tool: every shape here without a fallback of its own. */
    private static final String FALLBACK = "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":[{\"material\":"
        + "\"minecraft:gravel\",\"amountMin\":1,\"amountMax\":1," + DROP + "}]}";
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);

    /** One shape as placed here: its profile, the block it is placed on, and its fallback's drops. */
    private record Shape(String name, String config, Material support, String fallback) {}

    private static String withFallback(String config) {
        return config.replace("\"breakRules\":[]", "\"breakRules\":[],\"breakFallback\":" + FALLBACK);
    }

    /** Every Sprint 134 shape, each with its default physics (the published form states every policy). */
    private static List<Shape> shapes() {
        return List.of(
            new Shape("full", withFallback(ContentBlockProfileContractTest.STONE), Material.STONE, "minecraft:gravel x1"),
            new Shape("stair", withFallback(ContentBlockProfileContractTest.STAIR), Material.STONE, "minecraft:gravel x1"),
            new Shape("slab", ContentBlockDoorSlabShapesTest.SLAB, Material.STONE, "minecraft:stick x1"),
            new Shape("door", ContentBlockDoorSlabShapesTest.DOOR, Material.STONE, "minecraft:stick x3"),
            new Shape("trapdoor", withFallback(ContentBlockProfileContractTest.TRAPDOOR), Material.STONE, "minecraft:gravel x1"),
            new Shape("grate", withFallback(ContentBlockProfileContractTest.GRATE), Material.STONE, "minecraft:gravel x1"),
            new Shape("bulb", withFallback(ContentBlockProfileContractTest.shaped("bulb", "fixed", "minecraft:waxed_copper_bulb",
                "{\"lit\":\"false\",\"powered\":\"false\"}")), Material.STONE, "minecraft:gravel x1"),
            new Shape("string", ContentBlockSupportShapesTest.STRING, Material.STONE, "minecraft:feather x2"),
            new Shape("chorus", ContentBlockSupportShapesTest.CHORUS, Material.END_STONE, "minecraft:purple_dye x1"));
    }

    private static Shape shape(String name) {
        return shapes().stream().filter(shape -> shape.name().equals(name)).findFirst().orElseThrow();
    }

    /** {@code shape} with one physics policy restated. */
    private static Shape with(Shape shape, String from, String to) {
        return new Shape(shape.name(), ContentBlockProfileContractTest.withPhysics(shape.config(), from, to), shape.support(), shape.fallback());
    }

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new ContentBlockDoorSlabShapesTest.DoorServer());
        plugin = MockBukkit.createMockPlugin("TheatronBlockPhysics");
        world = new DropWorld();
        world.setName("physics");
        server.addWorld(world);
        for (int x = 0; x < 4; x++) for (int z = 0; z < 7; z++) world.loadChunk(x, z);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Every shape × every force, by default: the instance stays as placed, its vanilla twin is left to vanilla.
    // Entity/block explosions and the explosion terrain job are deliberately not here: their default is to remove the
    // instance (blastResistant defaults to false), so "stays as placed" does not hold for them — see "Explosions" below.

    /**
     * One native force: its event raised on a cell, answering whether the force would change the cell (the event not
     * cancelled, the cell still in its list, the current let through). {@code nativeFor} names the shapes whose default
     * keeps the native behaviour (a bulb's redstone).
     */
    private record Force(String name, String policy, Set<String> nativeFor, Function<Block, Boolean> changes) {
        Force(String name, String policy, Function<Block, Boolean> changes) { this(name, policy, Set.of(), changes); }
    }

    private List<Force> forces() {
        return List.of(
            new Force("piston push", "immovable: refused", cell ->
                !call(new BlockPistonExtendEvent(cell.getRelative(BlockFace.WEST), List.of(cell), BlockFace.EAST)).isCancelled()),
            new Force("piston pull", "immovable: refused", cell ->
                !call(new BlockPistonRetractEvent(cell.getRelative(BlockFace.WEST, 2), List.of(cell), BlockFace.WEST)).isCancelled()),
            new Force("water flow", "fluids resist: refused", cell -> !call(new BlockFromToEvent(source(cell, Material.WATER), cell)).isCancelled()),
            new Force("lava flow", "fluids resist: refused", cell -> !call(new BlockFromToEvent(source(cell, Material.LAVA), cell)).isCancelled()),
            new Force("water bucket", "fluids resist: refused", cell -> !call(new PlayerBucketEmptyEvent(bystander(), cell, cell, BlockFace.UP,
                Material.WATER_BUCKET, new ItemStack(Material.WATER_BUCKET), EquipmentSlot.HAND)).isCancelled()),
            new Force("dispensed water", "fluids resist: refused", cell ->
                !call(new BlockDispenseEvent(dispenser(cell), new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled()),
            new Force("dispensed lava", "refused", cell ->
                !call(new BlockDispenseEvent(dispenser(cell), new ItemStack(Material.LAVA_BUCKET), new Vector())).isCancelled()),
            new Force("fire burn", "not flammable: refused", cell -> !call(new BlockBurnEvent(cell, null)).isCancelled()),
            new Force("ignition", "refused", cell -> !call(new BlockIgniteEvent(cell, BlockIgniteEvent.IgniteCause.SPREAD, (Entity) null)).isCancelled()),
            new Force("redstone", "redstone deny: current held", Set.of("bulb"), cell -> call(new BlockRedstoneEvent(cell, 0, 15)).getNewCurrent() == 15),
            new Force("enderman", "refused", cell -> !call(new EntityChangeBlockEvent(new EndermanMock(server, UUID.randomUUID()), cell,
                Material.AIR.createBlockData())).isCancelled()),
            new Force("ravager", "refused", cell -> !call(new EntityChangeBlockEvent(new RavagerMock(server, UUID.randomUUID()), cell,
                Material.AIR.createBlockData())).isCancelled()),
            new Force("wither", "refused", cell -> !call(new EntityChangeBlockEvent(new WitherMock(server, UUID.randomUUID()), cell,
                Material.AIR.createBlockData())).isCancelled()),
            new Force("falling block", "refused", cell -> !call(new EntityChangeBlockEvent(new FallingBlockMock(server, UUID.randomUUID()), cell,
                Material.SAND.createBlockData())).isCancelled()),
            new Force("fade", "refused", cell -> !call(new BlockFadeEvent(cell, cell.getState())).isCancelled()),
            new Force("form (weathering)", "refused", cell -> !call(new BlockFormEvent(cell, cell.getState())).isCancelled()),
            new Force("grow", "refused", cell -> !call(new BlockGrowEvent(cell, cell.getState())).isCancelled()),
            new Force("spread", "refused", cell -> !call(new BlockSpreadEvent(cell, cell.getRelative(BlockFace.NORTH), cell.getState())).isCancelled()),
            new Force("bone meal", "left out of the list", cell -> call(new BlockFertilizeEvent(cell.getRelative(BlockFace.NORTH), bystander(),
                new ArrayList<>(List.of(cell.getState())))).getBlocks().stream().anyMatch(state -> state.getBlock().equals(cell))));
    }

    /** The explosive impact frame World's terrain job breaks in (Ticket 03's recognition seam). */
    private static final AbilityCausation BLAST = new AbilityCausation(UUID.randomUUID(), 1, Optional.of("theatron:test.explosive"),
        Optional.empty(), Optional.empty());

    @TestFactory
    List<DynamicTest> everyShapeUnderEveryForceStaysAsPlacedByDefaultWhileItsVanillaTwinDoesNot() {
        List<Shape> shapes = shapes();
        List<Force> forces = forces();
        List<DynamicTest> tests = new ArrayList<>();
        for (int s = 0; s < shapes.size(); s++) {
            for (int f = 0; f < forces.size(); f++) {
                Shape shape = shapes.get(s);
                Force force = forces.get(f);
                int x = 2 + s * 5;
                int z = 2 + f * 5;
                Path journal = root.resolve(shape.name() + "-" + f);
                tests.add(DynamicTest.dynamicTest(shape.name() + " × " + force.name() + " → " + (force.nativeFor().contains(shape.name())
                    ? "native" : force.policy()), () -> {
                        if (shape.name().equals("door")) MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
                        stays(shape, force, world.getBlockAt(x, 64, z), journal);
                    }));
            }
        }
        return tests;
    }

    private void stays(Shape shape, Force force, Block cell, Path journal) throws Exception {
        try (Harness blocks = new Harness(plan(shape.config()), journal)) {
            place(blocks, shape, cell);
            blocks.blocks.breaks().recognizeExplosionTerrain(BLAST::equals);
            Block twin = cell.getRelative(BlockFace.EAST, 2);
            twin.setType(cell.getType());
            List<ContentBlockInstance> before = records(blocks, cell);
            List<String> states = states(cell);
            boolean nativeHere = force.nativeFor().contains(shape.name());

            assertEquals(nativeHere, force.changes().apply(cell), "the owned cell");
            assertTrue(force.changes().apply(twin), "its vanilla twin");
            blocks.tick();

            assertEquals(states, states(cell), "the cell as placed");
            assertEquals(before, records(blocks, cell), "the same records, committed");
            assertEquals(0, blocks.blocks.physics().pending());
            assertTrue(newDrops(blocks).isEmpty(), "nothing dropped");
        }
    }

    // ---- Pistons.

    @Test
    void aPistonDestroysAStringOrChorusThatIsNotImmovableOnceWithItsFallbackAndOneBreak() throws Exception {
        pistonDestroys("string", 0);
        pistonDestroys("chorus", 1);
    }

    /** Its own test so a lane whose double misnames door halves reports this case skipped, not the whole family. */
    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#doorHalfNames")
    void aPistonDestroysADoorThatIsNotImmovableOnceWithItsFallbackAndOneBreak() throws Exception {
        pistonDestroys("door", 2);
    }

    private void pistonDestroys(String name, int index) throws Exception {
        {
            Shape shape = with(shape(name), "\"immovable\":true", "\"immovable\":false");
            Block cell = world.getBlockAt(2 + index * 6, 64, 2);
            try (Harness blocks = new Harness(plan(shape.config()), root.resolve(name))) {
                place(blocks, shape, cell);
                List<Occurrence> seen = breaks(blocks);
                Block piston = cell.getRelative(BlockFace.WEST);
                // Paper's list holds what it destroys: the cell stands in it, and the move is let through.
                BlockPistonExtendEvent push = call(new BlockPistonExtendEvent(piston, List.of(cell), BlockFace.EAST));
                assertFalse(push.isCancelled(), name);
                assertTrue(cell.getType().isAir(), name + ": the instance's cells are air before Paper destroys the cell");
                if (name.equals("door")) assertTrue(cell.getRelative(BlockFace.UP).getType().isAir(), "and the door's other half");
                // Paper's own drops of the cell, from the state it captured before the event, never drop.
                BlockBreakBlockEvent paperDrops = call(new BlockBreakBlockEvent(cell, piston, new ArrayList<>(List.of(new ItemStack(Material.STRING)))));
                assertTrue(paperDrops.getDrops().isEmpty(), name);
                // A second force in the same tick finds the removal under way: refused.
                assertTrue(call(new BlockPistonExtendEvent(piston, List.of(cell), BlockFace.EAST)).isCancelled(), name + ": once");
                blocks.tick();
                assertEquals(List.of(shape.fallback()), newDrops(blocks), name + ": the fallback, once");
                assertEquals(1, seen.size(), name + ": one BREAK");
                assertTrue(seen.get(0).playerId().isEmpty(), "nobody broke it");
                assertNoRecords(blocks, cell);
                blocks.tick();
                assertTrue(newDrops(blocks).isEmpty(), name + ": never twice");
                // A vanilla block of the same backing is Paper's: its drops stand.
                Block vanilla = cell.getRelative(BlockFace.NORTH, 2);
                vanilla.setType(Material.TRIPWIRE);
                assertEquals(1, call(new BlockBreakBlockEvent(vanilla, piston, new ArrayList<>(List.of(new ItemStack(Material.STRING)))))
                    .getDrops().size());
            }
        }
    }

    @Test
    void aPistonNeverPushesAnythingIntoAPlacementsReservation() throws Exception {
        try (Harness blocks = new Harness(plan(withFallback(ContentBlockProfileContractTest.STONE)), root.resolve("reserved"))) {
            Block cell = world.getBlockAt(4, 64, 4);
            cell.getRelative(BlockFace.DOWN).setType(Material.STONE);
            click(player(blocks.stack(1), 180), cell.getRelative(BlockFace.DOWN), BlockFace.UP);
            // The journal has not written the reservation yet: the cell is air, and owned.
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(cell)));
            Block pushed = cell.getRelative(BlockFace.WEST);
            pushed.setType(Material.COBBLESTONE);
            Block piston = pushed.getRelative(BlockFace.WEST);
            assertTrue(call(new BlockPistonExtendEvent(piston, List.of(pushed), BlockFace.EAST)).isCancelled(), "a block pushed into it");
            assertTrue(call(new BlockPistonExtendEvent(pushed, List.of(), BlockFace.EAST)).isCancelled(), "a piston's head extending into it");
            // Pushing the same block anywhere else is vanilla's.
            assertFalse(call(new BlockPistonExtendEvent(piston, List.of(pushed), BlockFace.NORTH)).isCancelled());
            blocks.settle();
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(cell)).orElseThrow().status(), "the placement stands");
        }
    }

    // ---- Fluids, buckets and dispensers.

    @Test
    void waterWashesAStringOrChorusThatBreaksAwayWithItsFallbackAndLavaBurnsItWithout() throws Exception {
        int index = 0;
        for (String name : List.of("string", "chorus")) {
            Shape shape = with(shape(name), "\"fluids\":\"resist\"", "\"fluids\":\"break\"");
            for (Material fluid : List.of(Material.WATER, Material.LAVA)) {
                Block cell = world.getBlockAt(2 + index * 6, 64, 2);
                index++;
                try (Harness blocks = new Harness(plan(shape.config()), root.resolve(name + "-" + fluid))) {
                    place(blocks, shape, cell);
                    List<Occurrence> seen = breaks(blocks);
                    Block source = source(cell, fluid);
                    assertFalse(call(new BlockFromToEvent(source, cell)).isCancelled(), name + " " + fluid);
                    assertTrue(cell.getType().isAir(), name + " " + fluid);
                    if (fluid == Material.WATER) {
                        // Paper drops what water washed away from the state it captured before the event: never here.
                        assertTrue(call(new BlockBreakBlockEvent(cell, source, new ArrayList<>(List.of(new ItemStack(Material.STRING)))))
                            .getDrops().isEmpty());
                    }
                    // Still one removal: a bucket or a second flow finds it under way.
                    assertTrue(call(new BlockFromToEvent(source, cell)).isCancelled());
                    blocks.tick();
                    assertEquals(fluid == Material.WATER ? List.of(shape.fallback()) : List.of(), newDrops(blocks), name + " " + fluid);
                    assertEquals(1, seen.size());
                    assertNoRecords(blocks, cell);
                }
            }
        }
    }

    @TestFactory
    List<DynamicTest> waterWaterlogsAStairSlabTrapdoorOrGrateThatWaterlogsAndItStaysItsInstanceWhileResistRefusesIt() {
        List<DynamicTest> tests = new ArrayList<>();
        int index = 0;
        for (String name : List.of("stair", "slab", "trapdoor", "grate")) {
            for (boolean allowed : new boolean[] {true, false}) {
                Shape shape = allowed ? with(shape(name), "\"fluids\":\"resist\"", "\"fluids\":\"waterlog\"") : shape(name);
                Block cell = world.getBlockAt(2 + index * 6, 64, 2);
                Path journal = root.resolve(name + "-" + allowed);
                index++;
                tests.add(DynamicTest.dynamicTest(name + " × water → " + (allowed ? "fluids waterlog: waterlogged, the same instance"
                    : "fluids resist: refused, and a wet cell is not the block placed"), () -> waterlogs(shape, allowed, cell, journal)));
            }
        }
        return tests;
    }

    private void waterlogs(Shape shape, boolean allowed, Block cell, Path journal) throws Exception {
        String name = shape.name();
        try (Harness blocks = new Harness(plan(shape.config()), journal)) {
            place(blocks, shape, cell);
            BlockData wet = cell.getBlockData().clone();
            if (!(wet instanceof Waterlogged waterlogged)) {
                Assumptions.abort("MockBukkit on this target describes no waterlogged state for " + wet.getAsString());
                return;
            }
            waterlogged.setWaterlogged(true);
            assertEquals(allowed, !call(new BlockFromToEvent(source(cell, Material.WATER), cell)).isCancelled(), name + " water flow");
            assertTrue(call(new BlockFromToEvent(source(cell, Material.LAVA), cell)).isCancelled(), name + ": lava never waterlogs");
            assertEquals(allowed, !call(new PlayerBucketEmptyEvent(bystander(), cell, cell, BlockFace.UP, Material.WATER_BUCKET,
                new ItemStack(Material.WATER_BUCKET), EquipmentSlot.HAND)).isCancelled(), name + " water bucket");
            assertTrue(call(new PlayerBucketEmptyEvent(bystander(), cell, cell, BlockFace.UP, Material.LAVA_BUCKET,
                new ItemStack(Material.LAVA_BUCKET), EquipmentSlot.HAND)).isCancelled(), name + " lava bucket");
            assertEquals(allowed, !call(new BlockDispenseEvent(dispenser(cell), new ItemStack(Material.WATER_BUCKET), new Vector()))
                .isCancelled(), name + " dispensed water");
            // What Paper then makes: the same block, waterlogged. Its instance keeps its identity exactly when the policy lets
            // water in: the fingerprint's tolerance matches the policy.
            cell.setBlockData(wet, false);
            assertEquals(allowed, blocks.blocks.events().at(position(cell)).isPresent(), name + " read");
            // Under resist the wet cell is a change no event reported: a conflict (Ticket 11), never a custom break.
            assertEquals(allowed ? ContentBlockRuntime.BreakCheck.Kind.BREAKABLE : ContentBlockRuntime.BreakCheck.Kind.CONFLICTED,
                blocks.blocks.breakCheck(cell).kind(), name);
            if (!allowed) return;
            assertTrue(digger(new ItemStack(Material.STICK)).breakBlock(cell));
            blocks.tick();
            assertEquals(List.of(shape.fallback()), newDrops(blocks), name + ": broken once, waterlogged");
            assertNoRecords(blocks, cell);
        }
    }

    // ---- Explosions. blastResistant defaults to false (2026-09-11: matching Oraxen and vanilla), so every shape here
    // uses its default physics, stating no override, and is still destroyed.

    @Test
    void aProfileNamingNoPhysicsIsDestroyedByAnEntityExplosionOnceWithItsFallbackAndOneBreak() throws Exception {
        Shape shape = shape("full");
        Block cell = world.getBlockAt(4, 64, 4);
        try (Harness blocks = new Harness(plan(shape.config()), root.resolve("no-physics"))) {
            place(blocks, shape, cell);
            List<Occurrence> seen = breaks(blocks);
            List<Block> after = call(new EntityExplodeEvent(bystander(), cell.getLocation(), new ArrayList<>(List.of(cell)), 4,
                ExplosionResult.DESTROY)).blockList();
            assertTrue(after.contains(cell), "not left out of the list: destroyed by default");
            assertTrue(cell.getType().isAir(), "the explosion finds air");
            blocks.tick();
            assertEquals(List.of(shape.fallback()), newDrops(blocks), "the fallback, once");
            assertEquals(1, seen.size(), "one BREAK");
            assertTrue(seen.get(0).playerId().isEmpty());
            assertNoRecords(blocks, cell);
        }
    }

    @TestFactory
    List<DynamicTest> anExplosionRemovesEveryShapeByDefaultOnceWithItsFallbackAndLeavesItsNeighboursToVanilla() {
        List<DynamicTest> tests = new ArrayList<>();
        List<Shape> shapes = shapes();
        for (int s = 0; s < shapes.size(); s++) {
            Shape shape = shapes.get(s);
            int x = 2 + s * 6;
            for (boolean entity : new boolean[] {true, false}) {
                int z = entity ? 2 : 10;
                tests.add(DynamicTest.dynamicTest(shape.name() + " × " + (entity ? "entity" : "block") + " explosion → removed once",
                    () -> {
                        if (shape.name().equals("door")) MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
                        explodes(shape, world.getBlockAt(x, 64, z), entity, root.resolve(shape.name() + "-blast-" + entity));
                    }));
            }
        }
        return tests;
    }

    @Test
    void blastResistantTrueOptsAnInstanceOutOfAnEntityOrBlockExplosion() throws Exception {
        Shape shape = with(shape("full"), "\"blastResistant\":false", "\"blastResistant\":true");
        int index = 0;
        for (boolean entity : new boolean[] {true, false}) {
            Block cell = world.getBlockAt(2 + index * 6, 64, 2);
            index++;
            try (Harness blocks = new Harness(plan(shape.config()), root.resolve("resistant-" + entity))) {
                place(blocks, shape, cell);
                List<Block> reached = new ArrayList<>(List.of(cell));
                List<Block> after = entity
                    ? call(new EntityExplodeEvent(bystander(), cell.getLocation(), reached, 4, ExplosionResult.DESTROY)).blockList()
                    : call(new BlockExplodeEvent(cell.getRelative(BlockFace.SOUTH), cell.getRelative(BlockFace.SOUTH).getState(), reached, 4,
                        ExplosionResult.DESTROY)).blockList();
                assertTrue(after.isEmpty(), "left out of the list: blast resistant");
                assertEquals(Material.STONE, cell.getType(), "the instance stands");
                blocks.tick();
                assertTrue(newDrops(blocks).isEmpty());
                assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(cell)).orElseThrow().status());
            }
        }
    }

    private void explodes(Shape shape, Block cell, boolean entity, Path journal) throws Exception {
        try (Harness blocks = new Harness(plan(shape.config()), journal)) {
            place(blocks, shape, cell);
            List<Occurrence> seen = breaks(blocks);
            Block vanilla = cell.getRelative(BlockFace.EAST, 2);
            vanilla.setType(Material.STONE);
            List<Block> reached = new ArrayList<>(List.of(cell, vanilla));
            if (shape.name().equals("door")) reached.add(cell.getRelative(BlockFace.UP));
            List<Block> after = entity
                ? call(new EntityExplodeEvent(bystander(), cell.getLocation(), reached, 4, ExplosionResult.DESTROY)).blockList()
                : call(new BlockExplodeEvent(vanilla, vanilla.getState(), reached, 4, ExplosionResult.DESTROY_WITH_DECAY)).blockList();
            assertTrue(after.contains(vanilla), "every other block stays in the list");
            assertEquals(Material.STONE, vanilla.getType(), "and is the explosion's to destroy");
            for (Block part : cells(blocks, cell)) assertTrue(part.getType().isAir(), "the explosion finds air: no native drops");
            // A second explosion in the same tick finds the removal under way.
            assertEquals(List.of(vanilla), call(new EntityExplodeEvent(bystander(), cell.getLocation(), new ArrayList<>(List.of(cell, vanilla)),
                4, ExplosionResult.DESTROY)).blockList());
            blocks.tick();
            assertEquals(List.of(shape.fallback()), newDrops(blocks), "the fallback, once");
            assertEquals(1, seen.size(), "one BREAK");
            assertTrue(seen.get(0).playerId().isEmpty());
            assertNoRecords(blocks, cell);
        }
    }

    @TestFactory
    List<DynamicTest> anExplosionThatOnlyTriggersOrKeepsBlocksChangesNoInstanceWhateverItsBlastPolicy() {
        List<DynamicTest> tests = new ArrayList<>();
        int index = 0;
        for (boolean blastResistant : new boolean[] {false, true}) {
            Shape shape = blastResistant ? with(shape("trapdoor"), "\"blastResistant\":false", "\"blastResistant\":true") : shape("trapdoor");
            Block cell = world.getBlockAt(4 + index * 6, 64, 4);
            Path journal = root.resolve("trigger-" + blastResistant);
            index++;
            tests.add(DynamicTest.dynamicTest("blastResistant " + blastResistant, () -> triggersOrKeeps(shape, cell, journal)));
        }
        return tests;
    }

    private void triggersOrKeeps(Shape shape, Block cell, Path journal) throws Exception {
        try (Harness blocks = new Harness(plan(shape.config()), journal)) {
            place(blocks, shape, cell);
            String placed = cell.getBlockData().getAsString();
            Block vanilla = cell.getRelative(BlockFace.EAST, 2);
            vanilla.setType(Material.OAK_TRAPDOOR);
            // A wind charge's explosion triggers what it reaches (it would open a trapdoor): never an owned one.
            for (ExplosionResult result : List.of(ExplosionResult.TRIGGER_BLOCK, ExplosionResult.KEEP)) {
                assertEquals(List.of(vanilla), call(new EntityExplodeEvent(bystander(), cell.getLocation(), new ArrayList<>(List.of(cell, vanilla)),
                    1, result)).blockList(), result.name());
            }
            blocks.tick();
            assertEquals(placed, cell.getBlockData().getAsString());
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(cell)).orElseThrow().status());
        }
    }

    @Test
    void explosionTerrainBreaksAnInstanceByDefaultWithItsFallbackNoToolAndNoDropEvent() throws Exception {
        String rules = "[{\"tool\":{\"material\":\"minecraft:diamond_pickaxe\"},\"hardness\":1.5,\"toolDamage\":2,\"silkTouch\":false,"
            + "\"drops\":[{\"material\":\"minecraft:cobblestone\",\"amountMin\":2,\"amountMax\":2," + DROP + "}]}]";
        String config = ContentBlockProfileContractTest.breaking(rules, FALLBACK).replace("\"hardness\":20", "\"hardness\":1");
        Block cell = world.getBlockAt(4, 64, 4);
        try (Harness blocks = new Harness(plan(config), root.resolve("terrain"))) {
            place(blocks, new Shape("full", config, Material.STONE, "minecraft:gravel x1"), cell);
            blocks.blocks.breaks().recognizeExplosionTerrain(BLAST::equals);
            List<Occurrence> seen = breaks(blocks);
            List<String> dropEvents = dropEvents();
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            // World's ProtectedBlockBreak#blast: a BlockBreakEvent as the player, no tool used, then breakNaturally or air.
            boolean broken = AbilityCausation.within(BLAST, () -> {
                BlockBreakEvent event = call(new BlockBreakEvent(cell, digger));
                if (event.isCancelled()) return false;
                if (event.isDropItems()) cell.breakNaturally();
                else cell.setType(Material.AIR);
                return true;
            });
            assertTrue(broken);
            blocks.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks), "the fallback, never the pickaxe's rule");
            assertTrue(digger.charged.isEmpty(), "an explosion holds no tool: nothing charged");
            assertTrue(dropEvents.isEmpty(), "no drop event, as World's own blast drops raise none");
            assertEquals(1, seen.size());
            assertEquals(Optional.of(digger.getUniqueId()), seen.get(0).playerId(), "the player the explosion was credited to");
            assertNoRecords(blocks, cell);
        }
    }

    @Test
    void blastResistantTrueRefusesTheExplosionTerrainJobsBreak() throws Exception {
        String config = with(shape("full"), "\"blastResistant\":false", "\"blastResistant\":true").config();
        Block cell = world.getBlockAt(4, 64, 4);
        try (Harness blocks = new Harness(plan(config), root.resolve("terrain-resistant"))) {
            place(blocks, new Shape("full", config, Material.STONE, "minecraft:gravel x1"), cell);
            blocks.blocks.breaks().recognizeExplosionTerrain(BLAST::equals);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            boolean broken = AbilityCausation.within(BLAST, () -> {
                BlockBreakEvent event = call(new BlockBreakEvent(cell, digger));
                return !event.isCancelled();
            });
            assertFalse(broken, "blast resistant: refused, as bedrock operations are");
            blocks.tick();
            assertEquals(Material.STONE, cell.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(cell)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());
        }
    }

    // ---- Fire.

    @Test
    void fireBurnsAFlammableInstanceAwayOnceWithoutDropsAndNeverIgnitesAnOwnedCell() throws Exception {
        int index = 0;
        for (String name : List.of("stair", "slab")) {
            Shape shape = with(shape(name), "\"flammable\":false", "\"flammable\":true");
            Block cell = world.getBlockAt(2 + index * 6, 64, 2);
            index++;
            try (Harness blocks = new Harness(plan(shape.config()), root.resolve(name))) {
                place(blocks, shape, cell);
                List<Occurrence> seen = breaks(blocks);
                assertTrue(call(new BlockIgniteEvent(cell, BlockIgniteEvent.IgniteCause.SPREAD, (Entity) null)).isCancelled(),
                    "ignition never targets an owned cell");
                assertFalse(call(new BlockBurnEvent(cell, cell.getRelative(BlockFace.UP))).isCancelled(), name);
                assertTrue(cell.getType().isAir(), name);
                assertTrue(call(new BlockBurnEvent(cell, null)).isCancelled(), name + ": burnt once");
                blocks.tick();
                assertTrue(newDrops(blocks).isEmpty(), name + ": as vanilla burns a block, nothing drops");
                assertEquals(1, seen.size());
                assertTrue(seen.get(0).playerId().isEmpty());
                assertNoRecords(blocks, cell);
            }
        }
    }

    // ---- Redstone.

    @TestFactory
    List<DynamicTest> redstoneOpensADoorOrTrapdoorOnlyWhereItsProfileAllowsItAndTheInstanceKeepsItsIdentity() {
        List<DynamicTest> tests = new ArrayList<>();
        int index = 0;
        for (String name : List.of("door", "trapdoor")) {
            for (boolean allowed : new boolean[] {true, false}) {
                Shape shape = allowed ? with(shape(name), "\"redstone\":\"deny\"", "\"redstone\":\"allow\"") : shape(name);
                Block cell = world.getBlockAt(2 + index * 6, 64, 2);
                Path journal = root.resolve(name + "-" + allowed);
                index++;
                tests.add(DynamicTest.dynamicTest(name + " × redstone → " + (allowed ? "redstone allow: opens, the same instance"
                    : "redstone deny: current held"), () -> {
                        if (name.equals("door")) MockBukkitGaps.assumeSound(MockBukkitGaps.DOOR_HALF_NAMES);
                        opens(shape, allowed, cell, journal);
                    }));
            }
        }
        return tests;
    }

    private void opens(Shape shape, boolean allowed, Block cell, Path journal) throws Exception {
        String name = shape.name();
        try (Harness blocks = new Harness(plan(shape.config()), journal)) {
            place(blocks, shape, cell);
            assertEquals(allowed ? 15 : 0, call(new BlockRedstoneEvent(cell, 0, 15)).getNewCurrent(), name);
            if (name.equals("door")) {
                assertEquals(allowed ? 15 : 0, call(new BlockRedstoneEvent(cell.getRelative(BlockFace.UP), 0, 15)).getNewCurrent(), "either half");
            }
            // What Paper then makes: open and powered. A door tolerates both under either policy (a villager opens one without any
            // event); a trapdoor only where redstone is allowed.
            for (Block part : cells(blocks, cell)) {
                BlockData open = part.getBlockData().clone();
                if (!(open instanceof Openable openable) || !(open instanceof Powerable powerable)) {
                    Assumptions.abort("MockBukkit on this target describes no open or powered state for " + open.getAsString());
                    return;
                }
                openable.setOpen(true);
                powerable.setPowered(true);
                part.setBlockData(open, false);
            }
            boolean governed = allowed || name.equals("door");
            assertEquals(governed, blocks.blocks.events().at(position(cell)).isPresent(), name + " allowed " + allowed);
            if (!governed) return;
            // Closed again by redstone: still the same instance, and it breaks once.
            assertEquals(allowed ? 0 : 15, call(new BlockRedstoneEvent(cell, 15, 0)).getNewCurrent());
            assertTrue(digger(new ItemStack(Material.STICK)).breakBlock(cell));
            blocks.tick();
            assertEquals(List.of(shape.fallback()), newDrops(blocks), name + ": once");
            assertNoRecords(blocks, cell);
        }
    }

    // ---- MONITOR only observes: a force a later plugin reopened stands (closing review, Standards 2; Ticket 13 re-asked it).

    /**
     * A later handler that reopens a bucket, a dispenser or a redstone current Content refuses at {@code HIGHEST} decides: at
     * {@code MONITOR} Content changes nothing about the event (the last observer sees what that handler left), makes no removal,
     * drops nothing and records a diagnostic for each bucket and dispenser. Redstone has its one handler at {@code HIGHEST} only.
     * The instance is then left to the conflict path: once the change stands, the cell is conflicted and never rebuilt.
     */
    @Test
    void aBucketADispenserOrARedstoneCurrentALaterHandlerReopenedStandsAndItsInstanceIsLeftToTheConflictPath() throws Exception {
        Shape trapdoor = shape("trapdoor");
        Block cell = world.getBlockAt(2, 64, 2);
        try (Harness blocks = new Harness(plan(trapdoor.config()), root.resolve("reopened")); Diagnostics diagnostics = new Diagnostics()) {
            place(blocks, trapdoor, cell);
            List<ContentBlockInstance> before = records(blocks, cell);
            List<String> states = states(cell);
            Listener reopening = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void bucket(PlayerBucketEmptyEvent event) { event.setCancelled(false); }
                @EventHandler(priority = EventPriority.HIGHEST) public void dispense(BlockDispenseEvent event) { event.setCancelled(false); }
                @EventHandler(priority = EventPriority.HIGHEST) public void redstone(BlockRedstoneEvent event) { event.setNewCurrent(15); }
            };
            List<String> last = new ArrayList<>();
            Listener observer = new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void bucket(PlayerBucketEmptyEvent event) { last.add("bucket " + event.isCancelled()); }
                @EventHandler(priority = EventPriority.MONITOR) public void dispense(BlockDispenseEvent event) { last.add("dispense " + event.isCancelled()); }
                @EventHandler(priority = EventPriority.MONITOR) public void redstone(BlockRedstoneEvent event) { last.add("redstone " + event.getNewCurrent()); }
            };
            server.getPluginManager().registerEvents(reopening, plugin);
            server.getPluginManager().registerEvents(observer, plugin);
            List<String> expected = new ArrayList<>();
            try {
                for (Material bucket : List.of(Material.WATER_BUCKET, Material.LAVA_BUCKET, Material.POWDER_SNOW_BUCKET)) {
                    assertFalse(call(bucket(cell, bucket)).isCancelled(), bucket + ": the reopening plugin decided");
                    assertFalse(call(new BlockDispenseEvent(dispenser(cell), new ItemStack(bucket), new Vector())).isCancelled(),
                        bucket + " dispensed: the reopening plugin decided");
                    expected.addAll(List.of("bucket false", "dispense false"));
                }
                assertEquals(15, call(new BlockRedstoneEvent(cell, 0, 15)).getNewCurrent(), "the current the reopening plugin let through");
                expected.add("redstone 15");
            } finally {
                HandlerList.unregisterAll(reopening);
                HandlerList.unregisterAll(observer);
            }
            assertEquals(expected, last, "Content changed nothing at MONITOR");
            assertEquals(6, diagnostics.lines.size(), diagnostics.lines.toString());
            blocks.tick();
            assertEquals(states, states(cell), "MockBukkit makes no change");
            assertEquals(before, records(blocks, cell), "the same records, committed");
            assertEquals(0, blocks.blocks.physics().pending(), "no removal");
            assertTrue(newDrops(blocks).isEmpty(), "nothing dropped");

            // What the reopened water leaves in the cell: the instance is conflicted, as for any change no event reported.
            cell.setType(Material.WATER);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(cell).kind());
            blocks.tick();
            assertEquals(Material.WATER, cell.getType(), "never rebuilt");
            assertEquals(before, records(blocks, cell), "its records wait for a player's action or its chunk's next comparison");
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    /**
     * Every other force Content refuses at {@code HIGHEST}, reopened by a later plugin: a piston, flowing water and lava, fire, an
     * explosion that puts the cell back in its list, and a spectator's break. At {@code MONITOR} Content never touches the event
     * (the last observer sees what the reopening plugin left: a refused break is not even prepared, so its drops stand), makes
     * no removal and records one diagnostic per force. What the forces leave behind conflicts the instance; nothing rebuilds it.
     */
    @Test
    void everyOtherForceALaterHandlerReopenedStandsUnchangedAtMonitor() throws Exception {
        Shape resistant = with(shape("full"), "\"blastResistant\":false", "\"blastResistant\":true");
        Block cell = world.getBlockAt(2, 64, 2);
        try (Harness blocks = new Harness(plan(resistant.config()), root.resolve("forces")); Diagnostics diagnostics = new Diagnostics()) {
            place(blocks, resistant, cell);
            cell.getRelative(BlockFace.WEST).setType(Material.PISTON);
            List<ContentBlockInstance> before = records(blocks, cell);
            Listener reopening = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void piston(BlockPistonExtendEvent event) { event.setCancelled(false); }
                @EventHandler(priority = EventPriority.HIGHEST) public void fluid(BlockFromToEvent event) { event.setCancelled(false); }
                @EventHandler(priority = EventPriority.HIGHEST) public void burn(BlockBurnEvent event) { event.setCancelled(false); }
                @EventHandler(priority = EventPriority.HIGHEST) public void blast(org.bukkit.event.entity.EntityExplodeEvent event) {
                    if (!event.blockList().contains(cell)) event.blockList().add(cell);
                }
                @EventHandler(priority = EventPriority.HIGHEST) public void breaking(org.bukkit.event.block.BlockBreakEvent event) { event.setCancelled(false); }
            };
            List<String> last = new ArrayList<>();
            Listener observer = new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void piston(BlockPistonExtendEvent event) { last.add("piston " + event.isCancelled()); }
                @EventHandler(priority = EventPriority.MONITOR) public void fluid(BlockFromToEvent event) { last.add("fluid " + event.isCancelled()); }
                @EventHandler(priority = EventPriority.MONITOR) public void burn(BlockBurnEvent event) { last.add("burn " + event.isCancelled()); }
                @EventHandler(priority = EventPriority.MONITOR) public void blast(org.bukkit.event.entity.EntityExplodeEvent event) {
                    last.add("blast " + event.blockList());
                }
                @EventHandler(priority = EventPriority.MONITOR) public void breaking(org.bukkit.event.block.BlockBreakEvent event) {
                    last.add("break " + event.isCancelled() + " drops=" + event.isDropItems());
                }
            };
            server.getPluginManager().registerEvents(reopening, plugin);
            server.getPluginManager().registerEvents(observer, plugin);
            try {
                assertFalse(call(new BlockPistonExtendEvent(cell.getRelative(BlockFace.WEST), List.of(cell), BlockFace.EAST)).isCancelled());
                assertFalse(call(new BlockFromToEvent(source(cell, Material.WATER), cell)).isCancelled());
                assertFalse(call(new BlockFromToEvent(source(cell, Material.LAVA), cell)).isCancelled());
                assertFalse(call(new BlockBurnEvent(cell, null)).isCancelled());
                var blast = call(new org.bukkit.event.entity.EntityExplodeEvent(bystander(), cell.getLocation(), new ArrayList<>(List.of(cell)),
                    4, org.bukkit.ExplosionResult.DESTROY));
                assertEquals(List.of(cell), blast.blockList());
                PlayerMock spectator = bystander();
                spectator.setGameMode(org.bukkit.GameMode.SPECTATOR);
                assertFalse(call(new org.bukkit.event.block.BlockBreakEvent(cell, spectator)).isCancelled());
            } finally {
                HandlerList.unregisterAll(reopening);
                HandlerList.unregisterAll(observer);
            }
            assertEquals(List.of("piston false", "fluid false", "fluid false", "burn false", "blast " + List.of(cell), "break false drops=true"),
                last, "Content changed nothing at MONITOR");
            assertEquals(6, diagnostics.lines.size(), diagnostics.lines.toString());
            assertEquals(0, blocks.blocks.physics().pending(), "no removal");
            assertEquals(before, records(blocks, cell), "the records as they were");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "nothing of Content's dropped");

            // Each of those forces, standing, empties the cell (MockBukkit makes no change): conflicted, never rebuilt.
            cell.setType(Material.AIR);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(cell).kind());
            blocks.tick();
            assertEquals(Material.AIR, cell.getType(), "never rebuilt");
            assertEquals(before, records(blocks, cell));
            assertTrue(newDrops(blocks).isEmpty());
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

    /**
     * {@code MONITOR} never allows anything: where the profile lets water or redstone through, it lets it through, and where
     * another plugin refused it (on an owned cell or a vanilla one) the refusal stands.
     */
    @Test
    void atMonitorWhatThePolicyAllowsPassesAndAnotherPluginsRefusalStands() throws Exception {
        Shape wet = with(shape("stair"), "\"fluids\":\"resist\"", "\"fluids\":\"waterlog\"");
        Shape opening = with(shape("trapdoor"), "\"redstone\":\"deny\"", "\"redstone\":\"allow\"");
        Block stair = world.getBlockAt(2, 64, 2);
        Block hatch = world.getBlockAt(8, 64, 2);
        Block vanilla = world.getBlockAt(14, 64, 2);
        vanilla.setType(Material.OAK_TRAPDOOR);
        try (Harness stairs = new Harness(plan(wet.config()), root.resolve("wet"))) {
            place(stairs, wet, stair);
            assertFalse(call(bucket(stair, Material.WATER_BUCKET)).isCancelled(), "its policy waterlogs it: MONITOR agrees");
            assertFalse(call(new BlockDispenseEvent(dispenser(stair), new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled());
            Listener protection = refusing();
            try {
                assertTrue(call(bucket(stair, Material.WATER_BUCKET)).isCancelled(), "protection's refusal stands");
                assertTrue(call(new BlockDispenseEvent(dispenser(stair), new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled());
                assertTrue(call(bucket(vanilla, Material.WATER_BUCKET)).isCancelled(), "and on a vanilla cell");
                assertEquals(0, call(new BlockRedstoneEvent(vanilla, 0, 15)).getNewCurrent(), "a vanilla current another plugin held");
            } finally {
                HandlerList.unregisterAll(protection);
            }
        }
        try (Harness hatches = new Harness(plan(opening.config()), root.resolve("opening"))) {
            place(hatches, opening, hatch);
            assertEquals(15, call(new BlockRedstoneEvent(hatch, 0, 15)).getNewCurrent(), "its policy lets redstone open it: MONITOR agrees");
            Listener protection = refusing();
            try {
                assertEquals(0, call(new BlockRedstoneEvent(hatch, 0, 15)).getNewCurrent(), "a current another plugin held is never raised");
            } finally {
                HandlerList.unregisterAll(protection);
            }
        }
    }

    /** Protection after Content's {@code HIGHEST}: refuses every bucket and dispenser and holds every current. */
    private Listener refusing() {
        Listener protection = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void bucket(PlayerBucketEmptyEvent event) { event.setCancelled(true); }
            @EventHandler(priority = EventPriority.HIGHEST) public void dispense(BlockDispenseEvent event) { event.setCancelled(true); }
            @EventHandler(priority = EventPriority.HIGHEST) public void redstone(BlockRedstoneEvent event) { event.setNewCurrent(event.getOldCurrent()); }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        return protection;
    }

    private PlayerBucketEmptyEvent bucket(Block cell, Material bucket) {
        return new PlayerBucketEmptyEvent(bystander(), cell, cell, BlockFace.UP, bucket, new ItemStack(bucket), EquipmentSlot.HAND);
    }

    // ---- Validation, and the listener's shape.

    @Test
    void theContractAndTheRecordRefuseEveryPhysicsPolicyTheShapeCannotTake() throws Exception {
        String stone = ContentBlockProfileContractTest.STONE;
        String stair = ContentBlockProfileContractTest.STAIR;
        String bulb = ContentBlockProfileContractTest.BULB;
        String[][] cases = {
            {stone.replace("," + ContentBlockProfileContractTest.PHYSICS, ""), "config.physics"},
            {stone.replace(ContentBlockProfileContractTest.PHYSICS, "\"physics\":\"vanilla\""), "config.physics"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"redstone\":\"deny\"", "\"redstone\":\"deny\",\"pistons\":\"deny\""), "config.physics.pistons"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"immovable\":true,", ""), "config.physics.immovable"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"immovable\":true", "\"immovable\":false"), "config.physics.immovable"},
            {ContentBlockProfileContractTest.withPhysics(stair, "\"immovable\":true", "\"immovable\":false"), "config.physics.immovable"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"immovable\":true", "\"immovable\":\"no\""), "config.physics.immovable"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"fluids\":\"resist\"", "\"fluids\":\"waterlog\""), "config.physics.fluids"},
            {ContentBlockProfileContractTest.withPhysics(stair, "\"fluids\":\"resist\"", "\"fluids\":\"break\""), "config.physics.fluids"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"fluids\":\"resist\"", "\"fluids\":\"drain\""), "config.physics.fluids"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"blastResistant\":false", "\"blastResistant\":1"), "config.physics.blastResistant"},
            // Only the exact target knows whether fire burns a backing: stone never burns, so flammable would change nothing.
            {ContentBlockProfileContractTest.withPhysics(stone, "\"flammable\":false", "\"flammable\":true"), "config.physics.flammable"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"redstone\":\"deny\"", "\"redstone\":\"allow\""), "config.physics.redstone"},
            {ContentBlockProfileContractTest.withPhysics(stair, "\"redstone\":\"deny\"", "\"redstone\":\"allow\""), "config.physics.redstone"},
            {ContentBlockProfileContractTest.withPhysics(bulb, "\"redstone\":\"allow\"", "\"redstone\":\"deny\""), "config.physics.redstone"},
            {ContentBlockProfileContractTest.withPhysics(stone, "\"redstone\":\"deny\"", "\"redstone\":\"on\""), "config.physics.redstone"},
        };
        for (String[] invalid : cases) {
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(invalid[0])), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
        // Every policy a shape can take is accepted and parsed as written.
        Map<String, ContentBlockPhysicsPolicy> accepted = Map.of(
            ContentBlockProfileContractTest.withPhysics(ContentBlockSupportShapesTest.STRING, "\"immovable\":true,\"fluids\":\"resist\"",
                "\"immovable\":false,\"fluids\":\"break\""), new ContentBlockPhysicsPolicy(false, ContentBlockPhysicsPolicy.Fluids.BREAK, false, false,
                ContentBlockPhysicsPolicy.Redstone.DENY),
            ContentBlockProfileContractTest.withPhysics(ContentBlockDoorSlabShapesTest.DOOR, "\"redstone\":\"deny\"", "\"redstone\":\"allow\""),
            new ContentBlockPhysicsPolicy(true, ContentBlockPhysicsPolicy.Fluids.RESIST, false, false, ContentBlockPhysicsPolicy.Redstone.ALLOW),
            ContentBlockProfileContractTest.withPhysics(stair, "\"fluids\":\"resist\",\"blastResistant\":false,\"flammable\":false",
                "\"fluids\":\"waterlog\",\"blastResistant\":true,\"flammable\":true"), new ContentBlockPhysicsPolicy(true,
                ContentBlockPhysicsPolicy.Fluids.WATERLOG, true, true, ContentBlockPhysicsPolicy.Redstone.DENY),
            bulb, ContentBlockPhysicsPolicy.defaults(ContentBlockProfile.Shape.BULB));
        for (var entry : accepted.entrySet()) {
            ContentBlockProfile profile = ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(entry.getKey()))
                .capability(KEY, ContentBlockProfile.class).orElseThrow();
            assertEquals(entry.getValue(), profile.physics(), entry.getKey());
        }
        assertEquals(ContentBlockPhysicsPolicy.Redstone.ALLOW, ContentBlockPhysicsPolicy.defaults(ContentBlockProfile.Shape.BULB).redstone());
        assertEquals(ContentBlockPhysicsPolicy.Redstone.DENY, ContentBlockPhysicsPolicy.defaults(ContentBlockProfile.Shape.DOOR).redstone());

        // The record refuses the same without the target.
        var faces = java.util.EnumSet.of(ContentBlockProfile.Face.FLOOR);
        var immovableStone = new ContentBlockPhysicsPolicy(false, ContentBlockPhysicsPolicy.Fluids.RESIST, true, false, ContentBlockPhysicsPolicy.Redstone.DENY);
        var waterlogStone = new ContentBlockPhysicsPolicy(true, ContentBlockPhysicsPolicy.Fluids.WATERLOG, true, false, ContentBlockPhysicsPolicy.Redstone.DENY);
        var redstoneStone = new ContentBlockPhysicsPolicy(true, ContentBlockPhysicsPolicy.Fluids.RESIST, true, false, ContentBlockPhysicsPolicy.Redstone.ALLOW);
        for (var physics : List.of(immovableStone, waterlogStone, redstoneStone)) {
            assertThrows(IllegalArgumentException.class, () -> record(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces, physics),
                physics.toString());
        }
        var deniedBulb = new ContentBlockPhysicsPolicy(true, ContentBlockPhysicsPolicy.Fluids.RESIST, true, false, ContentBlockPhysicsPolicy.Redstone.DENY);
        assertThrows(IllegalArgumentException.class, () -> record(ContentBlockProfile.Shape.BULB, "minecraft:waxed_copper_bulb",
            Map.of("lit", "false", "powered", "false"), faces, deniedBulb));
        assertThrows(NullPointerException.class, () -> record(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces, null));
        assertDoesNotThrow(() -> record(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces,
            new ContentBlockPhysicsPolicy(true, ContentBlockPhysicsPolicy.Fluids.RESIST, false, true, ContentBlockPhysicsPolicy.Redstone.DENY)));
    }

    @Test
    void everyForceRidesOnADiscreteEventAndNoPhysicsListenerIsEverRegistered() {
        // Ticket 10's light listener among them (the merge of Tickets 09 and 10): it handles placements only.
        List<Class<?>> listeners = List.of(BukkitContentBlockListener.class, BukkitContentBlockSupportListener.class,
            BukkitContentBlockLightListener.class);
        for (Class<?> listener : listeners) {
            for (Method method : listener.getMethods()) {
                EventHandler handler = method.getAnnotation(EventHandler.class);
                if (handler == null) continue;
                assertFalse(org.bukkit.event.block.BlockPhysicsEvent.class.isAssignableFrom(method.getParameterTypes()[0]),
                    listener.getSimpleName() + "." + method.getName() + ": a physics listener costs every physics update of the server");
                // MockBukkit never honours ignoreCancelled: every handler checks for itself, and none may skip a cancelled event.
                assertFalse(handler.ignoreCancelled(), method.getName());
            }
        }
        // Every force: decided at HIGHEST, only observed at MONITOR (closing review: nothing re-asks or re-cancels there).
        Map<String, EventPriority> policies = Map.ofEntries(Map.entry("guardPistonExtend", EventPriority.HIGHEST),
            Map.entry("onPistonExtend", EventPriority.MONITOR), Map.entry("guardFluid", EventPriority.HIGHEST),
            Map.entry("onFluid", EventPriority.MONITOR), Map.entry("guardEntityExplosion", EventPriority.HIGHEST),
            Map.entry("onEntityExplosion", EventPriority.MONITOR), Map.entry("guardBurn", EventPriority.HIGHEST),
            Map.entry("onBurn", EventPriority.MONITOR), Map.entry("guardBucket", EventPriority.HIGHEST),
            Map.entry("onBucket", EventPriority.MONITOR), Map.entry("guardDispense", EventPriority.HIGHEST),
            Map.entry("onDispense", EventPriority.MONITOR), Map.entry("guardRedstone", EventPriority.HIGHEST),
            Map.entry("guardBreak", EventPriority.HIGHEST), Map.entry("onBreak", EventPriority.MONITOR),
            Map.entry("suppressForcedDropsFirst", EventPriority.LOWEST), Map.entry("suppressForcedDrops", EventPriority.HIGHEST));
        for (var entry : policies.entrySet()) {
            Method method = java.util.Arrays.stream(BukkitContentBlockListener.class.getMethods()).filter(candidate -> candidate.getName()
                .equals(entry.getKey())).findFirst().orElseThrow();
            assertEquals(entry.getValue(), method.getAnnotation(EventHandler.class).priority(), entry.getKey());
        }
        assertTrue(java.util.Arrays.stream(BukkitContentBlockListener.class.getMethods()).noneMatch(method ->
            method.getName().startsWith("reguard")), "no MONITOR re-check is left");
        // One redstone handler, whatever the policy, across every Content block listener: the guard at HIGHEST.
        assertEquals(List.of(EventPriority.HIGHEST), listeners.stream()
            .flatMap(listener -> java.util.Arrays.stream(listener.getMethods()))
            .filter(method -> method.getAnnotation(EventHandler.class) != null && method.getParameterCount() == 1
                && method.getParameterTypes()[0] == BlockRedstoneEvent.class)
            .map(method -> method.getAnnotation(EventHandler.class).priority()).sorted().toList());
        assertEquals(List.of(BlockPlaceEvent.class), java.util.Arrays.stream(BukkitContentBlockLightListener.class.getMethods())
            .filter(method -> method.getAnnotation(EventHandler.class) != null).map(method -> (Class<?>) method.getParameterTypes()[0]).toList(),
            "the light listener only observes placements");
    }

    // ---- Fixtures.

    private static ContentPlan plan(String config) throws Exception {
        return ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(config));
    }

    private static ContentBlockProfile record(ContentBlockProfile.Shape shape, String backing, Map<String, String> state,
                                              Set<ContentBlockProfile.Face> faces, ContentBlockPhysicsPolicy physics) {
        return new ContentBlockProfile(ContentBlockProfile.ID, shape, ContentBlockShapes.orientations(shape).get(0), backing, state, faces,
            List.of(), ContentBlockProfile.Breaking.NONE, List.of(), ContentBlockProfile.NativeUse.DENY, "c".repeat(64), false, physics);
    }

    /** Placed from the top of its support by a player facing north; every cell of the instance committed. */
    private void place(Harness blocks, Shape shape, Block cell) {
        Block support = cell.getRelative(BlockFace.DOWN);
        support.setType(shape.support());
        click(player(blocks.stack(1), 180), support, BlockFace.UP);
        blocks.settle();
        for (Block part : cells(blocks, cell))
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(part)).orElseThrow().status(), shape.name());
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
        List<ContentBlockInstance> records = new ArrayList<>();
        for (Block part : cells(blocks, cell)) records.add(blocks.blocks.at(position(part)).orElseThrow());
        return records;
    }

    private static List<String> states(Block cell) {
        return List.of(cell.getBlockData().getAsString(), cell.getRelative(BlockFace.UP).getBlockData().getAsString());
    }

    /** Every record gone once the journal has written it: the cells are vanilla again, nothing orphaned. */
    private void assertNoRecords(Harness blocks, Block cell) {
        blocks.settle();
        for (Block part : List.of(cell, cell.getRelative(BlockFace.UP))) {
            assertTrue(blocks.blocks.at(position(part)).isEmpty(), "no orphan record at " + position(part));
        }
        assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(cell)));
        assertEquals(0, blocks.blocks.health().cached());
        assertEquals(0, blocks.blocks.physics().pending());
    }

    /** A fluid source beside the cell (north of it), where no test cell stands. */
    private static Block source(Block cell, Material fluid) {
        Block source = cell.getRelative(BlockFace.NORTH);
        source.setType(fluid);
        return source;
    }

    /** A dispenser south of the cell, facing it (a dispenser faces north by default). */
    private static Block dispenser(Block cell) {
        Block dispenser = cell.getRelative(BlockFace.SOUTH);
        dispenser.setType(Material.DISPENSER);
        return dispenser;
    }

    private PlayerMock bystander() { return player(null, 0); }

    private PlayerMock player(ItemStack held, float yaw) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 100, 0.5, yaw, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private Digger digger(ItemStack tool) {
        Digger digger = new Digger(server, "digger" + ++players);
        server.addPlayer(digger);
        digger.teleport(new Location(world, 0.5, 90, 0.5));
        digger.getInventory().setItemInMainHand(tool);
        return digger;
    }

    private void click(Player player, Block clicked, BlockFace face) {
        call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND, CENTRE_TOP));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static List<Occurrence> breaks(Harness blocks) {
        List<Occurrence> seen = new ArrayList<>();
        blocks.blocks.events().subscribe(Kind.BREAK, new RuntimeResourceReference("theatron:item", KEY), seen::add);
        return seen;
    }

    /** Every drop event that stood, Content's own included. */
    private List<String> dropEvents() {
        List<String> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockDropItemEvent event) { if (!event.isCancelled()) seen.add(event.getBlock().toString()); }
        }, plugin);
        return seen;
    }

    /** The items dropped since the last call, as {@code key xAmount}, sorted. */
    private List<String> newDrops(Harness blocks) {
        List<String> found = new ArrayList<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            ItemStack stack = item.getItemStack();
            String key = blocks.items.itemKey(stack);
            found.add((key != null ? key : stack.getType().getKey().toString()) + " x" + stack.getAmount());
        }
        Collections.sort(found);
        return found;
    }

    /** The runtime with both of its listeners and its journal on a queue of disk work; later ticks are the server scheduler's. */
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
            listeners = List.of(new BukkitContentBlockListener(blocks), new BukkitContentBlockSupportListener(blocks));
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

    /** A player whose item damage raises {@code PlayerItemDamageEvent}, recording what stood. */
    private static final class Digger extends PlayerMock {
        final List<Integer> charged = new ArrayList<>();

        Digger(ServerMock server, String name) { super(server, name); }

        @Override public void damageItemStack(EquipmentSlot slot, int amount) {
            var event = new PlayerItemDamageEvent(this, getInventory().getItem(slot), amount);
            Bukkit.getPluginManager().callEvent(event);
            if (!event.isCancelled()) charged.add(amount);
        }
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
