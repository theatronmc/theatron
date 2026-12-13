package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import com.destroystokyo.paper.event.block.BlockDestroyEvent;
import com.google.gson.JsonObject;
import io.papermc.paper.event.entity.EntityInsideBlockEvent;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.MultipleFacing;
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
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockPhysicsEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.LeavesDecayEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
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
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Ticket 134.07 on actual world cells: string-like (tripwire) and chorus-like (chorus plant) custom blocks that stand on
 * a support and depend on it. The contract and record against the exact target; placement and its support rechecks;
 * which native properties are prevented or tolerated; breaking; support loss by a player, a World operation, a custom
 * support and every event that removes a support; the journal's say; graceful restart; and vanilla tripwires and chorus
 * plants left vanilla. Disk is a queue the test drives; later ticks are MockBukkit's scheduler. MockBukkit runs no
 * physics, no scheduled block ticks and no entity collision: where Paper would change a cell, the test raises the event
 * Paper raises and makes the change Paper makes.
 */
@org.junit.jupiter.api.Timeout(120)
final class ContentBlockSupportShapesTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String STRING_KEY = "theatron:silk_thread";
    private static final String CHORUS_KEY = "theatron:chorus_stem";
    private static final String STONE_KEY = "theatron:marble";
    private static final String MINING = "theatron:farming.area-mining";
    private static final Logger LOGGER = Logger.getLogger("content-block-support-test");
    private static final String DROP = ContentBlockProfileContractTest.DROP_DEFAULTS;
    private static final String FLOOR = "\"faces\":{\"floor\":true,\"wall\":false,\"ceiling\":false}";
    /** A string on stone that breaks at once and drops two feathers without a rule. */
    static final String STRING = "{\"shape\":\"string\",\"orientation\":\"fixed\",\"backing\":\"minecraft:tripwire\",\"state\":{}," + FLOOR + ","
        + "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:stone\"}],\"breakRules\":[],\"interactions\":[],\"nativeUse\":\"deny\","
        + ContentBlockProfileContractTest.PHYSICS + ",\"breakFallback\":{\"hardness\":0,\"toolDamage\":0,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:feather\",\"amountMin\":2,\"amountMax\":2," + DROP + "}]}}";
    /** A chorus on end stone or on another chorus plant, dropping one purple dye without a rule. */
    static final String CHORUS = "{\"shape\":\"chorus\",\"orientation\":\"fixed\",\"backing\":\"minecraft:chorus_plant\",\"state\":{}," + FLOOR + ","
        + "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:end_stone\"},{\"effect\":\"allow\",\"block\":\"minecraft:chorus_plant\"}],"
        + "\"breakRules\":[],\"interactions\":[],\"nativeUse\":\"deny\"," + ContentBlockProfileContractTest.PHYSICS
        + ",\"breakFallback\":{\"hardness\":0.4,\"toolDamage\":0,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:purple_dye\",\"amountMin\":1,\"amountMax\":1," + DROP + "}]}}";
    /** A full custom stone dropping one cobblestone: a support that is itself a custom block. */
    private static final String STONE_BLOCK = ContentBlockProfileContractTest.breaking("[]", "{\"hardness\":1.5,\"toolDamage\":0,"
        + "\"silkTouch\":false,\"drops\":[{\"material\":\"minecraft:cobblestone\",\"amountMin\":1,\"amountMax\":1," + DROP + "}]}");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockSupport");
        world = new DropWorld();
        world.setName("blocks");
        server.addWorld(world);
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- The contract and the record.

    @Test
    void bothShapesParseWithTheirOneBackingAFloorFaceAndAFingerprintOfWhatNothingRewrites() throws Exception {
        ContentBlockProfile string = profile(STRING);
        ContentBlockProfile chorus = profile(CHORUS);
        assertEquals(ContentBlockProfile.Shape.STRING, string.shape());
        assertEquals(EnumSet.of(ContentBlockProfile.Face.FLOOR), string.faces());
        assertEquals(ContentBlockProfile.Orientation.FIXED, string.orientation());
        assertEquals("minecraft:tripwire[disarmed=false,powered=false]", ContentBlockSupportShapes.fingerprint(string));
        assertEquals(ContentBlockProfile.Shape.CHORUS, chorus.shape());
        assertEquals("minecraft:chorus_plant", ContentBlockSupportShapes.fingerprint(chorus));
        // The one entry point records Ticket 07's fingerprint for them, and a full block's whole placed state.
        assertTrue(ContentBlockShapes.places(string, "minecraft:tripwire[disarmed=false,powered=false]"));
        assertFalse(ContentBlockShapes.places(string, "minecraft:tripwire[disarmed=true,powered=false]"));
        assertTrue(ContentBlockShapes.places(chorus, "minecraft:chorus_plant"));
        ContentBlockProfile stone = profile(ContentBlockProfileContractTest.STONE);
        assertEquals("minecraft:stone", ContentBlockShapes.fingerprint(stone, ContentBlockShapes.data(stone.nativeData())),
            "a full block's is as before");
        // Placed fixed on the floor only: no other orientation.
        assertThrows(InvalidRuntimeResourceException.class, () -> profile(STRING.replace("\"orientation\":\"fixed\"",
            "\"orientation\":\"horizontal\"")));
        // disarmed changes only inside a break the player's event accepted: the Creator may declare it.
        assertDoesNotThrow(() -> profile(STRING.replace("\"state\":{}", "\"state\":{\"disarmed\":\"true\"}")));
        // A chorus block may be timed like any other.
        assertDoesNotThrow(() -> profile(CHORUS.replace("\"breakRules\":[]", "\"breakRules\":[{\"tool\":{\"material\":\"minecraft:iron_axe\"},"
            + "\"hardness\":2,\"toolDamage\":1,\"silkTouch\":false,\"drops\":[]}]")));
    }

    @Test
    void theContractRefusesEveryInvalidStringOrChorusProfileAgainstTheExactTarget() throws Exception {
        String[][] cases = {
            {STRING.replace("minecraft:tripwire", "minecraft:stone"), "config.backing"},
            {STRING.replace("minecraft:tripwire", "minecraft:chorus_plant"), "config.backing"},
            {CHORUS.replace("\"minecraft:chorus_plant\",\"state\"", "\"minecraft:tripwire\",\"state\""), "config.backing"},
            {CHORUS.replace("\"minecraft:chorus_plant\",\"state\"", "\"minecraft:end_stone\",\"state\""), "config.backing"},
            // A full block is never backed by either: neither is solid.
            {STRING.replace("\"string\"", "\"full\""), "config.backing"},
            {STRING.replace("\"state\":{}", "\"state\":{\"powered\":\"false\"}"), "config.state.powered"},
            {STRING.replace("\"state\":{}", "\"state\":{\"attached\":\"false\"}"), "config.state.attached"},
            {STRING.replace("\"state\":{}", "\"state\":{\"north\":\"true\"}"), "config.state.north"},
            {STRING.replace("\"state\":{}", "\"state\":{\"disarmed\":\"maybe\"}"), "config.state.disarmed"},
            {STRING.replace("\"state\":{}", "\"state\":{\"axis\":\"y\"}"), "config.state.axis"},
            {CHORUS.replace("\"state\":{}", "\"state\":{\"up\":\"true\"}"), "config.state.up"},
            {STRING.replace("\"wall\":false", "\"wall\":true"), "config.faces"},
            {CHORUS.replace("\"floor\":true", "\"floor\":false").replace("\"ceiling\":false", "\"ceiling\":true"), "config.faces"},
            {STRING.replace("[{\"effect\":\"allow\",\"block\":\"minecraft:stone\"}]", "[]"), "config.supportFilters"},
            {STRING.replace("\"effect\":\"allow\"", "\"effect\":\"deny\""), "config.supportFilters"},
            {STRING.replace("\"breakRules\":[]", "\"breakRules\":[{\"tool\":{\"material\":\"minecraft:shears\"},\"hardness\":1,"
                + "\"toolDamage\":1,\"silkTouch\":false,\"drops\":[]}]"), "config.breakRules[0].hardness"},
            {STRING.replace("\"hardness\":0,", "\"hardness\":0.5,"), "config.breakFallback.hardness"},
        };
        for (String[] invalid : cases) {
            JsonObject fixture = ContentBlockProfileContractTest.blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentBlockProfileContractTest.parseWithTags(fixture), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
    }

    @Test
    void theRecordRefusesWhatTheContractRefuses() {
        var floor = Set.of(ContentBlockProfile.Face.FLOOR);
        var stone = List.of(new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.ALLOW, Optional.of("minecraft:stone"),
            Optional.empty(), Set.of("minecraft:stone")));
        var denyStone = List.of(new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.DENY, Optional.of("minecraft:stone"),
            Optional.empty(), Set.of("minecraft:stone")));
        var timed = new ContentBlockProfile.Breaking(List.of(), Optional.of(new ContentBlockProfile.BreakOutcome(1, 0, false, List.of())));
        var string = ContentBlockProfile.Shape.STRING;
        var chorus = ContentBlockProfile.Shape.CHORUS;
        assertDoesNotThrow(() -> record(string, "minecraft:tripwire", Map.of("disarmed", "true"), floor, stone, ContentBlockProfile.Breaking.NONE));
        assertDoesNotThrow(() -> record(chorus, "minecraft:chorus_plant", Map.of(), floor, stone, timed));
        assertThrows(IllegalArgumentException.class, () -> record(string, "minecraft:stone", Map.of(), floor, stone, ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(chorus, "minecraft:tripwire", Map.of(), floor, stone, ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(string, "minecraft:tripwire", Map.of("powered", "true"), floor, stone,
            ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(string, "minecraft:tripwire", Map.of("disarmed", "maybe"), floor, stone,
            ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(chorus, "minecraft:chorus_plant", Map.of("up", "true"), floor, stone,
            ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(string, "minecraft:tripwire", Map.of(),
            Set.of(ContentBlockProfile.Face.FLOOR, ContentBlockProfile.Face.WALL), stone, ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(chorus, "minecraft:chorus_plant", Map.of(), floor, List.of(),
            ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(chorus, "minecraft:chorus_plant", Map.of(), floor, denyStone,
            ContentBlockProfile.Breaking.NONE));
        assertThrows(IllegalArgumentException.class, () -> record(string, "minecraft:tripwire", Map.of(), floor, stone, timed));
    }

    @Test
    void theFingerprintToleratesConnectionsAndAttachmentButNeverPoweringOrDisarming() {
        String string = "minecraft:tripwire[disarmed=false,powered=false]";
        String wire = "minecraft:tripwire[attached=%s,disarmed=%s,east=%s,north=false,powered=%s,south=false,west=true]";
        assertTrue(ContentBlockSupportShapes.holds(string, data(wire.formatted("false", "false", "false", "false"))));
        assertTrue(ContentBlockSupportShapes.holds(string, data(wire.formatted("true", "false", "true", "false"))), "a hook attached it");
        assertFalse(ContentBlockSupportShapes.holds(string, data(wire.formatted("false", "false", "false", "true"))), "pressed");
        assertFalse(ContentBlockSupportShapes.holds(string, data(wire.formatted("false", "true", "false", "false"))), "disarmed");
        assertFalse(ContentBlockSupportShapes.holds(string, data("minecraft:tripwire_hook[attached=false,facing=north,powered=false]")));
        assertFalse(ContentBlockSupportShapes.holds(string, data("minecraft:air")));
        assertTrue(ContentBlockSupportShapes.holds("minecraft:chorus_plant",
            data("minecraft:chorus_plant[down=true,east=false,north=true,south=false,up=true,west=false]")));
        assertFalse(ContentBlockSupportShapes.holds("minecraft:chorus_plant", data("minecraft:chorus_flower[age=0]")));
        assertTrue(ContentBlockSupportShapes.holds("minecraft:stone", data("minecraft:stone")));
        assertFalse(ContentBlockSupportShapes.holds("minecraft:stone", data("minecraft:stone_bricks")));
        // The one entry point every break and support check calls hands a tripwire's or chorus plant's fingerprint here.
        assertTrue(ContentBlockShapes.holds(string, data(wire.formatted("true", "false", "true", "false"))));
        assertFalse(ContentBlockShapes.holds(string, data(wire.formatted("false", "false", "false", "true"))));
        assertTrue(ContentBlockShapes.holds("minecraft:chorus_plant",
            data("minecraft:chorus_plant[down=true,east=false,north=true,south=false,up=true,west=false]")));
    }

    // ---- Placement.

    @Test
    void bothShapesPlaceOnlyOnTheirDeclaredSupportAndAnEntityBlocksOnlyTheChorus() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS)))) {
            PlayerMock player = player(blocks.stack(STRING_KEY, 5));
            // The wrong support, and the side of the right one, reserve nothing and keep the item.
            PlayerInteractEvent dirt = click(player, solid(2, 63, 2, Material.DIRT), BlockFace.UP);
            PlayerInteractEvent side = click(player, solid(4, 64, 4, Material.STONE), BlockFace.NORTH);
            for (PlayerInteractEvent refused : List.of(dirt, side)) {
                assertEquals(Event.Result.DENY, refused.useItemInHand());
                assertNotEquals(Event.Result.DENY, refused.useInteractedBlock());
            }
            // A tripwire has no collision: a player standing in the cell does not block it, as in vanilla.
            PlayerMock standing = server.addPlayer();
            standing.teleport(new Location(world, 6.5, 64, 6.5));
            assertEquals(Event.Result.DENY, click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP).useInteractedBlock());
            blocks.settle();
            Block string = world.getBlockAt(6, 64, 6);
            assertEquals(Material.TRIPWIRE, string.getType());
            ContentBlockInstance instance = blocks.blocks.at(position(string)).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, instance.status());
            assertEquals("minecraft:tripwire[disarmed=false,powered=false]", instance.fingerprint());
            assertEquals(4, amount(player));
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());

            // A chorus plant collides: the same standing player refuses it.
            player.getInventory().setItemInMainHand(blocks.stack(CHORUS_KEY, 5));
            standing.teleport(new Location(world, 8.5, 64, 8.5));
            PlayerInteractEvent buried = click(player, solid(8, 63, 8, Material.END_STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, buried.useInteractedBlock());
            standing.teleport(new Location(world, 30.5, 64, 30.5));
            click(player, world.getBlockAt(8, 63, 8), BlockFace.UP);
            blocks.settle();
            assertEquals(Material.CHORUS_PLANT, world.getBlockAt(8, 64, 8).getType());
            assertEquals("minecraft:chorus_plant", blocks.blocks.at(position(world.getBlockAt(8, 64, 8))).orElseThrow().fingerprint());
            assertEquals(4, amount(player));
        }
    }

    @Test
    void theSupportIsCheckedAgainAtCommit() throws Exception {
        Map<String, Consumer<Block>> changes = new LinkedHashMap<>();
        changes.put("support gone", support -> support.setType(Material.AIR));
        changes.put("support refused", support -> support.setType(Material.DIRT));
        changes.put("support moving", support -> support.setType(Material.MOVING_PISTON));
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            PlayerMock player = player(blocks.stack(STRING_KEY, 5));
            int x = 2;
            for (var change : changes.entrySet()) {
                Block support = solid(x, 63, 2, Material.STONE);
                assertEquals(Event.Result.DENY, click(player, support, BlockFace.UP).useInteractedBlock(), change.getKey());
                blocks.io.runAll();
                change.getValue().accept(support);
                blocks.settle();
                assertEquals(Material.AIR, world.getBlockAt(x, 64, 2).getType(), change.getKey());
                assertTrue(blocks.blocks.at(position(world.getBlockAt(x, 64, 2))).isEmpty(), change.getKey());
                assertEquals(5, amount(player), change.getKey());
                x += 2;
            }
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    /** MockBukkit 1.21.4 has a chorus plant's properties but not its {@code MultipleFacing} data: skipped there. */
    @Test
    void aChorusIsPlacedWithTheConnectionsVanillaWouldGiveItAndStaysBreakableWhenNeighboursRewriteThem() throws Exception {
        Assumptions.assumeTrue(Material.CHORUS_PLANT.createBlockData() instanceof MultipleFacing,
            "this target's MockBukkit has no MultipleFacing chorus plant data");
        try (Harness blocks = new Harness(plan(Map.of(CHORUS_KEY, CHORUS)))) {
            solid(2, 64, 1, Material.CHORUS_PLANT);
            Block chorus = place(blocks, CHORUS_KEY, solid(2, 63, 2, Material.END_STONE));
            MultipleFacing placed = (MultipleFacing) chorus.getBlockData();
            assertTrue(placed.hasFace(BlockFace.DOWN), "end stone below");
            assertTrue(placed.hasFace(BlockFace.NORTH), "a chorus plant to the north");
            assertFalse(placed.hasFace(BlockFace.UP));
            // A neighbour update rewrites the connections: tolerated, the instance is still the one placed.
            MultipleFacing rewritten = (MultipleFacing) placed.clone();
            rewritten.setFace(BlockFace.NORTH, false);
            rewritten.setFace(BlockFace.UP, true);
            chorus.setBlockData(rewritten, false);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(chorus).kind());
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            assertTrue(digger.breakBlock(chorus));
            blocks.tick();
            assertEquals(List.of("minecraft:purple_dye x1"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(chorus)).isEmpty());
        }
    }

    // ---- Prevented properties, and vanilla left vanilla.

    @Test
    void vanillaTripwiresAndChorusPlantsBesideCustomOnesStayVanilla() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS)))) {
            solid(3, 63, 2, Material.STONE);
            Block vanillaWire = solid(3, 64, 2, Material.TRIPWIRE);
            solid(7, 63, 6, Material.END_STONE);
            Block vanillaChorus = solid(7, 64, 6, Material.CHORUS_PLANT);
            String wireBefore = vanillaWire.getBlockData().getAsString();
            String chorusBefore = vanillaChorus.getBlockData().getAsString();
            Block string = place(blocks, STRING_KEY, solid(2, 63, 2, Material.STONE));
            Block chorus = place(blocks, CHORUS_KEY, solid(6, 63, 6, Material.END_STONE));
            assertEquals(wireBefore, vanillaWire.getBlockData().getAsString(), "Content never writes a vanilla neighbour");
            assertEquals(chorusBefore, vanillaChorus.getBlockData().getAsString());
            PlayerMock walker = server.addPlayer();

            // An entity inside a tripwire presses it: never an owned one, always a vanilla one.
            assertTrue(call(new EntityInsideBlockEvent(walker, string)).isCancelled(), "an owned string is never pressed");
            assertFalse(call(new EntityInsideBlockEvent(walker, vanillaWire)).isCancelled());
            // Vanilla would destroy an unsupported chorus plant: never an owned one through its own rule, always a vanilla one.
            assertTrue(call(destroy(chorus)).isCancelled());
            assertFalse(call(destroy(vanillaChorus)).isCancelled());
            // A vanilla tripwire breaks as vanilla, with its own drop.
            List<String> seen = monitor();
            Digger digger = digger(new ItemStack(Material.SHEARS));
            assertTrue(digger.breakBlock(vanillaWire));
            assertEquals(List.of("3,64,2 minecraft:tripwire drops=true"), seen);
            // A vanilla tripwire whose support goes floats, as vanilla's does: Content never removes a vanilla block.
            solid(3, 64, 2, Material.TRIPWIRE);
            assertTrue(digger.breakBlock(world.getBlockAt(3, 63, 2)));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(Material.TRIPWIRE, world.getBlockAt(3, 64, 2).getType());
            assertEquals(Material.TRIPWIRE, string.getType());
            assertEquals(Material.CHORUS_PLANT, chorus.getType());
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(2, blocks.blocks.health().cached());
        }
    }

    @Test
    void vanillasOwnSurvivalRuleNeverRemovesAnOwnedChorusContentStillSupports() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(CHORUS_KEY, CHORUS)))) {
            Block support = solid(2, 63, 2, Material.END_STONE);
            Block chorus = place(blocks, CHORUS_KEY, support);
            // Vanilla thinks it unsupported (a neighbour update scheduled its tick): Paper raises this before destroying it.
            BlockDestroyEvent destroyed = call(destroy(chorus));
            assertTrue(destroyed.isCancelled());
            blocks.tick();
            blocks.tick();
            assertEquals(Material.CHORUS_PLANT, chorus.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(chorus)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());

            // The support went without any event (a plugin's own setType): vanilla's check is what shows it, and then
            // Content removes the chorus itself, with its fallback drops and never a chorus fruit.
            support.setType(Material.AIR);
            assertTrue(call(destroy(chorus)).isCancelled(), "the native destroy never runs on an owned cell");
            blocks.tick();
            assertEquals(Material.AIR, chorus.getType());
            assertEquals(List.of("minecraft:purple_dye x1"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(chorus)).isEmpty());
            assertFalse(Files.exists(blocks.journal.file(chunk(chorus))));
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "once");
        }
    }

    // ---- Breaking.

    @Test
    void breakingEitherShapeDropsItsOwnDropsOnceAndNeverTheBackingsItem() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS)))) {
            Block string = place(blocks, STRING_KEY, solid(2, 63, 2, Material.STONE));
            Block chorus = place(blocks, CHORUS_KEY, solid(6, 63, 6, Material.END_STONE));
            Digger digger = digger(new ItemStack(Material.SHEARS));
            // A string breaks at once, as its tripwire does.
            BlockDamageEvent dig = new BlockDamageEvent(digger, string, digger.getInventory().getItemInMainHand(), false);
            call(dig);
            assertTrue(dig.getInstaBreak());
            List<String> seen = monitor();

            assertTrue(digger.breakBlock(string));
            assertTrue(digger.breakBlock(chorus));
            assertEquals(List.of("2,64,2 minecraft:tripwire drops=false", "6,64,6 minecraft:chorus_plant drops=false"), seen,
                "no string item and no chorus fruit: the backing's own drops are off");
            blocks.tick();
            assertEquals(List.of("minecraft:feather x2", "minecraft:purple_dye x1"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(string)).isEmpty());
            assertTrue(blocks.blocks.at(position(chorus)).isEmpty());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    // ---- Support loss.

    @Test
    void aPlayerBreakingTheSupportRemovesTheDependentOnceWithItsFallbackDrops() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS)))) {
            Block stone = solid(2, 63, 2, Material.STONE);
            Block endStone = solid(6, 63, 6, Material.END_STONE);
            Block string = place(blocks, STRING_KEY, stone);
            Block chorus = place(blocks, CHORUS_KEY, endStone);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            // Ticket 05: a support loss is a committed removal nobody made: one BREAK each, without a player.
            List<com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence> removed = new java.util.ArrayList<>();
            for (String key : List.of(STRING_KEY, CHORUS_KEY)) blocks.blocks.events().subscribe(
                com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind.BREAK,
                new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:item", key), removed::add);

            assertTrue(digger.breakBlock(stone));
            assertTrue(digger.breakBlock(endStone));
            assertEquals(Material.TRIPWIRE, string.getType(), "checked once the world has settled, on a later tick");
            assertTrue(removed.isEmpty(), "breaking a vanilla support is no custom block's break");
            blocks.tick();
            assertEquals(Material.AIR, string.getType());
            assertEquals(Material.AIR, chorus.getType());
            assertEquals(List.of(position(string), position(chorus)), removed.stream().map(occurrence -> occurrence.block().position()).toList());
            assertTrue(removed.stream().allMatch(occurrence -> occurrence.playerId().isEmpty()));
            assertEquals(List.of("minecraft:feather x2", "minecraft:purple_dye x1"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(string)).isEmpty());
            assertTrue(blocks.blocks.at(position(chorus)).isEmpty());
            assertFalse(Files.exists(blocks.journal.file(chunk(string))), "the chunk's last records left the journal");
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");
        }
    }

    @Test
    void aRefusedOrUnmadeSupportChangeLeavesTheDependentInPlace() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            Block stone = solid(2, 63, 2, Material.STONE);
            Block string = place(blocks, STRING_KEY, stone);
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockBreakEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertFalse(digger.breakBlock(stone));
            HandlerList.unregisterAll(protection);
            // An event nothing acted on (Paper refused after it, or a plugin raised it without breaking).
            call(new BlockBreakEvent(stone, digger));
            call(new BlockBurnEvent(stone, null));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(Material.TRIPWIRE, string.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(string)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void aWorldOperationMiningTheSupportsRemovesEveryDependentOnce() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            List<Block> strings = new ArrayList<>();
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) solid(8 + dx, 64, 8 + dz, Material.STONE);
            for (int[] at : new int[][]{{7, 7}, {9, 7}, {9, 9}}) strings.add(place(blocks, STRING_KEY, world.getBlockAt(at[0], 64, at[1])));
            // The origin is the block the player broke natively; the job mines around it, as World's own tests stage it.
            world.getBlockAt(8, 64, 8).setType(Material.AIR);
            Digger miner = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            miner.teleport(new Location(world, 8.5, 67, 8.5, 0, 90));
            var mining = new WorldBlockOperationsRuntime(blocks.main, server::getPlayer, server::getWorld, server::isPrimaryThread,
                System::nanoTime, (cell, tool) -> true, report -> {});
            server.getPluginManager().registerEvents(mining, plugin);
            try {
                var outcome = mining.breakArea(new WorldBlockOperationsContract.AreaBreak(miner.getUniqueId(),
                    new BlockPosition(world.getUID(), 8, 64, 8), 1, 1, WorldBlockOperationsContract.Mineable.ANY, MINING))
                    .getCompletion().toCompletableFuture();
                for (int tick = 0; tick < 40 && !outcome.isDone(); tick++) blocks.tick();
                blocks.tick();
                blocks.tick();
                assertTrue(outcome.isDone());
                assertEquals(AbilityOutcome.APPLIED, outcome.join().outcome());
            } finally {
                mining.close();
                HandlerList.unregisterAll(mining);
            }
            for (Block string : strings) {
                assertEquals(Material.AIR, string.getType(), string.toString());
                assertTrue(blocks.blocks.at(position(string)).isEmpty());
            }
            assertEquals(List.of("minecraft:feather x2", "minecraft:feather x2", "minecraft:feather x2"), newDrops(blocks));
        }
    }

    @Test
    void aSupportThatIsItselfACustomBlockTakesWhatStandsOnItOneLevelATick() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS, STONE_KEY, STONE_BLOCK)))) {
            // A custom string on a custom stone: breaking the stone drops the stone's and then the string's, once each.
            Block marble = place(blocks, STONE_KEY, solid(2, 63, 2, Material.STONE));
            marble.setType(Material.STONE); // MockBukkit's block state lags its data; Paper reads the placed block.
            Block string = place(blocks, STRING_KEY, marble);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(marble));
            blocks.tick();
            assertEquals(Material.AIR, string.getType());
            assertEquals(List.of("minecraft:cobblestone x1", "minecraft:feather x2"), newDrops(blocks));

            // Three custom chorus plants stacked on end stone: each stands on the one below.
            Block endStone = solid(6, 63, 6, Material.END_STONE);
            Block bottom = place(blocks, CHORUS_KEY, endStone);
            Block middle = place(blocks, CHORUS_KEY, bottom);
            Block top = place(blocks, CHORUS_KEY, middle);
            assertTrue(digger.breakBlock(endStone));
            blocks.tick();
            assertEquals(List.of(Material.AIR, Material.CHORUS_PLANT, Material.CHORUS_PLANT), types(bottom, middle, top));
            blocks.tick();
            assertEquals(List.of(Material.AIR, Material.AIR, Material.CHORUS_PLANT), types(bottom, middle, top));
            blocks.tick();
            assertEquals(List.of(Material.AIR, Material.AIR, Material.AIR), types(bottom, middle, top));
            assertEquals(List.of("minecraft:purple_dye x1", "minecraft:purple_dye x1", "minecraft:purple_dye x1"), newDrops(blocks));
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    @Test
    void everyEventThatRemovesASupportIsASupportLoss() throws Exception {
        Map<String, Consumer<Block>> changes = new LinkedHashMap<>();
        PlayerMock actor = server.addPlayer();
        changes.put("entity explosion", support -> { call(new EntityExplodeEvent(actor, support.getLocation(), new ArrayList<>(List.of(support)),
            4, ExplosionResult.DESTROY)); support.setType(Material.AIR); });
        changes.put("block explosion", support -> { call(new BlockExplodeEvent(support, support.getState(), new ArrayList<>(List.of(support)),
            4, ExplosionResult.DESTROY)); support.setType(Material.AIR); });
        changes.put("piston push", support -> { call(new BlockPistonExtendEvent(world.getBlockAt(0, 60, 0), List.of(support), BlockFace.EAST));
            support.setType(Material.MOVING_PISTON); });
        changes.put("piston pull", support -> { call(new BlockPistonRetractEvent(world.getBlockAt(0, 60, 0), List.of(support), BlockFace.WEST));
            support.setType(Material.AIR); });
        changes.put("fluid", support -> { call(new BlockFromToEvent(support.getRelative(BlockFace.NORTH), support)); support.setType(Material.WATER); });
        changes.put("fire", support -> { call(new BlockBurnEvent(support, null)); support.setType(Material.AIR); });
        changes.put("fade", support -> { call(new BlockFadeEvent(support, support.getState())); support.setType(Material.AIR); });
        changes.put("decay", support -> { call(new LeavesDecayEvent(support)); support.setType(Material.AIR); });
        changes.put("entity", support -> { call(new EntityChangeBlockEvent(actor, support, Material.AIR.createBlockData())); support.setType(Material.AIR); });
        changes.put("server destroy", support -> { call(destroy(support)); support.setType(Material.AIR); });
        changes.put("form", support -> { call(new BlockFormEvent(support, support.getState())); support.setType(Material.DIRT); });
        changes.put("placement into it", support -> { call(new BlockPlaceEvent(support, support.getState(), support.getRelative(BlockFace.DOWN),
            new ItemStack(Material.DIRT), actor, true, EquipmentSlot.HAND)); support.setType(Material.DIRT); });
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            int x = 1;
            for (var change : changes.entrySet()) {
                Block support = solid(x, 63, 4, Material.STONE);
                Block string = place(blocks, STRING_KEY, support);
                change.getValue().accept(support);
                blocks.tick();
                assertEquals(Material.AIR, string.getType(), change.getKey());
                assertTrue(blocks.blocks.at(position(string)).isEmpty(), change.getKey());
                assertEquals(List.of("minecraft:feather x2"), newDrops(blocks), change.getKey());
                x++;
            }
        }
    }

    @Test
    void aSupportLossTheJournalCannotRecordWaitsGuardedAndRemovesOnceWhenItCan() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            Block stone = solid(2, 63, 2, Material.STONE);
            Block string = place(blocks, STRING_KEY, stone);
            boolean[] broken = {true};
            blocks.journal.beforeWrite(chunk -> { if (broken[0]) throw new IllegalStateException("disk full"); });
            // Another placement in the chunk fails to write: the chunk is unsaved, its newest records only in memory.
            PlayerMock placer = player(blocks.stack(STRING_KEY, 1));
            click(placer, solid(5, 63, 5, Material.STONE), BlockFace.UP);
            blocks.settle();
            assertEquals("failing", blocks.blocks.health().state());

            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(stone));
            blocks.tick();
            assertEquals(Material.TRIPWIRE, string.getType(), "a removal the journal cannot record waits");
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(string)).orElseThrow().status());
            assertFalse(digger.breakBlock(string), "and stays guarded meanwhile");
            assertTrue(newDrops(blocks).isEmpty());

            broken[0] = false;
            for (int tick = 0; tick < 60 && string.getType() != Material.AIR; tick++) blocks.tick();
            blocks.tick();
            assertEquals(Material.AIR, string.getType());
            assertEquals(List.of("minecraft:feather x2"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(string)).isEmpty());
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
            for (int tick = 0; tick < 25; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void atMostThirtyTwoSupportLossesAreRemovedInOneTick() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            PlayerMock player = player(blocks.stack(STRING_KEY, 64));
            List<Block> supports = new ArrayList<>();
            for (int index = 0; index < WorldBlockOperationsContract.MUTATIONS_PER_TICK + 1; index++) {
                Block support = solid(index % 11, 63, 2 + index / 11, Material.STONE);
                supports.add(support);
                click(player, support, BlockFace.UP);
            }
            // Ticket 14: 33 reservations of one chunk in one tick: the first is written at once, the rest in the chunk's one
            // snapshot of the next tick, so every string is committed before its support goes.
            blocks.tick();
            assertEquals(33, blocks.blocks.health().cached());
            for (int index = 0; index < 33; index++) {
                Block string = supports.get(index).getRelative(BlockFace.UP);
                assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(string)).orElseThrow().status());
            }
            call(new EntityExplodeEvent(player, supports.get(0).getLocation(), new ArrayList<>(supports), 4, ExplosionResult.DESTROY));
            supports.forEach(support -> support.setType(Material.AIR));

            blocks.tick();
            assertEquals(1, blocks.blocks.health().cached(), "32 this tick");
            blocks.tick();
            assertEquals(0, blocks.blocks.health().cached(), "the last one on the next");
            assertEquals(Collections.nCopies(33, "minecraft:feather x2"), newDrops(blocks));
        }
    }

    @Test
    void aGracefulRestartResumesBothShapesAndTheirSupportRule() throws Exception {
        ContentPlan plan = plan(Map.of(STRING_KEY, STRING, CHORUS_KEY, CHORUS));
        Block stone = solid(2, 63, 2, Material.STONE);
        Block endStone = solid(6, 63, 6, Material.END_STONE);
        ContentBlockInstance string;
        ContentBlockInstance chorus;
        try (Harness first = new Harness(plan)) {
            string = first.blocks.at(position(place(first, STRING_KEY, stone))).orElseThrow();
            chorus = first.blocks.at(position(place(first, CHORUS_KEY, endStone))).orElseThrow();
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }

        try (Harness second = new Harness(plan)) {
            assertEquals(string, second.blocks.at(string.position()).orElseThrow());
            assertEquals(chorus, second.blocks.at(chorus.position()).orElseThrow());
            Block chorusCell = world.getBlockAt(6, 64, 6);
            assertTrue(call(destroy(chorusCell)).isCancelled());
            assertTrue(call(new EntityInsideBlockEvent(server.addPlayer(), world.getBlockAt(2, 64, 2))).isCancelled());

            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(stone));
            assertTrue(digger.breakBlock(endStone));
            second.tick();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(Material.AIR, chorusCell.getType());
            assertEquals(List.of("minecraft:feather x2", "minecraft:purple_dye x1"), newDrops(second));
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), second.blocks.health());
        }
    }

    @Test
    void supportGuardsAreHighestWatchesAreMonitorAndNothingListensToPhysics() throws Exception {
        for (Method method : BukkitContentBlockSupportListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null) continue;
            assertFalse(handler.ignoreCancelled(), method.getName());
            assertEquals(method.getName().startsWith("guard") ? EventPriority.HIGHEST : EventPriority.MONITOR, handler.priority(),
                method.getName());
        }
        try (Harness blocks = new Harness(plan(Map.of(STRING_KEY, STRING)))) {
            // Paper builds a BlockPhysicsEvent for every physics update only while someone listens: Content never does.
            assertEquals(0, BlockPhysicsEvent.getHandlerList().getRegisteredListeners().length);
        }
    }

    // ---- Harness.

    /** The runtime with both listeners, its journal on a queue of disk work; later ticks are MockBukkit's scheduler. */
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

        /** One server tick, then whatever it handed to disk and back. */
        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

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

    /** A player whose item damage raises {@code PlayerItemDamageEvent}, which MockBukkit's does not implement. */
    private static final class Digger extends PlayerMock {
        Digger(ServerMock server, String name) { super(server, name); }

        @Override public void damageItemStack(EquipmentSlot slot, int amount) {
            Bukkit.getPluginManager().callEvent(new PlayerItemDamageEvent(this, getInventory().getItem(slot), amount));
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

    // ---- Helpers.

    /** Every Item under its own key, each carrying the one block profile {@code configs} gives it. */
    private static ContentPlan plan(Map<String, String> configs) throws Exception {
        Map<String, ContentPlan.ItemDefinition> items = new LinkedHashMap<>();
        String hash = null;
        for (var entry : configs.entrySet()) {
            ContentPlan parsed = ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(entry.getValue()));
            ContentPlan.ItemDefinition base = parsed.items().get(KEY);
            hash = parsed.presentationInputHash();
            items.put(entry.getKey(), new ContentPlan.ItemDefinition(entry.getKey(), base.carrierMaterial(), base.presentation(),
                base.components(), base.capabilities(), base.persistentData()));
        }
        return new ContentPlan(hash, items, Map.of());
    }

    private static ContentBlockProfile profile(String config) throws Exception {
        return ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(config))
            .capability(KEY, ContentBlockProfile.class).orElseThrow();
    }

    private static ContentBlockProfile record(ContentBlockProfile.Shape shape, String backing, Map<String, String> state,
                                              Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> filters,
                                              ContentBlockProfile.Breaking breaking) {
        return new ContentBlockProfile(ContentBlockProfile.ID, shape, ContentBlockProfile.Orientation.FIXED, backing, state, faces,
            filters, breaking, "c".repeat(64));
    }

    /** Block data that is only its text, as the fingerprint reads it: MockBukkit parses no tripwire property. */
    private static BlockData data(String text) {
        return (BlockData) Proxy.newProxyInstance(BlockData.class.getClassLoader(), new Class<?>[]{BlockData.class},
            (proxy, method, arguments) -> switch (method.getName()) {
                case "getAsString", "toString" -> text;
                case "hashCode" -> text.hashCode();
                case "equals" -> proxy == arguments[0];
                default -> throw new UnsupportedOperationException(method.getName());
            });
    }

    /** Paper's announcement of {@code Level.destroyBlock} for {@code block}: air left behind, its drops on. */
    private static BlockDestroyEvent destroy(Block block) {
        return new BlockDestroyEvent(block, Material.AIR.createBlockData(), block.getBlockData(), 0, true);
    }

    /** Placed as a player places it: a right click on the support's top with the Item, committed on a later tick. */
    private Block place(Harness blocks, String key, Block support) {
        PlayerMock placer = server.addPlayer();
        placer.teleport(new Location(world, 0.5, 5, 0.5));
        placer.getInventory().setItemInMainHand(blocks.stack(key, 1));
        call(new PlayerInteractEvent(placer, Action.RIGHT_CLICK_BLOCK, placer.getInventory().getItemInMainHand(), support,
            BlockFace.UP, EquipmentSlot.HAND));
        blocks.settle();
        Block placed = support.getRelative(BlockFace.UP);
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(placed)).orElseThrow().status(), key);
        return placed;
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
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

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND));
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private static List<Material> types(Block... blocks) {
        List<Material> types = new ArrayList<>();
        for (Block block : blocks) types.add(block.getType());
        return types;
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    /** Every uncancelled break as the last MONITOR listener sees it: where, what, and whether its own drops stand. */
    private List<String> monitor() {
        List<String> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockBreakEvent event) {
                if (event.isCancelled()) return;
                Block block = event.getBlock();
                seen.add(block.getX() + "," + block.getY() + "," + block.getZ() + " " + block.getType().getKey() + " drops=" + event.isDropItems());
            }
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

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static ContentBlockInstance.Chunk chunk(Block block) { return ContentBlockInstance.Chunk.of(position(block)); }
}
