package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Directional;
import org.bukkit.block.data.Orientable;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockDispenseEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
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
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Ticket 134.06 on actual world cells: every shape and orientation placed from a real click, with the native state that
 * click makes, broken by its rule once and resumed after a graceful restart; the properties each shape's fingerprint
 * tolerates; and the guards the new shapes need (redstone, buckets, dispensers, a debug stick, weathering).
 *
 * <p>MockBukkit 1.21.4 describes no axis or facing for logs, glazed terracotta and observers, and parses no native state
 * other than their default for them or for bulbs: those cases are skipped on that target, by name; 26.2 runs them all.
 * MockBukkit runs no block physics, so a neighbour's native reaction to a placement is Sprint 135's live evidence; here
 * neighbours are proven untouched by anything else.
 */
@org.junit.jupiter.api.Timeout(300)
final class ContentBlockShapeTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final Logger LOGGER = Logger.getLogger("content-block-shape-test");
    /** Every shape here breaks by one fallback: one gravel, whatever the tool. */
    private static final String FALLBACK = "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":[{\"material\":"
        + "\"minecraft:gravel\",\"amountMin\":1,\"amountMax\":1," + ContentBlockProfileContractTest.DROP_DEFAULTS + "}]}";
    private static final List<BlockFace> AROUND = List.of(BlockFace.UP, BlockFace.DOWN, BlockFace.NORTH, BlockFace.SOUTH,
        BlockFace.EAST, BlockFace.WEST);

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockShapes");
        world = new DropWorld();
        world.setName("shapes");
        server.addWorld(world);
        for (int x = 0; x < 4; x++) for (int z = 0; z < 4; z++) world.loadChunk(x, z);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    /** One shape and orientation: its profile, the click that places it, the native state it must make, its neighbours. */
    private record Case(String name, String config, BlockFace face, double hitY, float yaw, float pitch, String expected,
                        Map<BlockFace, String> neighbours) {
        Case(String name, String config, BlockFace face, double hitY, float yaw, float pitch, String expected) {
            this(name, config, face, hitY, yaw, pitch, expected, Map.of());
        }
    }

    private static String withFallback(String config) {
        return config.replace("\"breakRules\":[]", "\"breakRules\":[],\"breakFallback\":" + FALLBACK);
    }

    private static String shaped(String shape, String orientation, String backing, String state) {
        return withFallback(ContentBlockProfileContractTest.shaped(shape, orientation, backing, state));
    }

    /** Yaw 0, 90, 180, 270: the player faces south, west, north, east. */
    private static final float[] YAWS = {0, 90, 180, 270};
    private static final String[] PLAYER_FACES = {"south", "west", "north", "east"};
    /** Towards the player: the opposite of where the player faces. */
    private static final String[] TOWARDS_PLAYER = {"north", "east", "south", "west"};

    private static List<Case> cases() {
        List<Case> cases = new ArrayList<>();
        cases.add(new Case("full fixed", withFallback(ContentBlockProfileContractTest.STONE), BlockFace.UP, .5, 0, 0, "minecraft:stone"));

        // A log's axis is the clicked face's axis.
        String log = shaped("full", "axis", "minecraft:oak_log", "{}");
        Map<BlockFace, String> axes = new LinkedHashMap<>();
        axes.put(BlockFace.UP, "y"); axes.put(BlockFace.DOWN, "y"); axes.put(BlockFace.NORTH, "z");
        axes.put(BlockFace.SOUTH, "z"); axes.put(BlockFace.EAST, "x"); axes.put(BlockFace.WEST, "x");
        axes.forEach((face, axis) -> cases.add(new Case("full axis, clicked " + face, log, face, .5, 0, 0,
            "minecraft:oak_log[axis=" + axis + "]")));

        // Glazed terracotta's front faces the player.
        String terracotta = shaped("full", "horizontal", "minecraft:white_glazed_terracotta", "{}");
        for (int index = 0; index < 4; index++) {
            cases.add(new Case("full horizontal, player facing " + PLAYER_FACES[index], terracotta, BlockFace.UP, .5, YAWS[index], 0,
                "minecraft:white_glazed_terracotta[facing=" + TOWARDS_PLAYER[index] + "]"));
        }

        // An observer's face looks where the player looks; up or down wins past the steeper side, as Minecraft orders it.
        String observer = shaped("full", "facing", "minecraft:observer", "{\"powered\":\"false\"}");
        Object[][] looks = {{0f, 0f, "south"}, {90f, 0f, "west"}, {180f, 0f, "north"}, {270f, 0f, "east"}, {0f, 90f, "down"},
            {0f, -90f, "up"}, {45f, 40f, "down"}, {0f, 40f, "south"}};
        for (Object[] look : looks) {
            cases.add(new Case("full facing, yaw " + look[0] + " pitch " + look[1], observer, BlockFace.UP, .5, (float) look[0],
                (float) look[1], "minecraft:observer[facing=" + look[2] + ",powered=false]"));
        }

        // A stair's back faces the player; it is upside down when placed under something or high on a side.
        String stair = withFallback(ContentBlockProfileContractTest.STAIR);
        for (int index = 0; index < 4; index++) {
            Object[][] clicks = {{BlockFace.UP, .5, "bottom"}, {BlockFace.DOWN, .5, "top"}, {BlockFace.EAST, .25, "bottom"},
                {BlockFace.EAST, .75, "top"}};
            for (Object[] click : clicks) {
                cases.add(new Case("stair, player facing " + PLAYER_FACES[index] + ", clicked " + click[0] + " at " + click[1], stair,
                    (BlockFace) click[0], (double) click[1], YAWS[index], 0,
                    "minecraft:oak_stairs[facing=" + PLAYER_FACES[index] + ",half=" + click[2] + ",shape=straight,waterlogged=false]"));
            }
        }
        // Connected as a native placement connects it: a perpendicular stair in front makes an outer corner, behind an inner one.
        Object[][] corners = {{BlockFace.NORTH, "east", "outer_right"}, {BlockFace.NORTH, "west", "outer_left"},
            {BlockFace.SOUTH, "east", "inner_right"}, {BlockFace.SOUTH, "west", "inner_left"}};
        for (Object[] corner : corners) {
            cases.add(new Case("stair beside a vanilla stair " + corner[0] + " of it facing " + corner[1], stair, BlockFace.UP, .5, 180, 0,
                "minecraft:oak_stairs[facing=north,half=bottom,shape=" + corner[2] + ",waterlogged=false]",
                Map.of((BlockFace) corner[0], "minecraft:oak_stairs[facing=" + corner[1] + ",half=bottom,shape=straight,waterlogged=false]")));
        }

        // A trapdoor on a side hangs from it, in the half the click was in; on a top or a bottom it opens away from the player.
        String trapdoor = withFallback(ContentBlockProfileContractTest.TRAPDOOR);
        for (BlockFace side : List.of(BlockFace.NORTH, BlockFace.SOUTH, BlockFace.EAST, BlockFace.WEST)) {
            for (double hit : new double[] {.25, .75}) {
                cases.add(new Case("trapdoor, clicked " + side + " at " + hit, trapdoor, side, hit, 0, 0, "minecraft:oak_trapdoor[facing="
                    + side.name().toLowerCase(java.util.Locale.ROOT) + ",half=" + (hit > .5 ? "top" : "bottom")
                    + ",open=false,powered=false,waterlogged=false]"));
            }
        }
        for (int index = 0; index < 4; index++) {
            for (BlockFace face : List.of(BlockFace.UP, BlockFace.DOWN)) {
                cases.add(new Case("trapdoor, player facing " + PLAYER_FACES[index] + ", clicked " + face, trapdoor, face, .5, YAWS[index], 0,
                    "minecraft:oak_trapdoor[facing=" + TOWARDS_PLAYER[index] + ",half=" + (face == BlockFace.UP ? "bottom" : "top")
                        + ",open=false,powered=false,waterlogged=false]"));
            }
        }
        cases.add(new Case("trapdoor declared open", trapdoor.replace("\"open\":\"false\"", "\"open\":\"true\""), BlockFace.UP, .5, 0, 0,
            "minecraft:oak_trapdoor[facing=north,half=bottom,open=true,powered=false,waterlogged=false]"));

        // Grates and bulbs are never oriented; unwaxed copper is accepted, its weathering denied for owned cells.
        cases.add(new Case("grate, waxed", withFallback(ContentBlockProfileContractTest.GRATE), BlockFace.UP, .5, 0, 0,
            "minecraft:waxed_copper_grate[waterlogged=false]"));
        cases.add(new Case("grate, unwaxed, on a side", shaped("grate", "fixed", "minecraft:copper_grate", "{\"waterlogged\":\"false\"}"),
            BlockFace.NORTH, .5, 0, 0, "minecraft:copper_grate[waterlogged=false]"));
        cases.add(new Case("bulb, declared lit", withFallback(ContentBlockProfileContractTest.BULB), BlockFace.UP, .5, 0, 0,
            "minecraft:waxed_copper_bulb[lit=true,powered=false]"));
        cases.add(new Case("bulb, declared unlit", shaped("bulb", "fixed", "minecraft:copper_bulb", "{\"lit\":\"false\",\"powered\":\"false\"}"),
            BlockFace.UP, .5, 0, 0, "minecraft:copper_bulb[lit=false,powered=false]"));
        return cases;
    }

    @TestFactory
    List<DynamicTest> everyShapeAndOrientationPlacesAsItsClickSaysBreaksOnceAndSurvivesARestart() {
        List<Case> cases = cases();
        List<DynamicTest> tests = new ArrayList<>();
        for (int index = 0; index < cases.size(); index++) {
            Case shape = cases.get(index);
            int cell = index;
            tests.add(DynamicTest.dynamicTest(shape.name(), () -> placeBreakAndRestart(shape,
                world.getBlockAt(2 + (cell % 12) * 5, 64, 2 + (cell / 12) * 5), root.resolve("case-" + cell))));
        }
        return tests;
    }

    private void placeBreakAndRestart(Case shape, Block target, Path journal) throws Exception {
        assumeDescribed(shape);
        ContentPlan plan = plan(shape.config());
        for (var neighbour : shape.neighbours().entrySet())
            target.getRelative(neighbour.getKey()).setBlockData(Bukkit.createBlockData(neighbour.getValue()));
        Block support = support(target, shape.face());
        Map<BlockFace, String> before = around(target);
        ContentBlockInstance placed;
        try (Harness first = new Harness(plan, journal)) {
            PlayerMock player = player(first.stack(1), shape.yaw(), shape.pitch());
            assertEquals(Event.Result.DENY, click(player, support, shape.face(), shape.hitY()).useInteractedBlock(), "reserved");
            first.settle();
            assertSameState(shape.expected(), target.getBlockData().getAsString());
            placed = first.blocks.at(position(target)).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, placed.status());
            assertSameState(shape.expected(), placed.fingerprint());
            assertEquals(0, amount(player), "one item consumed");
            // Nothing but the owned cell changed (MockBukkit runs no physics: a neighbour's native update is Sprint 135's).
            assertEquals(before, around(target));
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness second = new Harness(plan, journal)) {
            assertEquals(placed, second.blocks.at(position(target)).orElseThrow(), "the same instance after a graceful restart");
            PlayerMock breaker = player(new ItemStack(Material.STICK), 0, 0);
            assertTrue(breaker.breakBlock(target));
            second.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(second), "the rule's drops");
            second.tick();
            second.tick();
            assertTrue(newDrops(second).isEmpty(), "once per root");
            assertTrue(second.blocks.at(position(target)).isEmpty());
            assertEquals(ContentBlockRuntime.Ownership.NONE, second.blocks.ownership(position(target)));
            assertEquals(before, around(target), "and breaking it changed nothing around it either");
        }
    }

    @Test
    void orientationRulesReadWhereThePlayerFacesAndLooksAsMinecraftDoes() {
        // Target-independent: the same rules the cases above place with, on both targets.
        assertEquals(BlockFace.SOUTH, ContentBlockShapes.horizontal(0));
        assertEquals(BlockFace.WEST, ContentBlockShapes.horizontal(90));
        assertEquals(BlockFace.NORTH, ContentBlockShapes.horizontal(180));
        assertEquals(BlockFace.EAST, ContentBlockShapes.horizontal(270));
        assertEquals(BlockFace.EAST, ContentBlockShapes.horizontal(-90));
        assertEquals(BlockFace.SOUTH, ContentBlockShapes.horizontal(44.9f));
        assertEquals(BlockFace.WEST, ContentBlockShapes.horizontal(45.1f));
        assertEquals(BlockFace.SOUTH, ContentBlockShapes.horizontal(360));
        assertEquals(BlockFace.SOUTH, ContentBlockShapes.nearestLooking(0, 0));
        assertEquals(BlockFace.WEST, ContentBlockShapes.nearestLooking(90, 0));
        assertEquals(BlockFace.NORTH, ContentBlockShapes.nearestLooking(180, 0));
        assertEquals(BlockFace.EAST, ContentBlockShapes.nearestLooking(-90, 0));
        assertEquals(BlockFace.DOWN, ContentBlockShapes.nearestLooking(0, 90));
        assertEquals(BlockFace.UP, ContentBlockShapes.nearestLooking(0, -90));
        // Straight ahead, up or down wins past 45 degrees; along a diagonal, sooner.
        assertEquals(BlockFace.SOUTH, ContentBlockShapes.nearestLooking(0, 44));
        assertEquals(BlockFace.DOWN, ContentBlockShapes.nearestLooking(0, 46));
        assertEquals(BlockFace.DOWN, ContentBlockShapes.nearestLooking(45, 40));
        assertEquals(BlockFace.UP, ContentBlockShapes.nearestLooking(45, -40));
    }

    @Test
    void aStairsConnectionFollowsItsNeighboursWithoutChangingTheInstanceButAnyOtherChangeIsNotTheBlockPlaced() throws Exception {
        ContentPlan plan = plan(withFallback(ContentBlockProfileContractTest.STAIR));
        Path journal = root.resolve("stairs");
        Block reconnected = world.getBlockAt(4, 64, 4);
        Block turned = world.getBlockAt(10, 64, 4);
        try (Harness blocks = new Harness(plan, journal)) {
            placeAt(blocks, reconnected, 180);
            placeAt(blocks, turned, 180);
            // A neighbour placed later reconnects it: Paper updates its shape without any event, and it stays the same instance.
            reconnected.setBlockData(Bukkit.createBlockData("minecraft:oak_stairs[facing=north,half=bottom,shape=inner_left,waterlogged=false]"));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(reconnected).kind());
            // Anything else is not the block placed: a change no event reported, so a conflict (Ticket 11): never its custom break.
            turned.setBlockData(Bukkit.createBlockData("minecraft:oak_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]"));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(turned).kind());
            blocks.blocks.close();
            assertTrue(blocks.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness blocks = new Harness(plan, journal)) {
            PlayerMock breaker = player(new ItemStack(Material.STICK), 0, 0);
            assertTrue(breaker.breakBlock(reconnected), "reconnected, still breakable after a restart");
            blocks.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks));
            // Reconciled at load as conflicted: it breaks as a native stair, drops nothing of Content's, and its record closes.
            assertTrue(blocks.blocks.at(position(turned)).isPresent());
            assertTrue(breaker.breakBlock(turned));
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(blocks.blocks.at(position(turned)).isEmpty());
        }
    }

    @Test
    void redstoneNeverOpensAnOwnedTrapdoorItsHandNeverDoesAndAnOpenTrapdoorsPowerFlagIsTolerated() throws Exception {
        Block closed = world.getBlockAt(4, 64, 4);
        Block vanilla = world.getBlockAt(10, 64, 4);
        vanilla.setBlockData(Bukkit.createBlockData("minecraft:oak_trapdoor[facing=north,half=bottom,open=false,powered=false,waterlogged=false]"));
        try (Harness blocks = new Harness(plan(withFallback(ContentBlockProfileContractTest.TRAPDOOR)), root.resolve("closed"))) {
            placeAt(blocks, closed, 0);
            // Paper asks before redstone opens a trapdoor (1.21.4: old current = open ? 15 : 0; 26.2: a binary change): an owned
            // one keeps its old current, so it stays as placed; a vanilla one opens.
            assertEquals(0, call(new BlockRedstoneEvent(closed, 0, 15)).getNewCurrent());
            assertEquals(15, call(new BlockRedstoneEvent(vanilla, 0, 15)).getNewCurrent());
            // Nobody opens it by hand either (native use waits for Ticket 05's policy).
            PlayerMock player = player(null, 0, 0);
            assertEquals(Event.Result.DENY, call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, closed, BlockFace.UP,
                EquipmentSlot.HAND)).useInteractedBlock());
            assertNotEquals(Event.Result.DENY, call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, vanilla, BlockFace.UP,
                EquipmentSlot.HAND)).useInteractedBlock());
            assertSameState("minecraft:oak_trapdoor[facing=north,half=bottom,open=false,powered=false,waterlogged=false]",
                closed.getBlockData().getAsString());
        }

        // 1.21.4 changes an open trapdoor's powered flag without any event when redstone reaches it: the same instance.
        Block open = world.getBlockAt(16, 64, 4);
        ContentPlan openPlan = plan(withFallback(ContentBlockProfileContractTest.TRAPDOOR.replace("\"open\":\"false\"", "\"open\":\"true\"")));
        Path journal = root.resolve("open");
        try (Harness blocks = new Harness(openPlan, journal)) {
            placeAt(blocks, open, 0);
            open.setBlockData(Bukkit.createBlockData("minecraft:oak_trapdoor[facing=north,half=bottom,open=true,powered=true,waterlogged=false]"));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(open).kind());
            blocks.blocks.close();
            assertTrue(blocks.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness blocks = new Harness(openPlan, journal)) {
            assertTrue(player(new ItemStack(Material.STICK), 0, 0).breakBlock(open));
            blocks.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks), "no orphan record: it breaks once, as placed");
            assertTrue(blocks.blocks.at(position(open)).isEmpty());
        }
    }

    @Test
    void aBulbKeepsItsNativeRedstoneOnBothTargets() throws Exception {
        Block bulb = world.getBlockAt(4, 64, 4);
        try (Harness blocks = new Harness(plan(shaped("bulb", "fixed", "minecraft:copper_bulb", "{\"lit\":\"false\",\"powered\":\"false\"}")),
            root.resolve("bulb"))) {
            placeAt(blocks, bulb, 0);
            // 26.2 asks before redstone toggles a bulb, 1.21.4 does not ask at all: the same behaviour on both is the native one.
            assertEquals(15, call(new BlockRedstoneEvent(bulb, 0, 15)).getNewCurrent());
        }
    }

    @Test
    void aBulbRedstoneToggledIsStillItsInstanceAfterARestartAndBreaksOnce() throws Exception {
        assumeRepresentable("minecraft:copper_bulb[lit=true,powered=true]");
        Block bulb = world.getBlockAt(4, 64, 4);
        ContentPlan plan = plan(shaped("bulb", "fixed", "minecraft:copper_bulb", "{\"lit\":\"false\",\"powered\":\"false\"}"));
        Path journal = root.resolve("bulb");
        try (Harness blocks = new Harness(plan, journal)) {
            placeAt(blocks, bulb, 0);
            // Redstone lit it: its light is the native lit state's, its identity unchanged.
            bulb.setBlockData(Bukkit.createBlockData("minecraft:copper_bulb[lit=true,powered=true]"));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(bulb).kind());
            blocks.blocks.close();
            assertTrue(blocks.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness blocks = new Harness(plan, journal)) {
            assertTrue(player(new ItemStack(Material.STICK), 0, 0).breakBlock(bulb));
            blocks.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(bulb)).isEmpty(), "no orphan record");
        }
    }

    @Test
    void redstoneNeverPulsesAnOwnedObserver() throws Exception {
        Assumptions.assumeTrue(Material.OBSERVER.createBlockData() instanceof Directional,
            "MockBukkit on this target describes no facing for an observer");
        Block owned = world.getBlockAt(4, 64, 4);
        Block vanilla = world.getBlockAt(10, 64, 4);
        vanilla.setType(Material.OBSERVER);
        try (Harness blocks = new Harness(plan(shaped("full", "facing", "minecraft:observer", "{\"powered\":\"false\"}")), root.resolve("observer"))) {
            placeAt(blocks, owned, 0);
            // An observer's tick asks before it powers (both targets) and returns when refused: an owned one never pulses.
            assertEquals(0, call(new BlockRedstoneEvent(owned, 0, 15)).getNewCurrent());
            assertEquals(15, call(new BlockRedstoneEvent(vanilla, 0, 15)).getNewCurrent());
        }
    }

    @Test
    void bucketsDispensersAndADebugStickNeverChangeAnOwnedCellButEveryOtherItemIsUsed() throws Exception {
        Block owned = world.getBlockAt(4, 64, 4);
        Block vanilla = world.getBlockAt(10, 64, 4);
        vanilla.setBlockData(Bukkit.createBlockData("minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]"));
        try (Harness blocks = new Harness(plan(withFallback(ContentBlockProfileContractTest.STAIR)), root.resolve("stairs"))) {
            placeAt(blocks, owned, 180);
            String placed = owned.getBlockData().getAsString();
            PlayerMock player = player(null, 0, 0);
            // A water bucket (or a fish bucket) emptied into a waterloggable owned cell would waterlog it.
            for (Material bucket : List.of(Material.WATER_BUCKET, Material.AXOLOTL_BUCKET)) {
                assertTrue(call(new PlayerBucketEmptyEvent(player, owned, owned, BlockFace.UP, bucket, new ItemStack(bucket),
                    EquipmentSlot.HAND)).isCancelled(), bucket.name());
                assertFalse(call(new PlayerBucketEmptyEvent(player, vanilla, vanilla, BlockFace.UP, bucket, new ItemStack(bucket),
                    EquipmentSlot.HAND)).isCancelled(), bucket.name() + " on vanilla");
            }
            // So would a dispenser facing it (a dispenser faces north by default: it stands south of each stair).
            Block facingOwned = world.getBlockAt(4, 64, 5);
            facingOwned.setType(Material.DISPENSER);
            Block facingVanilla = world.getBlockAt(10, 64, 5);
            facingVanilla.setType(Material.DISPENSER);
            assertTrue(call(new BlockDispenseEvent(facingOwned, new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled());
            assertFalse(call(new BlockDispenseEvent(facingOwned, new ItemStack(Material.ARROW), new Vector())).isCancelled());
            assertFalse(call(new BlockDispenseEvent(facingVanilla, new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled());
            // An operator's debug stick rewrites a block's state without any event; every other item is used as always.
            assertEquals(Event.Result.DENY, use(player, Material.DEBUG_STICK, owned).useItemInHand());
            assertNotEquals(Event.Result.DENY, use(player, Material.DEBUG_STICK, vanilla).useItemInHand());
            assertNotEquals(Event.Result.DENY, use(player, Material.BREAD, owned).useItemInHand());
            assertEquals(placed, owned.getBlockData().getAsString());
        }
    }

    @Test
    void weatheringScrapingWaxingAndLightningNeverChangeAnOwnedCopperCell() throws Exception {
        Block owned = world.getBlockAt(4, 64, 4);
        Block vanilla = world.getBlockAt(10, 64, 4);
        vanilla.setType(Material.COPPER_GRATE);
        Block exposed = world.getBlockAt(16, 64, 4);
        exposed.setType(Material.EXPOSED_COPPER_GRATE);
        try (Harness blocks = new Harness(plan(shaped("grate", "fixed", "minecraft:copper_grate", "{\"waterlogged\":\"false\"}")),
            root.resolve("copper"))) {
            placeAt(blocks, owned, 0);
            PlayerMock player = player(null, 0, 0);
            // Random-tick weathering is a BlockFormEvent; an axe's scrape, honeycomb's wax and lightning are EntityChangeBlockEvents.
            assertTrue(call(new BlockFormEvent(owned, exposed.getState())).isCancelled());
            assertFalse(call(new BlockFormEvent(vanilla, exposed.getState())).isCancelled());
            assertTrue(call(new EntityChangeBlockEvent(player, owned, Material.WAXED_COPPER_GRATE.createBlockData())).isCancelled());
            assertFalse(call(new EntityChangeBlockEvent(player, vanilla, Material.WAXED_COPPER_GRATE.createBlockData())).isCancelled());
            assertEquals(Material.COPPER_GRATE, owned.getType());
            assertEquals(1, blocks.blocks.health().cached());
        }
    }

    // ---- Fixtures -----------------------------------------------------------------------------------------------------

    /** Skips what this target's MockBukkit cannot describe: an axis or facing for a full block, or a non-default state. */
    private static void assumeDescribed(Case shape) {
        String backing = ContentBlockShapes.Native.parse(shape.expected()).key();
        BlockData defaults = Material.matchMaterial(backing).createBlockData();
        boolean oriented = shape.config().contains("\"shape\":\"full\"") && !shape.config().contains("\"orientation\":\"fixed\"");
        Assumptions.assumeTrue(!oriented || defaults instanceof Orientable || defaults instanceof Directional,
            "MockBukkit on this target describes no axis or facing for " + backing);
        assumeRepresentable(shape.expected());
    }

    private static void assumeRepresentable(String nativeData) {
        try {
            ContentBlockShapes.data(nativeData);
        } catch (RuntimeException unrepresentable) {
            Assumptions.abort("MockBukkit on this target cannot represent " + nativeData);
        }
    }

    private static void assertSameState(String expected, String actual) {
        assertEquals(ContentBlockShapes.Native.parse(expected), ContentBlockShapes.Native.parse(actual), actual);
    }

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentBlockProfileContractTest.blockItem(config));
    }

    /** The block the click is made on: the target's neighbour opposite the clicked face, made stone. */
    private static Block support(Block target, BlockFace face) {
        Block support = target.getRelative(face.getOppositeFace());
        support.setType(Material.STONE);
        return support;
    }

    /** Placed from the top of a stone support, by a player whose yaw decides a stair's or trapdoor's facing. */
    private void placeAt(Harness blocks, Block target, float yaw) {
        PlayerMock player = player(blocks.stack(1), yaw, 0);
        click(player, support(target, BlockFace.UP), BlockFace.UP, .5);
        blocks.settle();
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(target)).orElseThrow().status());
    }

    private PlayerMock player(ItemStack held, float yaw, float pitch) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 100, 0.5, yaw, pitch));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face, double hitY) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND, new Vector(0.5, hitY, 0.5)));
    }

    private PlayerInteractEvent use(Player player, Material held, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, new ItemStack(held), clicked, BlockFace.UP, EquipmentSlot.HAND));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static Map<BlockFace, String> around(Block target) {
        Map<BlockFace, String> states = new LinkedHashMap<>();
        for (BlockFace face : AROUND) states.put(face, target.getRelative(face).getBlockData().getAsString());
        return states;
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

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

    /** The runtime with its journal on a queue of disk work; later ticks are the server scheduler's. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final BukkitContentBlockListener listener;

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(directory, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            listener = new BukkitContentBlockListener(blocks);
            server.getPluginManager().registerEvents(listener, plugin);
            blocks.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /** One server tick, then whatever it handed to disk and back. */
        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        /** Retires the journal and lets it finish its queue, as the kernel's durable executor would. */
        @Override public void close() {
            HandlerList.unregisterAll(listener);
            journal.retire();
            io.runAll();
        }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /** Hops back from disk wait in a queue; later and repeating work runs on the server's own scheduler. */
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

    /**
     * Paper makes a drop's {@code Item} entity without adding it, raises the drop event, then adds what is still listed.
     * MockBukkit refuses to make an item it does not spawn at once and cannot add one later; this world does both.
     */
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
