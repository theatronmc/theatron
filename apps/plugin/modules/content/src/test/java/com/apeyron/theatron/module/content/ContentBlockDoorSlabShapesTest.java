package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.StateChange;
import com.apeyron.theatron.api.content.CustomBlockReference;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.destroystokyo.paper.event.block.BlockDestroyEvent;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.Bisected;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.type.Door;
import org.bukkit.block.data.type.Slab;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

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
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.StringJoiner;
import java.util.TreeMap;
import java.util.UUID;
import java.util.logging.Logger;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Ticket 134.08 on actual world cells: doors that own both halves as one instance, and slabs that merge into a double
 * slab. The contract and record against the exact target; placement of every cell with its rechecks, a cancelled
 * placement and a two-player race; breaking either half, a duplicate break, a Creative break and support loss under the
 * root; native open/close and redstone; slab halves, merging and every refused merge; graceful restart. Disk is a queue
 * the test drives; later ticks are MockBukkit's scheduler. MockBukkit runs no physics: where Paper would change a cell (a
 * door half losing its partner, an opened door), the test raises the event Paper raises and makes the change Paper makes.
 * MockBukkit 1.21.4 has no door block data, so this test's server hands one out there ({@link DoorServer}); 26.2's own is
 * used as it is.
 */
@org.junit.jupiter.api.Timeout(120)
@DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#doorHalfNames")
final class ContentBlockDoorSlabShapesTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String DOOR_KEY = "theatron:oak_gate";
    private static final String LOCKED_KEY = "theatron:locked_gate";
    private static final String SLAB_KEY = "theatron:marble_slab";
    private static final String OTHER_SLAB_KEY = "theatron:granite_slab";
    private static final Logger LOGGER = Logger.getLogger("content-block-door-slab-test");
    private static final String DROP = ContentBlockProfileContractTest.DROP_DEFAULTS;
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);
    /**
     * An oak door on any solid block, opened by hand (Ticket 05's one native-use policy, {@code allow}), dropping three
     * sticks without a rule. Placed {@code horizontal}, facing where the player faces, as Ticket 06 places a stair.
     */
    static final String DOOR = "{\"shape\":\"door\",\"orientation\":\"horizontal\",\"backing\":\"minecraft:oak_door\",\"state\":{},"
        + "\"faces\":{\"floor\":true,\"wall\":true,\"ceiling\":false},\"supportFilters\":[],\"breakRules\":[],"
        + "\"breakFallback\":{\"hardness\":3,\"toolDamage\":1,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:stick\",\"amountMin\":3,\"amountMax\":3," + DROP + "}]},"
        + "\"interactions\":[],\"nativeUse\":\"allow\"," + ContentBlockProfileContractTest.PHYSICS + "}";
    /** The same door, never opened by hand (the default policy, {@code deny}), and never standing on dirt. */
    static final String LOCKED_DOOR = DOOR.replace("\"nativeUse\":\"allow\"", "\"nativeUse\":\"deny\"")
        .replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"deny\",\"block\":\"minecraft:dirt\"}]");
    /**
     * An oak slab that merges: an iron axe drops two planks per unit (or, with Silk Touch, the slab itself) and pays one
     * durability; anything else drops one stick per unit. Placed {@code fixed}: a slab has no facing, its half comes from the
     * face and hit height as a stair's.
     */
    static final String SLAB = "{\"shape\":\"slab\",\"orientation\":\"fixed\",\"backing\":\"minecraft:oak_slab\",\"state\":{},"
        + "\"faces\":{\"floor\":true,\"wall\":true,\"ceiling\":true},\"supportFilters\":[],"
        + "\"breakRules\":[{\"tool\":{\"material\":\"minecraft:iron_axe\"},\"hardness\":2,\"toolDamage\":1,\"silkTouch\":true,"
        + "\"drops\":[{\"material\":\"minecraft:oak_planks\",\"amountMin\":2,\"amountMax\":2," + DROP + "}]}],"
        + "\"breakFallback\":{\"hardness\":2,\"toolDamage\":0,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:stick\",\"amountMin\":1,\"amountMax\":1," + DROP + "}]},\"mergeable\":true,"
        + "\"interactions\":[],\"nativeUse\":\"deny\"," + ContentBlockProfileContractTest.PHYSICS + "}";
    /** Another Item's slab on the same backing, which never merges. */
    static final String OTHER_SLAB = SLAB.replace("\"mergeable\":true", "\"mergeable\":false");
    /**
     * Ticket 10 on a door: a right click on either half switches its light (states that override nothing: its open stays its
     * native use's, denied here), 12 while on.
     */
    static final String LIT_DOOR = ContentBlockStatesContractTest.with(ContentBlockStatesContractTest.bindings(LOCKED_DOOR,
            "{\"id\":\"switch\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"off\",\"on\"]}"),
        "\"states\":[{\"id\":\"off\",\"state\":{},\"light\":0},{\"id\":\"on\",\"state\":{},\"light\":12}],\"initialState\":\"off\"");
    /** Ticket 10 on a mergeable slab: light 10 unless a left click darkens it (a right click stays the merge's). */
    static final String LIT_SLAB = ContentBlockStatesContractTest.with(ContentBlockStatesContractTest.bindings(SLAB,
            "{\"id\":\"switch\",\"click\":\"left\",\"sneaking\":\"any\",\"toggle\":[\"lit\",\"dark\"]}"),
        "\"light\":10,\"states\":[{\"id\":\"dark\",\"state\":{},\"light\":0},{\"id\":\"lit\",\"state\":{}}],\"initialState\":\"lit\"");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new DoorServer());
        plugin = MockBukkit.createMockPlugin("TheatronBlockDoorSlab");
        world = new DropWorld();
        world.setName("blocks");
        server.addWorld(world);
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- The contract and the record.

    @Test
    void bothShapesParseWithTheirOptionAndEachCellFingerprintsOnlyWhatNothingRewrites() throws Exception {
        ContentBlockProfile door = profile(DOOR);
        ContentBlockProfile slab = profile(SLAB);
        assertEquals(ContentBlockProfile.Shape.DOOR, door.shape());
        assertEquals(EnumSet.of(ContentBlockProfile.Face.FLOOR, ContentBlockProfile.Face.WALL), door.faces());
        // A door's hand use is Ticket 05's one policy: allowed here, denied by default; a slab has none to allow.
        assertEquals(ContentBlockProfile.NativeUse.ALLOW, door.nativeUse());
        assertFalse(door.mergeable());
        assertTrue(slab.mergeable());
        assertEquals(ContentBlockProfile.NativeUse.DENY, slab.nativeUse());
        assertEquals(ContentBlockProfile.NativeUse.DENY, profile(LOCKED_DOOR).nativeUse());
        assertTrue(ContentBlockShapes.hasNativeUse(ContentBlockProfile.Shape.DOOR));
        assertFalse(ContentBlockShapes.hasNativeUse(ContentBlockProfile.Shape.SLAB));
        assertEquals(Set.of("open"), ContentBlockShapes.nativeUseChanges(ContentBlockProfile.Shape.DOOR));
        assertEquals(Set.of(), ContentBlockShapes.nativeUseChanges(ContentBlockProfile.Shape.SLAB));

        // Facing, half and hinge (door) and type (slab) are enforced; open, powered and waterlogged are tolerated.
        assertEquals("minecraft:oak_door[facing=east,half=upper,hinge=right]", ContentBlockDoorSlabShapes.fingerprint(
            ContentBlockProfile.Shape.DOOR, data("minecraft:oak_door[facing=east,half=upper,hinge=right,open=true,powered=true]")));
        assertEquals("minecraft:oak_slab[type=double]", ContentBlockDoorSlabShapes.fingerprint(
            ContentBlockProfile.Shape.SLAB, data("minecraft:oak_slab[type=double,waterlogged=false]")));
        String lower = "minecraft:oak_door[facing=north,half=lower,hinge=left]";
        String wide = "minecraft:oak_door[facing=north,half=lower,hinge=left,open=%s,powered=%s]";
        // Through the one entry point every shape shares (ContentBlockShapes), which hands doors and slabs to their own class.
        assertEquals(lower, ContentBlockShapes.fingerprint(door, data(wide.formatted("false", "false"))));
        assertTrue(ContentBlockShapes.holds(lower, data(wide.formatted("true", "true"))), "opened by hand or powered");
        assertFalse(ContentBlockShapes.holds(lower, data("minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]")));
        assertFalse(ContentBlockShapes.holds(lower, data("minecraft:oak_door[facing=east,half=lower,hinge=left,open=false,powered=false]")));
        assertFalse(ContentBlockShapes.holds(lower, data("minecraft:oak_door[facing=north,half=lower,hinge=right,open=false,powered=false]")));
        assertTrue(ContentBlockShapes.holds("minecraft:oak_slab[type=bottom]", data("minecraft:oak_slab[type=bottom,waterlogged=true]")));
        assertFalse(ContentBlockShapes.holds("minecraft:oak_slab[type=bottom]", data("minecraft:oak_slab[type=double,waterlogged=false]")));
        // A trapdoor is Ticket 06's, never a door's: its whole state is recorded and only its powered flag tolerated.
        assertFalse(ContentBlockDoorSlabShapes.backs("minecraft:oak_trapdoor"));

        // What a profile places: its backing with exactly the enforced properties, each a value the shape takes.
        assertTrue(ContentBlockShapes.places(door, lower));
        assertTrue(ContentBlockShapes.places(door, "minecraft:oak_door[facing=west,half=upper,hinge=right]"));
        assertFalse(ContentBlockShapes.places(door, "minecraft:spruce_door[facing=west,half=upper,hinge=right]"));
        assertFalse(ContentBlockShapes.places(door, "minecraft:oak_door[facing=up,half=lower,hinge=left]"));
        assertFalse(ContentBlockShapes.places(door, "minecraft:oak_door[facing=north,half=lower]"));
        for (String type : List.of("bottom", "top", "double")) assertTrue(ContentBlockShapes.places(slab, "minecraft:oak_slab[type=" + type + "]"));
        assertFalse(ContentBlockShapes.places(slab, "minecraft:oak_slab"));

        // Orientation (Ticket 06's field): a door faces where the player faces, as a stair; a slab has no facing.
        assertEquals(ContentBlockProfile.Orientation.HORIZONTAL, door.orientation());
        assertEquals(ContentBlockProfile.Orientation.FIXED, slab.orientation());
        assertEquals(List.of(ContentBlockProfile.Orientation.HORIZONTAL), ContentBlockShapes.orientations(ContentBlockProfile.Shape.DOOR));
        assertEquals(List.of(ContentBlockProfile.Orientation.FIXED), ContentBlockShapes.orientations(ContentBlockProfile.Shape.SLAB));
        // A commit makes a cell again from its enforced properties, closed, unpowered and dry.
        assertEquals("minecraft:oak_slab[type=top]", ContentBlockShapes.fingerprint(slab,
            ContentBlockShapes.committing(slab, "minecraft:oak_slab[type=top]", world.getBlockAt(2, 64, 2))));

        // A door's upper record names its lower half as root; together they are the instance's cells. A double slab is two units.
        BlockPosition rootCell = new BlockPosition(world.getUID(), 2, 64, 2);
        BlockPosition upperCell = new BlockPosition(world.getUID(), 2, 65, 2);
        var upper = new ContentBlockInstance(UUID.randomUUID(), upperCell, rootCell, DOOR_KEY, "a".repeat(64), 0,
            "minecraft:oak_door[facing=north,half=upper,hinge=left]", ContentBlockInstance.Status.COMMITTED);
        assertEquals(List.of(rootCell, upperCell), ContentBlockDoorSlabShapes.cells(upper));
        var doubled = new ContentBlockInstance(UUID.randomUUID(), rootCell, rootCell, SLAB_KEY, "a".repeat(64), 0,
            "minecraft:oak_slab[type=double]", ContentBlockInstance.Status.COMMITTED);
        assertEquals(List.of(rootCell), ContentBlockDoorSlabShapes.cells(doubled));
        assertEquals(2, ContentBlockDoorSlabShapes.units(doubled));
        assertEquals(1, ContentBlockDoorSlabShapes.units(upper));
    }

    @Test
    void theContractRefusesEveryInvalidDoorOrSlabProfileAgainstTheExactTarget() throws Exception {
        String[][] cases = {
            {DOOR.replace("minecraft:oak_door", "minecraft:oak_trapdoor"), "config.backing"},
            {DOOR.replace("minecraft:oak_door", "minecraft:stone"), "config.backing"},
            {DOOR.replace("minecraft:oak_door", "minecraft:oak_slab"), "config.backing"},
            {SLAB.replace("minecraft:oak_slab", "minecraft:oak_door"), "config.backing"},
            {SLAB.replace("minecraft:oak_slab", "minecraft:oak_stairs"), "config.backing"},
            // A full block is never backed by a slab or a door: neither occludes, both have native state.
            {SLAB.replace("\"slab\"", "\"full\"").replace(",\"mergeable\":true", ""), "config.backing"},
            {DOOR.replace("\"state\":{}", "\"state\":{\"facing\":\"north\"}"), "config.state.facing"},
            {DOOR.replace("\"state\":{}", "\"state\":{\"half\":\"upper\"}"), "config.state.half"},
            {DOOR.replace("\"state\":{}", "\"state\":{\"open\":\"true\"}"), "config.state.open"},
            {SLAB.replace("\"state\":{}", "\"state\":{\"type\":\"double\"}"), "config.state.type"},
            {SLAB.replace("\"state\":{}", "\"state\":{\"waterlogged\":\"true\"}"), "config.state.waterlogged"},
            {DOOR.replace("\"ceiling\":false", "\"ceiling\":true"), "config.faces"},
            // A door's hand use is its nativeUse: stated when published, and no option of its own (openable is no field).
            {DOOR.replace(",\"nativeUse\":\"allow\"", ""), "config.nativeUse"},
            {DOOR.replace("\"nativeUse\":\"allow\"", "\"nativeUse\":\"allow\",\"openable\":true"), "config.openable"},
            {SLAB.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), "config.nativeUse"},
            {SLAB.replace(",\"mergeable\":true", ""), "config.mergeable"},
            {SLAB.replace("\"mergeable\":true", "\"mergeable\":\"yes\""), "config.mergeable"},
            {DOOR.replace("\"nativeUse\":\"allow\"", "\"nativeUse\":\"allow\",\"mergeable\":false"), "config.mergeable"},
            {ContentBlockProfileContractTest.STONE.replace("\"breakRules\":[]", "\"breakRules\":[],\"mergeable\":false"), "config.mergeable"},
            // Ticket 06's orientation: stated, horizontal for a door, fixed for a slab.
            {DOOR.replace(",\"orientation\":\"horizontal\"", ""), "config.orientation"},
            {DOOR.replace("\"horizontal\"", "\"fixed\""), "config.orientation"},
            {DOOR.replace("\"horizontal\"", "\"facing\""), "config.orientation"},
            {SLAB.replace("\"fixed\"", "\"horizontal\""), "config.orientation"},
            // Every shape refuses a tillable backing and a golem head before its own backing rule.
            {DOOR.replace("minecraft:oak_door", "minecraft:dirt"), "config.backing"},
            {SLAB.replace("minecraft:oak_slab", "minecraft:carved_pumpkin"), "config.backing"},
        };
        for (String[] invalid : cases) {
            JsonObject fixture = ContentBlockProfileContractTest.blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentBlockProfileContractTest.parseWithTags(fixture), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
        // Every door and slab of the target backs its shape; an iron door too (redstone opens it natively, never a hand).
        assertDoesNotThrow(() -> profile(DOOR.replace("minecraft:oak_door", "minecraft:iron_door")));
        assertDoesNotThrow(() -> profile(SLAB.replace("minecraft:oak_slab", "minecraft:stone_slab")));
    }

    @Test
    void theRecordRefusesWhatTheContractRefusesAndNoFootprintExceedsEightCellsOrOneChunk() {
        var floorWall = Set.of(ContentBlockProfile.Face.FLOOR, ContentBlockProfile.Face.WALL);
        var all = Set.of(ContentBlockProfile.Face.values());
        var door = ContentBlockProfile.Shape.DOOR;
        var slab = ContentBlockProfile.Shape.SLAB;
        var allow = ContentBlockProfile.NativeUse.ALLOW;
        var deny = ContentBlockProfile.NativeUse.DENY;
        assertDoesNotThrow(() -> record(door, "minecraft:oak_door", Map.of(), floorWall, allow, false));
        assertDoesNotThrow(() -> record(slab, "minecraft:oak_slab", Map.of(), all, deny, true));
        assertThrows(IllegalArgumentException.class, () -> record(slab, "minecraft:oak_slab", Map.of(), all, allow, false));
        assertThrows(IllegalArgumentException.class, () -> record(door, "minecraft:oak_door", Map.of(), floorWall, deny, true));
        assertThrows(IllegalArgumentException.class, () -> record(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), all, allow, false));
        assertThrows(IllegalArgumentException.class, () -> record(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), all, deny, true));
        assertThrows(IllegalArgumentException.class, () -> record(door, "minecraft:oak_door", Map.of("facing", "north"), floorWall, deny, false));
        assertThrows(IllegalArgumentException.class, () -> record(slab, "minecraft:oak_slab", Map.of("type", "top"), all, deny, false));
        assertThrows(IllegalArgumentException.class, () -> record(door, "minecraft:oak_door", Map.of(), all, deny, false));
        assertThrows(IllegalArgumentException.class, () -> record(door, "minecraft:oak_trapdoor", Map.of(), floorWall, deny, false));
        assertThrows(IllegalArgumentException.class, () -> record(slab, "minecraft:oak_door", Map.of(), all, deny, false));
        // The record refuses what the contract refuses for every shape: a wrong orientation, a tillable backing, a golem head.
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile(ContentBlockProfile.ID, door,
            ContentBlockProfile.Orientation.FIXED, "minecraft:oak_door", Map.of(), floorWall, List.of(), ContentBlockProfile.Breaking.NONE,
            List.of(), deny, "c".repeat(64), false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile(ContentBlockProfile.ID, slab,
            ContentBlockProfile.Orientation.HORIZONTAL, "minecraft:oak_slab", Map.of(), all, List.of(), ContentBlockProfile.Breaking.NONE,
            List.of(), deny, "c".repeat(64), false));
        assertThrows(IllegalArgumentException.class, () -> record(door, "minecraft:dirt", Map.of(), floorWall, deny, false));
        assertThrows(IllegalArgumentException.class, () -> record(slab, "minecraft:jack_o_lantern", Map.of(), all, deny, false));

        // Footprints: a door's two halves, one cell for every other shape; none above the bound of eight.
        assertEquals(8, ContentBlockProfile.MAX_FOOTPRINT);
        assertEquals(2, ContentBlockDoorSlabShapes.footprint(door));
        for (ContentBlockProfile.Shape shape : ContentBlockProfile.Shape.values()) {
            assertTrue(ContentBlockDoorSlabShapes.footprint(shape) <= ContentBlockProfile.MAX_FOOTPRINT, shape.name());
            if (shape != door) assertEquals(1, ContentBlockDoorSlabShapes.footprint(shape), shape.name());
        }
        // An instance's cells share one journal file: a record whose root lies in another chunk is refused.
        BlockPosition edge = new BlockPosition(world.getUID(), 16, 64, 0);
        BlockPosition beyond = new BlockPosition(world.getUID(), 15, 64, 0);
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockInstance(UUID.randomUUID(), edge, beyond, DOOR_KEY,
            "a".repeat(64), 0, "minecraft:oak_door[facing=north,half=upper,hinge=left]", ContentBlockInstance.Status.COMMITTED));
    }

    // ---- Door placement.

    @Test
    void aDoorOwnsBothHalvesAsOneInstanceFacingAndHingedFromThePlacement() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            List<String> placed = placements();
            PlayerMock player = player(blocks.stack(DOOR_KEY, 5), 180);
            PlayerInteractEvent reserved = click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            assertEquals(Event.Result.DENY, reserved.useItemInHand());
            assertEquals(Event.Result.DENY, reserved.useInteractedBlock());
            blocks.settle();
            Block lower = world.getBlockAt(2, 64, 2);
            Block upper = world.getBlockAt(2, 65, 2);
            assertEquals("minecraft:oak_door[facing=north,half=lower,hinge=left,open=false,powered=false]", lower.getBlockData().getAsString());
            assertEquals("minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]", upper.getBlockData().getAsString());
            ContentBlockInstance rootRecord = blocks.blocks.at(position(lower)).orElseThrow();
            ContentBlockInstance upperRecord = blocks.blocks.at(position(upper)).orElseThrow();
            assertEquals(rootRecord.instanceId(), upperRecord.instanceId());
            assertEquals(position(lower), rootRecord.root());
            assertEquals(position(lower), upperRecord.root());
            assertEquals("minecraft:oak_door[facing=north,half=lower,hinge=left]", rootRecord.fingerprint());
            assertEquals("minecraft:oak_door[facing=north,half=upper,hinge=left]", upperRecord.fingerprint());
            assertEquals(ContentBlockInstance.Status.COMMITTED, rootRecord.status());
            assertEquals(ContentBlockInstance.Status.COMMITTED, upperRecord.status());
            assertEquals(4, amount(player), "one door, one item");
            assertEquals(List.of("multi 2,64,2 2,65,2 against 2,63,2"), placed, "one event naming both cells");
            assertEquals(2, blocks.blocks.health().cached(), "the cache counts cells");
            assertTrue(Files.exists(blocks.journal.file(chunk(lower))));

            // Beside the first door's lower half, on its right: hinged on the other side, a double door.
            click(player, solid(3, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            assertEquals("minecraft:oak_door[facing=north,half=lower,hinge=right,open=false,powered=false]",
                world.getBlockAt(3, 64, 2).getBlockData().getAsString());
            // Nothing beside it: the side of the cell the click fell on.
            click(player, solid(8, 63, 8, Material.STONE), BlockFace.UP, new Vector(0.8, 1, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_door[facing=north,half=lower,hinge=right,open=false,powered=false]",
                world.getBlockAt(8, 64, 8).getBlockData().getAsString());
            // Against a wall's side, by a player facing west: the door stands in front of the wall, on the block below it.
            PlayerMock west = player(blocks.stack(DOOR_KEY, 1), 90);
            solid(12, 63, 8, Material.STONE);
            click(west, solid(11, 64, 8, Material.STONE), BlockFace.EAST, new Vector(1, 0.5, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_door[facing=west,half=lower,hinge=left,open=false,powered=false]",
                world.getBlockAt(12, 64, 8).getBlockData().getAsString());
            assertEquals("minecraft:oak_door[facing=west,half=upper,hinge=left,open=false,powered=false]",
                world.getBlockAt(12, 65, 8).getBlockData().getAsString());
            assertEquals(8, blocks.blocks.health().cached());
            assertEquals(2, amount(player));
        }
    }

    @Test
    void aDoorIsRefusedWhenAnyCellIsTakenUnsupportedOrOccupiedAndTheItemIsKept() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR, LOCKED_KEY, LOCKED_DOOR)))) {
            PlayerMock player = player(blocks.stack(DOOR_KEY, 5), 180);
            // The upper cell holds a block.
            solid(2, 65, 2, Material.STONE);
            refused(click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP));
            // What it would stand on is not solid.
            refused(click(player, solid(4, 63, 4, Material.TORCH), BlockFace.UP, CENTRE_TOP));
            // Under the top of the world there is room for one half only.
            int top = world.getMaxHeight() - 2;
            refused(click(player, solid(6, top, 6, Material.STONE), BlockFace.UP, CENTRE_TOP));
            // Someone stands in the upper cell (not the lower): a door would bury them.
            PlayerMock standing = server.addPlayer();
            standing.teleport(new Location(world, 9.5, 65.2, 9.5));
            refused(click(player, solid(9, 63, 9, Material.STONE), BlockFace.UP, CENTRE_TOP));
            standing.teleport(new Location(world, 0.5, 5, 0.5));
            // A door is never placed from a ceiling.
            refused(click(player, solid(11, 66, 11, Material.STONE), BlockFace.DOWN, new Vector(0.5, 0, 0.5)));
            // Its filters refuse the support.
            PlayerMock locked = player(blocks.stack(LOCKED_KEY, 1), 180);
            refused(click(locked, solid(13, 63, 13, Material.DIRT), BlockFace.UP, CENTRE_TOP));
            blocks.settle();
            assertEquals(5, amount(player));
            assertEquals(1, amount(locked));
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
            assertFalse(Files.exists(blocks.journal.file(chunk(world.getBlockAt(2, 64, 2)))));
            for (int[] cell : new int[][]{{2, 64, 2}, {4, 64, 4}, {9, 64, 9}, {13, 64, 13}}) {
                assertEquals(Material.AIR, world.getBlockAt(cell[0], cell[1], cell[2]).getType());
            }
        }
    }

    @Test
    void everyCellIsCheckedAgainAtCommitAndACancelledPlacementLeavesNeitherHalf() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            PlayerMock player = player(blocks.stack(DOOR_KEY, 5), 180);
            // The upper cell filled between the reservation and its commit.
            assertEquals(Event.Result.DENY, click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP).useInteractedBlock());
            blocks.io.runAll();
            world.getBlockAt(2, 65, 2).setType(Material.STONE);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(Material.STONE, world.getBlockAt(2, 65, 2).getType());
            // The support gone between the reservation and its commit.
            Block support = solid(4, 63, 4, Material.STONE);
            click(player, support, BlockFace.UP, CENTRE_TOP);
            blocks.io.runAll();
            support.setType(Material.AIR);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(4, 64, 4).getType());

            // Protection refuses the upper cell: the one event names both, so neither half is placed.
            List<String> seen = new ArrayList<>();
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockPlaceEvent event) {
                    if (!(event instanceof BlockMultiPlaceEvent multi)) return;
                    for (BlockState state : multi.getReplacedBlockStates()) {
                        seen.add(state.getX() + "," + state.getY() + "," + state.getZ());
                        if (state.getY() == 65) event.setCancelled(true);
                    }
                }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals(List.of("6,64,6", "6,65,6"), seen);
            assertEquals(Material.AIR, world.getBlockAt(6, 64, 6).getType());
            assertEquals(Material.AIR, world.getBlockAt(6, 65, 6).getType());

            assertEquals(5, amount(player), "nothing consumed by any of them");
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
            assertFalse(Files.exists(blocks.journal.file(chunk(support))));
        }
    }

    @Test
    void twoPlayersRacingForTheSameDoorSpaceMakeOneInstance() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            PlayerMock first = player(blocks.stack(DOOR_KEY, 2), 180);
            PlayerMock second = player(blocks.stack(DOOR_KEY, 2), 180);
            PlayerMock third = player(blocks.stack(DOOR_KEY, 2), 90);
            Block stone = solid(2, 64, 2, Material.STONE);
            assertEquals(Event.Result.DENY, click(first, stone, BlockFace.UP, CENTRE_TOP).useInteractedBlock());
            // The same space, before the first commits.
            assertNotEquals(Event.Result.DENY, click(second, stone, BlockFace.UP, CENTRE_TOP).useInteractedBlock());
            // A door whose lower half would be the first's upper, placed against a wall beside it.
            solid(1, 65, 2, Material.STONE);
            assertNotEquals(Event.Result.DENY, click(third, solid(1, 66, 2, Material.STONE), BlockFace.EAST, new Vector(1, 0.5, 0.5))
                .useInteractedBlock());
            // And one whose lower half would be the first's lower, from the same wall one block down.
            assertNotEquals(Event.Result.DENY, click(third, world.getBlockAt(1, 65, 2), BlockFace.EAST, new Vector(1, 0.5, 0.5))
                .useInteractedBlock());
            blocks.settle();
            ContentBlockInstance lower = blocks.blocks.at(new BlockPosition(world.getUID(), 2, 65, 2)).orElseThrow();
            ContentBlockInstance upper = blocks.blocks.at(new BlockPosition(world.getUID(), 2, 66, 2)).orElseThrow();
            assertEquals(lower.instanceId(), upper.instanceId());
            assertTrue(blocks.blocks.at(new BlockPosition(world.getUID(), 2, 67, 2)).isEmpty());
            assertEquals(2, blocks.blocks.health().cached(), "one instance");
            assertEquals(1, amount(first));
            assertEquals(2, amount(second));
            assertEquals(2, amount(third));
        }
    }

    // ---- Door breaking.

    @Test
    void breakingEitherHalfRemovesBothOnceWithOneDropSetAndOneToolCharge() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block lowerA = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upperA = lowerA.getRelative(BlockFace.UP);
            Block lowerB = placeDoor(blocks, DOOR_KEY, solid(6, 63, 6, Material.STONE));
            Block upperB = lowerB.getRelative(BlockFace.UP);
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            List<String> charges = charges();

            // The lower half. Paper then destroys the upper through its own shape update: the owned-cell guard cancels that.
            assertTrue(digger.breakBlock(lowerA));
            assertTrue(call(destroy(upperA)).isCancelled());
            assertEquals(Material.OAK_DOOR, upperA.getType(), "until the break completes");
            blocks.tick();
            assertEquals(Material.AIR, upperA.getType());
            assertTrue(blocks.blocks.at(position(lowerA)).isEmpty());
            assertTrue(blocks.blocks.at(position(upperA)).isEmpty());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            assertEquals(1, charges.size());

            // The upper half of the other: its lower half goes with it.
            assertTrue(digger.breakBlock(upperB));
            blocks.tick();
            assertEquals(Material.AIR, lowerB.getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            assertEquals(2, charges.size());
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");
            assertEquals(2, charges.size());
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
            assertFalse(Files.exists(blocks.journal.file(chunk(lowerA))));
        }
    }

    @Test
    void theOtherHalfBrokenInTheSameTickIsDeniedAndTheDoorDropsOnce() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            Digger other = digger(new ItemStack(Material.IRON_AXE));
            List<String> charges = charges();
            assertTrue(digger.breakBlock(lower));
            assertFalse(other.breakBlock(upper), "the instance is already going");
            assertEquals(Material.OAK_DOOR, upper.getType());
            blocks.tick();
            assertEquals(Material.AIR, upper.getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            assertEquals(List.of(digger.getName()), charges, "one charge, to the tool that broke it");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    /**
     * Delta review: another plugin's nested break at MONITOR ahead of Content (a vein miner) takes the door's other half first.
     * That break is accepted, so Content's MONITOR for the original break finds the instance removing because of it: nothing
     * was reopened, no diagnostic is recorded, and the door still drops once.
     */
    @Test
    void aNestedBreakOfTheOtherHalfAheadOfContentRecordsNoReopenedChangeAndTheDoorDropsOnce() throws Exception {
        boolean[] armed = {false};
        // Registered before Content's listeners, so its MONITOR runs first.
        Listener veinMiner = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void on(BlockBreakEvent event) {
                if (!armed[0] || event.isCancelled()) return;
                armed[0] = false;
                event.getPlayer().breakBlock(event.getBlock().getRelative(BlockFace.UP));
            }
        };
        server.getPluginManager().registerEvents(veinMiner, plugin);
        List<String> reopened = new ArrayList<>();
        java.util.logging.Handler diagnostics = new java.util.logging.Handler() {
            @Override public void publish(java.util.logging.LogRecord record) {
                if (record.getMessage() != null && record.getMessage().contains("against their policy")) reopened.add(record.getMessage());
            }
            @Override public void flush() {}
            @Override public void close() {}
        };
        LOGGER.addHandler(diagnostics);
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            List<String> charges = charges();

            armed[0] = true;
            assertTrue(digger.breakBlock(lower));
            assertFalse(armed[0], "the upper half was broken inside the lower's break");
            assertEquals(Material.AIR, upper.getType());
            assertEquals(List.of(), reopened, "removing because of an accepted break: nothing was reopened");
            blocks.tick();
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            assertEquals(List.of(digger.getName()), charges, "one charge, to the tool that broke it");
            assertTrue(blocks.blocks.at(position(lower)).isEmpty());
            assertTrue(blocks.blocks.at(position(upper)).isEmpty());
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");
            assertEquals(List.of(), reopened);
        } finally {
            LOGGER.removeHandler(diagnostics);
            HandlerList.unregisterAll(veinMiner);
        }
    }

    @Test
    void aCreativeBreakOfTheUpperHalfTakesTheLowerWithNoDropsAndNoCharge() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Digger creative = digger(new ItemStack(Material.IRON_AXE));
            creative.setGameMode(GameMode.CREATIVE);
            List<String> charges = charges();
            assertTrue(creative.breakBlock(upper));
            // Paper's own, in Creative: the lower half is set to air directly, raising nothing.
            lower.setType(Material.AIR);
            blocks.tick();
            assertTrue(blocks.blocks.at(position(lower)).isEmpty());
            assertTrue(blocks.blocks.at(position(upper)).isEmpty());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(charges.isEmpty());
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    @Test
    void aRefusedOrUnmadeBreakKeepsBothHalvesOwned() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockBreakEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            assertFalse(digger.breakBlock(upper));
            HandlerList.unregisterAll(protection);
            // An event nothing acted on: the instance is accepted, then released whole when nothing changed.
            call(new BlockBreakEvent(lower, digger));
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(upper)).orElseThrow().status());
            blocks.tick();
            for (Block half : List.of(lower, upper)) {
                assertEquals(Material.OAK_DOOR, half.getType());
                assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(half)).orElseThrow().status());
            }
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(upper).kind());
        }
    }

    // ---- Support loss.

    @Test
    void losingTheSupportUnderTheRootRemovesTheWholeDoorOnceWithItsFallbackDrops() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)))) {
            Block stone = solid(2, 63, 2, Material.STONE);
            Block lower = placeDoor(blocks, DOOR_KEY, stone);
            Block upper = lower.getRelative(BlockFace.UP);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(stone));
            // Paper's own survival rule would destroy the lower half next: never on an owned cell, Content decides.
            assertTrue(call(destroy(lower)).isCancelled());
            assertEquals(Material.OAK_DOOR, lower.getType());
            blocks.tick();
            assertEquals(Material.AIR, lower.getType());
            assertEquals(Material.AIR, upper.getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            assertTrue(blocks.blocks.at(position(lower)).isEmpty());
            assertTrue(blocks.blocks.at(position(upper)).isEmpty());

            // A support gone without any event: vanilla's check on the upper half is the instance's check, from its root.
            Block other = solid(6, 63, 6, Material.STONE);
            Block otherLower = placeDoor(blocks, DOOR_KEY, other);
            other.setType(Material.AIR);
            assertTrue(call(destroy(otherLower.getRelative(BlockFace.UP))).isCancelled());
            blocks.tick();
            assertEquals(Material.AIR, otherLower.getType());
            assertEquals(Material.AIR, otherLower.getRelative(BlockFace.UP).getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
            for (int tick = 0; tick < 25; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "once");
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    // ---- Native use and redstone.

    @Test
    void aDoorWhoseNativeUseIsAllowedOpensByHandFromEitherHalfKeepsItsIdentityAndRedstoneChangesNoOwnedDoor() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR, LOCKED_KEY, LOCKED_DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Block locked = placeDoor(blocks, LOCKED_KEY, solid(6, 63, 6, Material.STONE));
            Block lockedUpper = locked.getRelative(BlockFace.UP);
            ContentBlockInstance before = blocks.blocks.at(position(upper)).orElseThrow();
            PlayerMock hand = server.addPlayer();
            // Ticket 05's one policy, on either half: allow leaves the door's own use alone, deny (the default) denies it.
            for (Block half : List.of(lower, upper)) {
                assertNotEquals(Event.Result.DENY, click(hand, half, BlockFace.NORTH, null).useInteractedBlock(), "native use allowed");
            }
            for (Block half : List.of(locked, lockedUpper)) {
                assertEquals(Event.Result.DENY, click(hand, half, BlockFace.NORTH, null).useInteractedBlock(), "native use denied");
            }
            // An item's own use is never refused on an owned cell (Ticket 06); a debug stick's click is refused whole, on a door
            // whose native use is allowed too.
            PlayerInteractEvent eat = click(player(new ItemStack(Material.BREAD), 0), locked, BlockFace.NORTH, null);
            assertNotEquals(Event.Result.DENY, eat.useItemInHand(), "eating while aiming at a custom door");
            assertEquals(Event.Result.DENY, eat.useInteractedBlock(), "native use denied");
            PlayerInteractEvent stick = click(player(new ItemStack(Material.DEBUG_STICK), 0), lower, BlockFace.NORTH, null);
            assertEquals(Event.Result.DENY, stick.useItemInHand(), "a debug stick never rewrites an owned cell");
            assertEquals(Event.Result.DENY, stick.useInteractedBlock(), "a debug stick's click is refused whole");
            // Paper opens it: the clicked half, then the other copying it. Open is tolerated: the instance is the one placed.
            setDoor(lower, door -> door.setOpen(true));
            setDoor(upper, door -> door.setOpen(true));
            assertEquals(before, blocks.blocks.at(position(upper)).orElseThrow());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(upper).kind());
            assertTrue(blocks.blocks.governed(upper).isPresent(), "open, both halves are still the instance its profile governs");
            // Open, its use is still the policy's: a second click closes it, as the first opened it.
            assertNotEquals(Event.Result.DENY, click(hand, upper, BlockFace.NORTH, null).useInteractedBlock());

            // Redstone changes no owned cell until Ticket 09: the new current is held at the old one. A vanilla door is powered.
            Block vanilla = world.getBlockAt(10, 64, 10);
            vanilla.setBlockData(Material.OAK_DOOR.createBlockData());
            assertEquals(0, call(new BlockRedstoneEvent(locked, 0, 15)).getNewCurrent());
            assertEquals(0, call(new BlockRedstoneEvent(lockedUpper, 0, 15)).getNewCurrent());
            assertEquals(15, call(new BlockRedstoneEvent(vanilla, 0, 15)).getNewCurrent());
            // Powered or opened anyway, by nothing an event reports (a villager opens wooden doors): tolerated, never stuck.
            setDoor(locked, door -> { door.setPowered(true); door.setOpen(true); });
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(locked).kind());

            // An opened door still breaks as one instance, once.
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            assertTrue(digger.breakBlock(upper));
            blocks.tick();
            assertEquals(Material.AIR, lower.getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(blocks));
        }
    }

    /**
     * One redstone guard serves every shape (Tickets 06 and 08: doors, trapdoors and observers held, bulbs native, proven
     * per shape here and in {@code ContentBlockShapeTest}), and still no physics listener: Paper builds
     * {@code BlockPhysicsEvent} only while one is registered. Ticket 10's light listener adds neither.
     */
    @Test
    void oneRedstoneGuardServesEveryShapeAndNoPhysicsListenerIsRegistered() {
        List<java.lang.reflect.Method> handlers = new ArrayList<>();
        for (Class<?> listener : List.of(BukkitContentBlockListener.class, BukkitContentBlockSupportListener.class,
            BukkitContentBlockLightListener.class)) {
            for (var method : listener.getDeclaredMethods()) if (method.isAnnotationPresent(EventHandler.class)) handlers.add(method);
        }
        // One handler (closing review: Ticket 13's MONITOR re-check is gone, MONITOR only observes): the guard at HIGHEST.
        assertEquals(List.of(EventPriority.HIGHEST), handlers.stream()
            .filter(method -> method.getParameterTypes()[0] == BlockRedstoneEvent.class)
            .map(method -> method.getAnnotation(EventHandler.class).priority()).sorted().toList());
        assertTrue(handlers.stream().noneMatch(method -> method.getParameterTypes()[0] == org.bukkit.event.block.BlockPhysicsEvent.class));
    }

    @Test
    void theOwnedCellGuardCoversBothHalves() throws Exception {
        // blastResistant: true (Sprint 134 Ticket 09; false is now the default) keeps this test's point — the guard
        // covers both halves together — visible through an explosion that leaves them both standing; the default (an
        // explosion destroys both halves once) is ContentBlockPhysicsTest's "door" case to prove.
        String resistant = ContentBlockProfileContractTest.withPhysics(DOOR, "\"blastResistant\":false", "\"blastResistant\":true");
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, resistant)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            PlayerMock actor = server.addPlayer();
            // A vanilla door whose upper half would go into the custom door's lower cell.
            Block beside = world.getBlockAt(2, 63, 3);
            BlockMultiPlaceEvent vanillaDoor = new BlockMultiPlaceEvent(List.of(beside.getState(), upper.getState()), beside,
                new ItemStack(Material.OAK_DOOR), actor, true, EquipmentSlot.HAND);
            assertTrue(call(vanillaDoor).isCancelled());
            // A piston would destroy the lower half (a door's push reaction): it does not move.
            assertTrue(call(new BlockPistonExtendEvent(world.getBlockAt(0, 64, 2), List.of(lower), BlockFace.EAST)).isCancelled());
            // An explosion keeps both halves and takes the rest.
            Block dirt = solid(5, 64, 5, Material.DIRT);
            EntityExplodeEvent explosion = new EntityExplodeEvent(actor, lower.getLocation(), new ArrayList<>(List.of(lower, upper, dirt)),
                4, ExplosionResult.DESTROY);
            call(explosion);
            assertEquals(List.of(dirt), explosion.blockList());
        }
    }

    // ---- Slabs.

    @Test
    void aSlabTakesItsHalfFromTheClickedFaceAndTheHitHeight() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(SLAB_KEY, SLAB)))) {
            PlayerMock player = player(blocks.stack(SLAB_KEY, 10), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            click(player, solid(4, 66, 4, Material.STONE), BlockFace.DOWN, new Vector(0.5, 0, 0.5));
            click(player, solid(6, 64, 6, Material.STONE), BlockFace.EAST, new Vector(1, 0.8, 0.5));
            click(player, solid(9, 64, 9, Material.STONE), BlockFace.EAST, new Vector(1, 0.3, 0.5));
            click(player, solid(12, 64, 12, Material.STONE), BlockFace.EAST, null);
            // Ticket 14: five reservations of one chunk in one tick: the first is written at once, the rest in the chunk's one
            // snapshot of the next tick.
            blocks.tick();
            Map<String, String> expected = new LinkedHashMap<>();
            expected.put("2,64,2", "bottom");
            expected.put("4,65,4", "top");
            expected.put("7,64,6", "top");
            expected.put("10,64,9", "bottom");
            expected.put("13,64,12", "bottom");
            for (var cell : expected.entrySet()) {
                String[] at = cell.getKey().split(",");
                Block slab = world.getBlockAt(Integer.parseInt(at[0]), Integer.parseInt(at[1]), Integer.parseInt(at[2]));
                assertEquals("minecraft:oak_slab[type=" + cell.getValue() + ",waterlogged=false]", slab.getBlockData().getAsString(), cell.getKey());
                assertEquals("minecraft:oak_slab[type=" + cell.getValue() + "]", blocks.blocks.at(position(slab)).orElseThrow().fingerprint());
            }
            assertEquals(5, amount(player));
            // Ticket 09: the fingerprint's tolerance of water matches the profile's fluid policy. This slab resists water (the
            // default), so a waterlogged cell is not the slab placed: a conflict (Ticket 11), never a custom break that could
            // drop. A slab whose profile waterlogs keeps its identity wet (ContentBlockPhysicsTest).
            Block bottom = world.getBlockAt(2, 64, 2);
            Slab wet = (Slab) bottom.getBlockData().clone();
            wet.setWaterlogged(true);
            bottom.setBlockData(wet, false);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(bottom).kind());
        }
    }

    @Test
    void twoSlabsOfTheSameMergeableItemMakeOneDoubleSlabThatDropsForBothUnitsOnce() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(SLAB_KEY, SLAB)))) {
            PlayerMock player = player(blocks.stack(SLAB_KEY, 10), 0);
            List<String> placed = placements();
            Block slab = world.getBlockAt(2, 64, 2);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            ContentBlockInstance single = blocks.blocks.at(position(slab)).orElseThrow();
            // Its open half: the top face of a bottom slab.
            PlayerInteractEvent join = click(player, slab, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            assertEquals(Event.Result.DENY, join.useInteractedBlock());
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=double,waterlogged=false]", slab.getBlockData().getAsString());
            ContentBlockInstance doubled = blocks.blocks.at(position(slab)).orElseThrow();
            assertEquals(single.instanceId(), doubled.instanceId(), "one instance, now two units");
            assertEquals("minecraft:oak_slab[type=double]", doubled.fingerprint());
            assertEquals(ContentBlockInstance.Status.COMMITTED, doubled.status());
            assertEquals(8, amount(player), "one item per unit");
            assertEquals(List.of("single 2,64,2 against 2,63,2", "single 2,64,2 against 2,64,2"), placed);
            assertEquals(1, blocks.blocks.health().cached());

            // A top slab joined from below.
            Block top = world.getBlockAt(4, 65, 4);
            click(player, solid(4, 66, 4, Material.STONE), BlockFace.DOWN, new Vector(0.5, 0, 0.5));
            blocks.settle();
            click(player, top, BlockFace.DOWN, new Vector(0.5, 0, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=double]", blocks.blocks.at(position(top)).orElseThrow().fingerprint());
            // A bottom slab joined from a side, above its middle.
            Block side = world.getBlockAt(6, 64, 6);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            click(player, side, BlockFace.EAST, new Vector(1, 0.7, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=double]", blocks.blocks.at(position(side)).orElseThrow().fingerprint());
            // A slab in the cell the click aims at: the top of the block under a top slab joins it.
            Block aimed = world.getBlockAt(8, 65, 8);
            click(player, solid(8, 66, 8, Material.STONE), BlockFace.DOWN, new Vector(0.5, 0, 0.5));
            blocks.settle();
            click(player, solid(8, 64, 8, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=double]", blocks.blocks.at(position(aimed)).orElseThrow().fingerprint());
            assertEquals(2, amount(player));

            // Each double slab drops for both of its units, once: the fallback, the rule, and the rule's Silk Touch.
            List<String> charges = charges();
            assertTrue(digger(new ItemStack(Material.DIAMOND_PICKAXE)).breakBlock(slab));
            blocks.tick();
            assertEquals(List.of("minecraft:stick x1", "minecraft:stick x1"), newDrops(blocks));
            assertTrue(digger(new ItemStack(Material.IRON_AXE)).breakBlock(top));
            blocks.tick();
            assertEquals(List.of("minecraft:oak_planks x2", "minecraft:oak_planks x2"), newDrops(blocks));
            assertEquals(1, charges.size(), "one charge for both units");
            ItemStack silk = new ItemStack(Material.IRON_AXE);
            silk.addUnsafeEnchantment(Enchantment.SILK_TOUCH, 1);
            assertTrue(digger(silk).breakBlock(side));
            blocks.tick();
            assertEquals(List.of(SLAB_KEY + " x2"), newDrops(blocks));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");
            for (Block gone : List.of(slab, top, side)) {
                assertEquals(Material.AIR, gone.getType());
                assertTrue(blocks.blocks.at(position(gone)).isEmpty());
            }
        }
    }

    @Test
    void noSlabJoinsAnotherItemsAVanillaSlabOrOneThatDoesNotMergeAndARefusedMergeKeepsTheItem() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(SLAB_KEY, SLAB, OTHER_SLAB_KEY, OTHER_SLAB)))) {
            PlayerMock player = player(blocks.stack(SLAB_KEY, 10), 0);
            PlayerMock other = player(blocks.stack(OTHER_SLAB_KEY, 10), 0);
            // Another Item's slab, even on the same backing: its top face places a new slab above, as vanilla does.
            Block otherSlab = world.getBlockAt(2, 64, 2);
            click(other, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            ContentBlockInstance otherRecord = blocks.blocks.at(position(otherSlab)).orElseThrow();
            click(player, otherSlab, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            assertEquals(otherRecord, blocks.blocks.at(position(otherSlab)).orElseThrow());
            assertEquals("minecraft:oak_slab[type=bottom]", blocks.blocks.at(position(otherSlab.getRelative(BlockFace.UP))).orElseThrow().fingerprint());
            // A profile that does not merge: its own slab's top face places above too.
            Block lone = world.getBlockAt(4, 64, 4);
            click(other, solid(4, 63, 4, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            click(other, lone, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=bottom]", blocks.blocks.at(position(lone)).orElseThrow().fingerprint());
            assertEquals("minecraft:oak_slab[type=bottom]", blocks.blocks.at(position(lone.getRelative(BlockFace.UP))).orElseThrow().fingerprint());

            // A vanilla slab never joins a custom Item: on its top face the Item places above; aimed into its cell, refused.
            Block vanillaBottom = world.getBlockAt(6, 64, 6);
            vanillaBottom.setBlockData(Material.OAK_SLAB.createBlockData(), false);
            click(player, vanillaBottom, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            assertTrue(blocks.blocks.at(position(vanillaBottom)).isEmpty());
            assertEquals("minecraft:oak_slab[type=bottom,waterlogged=false]", vanillaBottom.getBlockData().getAsString());
            assertEquals("minecraft:oak_slab[type=bottom]", blocks.blocks.at(position(vanillaBottom.getRelative(BlockFace.UP))).orElseThrow().fingerprint());
            Block vanillaTop = world.getBlockAt(8, 65, 8);
            Slab topData = (Slab) Material.OAK_SLAB.createBlockData();
            topData.setType(Slab.Type.TOP);
            vanillaTop.setBlockData(topData, false);
            int kept = amount(player);
            assertNotEquals(Event.Result.DENY, click(player, solid(8, 64, 8, Material.STONE), BlockFace.UP, CENTRE_TOP).useInteractedBlock());
            blocks.settle();
            assertEquals(kept, amount(player));
            assertEquals("minecraft:oak_slab[type=top,waterlogged=false]", vanillaTop.getBlockData().getAsString());

            // A vanilla slab item on a custom slab: Paper places it into the owned cell; the guard refuses it.
            Block custom = otherSlab.getRelative(BlockFace.UP);
            ContentBlockInstance customRecord = blocks.blocks.at(position(custom)).orElseThrow();
            PlayerMock vanillaPlacer = player(new ItemStack(Material.OAK_SLAB, 4), 0);
            assertNotEquals(Event.Result.DENY, click(vanillaPlacer, custom, BlockFace.UP, new Vector(0.5, 0.5, 0.5)).useItemInHand());
            BlockPlaceEvent into = new BlockPlaceEvent(custom, custom.getState(), custom, new ItemStack(Material.OAK_SLAB), vanillaPlacer,
                true, EquipmentSlot.HAND);
            assertTrue(call(into).isCancelled());
            assertEquals(customRecord, blocks.blocks.at(position(custom)).orElseThrow());

            // Protection refuses the merge: the slab stays single, its record exactly as it was, the item kept.
            Block single = world.getBlockAt(10, 64, 10);
            click(player, solid(10, 63, 10, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            ContentBlockInstance singleRecord = blocks.blocks.at(position(single)).orElseThrow();
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockPlaceEvent event) { if (event.getBlockPlaced().getX() == 10) event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            int before = amount(player);
            assertEquals(Event.Result.DENY, click(player, single, BlockFace.UP, new Vector(0.5, 0.5, 0.5)).useInteractedBlock());
            // While the merge is pending, the slab it would join cannot be broken.
            assertFalse(digger(new ItemStack(Material.DIAMOND_PICKAXE)).breakBlock(single));
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals("minecraft:oak_slab[type=bottom,waterlogged=false]", single.getBlockData().getAsString());
            assertEquals(singleRecord, blocks.blocks.at(position(single)).orElseThrow());
            assertEquals(before, amount(player));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(single).kind());
        }
    }

    // ---- What Extensions see (Ticket 05's reads and events, for Ticket 08's multi-cell instances).

    @Test
    void aDoorIsOnePlaceAndOneBreakNamedByItsRootReadFromEitherHalfAndFlowSeesOneOfEach() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR)));
             ContentBlockEventsTest.FlowObserver flow = new ContentBlockEventsTest.FlowObserver(server, plugin)) {
            List<Occurrence> seen = subscribe(blocks, DOOR_KEY, Kind.PLACE, Kind.BREAK);
            PlayerMock player = player(blocks.stack(DOOR_KEY, 5), 180);
            Block support = solid(2, 63, 2, Material.STONE);
            Block lower = world.getBlockAt(2, 64, 2);
            Block upper = lower.getRelative(BlockFace.UP);

            // A listener takes the Item out of its slot during the door's one BlockMultiPlaceEvent: Content refuses it before
            // any observer, so neither half stands and nothing sees a placement.
            Listener thief = new Listener() {
                @EventHandler(priority = EventPriority.NORMAL) public void take(BlockPlaceEvent event) {
                    var inventory = event.getPlayer().getInventory();
                    inventory.setItem(9, inventory.getItemInMainHand().clone());
                    inventory.setItemInMainHand(null);
                }
            };
            server.getPluginManager().registerEvents(thief, plugin);
            click(player, support, BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            HandlerList.unregisterAll(thief);
            assertEquals(Material.AIR, lower.getType());
            assertEquals(Material.AIR, upper.getType());
            assertTrue(seen.isEmpty());
            assertTrue(flow.places.isEmpty(), "a door Content releases is never observed");
            assertEquals(5, player.getInventory().getItem(9).getAmount());
            player.getInventory().setItemInMainHand(player.getInventory().getItem(9));
            player.getInventory().setItem(9, null);

            // Placed: one PLACE, named by the root (the lower half); Flow sees its one BlockMultiPlaceEvent as one PLACE.
            click(player, support, BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            BlockPosition root = position(lower);
            CustomBlockReference instance = new CustomBlockReference(root, root, item(DOOR_KEY), 0);
            assertEquals(List.of(new Occurrence(Kind.PLACE, instance, Optional.of(player.getUniqueId()), Optional.empty())), seen);
            assertEquals(1, flow.places.size());
            assertEquals("minecraft:oak_door", flow.places.get(0).blockKey());
            assertEquals(root, flow.places.get(0).position());

            // Reads: either half is the instance, reported as itself with the lower half as root; only the root is a root.
            ContentBlockEvents reads = blocks.blocks.events();
            assertEquals(Optional.of(instance), reads.at(root));
            assertEquals(Optional.of(new CustomBlockReference(position(upper), root, item(DOOR_KEY), 0)), reads.at(position(upper)));
            assertEquals(Optional.of(instance), reads.byRoot(root));
            assertTrue(reads.byRoot(position(upper)).isEmpty());
            // Opened by hand, the same instance; with either half no longer the block placed, neither half reads.
            setDoor(lower, door -> door.setOpen(true));
            setDoor(upper, door -> door.setOpen(true));
            assertEquals(Optional.of(new CustomBlockReference(position(upper), root, item(DOOR_KEY), 0)), reads.at(position(upper)));
            BlockData upperHalf = upper.getBlockData().clone();
            upper.setType(Material.STONE);
            assertTrue(reads.at(root).isEmpty(), "the other half is not the block placed");
            assertTrue(reads.at(position(upper)).isEmpty());
            upper.setBlockData(upperHalf, false);
            assertEquals(Optional.of(instance), reads.at(root));

            // Broken from its upper half: Paper's one break event for Flow, one BREAK for the instance once it is removed.
            Digger digger = digger(new ItemStack(Material.IRON_AXE));
            assertTrue(digger.breakBlock(upper));
            assertEquals(1, flow.breaks.size());
            assertEquals("minecraft:oak_door", flow.breaks.get(0).blockKey());
            assertEquals(position(upper), flow.breaks.get(0).position());
            assertTrue(reads.at(root).isEmpty(), "already going");
            assertEquals(1, seen.size(), "nothing until the removal commits");
            blocks.tick();
            assertEquals(Material.AIR, lower.getType());
            assertEquals(new Occurrence(Kind.BREAK, instance, Optional.of(digger.getUniqueId()), Optional.empty()), seen.get(1));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(2, seen.size(), "one BREAK for both halves");

            // Its support gone: the instance goes once, from its root, without a player; Flow sees only the support's break.
            Block otherSupport = solid(6, 63, 6, Material.STONE);
            Block otherLower = placeDoor(blocks, DOOR_KEY, otherSupport);
            BlockPosition otherRoot = position(otherLower);
            CustomBlockReference other = new CustomBlockReference(otherRoot, otherRoot, item(DOOR_KEY), 0);
            assertEquals(Kind.PLACE, seen.get(2).kind());
            assertEquals(other, seen.get(2).block());
            assertTrue(digger.breakBlock(otherSupport));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(Material.AIR, otherLower.getType());
            assertEquals(Material.AIR, otherLower.getRelative(BlockFace.UP).getType());
            assertEquals(new Occurrence(Kind.BREAK, other, Optional.empty(), Optional.empty()), seen.get(3));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(4, seen.size());
            assertEquals(2, flow.places.size());
            assertEquals(List.of("minecraft:oak_door", "minecraft:stone"),
                flow.breaks.stream().map(occurrence -> occurrence.blockKey()).toList());
        }
    }

    @Test
    void aClickOnEitherHalfOfADoorIsOneInteractionOfTheInstanceUnderTheProfilesNativeUsePolicy() throws Exception {
        String binding = "\"interactions\":[{\"id\":\"knock\",\"click\":\"right\",\"sneaking\":\"any\"}]";
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, DOOR.replace("\"interactions\":[]", binding),
                LOCKED_KEY, LOCKED_DOOR.replace("\"interactions\":[]", binding))))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            Block locked = placeDoor(blocks, LOCKED_KEY, solid(6, 63, 6, Material.STONE));
            List<Occurrence> seen = subscribe(blocks, DOOR_KEY, Kind.INTERACT);
            List<Occurrence> lockedSeen = subscribe(blocks, LOCKED_KEY, Kind.INTERACT);
            BlockPosition root = position(lower);
            PlayerMock hand = player(null, 180);
            Occurrence knock = new Occurrence(Kind.INTERACT, new CustomBlockReference(root, root, item(DOOR_KEY), 0),
                Optional.of(hand.getUniqueId()), Optional.of(new CustomBlockEventsContract.Interaction(CustomBlockEventsContract.Hand.MAIN,
                    CustomBlockEventsContract.Click.RIGHT, false, "knock")));

            // Allowed: either half's own use is left alone, and each click is one INTERACT naming the instance by its root.
            assertNotEquals(Event.Result.DENY, click(hand, lower, BlockFace.NORTH, null).useInteractedBlock());
            // Paper's off-hand repeat of that click, on the same half in the same tick, is the same click.
            call(new PlayerInteractEvent(hand, Action.RIGHT_CLICK_BLOCK, null, lower, BlockFace.NORTH, EquipmentSlot.OFF_HAND));
            blocks.tick();
            assertNotEquals(Event.Result.DENY, click(hand, upper, BlockFace.NORTH, null).useInteractedBlock());
            assertEquals(List.of(knock, knock), seen);

            // Protection denies the click: no interaction, on either half.
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(PlayerInteractEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            blocks.tick();
            click(hand, lower, BlockFace.NORTH, null);
            click(hand, upper, BlockFace.NORTH, null);
            HandlerList.unregisterAll(protection);
            assertEquals(2, seen.size());

            // Denied (the default policy): the use is refused on either half, and each click is still one interaction.
            BlockPosition lockedRoot = position(locked);
            for (Block half : List.of(locked, locked.getRelative(BlockFace.UP))) {
                blocks.tick();
                assertEquals(Event.Result.DENY, click(hand, half, BlockFace.NORTH, null).useInteractedBlock());
            }
            assertEquals(2, lockedSeen.size());
            for (Occurrence occurrence : lockedSeen)
                assertEquals(new CustomBlockReference(lockedRoot, lockedRoot, item(LOCKED_KEY), 0), occurrence.block());

            // A door whose other half is not the block placed is governed by nothing: its use is denied, no click counts.
            upper.setType(Material.STONE);
            blocks.tick();
            assertEquals(Event.Result.DENY, click(hand, lower, BlockFace.NORTH, null).useInteractedBlock());
            assertEquals(2, seen.size());
        }
    }

    @Test
    void aSlabMergeIsOnePlaceForItsSecondUnitAndTheDoubleSlabBreaksOnce() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(SLAB_KEY, SLAB)));
             ContentBlockEventsTest.FlowObserver flow = new ContentBlockEventsTest.FlowObserver(server, plugin)) {
            List<Occurrence> seen = subscribe(blocks, SLAB_KEY, Kind.PLACE, Kind.BREAK);
            PlayerMock player = player(blocks.stack(SLAB_KEY, 10), 0);
            Block slab = world.getBlockAt(2, 64, 2);
            BlockPosition cell = position(slab);
            CustomBlockReference instance = new CustomBlockReference(cell, cell, item(SLAB_KEY), 0);
            Occurrence placed = new Occurrence(Kind.PLACE, instance, Optional.of(player.getUniqueId()), Optional.empty());
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            assertEquals(List.of(placed), seen);
            assertEquals(1, flow.places.size());

            // A merge protection refuses: nothing observed anywhere, the single slab as it was.
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockPlaceEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            click(player, slab, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals(1, seen.size());
            assertEquals(1, flow.places.size());
            assertEquals("minecraft:oak_slab[type=bottom]", blocks.blocks.at(cell).orElseThrow().fingerprint());

            // The merge places a second unit: one more PLACE, the same instance and reference; Flow sees its one event.
            click(player, slab, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            assertEquals("minecraft:oak_slab[type=double]", blocks.blocks.at(cell).orElseThrow().fingerprint());
            assertEquals(List.of(placed, placed), seen);
            assertEquals(2, flow.places.size());
            assertEquals(cell, flow.places.get(1).position());
            assertEquals(Optional.of(instance), blocks.blocks.events().at(cell));
            assertEquals(8, amount(player), "one unit consumed per PLACE");

            // The double slab's break: one removal, one BREAK, the drops of both units.
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(slab));
            blocks.tick();
            assertEquals(List.of("minecraft:stick x1", "minecraft:stick x1"), newDrops(blocks));
            for (int tick = 0; tick < 3; tick++) blocks.tick();
            assertEquals(List.of(placed, placed, new Occurrence(Kind.BREAK, instance, Optional.of(digger.getUniqueId()), Optional.empty())),
                seen);
            assertEquals(1, flow.breaks.size());
        }
    }

    // ---- Restart.

    @Test
    void aGracefulRestartResumesDoorsAndSlabsAsTheyWere() throws Exception {
        ContentPlan plan = plan(Map.of(DOOR_KEY, DOOR, SLAB_KEY, SLAB));
        Block doorStone = solid(2, 63, 2, Material.STONE);
        Block single = world.getBlockAt(6, 64, 6);
        Block doubled = world.getBlockAt(9, 64, 9);
        ContentBlockInstance lower;
        ContentBlockInstance upper;
        ContentBlockInstance bottom;
        ContentBlockInstance merged;
        try (Harness first = new Harness(plan)) {
            Block door = placeDoor(first, DOOR_KEY, doorStone);
            lower = first.blocks.at(position(door)).orElseThrow();
            upper = first.blocks.at(position(door.getRelative(BlockFace.UP))).orElseThrow();
            PlayerMock player = player(first.stack(SLAB_KEY, 5), 0);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP, CENTRE_TOP);
            click(player, solid(9, 63, 9, Material.STONE), BlockFace.UP, CENTRE_TOP);
            // Ticket 14: the second reservation's record joins its chunk's one snapshot of the next tick.
            first.tick();
            click(player, doubled, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            // Ticket 14: the chunk was written this tick already: the merge's reservation joins its one snapshot of the next tick.
            first.tick();
            bottom = first.blocks.at(position(single)).orElseThrow();
            merged = first.blocks.at(position(doubled)).orElseThrow();
            first.blocks.close();
            // What close queued (a commit's snapshot put off to the next tick) is written, as the durable executor would.
            first.settle();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }

        try (Harness second = new Harness(plan)) {
            assertEquals(lower, second.blocks.at(lower.position()).orElseThrow());
            assertEquals(upper, second.blocks.at(upper.position()).orElseThrow());
            assertEquals(bottom, second.blocks.at(bottom.position()).orElseThrow());
            assertEquals(merged, second.blocks.at(merged.position()).orElseThrow());
            assertEquals(4, second.blocks.health().cached());
            // The door still breaks as one instance, once; the double slab for both units; the single slab still merges.
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertTrue(digger.breakBlock(world.getBlockAt(2, 65, 2)));
            second.tick();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(second));
            assertTrue(digger.breakBlock(doubled));
            second.tick();
            assertEquals(List.of("minecraft:stick x1", "minecraft:stick x1"), newDrops(second));
            PlayerMock again = player(second.stack(SLAB_KEY, 1), 0);
            click(again, single, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            second.settle();
            ContentBlockInstance joined = second.blocks.at(position(single)).orElseThrow();
            assertEquals(bottom.instanceId(), joined.instanceId());
            assertEquals("minecraft:oak_slab[type=double]", joined.fingerprint());
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0), second.blocks.health());
        }
    }

    // ---- Ticket 10 on doors and slabs (the merge of Tickets 08 and 10).

    /**
     * A door's or slab's states override no native property at the contract and the record, whatever the native-use policy
     * (a door's {@code open} is its native use's, a slab's {@code type} its placement's and merge's): light alone changes.
     */
    @Test
    void aDoorOrSlabStateOverridesNoNativePropertyAndChangesOnlyItsLight() throws Exception {
        ContentBlockProfile door = profile(LIT_DOOR);
        assertEquals(List.of("off", "on"), door.states().states().stream().map(ContentBlockStates.State::id).toList());
        assertEquals(Map.of(), ContentBlockStates.placedState(door));
        assertEquals(12, ContentBlockStates.light(door, Optional.of("on")));
        assertEquals(0, ContentBlockStates.light(door, Optional.of("off")));
        ContentBlockProfile slab = profile(LIT_SLAB);
        assertTrue(slab.mergeable());
        assertEquals(10, ContentBlockStates.light(slab, Optional.of("lit")), "a state without its own light keeps the profile's");
        assertDoesNotThrow(() -> profile(ContentBlockStatesContractTest.with(DOOR, "\"states\":[{\"id\":\"off\",\"state\":{}},"
            + "{\"id\":\"on\",\"state\":{},\"light\":12}],\"initialState\":\"off\"")), "under an allowed native use too");

        String[][] cases = {
            {DOOR, "open", "true"}, {LOCKED_DOOR, "open", "true"}, {LOCKED_DOOR, "open", "false"}, {DOOR, "powered", "false"},
            {LOCKED_DOOR, "half", "upper"}, {LOCKED_DOOR, "hinge", "right"}, {SLAB, "type", "double"}, {SLAB, "waterlogged", "false"},
        };
        for (String[] invalid : cases) {
            String config = ContentBlockStatesContractTest.with(invalid[0], "\"states\":[{\"id\":\"a\",\"state\":{\"" + invalid[1]
                + "\":\"" + invalid[2] + "\"}}],\"initialState\":\"a\"");
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(config)), config).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\.config\\.states\\[0]\\.state\\." + invalid[1]
                + ":.*never changes with a state.*"), config + " -> " + message);
        }
        for (var nativeUse : ContentBlockProfile.NativeUse.values()) {
            assertThrows(IllegalArgumentException.class, () -> stated(ContentBlockProfile.Shape.DOOR, "minecraft:oak_door", nativeUse,
                false, Map.of("open", "true")), nativeUse.name());
        }
        assertThrows(IllegalArgumentException.class, () -> stated(ContentBlockProfile.Shape.SLAB, "minecraft:oak_slab",
            ContentBlockProfile.NativeUse.DENY, true, Map.of("type", "double")));
        assertDoesNotThrow(() -> stated(ContentBlockProfile.Shape.DOOR, "minecraft:oak_door", ContentBlockProfile.NativeUse.ALLOW, false,
            Map.of()));
        assertDoesNotThrow(() -> stated(ContentBlockProfile.Shape.SLAB, "minecraft:oak_slab", ContentBlockProfile.NativeUse.DENY, true,
            Map.of()));
    }

    /**
     * A door's state and light are its instance's: one change of both records (changing together, then committed together),
     * one state revision, one STATE_CHANGED named by the root from a click on either half, one protection question for the
     * root; one light listed on the root, its cells beside either half (six at most), never instance cells; and a break of
     * either half takes the whole door and its light once.
     */
    @Test
    void aDoorsStateAndLightAreItsInstancesOneChangeOneRevisionAndOneStateChangedNamedByItsRoot() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, LIT_DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            BlockPosition root = position(lower);
            for (Block half : List.of(lower, upper)) {
                ContentBlockInstance placed = blocks.blocks.at(position(half)).orElseThrow();
                assertEquals(Optional.of("off"), placed.state());
                assertEquals(0, placed.stateRevision());
                assertTrue(placed.light().isEmpty());
            }
            String lowerData = lower.getBlockData().getAsString();
            String upperData = upper.getBlockData().getAsString();
            // Someone's own light above the door: never the door's.
            Block unrelated = solid(2, 66, 2, Material.LIGHT);
            List<Occurrence> seen = subscribe(blocks, DOOR_KEY, Kind.INTERACT, Kind.STATE_CHANGED);
            PlayerMock hand = player(null, 0);

            // A click on the upper half is the instance's: both records change together, and meanwhile neither half is governed.
            PlayerInteractEvent click = use(hand, Action.RIGHT_CLICK_BLOCK, upper);
            assertEquals(Event.Result.DENY, click.useInteractedBlock(), "its open stays its native use's, denied here");
            for (Block half : List.of(lower, upper)) {
                assertEquals(ContentBlockInstance.Status.CHANGING, blocks.blocks.at(position(half)).orElseThrow().status());
                assertTrue(blocks.blocks.events().at(position(half)).isEmpty());
                assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(half).kind());
            }
            blocks.settle();
            ContentBlockInstance rootRecord = blocks.blocks.at(root).orElseThrow();
            ContentBlockInstance upperRecord = blocks.blocks.at(position(upper)).orElseThrow();
            for (ContentBlockInstance record : List.of(rootRecord, upperRecord)) {
                assertEquals(ContentBlockInstance.Status.COMMITTED, record.status());
                assertEquals(Optional.of("on"), record.state());
                assertEquals(1, record.stateRevision());
            }
            List<BlockPosition> lit = List.of(at(2, 64, 1), at(3, 64, 2), at(2, 64, 3), at(1, 64, 2), at(2, 65, 1), at(3, 65, 2));
            assertEquals(lit, rootRecord.light().cells(), "beside either half, in a fixed order, six at most");
            assertEquals(12, rootRecord.light().level());
            assertTrue(upperRecord.light().isEmpty(), "listed once, on the root");
            for (BlockPosition cell : lit) {
                assertLit(block(cell), 12);
                assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(cell));
                assertFalse(blocks.blocks.guards(block(cell)));
                assertTrue(blocks.blocks.events().at(cell).isEmpty());
            }
            assertEquals(lowerData, lower.getBlockData().getAsString(), "a door's state changes no native property");
            assertEquals(upperData, upper.getBlockData().getAsString());
            assertEquals(List.of(Kind.INTERACT, Kind.STATE_CHANGED), kinds(seen));
            assertEquals(new Occurrence(Kind.STATE_CHANGED, new CustomBlockReference(root, root, item(DOOR_KEY), 1),
                Optional.of(hand.getUniqueId()), Optional.empty(), Optional.of(new StateChange("off", "on", Optional.of("switch")))),
                seen.get(1));
            assertEquals(Optional.of(new CustomBlockReference(position(upper), root, item(DOOR_KEY), 1)),
                blocks.blocks.events().at(position(upper)));

            // An Extension names the instance by its root; protection is asked once, for the root, as the player.
            ContentBlockStateChanges states = blocks.blocks.states();
            UUID id = hand.getUniqueId();
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, states.change(Request.set(id, position(upper), item(DOOR_KEY), 1, "off")));
            Listener refusal = listen(refusing(lower));
            EffectOperation<Changed> denied = states.change(Request.set(id, root, item(DOOR_KEY), 1, "off"));
            blocks.settle();
            HandlerList.unregisterAll(refusal);
            assertOutcome(AbilityOutcome.DENIED, denied);
            for (Block half : List.of(lower, upper)) {
                ContentBlockInstance kept = blocks.blocks.at(position(half)).orElseThrow();
                assertEquals(ContentBlockInstance.Status.COMMITTED, kept.status());
                assertEquals(1, kept.stateRevision());
            }
            for (BlockPosition cell : lit) assertLit(block(cell), 12);
            EffectOperation<Changed> off = states.change(Request.set(id, root, item(DOOR_KEY), 1, "off"));
            blocks.settle();
            assertOutcome(AbilityOutcome.APPLIED, off);
            assertEquals(Optional.of(new CustomBlockReference(root, root, item(DOOR_KEY), 2)), now(off).block());
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            for (Block half : List.of(lower, upper)) {
                ContentBlockInstance record = blocks.blocks.at(position(half)).orElseThrow();
                assertEquals(Optional.of("off"), record.state());
                assertEquals(2, record.stateRevision());
                assertTrue(record.light().isEmpty());
            }

            // Lit again, then broken from its upper half: both halves and every light cell of the door go once; someone's stays.
            use(hand, Action.RIGHT_CLICK_BLOCK, lower);
            blocks.settle();
            assertEquals(lit, blocks.blocks.at(root).orElseThrow().light().cells());
            assertTrue(digger(new ItemStack(Material.DIAMOND_PICKAXE)).breakBlock(upper));
            blocks.tick();
            assertEquals(Material.AIR, lower.getType());
            assertEquals(Material.AIR, upper.getType());
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            assertEquals(Material.LIGHT, unrelated.getType());
            assertTrue(blocks.blocks.at(root).isEmpty());
            assertTrue(blocks.blocks.at(position(upper)).isEmpty());
            assertEquals(3, seen.stream().filter(occurrence -> occurrence.kind() == Kind.STATE_CHANGED).count());
        }
    }

    /** A door's two records resume as one instance after a restart, and a lost support removes the door and its light once. */
    @Test
    void aDoorsTwoRecordsResumeAsOneInstanceAfterARestartAndItsSupportLossTakesItsLightOnce() throws Exception {
        ContentPlan plan = plan(Map.of(DOOR_KEY, LIT_DOOR));
        ContentBlockInstance lower;
        ContentBlockInstance upper;
        try (Harness first = new Harness(plan)) {
            Block door = placeDoor(first, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            use(player(null, 0), Action.RIGHT_CLICK_BLOCK, door);
            first.settle();
            lower = first.blocks.at(position(door)).orElseThrow();
            upper = first.blocks.at(position(door.getRelative(BlockFace.UP))).orElseThrow();
            assertEquals(6, lower.light().cells().size());
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }
        try (Harness second = new Harness(plan)) {
            assertEquals(lower, second.blocks.at(lower.position()).orElseThrow());
            assertEquals(upper, second.blocks.at(upper.position()).orElseThrow());
            Block lowerBlock = block(lower.position());
            Block upperBlock = block(upper.position());
            // The light it listed is still its own: switched off from the upper half, exactly those cells go.
            use(player(null, 0), Action.RIGHT_CLICK_BLOCK, upperBlock);
            second.settle();
            for (BlockPosition cell : lower.light().cells()) assertEquals(Material.AIR, block(cell).getType());
            for (Block half : List.of(lowerBlock, upperBlock)) assertEquals(2, second.blocks.at(position(half)).orElseThrow().stateRevision());
            use(player(null, 0), Action.RIGHT_CLICK_BLOCK, lowerBlock);
            second.settle();
            List<BlockPosition> lit = second.blocks.at(lower.position()).orElseThrow().light().cells();
            assertEquals(lower.light().cells(), lit);

            // Its support goes: the whole door is removed once, and its light with it.
            assertTrue(digger(new ItemStack(Material.DIAMOND_PICKAXE)).breakBlock(world.getBlockAt(2, 63, 2)));
            assertTrue(call(destroy(lowerBlock)).isCancelled());
            second.tick();
            assertEquals(Material.AIR, lowerBlock.getType());
            assertEquals(Material.AIR, upperBlock.getType());
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            assertEquals(List.of("minecraft:stick x3"), newDrops(second));
            assertTrue(second.blocks.at(lower.position()).isEmpty());
            assertTrue(second.blocks.at(upper.position()).isEmpty());
        }
    }

    /**
     * {@code ContentBlockStates.places} governs a door through every cell: two records that disagree on the state govern
     * nothing, and a publication whose door declares no such state governs neither half and retires the door's light.
     */
    @Test
    void aDoorIsGovernedOnlyWhileItsProfilePlacesBothRecordsInOneStateAndRetirementTakesItsLight() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(DOOR_KEY, LIT_DOOR)))) {
            Block lower = placeDoor(blocks, DOOR_KEY, solid(2, 63, 2, Material.STONE));
            Block upper = lower.getRelative(BlockFace.UP);
            PlayerMock hand = player(null, 0);
            use(hand, Action.RIGHT_CLICK_BLOCK, lower);
            blocks.settle();
            ContentBlockInstance top = blocks.blocks.at(position(upper)).orElseThrow();
            List<BlockPosition> lit = blocks.blocks.at(position(lower)).orElseThrow().light().cells();
            assertFalse(lit.isEmpty());

            ContentBlockInstance disagreeing = new ContentBlockInstance(top.instanceId(), top.position(), top.root(), top.itemKey(),
                top.profileRevision(), 0, top.fingerprint(), ContentBlockInstance.Status.COMMITTED, Optional.of("off"),
                ContentBlockInstance.Light.NONE);
            assertTrue(blocks.blocks.replace(top, disagreeing));
            for (Block half : List.of(lower, upper)) {
                assertTrue(blocks.blocks.governed(half).isEmpty());
                assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(half).kind());
            }
            assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(hand.getUniqueId(),
                position(lower), item(DOOR_KEY), 1, "off")));
            assertTrue(blocks.blocks.replace(disagreeing, top));
            assertTrue(blocks.blocks.governed(upper).isPresent());

            blocks.active.activate(plan(Map.of(DOOR_KEY, LOCKED_DOOR)));
            for (Block half : List.of(lower, upper)) {
                assertTrue(blocks.blocks.events().at(position(half)).isEmpty());
                assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(half).kind());
            }
            // The publication lands (Ticket 12: only a landed publication retires anything): the light goes.
            blocks.blocks.afterPublication();
            blocks.tick();
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            assertTrue(blocks.blocks.at(position(lower)).orElseThrow().light().isEmpty());
            for (Block half : List.of(lower, upper)) {
                assertEquals(Material.OAK_DOOR, half.getType(), "the door stays, owned and guarded");
                ContentBlockInstance kept = blocks.blocks.at(position(half)).orElseThrow();
                assertEquals(ContentBlockInstance.Status.COMMITTED, kept.status());
                assertEquals(Optional.of("on"), kept.state());
            }
        }
    }

    /**
     * A slab merge is the same instance: the double slab keeps its state, state revision and light as they were (never its
     * profile's initial state), its later changes move one light, and its break removes that light once for both units.
     */
    @Test
    void aSlabMergeKeepsItsInstancesStateAndLightAndADoubleSlabsBreakRemovesItsLightOnce() throws Exception {
        try (Harness blocks = new Harness(plan(Map.of(SLAB_KEY, LIT_SLAB)))) {
            PlayerMock player = player(blocks.stack(SLAB_KEY, 10), 0);
            PlayerMock hand = player(null, 0);
            // Someone's own light beside it, there before the slab.
            Block unrelated = solid(2, 64, 1, Material.LIGHT);
            Block slab = world.getBlockAt(2, 64, 2);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            ContentBlockInstance single = blocks.blocks.at(position(slab)).orElseThrow();
            List<BlockPosition> lit = List.of(at(3, 64, 2), at(2, 64, 3), at(1, 64, 2), at(2, 65, 2));
            assertEquals(Optional.of("lit"), single.state());
            assertEquals(lit, single.light().cells());
            assertEquals(10, single.light().level());

            click(player, slab, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            ContentBlockInstance doubled = blocks.blocks.at(position(slab)).orElseThrow();
            assertEquals(single.instanceId(), doubled.instanceId());
            assertEquals("minecraft:oak_slab[type=double]", doubled.fingerprint());
            assertEquals(Optional.of("lit"), doubled.state());
            assertEquals(0, doubled.stateRevision());
            assertEquals(single.light(), doubled.light());
            for (BlockPosition cell : lit) assertLit(block(cell), 10);

            use(hand, Action.LEFT_CLICK_BLOCK, slab);
            blocks.settle();
            ContentBlockInstance dark = blocks.blocks.at(position(slab)).orElseThrow();
            assertEquals(Optional.of("dark"), dark.state());
            assertEquals(1, dark.stateRevision());
            assertTrue(dark.light().isEmpty());
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            use(hand, Action.LEFT_CLICK_BLOCK, slab);
            blocks.settle();
            ContentBlockInstance relit = blocks.blocks.at(position(slab)).orElseThrow();
            assertEquals(Optional.of("lit"), relit.state());
            assertEquals(2, relit.stateRevision());
            assertEquals(lit, relit.light().cells());
            for (BlockPosition cell : lit) assertLit(block(cell), 10);

            // A slab darkened before its merge stays dark as a double slab.
            Block other = world.getBlockAt(6, 64, 6);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP, CENTRE_TOP);
            blocks.settle();
            use(hand, Action.LEFT_CLICK_BLOCK, other);
            blocks.settle();
            click(player, other, BlockFace.UP, new Vector(0.5, 0.5, 0.5));
            blocks.settle();
            ContentBlockInstance otherDouble = blocks.blocks.at(position(other)).orElseThrow();
            assertEquals("minecraft:oak_slab[type=double]", otherDouble.fingerprint());
            assertEquals(Optional.of("dark"), otherDouble.state());
            assertEquals(1, otherDouble.stateRevision());
            assertTrue(otherDouble.light().isEmpty());
            assertEquals(Material.AIR, world.getBlockAt(6, 65, 6).getType());

            assertTrue(digger(new ItemStack(Material.DIAMOND_PICKAXE)).breakBlock(slab));
            blocks.tick();
            assertEquals(List.of("minecraft:stick x1", "minecraft:stick x1"), newDrops(blocks));
            for (BlockPosition cell : lit) assertEquals(Material.AIR, block(cell).getType());
            assertEquals(Material.LIGHT, unrelated.getType(), "never the slab's");
            assertTrue(blocks.blocks.at(position(slab)).isEmpty());
        }
    }

    // ---- Harness.

    /** The runtime with its listeners, its journal on a queue of disk work; later ticks are MockBukkit's scheduler. */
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

    /**
     * MockBukkit 1.21.4 has no door block data (its generic data refuses every door property): this server hands out a
     * {@code Door} there, rendered as Minecraft writes it. 26.2's own door data is kept. Ticket 09's physics test uses it too.
     */
    static final class DoorServer extends ServerMock {
        @Override public BlockData createBlockData(Material material) {
            BlockData data = super.createBlockData(material);
            if (data instanceof Door || !ContentBlockDoorSlabShapes.doorBacking(material)) return data;
            return door(material, new TreeMap<>(Map.of("facing", "north", "half", "lower", "hinge", "left", "open", "false",
                "powered", "false")));
        }

        private static BlockData door(Material material, TreeMap<String, String> state) {
            return (BlockData) Proxy.newProxyInstance(Door.class.getClassLoader(), new Class<?>[]{Door.class},
                (proxy, method, arguments) -> {
                    String rendered = render(material, state);
                    return switch (method.getName()) {
                        case "getMaterial" -> material;
                        case "getAsString", "toString" -> rendered;
                        case "clone" -> door(material, new TreeMap<>(state));
                        case "hashCode" -> rendered.hashCode();
                        case "equals", "matches" -> arguments[0] instanceof BlockData other && rendered.equals(other.getAsString());
                        case "getHalf" -> "upper".equals(state.get("half")) ? Bisected.Half.TOP : Bisected.Half.BOTTOM;
                        case "getFacing" -> BlockFace.valueOf(state.get("facing").toUpperCase(Locale.ROOT));
                        case "getFaces" -> Set.of(BlockFace.NORTH, BlockFace.EAST, BlockFace.SOUTH, BlockFace.WEST);
                        case "getHinge" -> Door.Hinge.valueOf(state.get("hinge").toUpperCase(Locale.ROOT));
                        case "isOpen" -> Boolean.parseBoolean(state.get("open"));
                        case "isPowered" -> Boolean.parseBoolean(state.get("powered"));
                        case "setHalf" -> set(state, "half", arguments[0] == Bisected.Half.TOP ? "upper" : "lower");
                        case "setFacing" -> set(state, "facing", ((BlockFace) arguments[0]).name().toLowerCase(Locale.ROOT));
                        case "setHinge" -> set(state, "hinge", ((Door.Hinge) arguments[0]).name().toLowerCase(Locale.ROOT));
                        case "setOpen" -> set(state, "open", arguments[0].toString());
                        case "setPowered" -> set(state, "powered", arguments[0].toString());
                        default -> throw new UnsupportedOperationException(method.getName());
                    };
                });
        }

        private static Object set(Map<String, String> state, String property, String value) {
            state.put(property, value);
            return null;
        }

        private static String render(Material material, Map<String, String> state) {
            StringJoiner joiner = new StringJoiner(",", material.getKey() + "[", "]");
            state.forEach((property, value) -> joiner.add(property + "=" + value));
            return joiner.toString();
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
                                              Set<ContentBlockProfile.Face> faces, ContentBlockProfile.NativeUse nativeUse,
                                              boolean mergeable) {
        return new ContentBlockProfile(ContentBlockProfile.ID, shape, ContentBlockShapes.orientations(shape).get(0), backing, state, faces,
            List.of(), ContentBlockProfile.Breaking.NONE, List.of(), nativeUse, "c".repeat(64), mergeable);
    }

    private static RuntimeResourceReference item(String key) { return new RuntimeResourceReference("theatron:item", key); }

    /** Every occurrence of these kinds for the Item, in delivery order. */
    private static List<Occurrence> subscribe(Harness blocks, String key, Kind... kinds) {
        List<Occurrence> seen = new ArrayList<>();
        for (Kind kind : kinds) blocks.blocks.events().subscribe(kind, item(key), seen::add);
        return seen;
    }

    /** Block data that is only its text, as the fingerprint reads it. */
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

    /** A door placed as a player places it, facing north, on {@code support}'s top; its lower half. */
    private Block placeDoor(Harness blocks, String key, Block support) {
        PlayerMock placer = player(blocks.stack(key, 1), 180);
        click(placer, support, BlockFace.UP, CENTRE_TOP);
        blocks.settle();
        Block lower = support.getRelative(BlockFace.UP);
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(lower)).orElseThrow().status(), key);
        assertEquals(ContentBlockInstance.Status.COMMITTED,
            blocks.blocks.at(position(lower.getRelative(BlockFace.UP))).orElseThrow().status(), key);
        return lower;
    }

    private static void setDoor(Block half, java.util.function.Consumer<Door> change) {
        Door door = (Door) half.getBlockData().clone();
        change.accept(door);
        half.setBlockData(door, false);
    }

    private void refused(PlayerInteractEvent click) {
        assertEquals(Event.Result.DENY, click.useItemInHand(), "the Item never places natively");
        assertNotEquals(Event.Result.DENY, click.useInteractedBlock(), "nothing was reserved");
    }

    /** A player holding {@code held}, looking along {@code yaw} (180 north, 90 west, 0 south), well away from every test cell. */
    private PlayerMock player(ItemStack held, float yaw) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5, yaw, 0));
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

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face, Vector hit) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND, hit));
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    /** Every accepted placement as the last MONITOR listener sees it: the cells it names and what it was placed against. */
    private List<String> placements() {
        List<String> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockPlaceEvent event) {
                if (event.isCancelled()) return;
                Block against = event.getBlockAgainst();
                String where = " against " + against.getX() + "," + against.getY() + "," + against.getZ();
                if (event instanceof BlockMultiPlaceEvent multi) {
                    StringJoiner cells = new StringJoiner(" ", "multi ", "");
                    for (BlockState state : multi.getReplacedBlockStates()) cells.add(state.getX() + "," + state.getY() + "," + state.getZ());
                    seen.add(cells + where);
                } else {
                    Block placed = event.getBlockPlaced();
                    seen.add("single " + placed.getX() + "," + placed.getY() + "," + placed.getZ() + where);
                }
            }
        }, plugin);
        return seen;
    }

    /** Every tool charge that stood, by the player charged. */
    private List<String> charges() {
        List<String> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(PlayerItemDamageEvent event) { if (!event.isCancelled()) seen.add(event.getPlayer().getName()); }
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

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition at) { return world.getBlockAt(at.x(), at.y(), at.z()); }

    /** A click with an empty hand: a door's or slab's use, never a placement. */
    private PlayerInteractEvent use(Player player, Action action, Block clicked) {
        return call(new PlayerInteractEvent(player, action, null, clicked, BlockFace.NORTH, EquipmentSlot.HAND));
    }

    /** A door or slab record whose one state overrides {@code overrides} and gives light 9. */
    private static ContentBlockProfile stated(ContentBlockProfile.Shape shape, String backing, ContentBlockProfile.NativeUse nativeUse,
                                              boolean mergeable, Map<String, String> overrides) {
        Set<ContentBlockProfile.Face> faces = shape == ContentBlockProfile.Shape.DOOR
            ? Set.of(ContentBlockProfile.Face.FLOOR, ContentBlockProfile.Face.WALL) : Set.of(ContentBlockProfile.Face.values());
        var states = new ContentBlockStates.Definition(OptionalInt.empty(),
            List.of(new ContentBlockStates.State("a", new TreeMap<>(overrides), OptionalInt.of(9))), Optional.of("a"), Map.of());
        return new ContentBlockProfile(ContentBlockProfile.ID, shape, ContentBlockShapes.orientations(shape).get(0), backing, Map.of(),
            faces, List.of(), ContentBlockProfile.Breaking.NONE, List.of(), nativeUse, states, "c".repeat(64), mergeable);
    }

    private static List<Kind> kinds(List<Occurrence> seen) { return seen.stream().map(Occurrence::kind).toList(); }

    private static Changed now(EffectOperation<Changed> operation) {
        return operation.getCompletion().toCompletableFuture().getNow(null);
    }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = now(operation);
        assertTrue(changed != null, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    /** A light cell, at {@code level} where this target's light data has one. */
    private static void assertLit(Block cell, int level) {
        assertEquals(Material.LIGHT, cell.getType(), cell.toString());
        if (cell.getBlockData() instanceof Levelled levelled) assertEquals(level, levelled.getLevel());
    }

    private Listener listen(Listener listener) {
        server.getPluginManager().registerEvents(listener, plugin);
        return listener;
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
}
