package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The furniture profile's plugin layer (config version 2): the runtime contract, the parser and the record check the bounds
 * the shared TS validator checks, support blocks against the exact target, and version 1 (display furniture) is refused as
 * retired.
 */
final class ContentFurnitureProfileContractTest {
    static final String KEY = "theatron:lightning_sword";
    static final String HITBOX = "{\"x\":0,\"y\":0,\"z\":0,\"width\":1,\"height\":1}";
    /** One cell, no blocking cell, one full-block hitbox, every face, cardinal rotation. */
    static final String CHAIR = profile("cardinal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]");
    /** Two cells along x, both blocking, one hitbox over both. */
    static final String TABLE = profile("cardinal", "[{\"x\":0,\"y\":0,\"z\":0},{\"x\":1,\"y\":0,\"z\":0}]",
        "[{\"x\":0,\"y\":0,\"z\":0},{\"x\":1,\"y\":0,\"z\":0}]", "[{\"x\":0.5,\"y\":0,\"z\":0,\"width\":1,\"height\":1}]");

    @BeforeEach void startServer() { MockBukkit.mock(); }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    static String profile(String rotation, String footprint, String blocking, String hitboxes) {
        return profile("{\"floor\":true,\"wall\":true,\"ceiling\":true}", "[]", rotation, footprint, blocking, hitboxes);
    }

    static String profile(String faces, String filters, String rotation, String footprint, String blocking, String hitboxes) {
        return "{\"faces\":" + faces + ",\"supportFilters\":" + filters + ",\"rotation\":\"" + rotation + "\",\"footprint\":" + footprint
            + ",\"blocking\":" + blocking + ",\"hitboxes\":" + hitboxes + "}";
    }

    static JsonObject furnitureItem(String config) { return furnitureItem(KEY, config); }

    static JsonObject furnitureItem(String key, String config) {
        return item(key, "[{\"id\":\"theatron:furniture\",\"version\":2,\"config\":" + config + "}]");
    }

    /** The fixture Item under {@code key} with exactly these capabilities, stackable and without recipes. */
    static JsonObject item(String key, String capabilities) {
        JsonObject fixture;
        try {
            fixture = ContentRuntimeFixture.json();
        } catch (Exception unreadable) {
            throw new IllegalStateException(unreadable);
        }
        fixture.addProperty("key", key);
        JsonObject body = fixture.getAsJsonObject("body");
        body.add("capabilities", JsonParser.parseString(capabilities));
        body.add("recipes", new JsonArray());
        body.add("persistentData", new JsonArray());
        body.add("dataComponents", JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\",\"value\":64}}"));
        return fixture;
    }

    private static String refusal(String config) {
        return refusal(furnitureItem(config));
    }

    private static String refusal(JsonObject item) {
        return assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(item)).getMessage();
    }

    @Test
    void parsesThePublishedProfileAndKeepsItsRevisionAcrossPresentationEdits() throws Exception {
        JsonObject fixture = furnitureItem(TABLE);
        ContentFurnitureProfile profile = ContentRuntimeFixture.parse(fixture).capability(KEY, ContentFurnitureProfile.class).orElseThrow();

        assertEquals(EnumSet.allOf(ContentBlockProfile.Face.class), profile.faces());
        assertEquals(ContentFurnitureProfile.Rotation.CARDINAL, profile.rotation());
        assertEquals(List.of(new ContentFurnitureProfile.Cell(0, 0, 0), new ContentFurnitureProfile.Cell(1, 0, 0)), profile.footprint());
        assertEquals(profile.footprint(), profile.blocking());
        assertEquals(List.of(new ContentFurnitureProfile.Hitbox(0.5, 0, 0, 1, 1)), profile.hitboxes());
        assertEquals(2, profile.helpers(), "its display and one hitbox");
        assertEquals(ContentBlockProfile.revision(fixture.getAsJsonObject("body").getAsJsonArray("capabilities").get(0).getAsJsonObject()),
            profile.revision());
        assertThrows(UnsupportedOperationException.class, () -> profile.footprint().clear());
        assertThrows(UnsupportedOperationException.class, () -> profile.faces().clear());

        // A presentation edit keeps the revision; a profile edit does not.
        JsonObject renamed = furnitureItem(TABLE);
        renamed.getAsJsonObject("body").getAsJsonObject("presentation").addProperty("name", "Tavolo");
        assertEquals(profile.revision(), ContentRuntimeFixture.parse(renamed).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow().revision());
        assertNotEquals(profile.revision(), ContentRuntimeFixture.parse(furnitureItem(CHAIR))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow().revision());
        // A support filter names a native block on this exact target; deny wins, allow lists close.
        ContentFurnitureProfile filtered = ContentRuntimeFixture.parse(furnitureItem(profile("{\"floor\":true,\"wall\":false,\"ceiling\":false}",
            "[{\"effect\":\"allow\",\"block\":\"minecraft:oak_planks\"}]", "fixed", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]")))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(EnumSet.of(ContentBlockProfile.Face.FLOOR), filtered.faces());
        assertTrue(filtered.allowsSupport("minecraft:oak_planks"));
        assertEquals(false, filtered.allowsSupport("minecraft:stone"));
    }

    @Test
    void turnsTowardThePlayerInItsRotationsStepsAndTheGridTurnsAlong() throws Exception {
        ContentFurnitureProfile table = ContentRuntimeFixture.parse(furnitureItem(TABLE)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        // A player looking south (yaw 0) gets furniture facing north (4 eighths); quarter turns snap to the nearest.
        assertEquals(4, table.orientation(0));
        assertEquals(6, table.orientation(90));
        assertEquals(0, table.orientation(180));
        assertEquals(2, table.orientation(-90));
        assertEquals(4, table.orientation(44));
        assertEquals(6, table.orientation(46));
        assertEquals(List.of(new ContentFurnitureProfile.Cell(0, 0, 0), new ContentFurnitureProfile.Cell(1, 0, 0)), table.occupied(0));
        assertEquals(List.of(new ContentFurnitureProfile.Cell(0, 0, 0), new ContentFurnitureProfile.Cell(0, 0, 1)), table.occupied(2));
        assertEquals(List.of(new ContentFurnitureProfile.Cell(0, 0, 0), new ContentFurnitureProfile.Cell(-1, 0, 0)), table.occupied(4));
        assertEquals(List.of(new ContentFurnitureProfile.Cell(0, 0, 0), new ContentFurnitureProfile.Cell(0, 0, -1)), table.occupied(6));
        assertEquals(-0.5, table.hitboxes(4).get(0).x(), 1e-9);
        assertEquals(0.5, table.hitboxes(2).get(0).z(), 1e-9);
        assertEquals(180f, ContentFurnitureProfile.yaw(4));

        ContentFurnitureProfile diagonal = ContentRuntimeFixture.parse(furnitureItem(profile("diagonal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]",
            "[" + HITBOX + "]"))).capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(5, diagonal.orientation(30));
        assertEquals(4, diagonal.orientation(0));
        assertEquals(List.of(ContentFurnitureProfile.Cell.ANCHOR), diagonal.occupied(5));
        ContentFurnitureProfile fixed = ContentRuntimeFixture.parse(furnitureItem(profile("fixed", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]",
            "[" + HITBOX + "]"))).capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        for (float yaw : new float[] {0, 45, 90, 135, 180, -90}) assertEquals(0, fixed.orientation(yaw));
    }

    @Test
    void refusesEveryInvalidProfileAtItsPath() {
        String anchor = "{\"x\":0,\"y\":0,\"z\":0}";
        String faces = "{\"floor\":true,\"wall\":true,\"ceiling\":true}";
        List<String[]> cases = List.of(
            new String[] {CHAIR.replace("\"blocking\"", "\"model\":\"chair\",\"blocking\""), ".config"},
            new String[] {profile("{\"floor\":false,\"wall\":false,\"ceiling\":false}", "[]", "cardinal", "[" + anchor + "]", "[]", "[" + HITBOX + "]"), ".config.faces"},
            new String[] {profile("{\"floor\":true,\"wall\":true}", "[]", "cardinal", "[" + anchor + "]", "[]", "[" + HITBOX + "]"), ".config.faces.ceiling"},
            new String[] {profile(faces, "[{\"effect\":\"deny\",\"block\":\"minecraft:stone\"},{\"effect\":\"deny\",\"block\":\"minecraft:stone\"}]",
                "cardinal", "[" + anchor + "]", "[]", "[" + HITBOX + "]"), ".config.supportFilters[1].block"},
            new String[] {profile(faces, "[{\"effect\":\"deny\",\"block\":\"minecraft:diamond\"}]", "cardinal", "[" + anchor + "]", "[]",
                "[" + HITBOX + "]"), ".config.supportFilters[0].block"},
            new String[] {profile("free", "[" + anchor + "]", "[]", "[" + HITBOX + "]"), ".config.rotation"},
            new String[] {profile("cardinal", "[]", "[]", "[" + HITBOX + "]"), ".config.footprint"},
            new String[] {profile("cardinal", "[{\"x\":1,\"y\":0,\"z\":0}]", "[]", "[{\"x\":1,\"y\":0,\"z\":0,\"width\":1,\"height\":1}]"), ".config.footprint"},
            new String[] {profile("cardinal", "[" + anchor + ",{\"x\":4,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]"), ".config.footprint[1].x"},
            new String[] {profile("cardinal", "[" + anchor + "," + anchor + "]", "[]", "[" + HITBOX + "]"), ".config.footprint[1]"},
            new String[] {profile("cardinal", "[{\"x\":-2,\"y\":0,\"z\":0},{\"x\":-1,\"y\":0,\"z\":0}," + anchor
                + ",{\"x\":1,\"y\":0,\"z\":0},{\"x\":2,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]"), ".config.footprint"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[{\"x\":1,\"y\":0,\"z\":0}]", "[" + HITBOX + "]"), ".config.blocking[0]"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[]", "[]"), ".config.hitboxes"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[]", "[" + String.join(",", java.util.Collections.nCopies(8, HITBOX)) + "]"),
                ".config.hitboxes"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[]", "[{\"x\":0,\"y\":0,\"z\":0,\"width\":0,\"height\":1}]"), ".config.hitboxes[0].width"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[]", "[{\"x\":0,\"y\":0,\"z\":0,\"width\":1,\"height\":4.5}]"), ".config.hitboxes[0].height"},
            new String[] {profile("cardinal", "[" + anchor + "]", "[]", "[{\"x\":0,\"y\":0,\"z\":0,\"width\":1.2,\"height\":1}]"), ".config.hitboxes[0]"},
            new String[] {TABLE.replace("cardinal", "diagonal"), ".config.rotation"});
        for (String[] invalid : cases) {
            String message = refusal(invalid[0]);
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }
    }

    @Test
    void versionOneDisplayFurnitureIsRetiredAndOnlyTheProfileIsAccepted() throws Exception {
        // Refused at its version, named as retired rather than out of range, whatever its config.
        for (String config : new String[] {"{}", CHAIR}) {
            String message = refusal(item(KEY, "[{\"id\":\"theatron:furniture\",\"version\":1,\"config\":" + config + "}]"));
            assertTrue(message.contains("body.capabilities[0].version: capability version is retired: theatron:furniture v1"), message);
        }
        assertTrue(ContentItemRuntimeContract.RETIRED_VERSIONS.get(ContentFurnitureProfile.ID)
            .containsKey(ContentFurnitureProfile.RETIRED_VERSION));
        assertTrue(refusal(item(KEY, "[{\"id\":\"theatron:furniture\",\"version\":3,\"config\":{}}]")).contains("body.capabilities[0].version"));
        assertTrue(refusal(item(KEY, "[{\"id\":\"theatron:furniture\",\"version\":2,\"config\":{}}]")).contains("body.capabilities[0].config"));
        // Every other capability still takes version 1 only.
        assertTrue(refusal(item(KEY, "[{\"id\":\"theatron:backpack\",\"version\":2,\"config\":{\"rows\":1}}]"))
            .contains("body.capabilities[0].version"));
        // A furniture Item is neither a backpack nor a custom block.
        JsonObject backpack = item(KEY, "[{\"id\":\"theatron:furniture\",\"version\":2,\"config\":" + CHAIR
            + "},{\"id\":\"theatron:backpack\",\"version\":1,\"config\":{\"rows\":1}}]");
        // A backpack is never stackable: stated so that the combination itself is what is refused.
        backpack.getAsJsonObject("body").add("dataComponents",
            JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\",\"value\":1}}"));
        assertTrue(refusal(backpack).contains("backpack cannot be combined with furniture"));
        assertTrue(refusal(item(KEY, "[{\"id\":\"theatron:furniture\",\"version\":2,\"config\":" + CHAIR + "},{\"id\":\"theatron:block\","
            + "\"version\":1,\"config\":" + ContentBlockProfileContractTest.STONE + "}]")).contains("block profile cannot be combined with furniture"));
    }

    @Test
    void aFurnitureProfileNeverSharesItsItemWithPerStackStateAFreshUnitWouldReset() throws Exception {
        String profile = "{\"id\":\"theatron:furniture\",\"version\":2,\"config\":" + CHAIR + "}";
        String display = "{\"id\":\"theatron:furniture\",\"version\":1,\"config\":{}}";
        String charges = "{\"id\":\"theatron:charges\",\"version\":1,\"config\":{\"maximum\":3,\"exhaustion\":\"inert\"}}";
        assertTrue(refusal(item(KEY, "[" + profile + "," + charges + "]")).contains("furniture profile cannot be combined with per-stack state"
            + " (theatron:charges)"));
        JsonObject durable = furnitureItem(CHAIR);
        durable.getAsJsonObject("body").add("dataComponents", JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\","
            + "\"value\":1},\"minecraft:max_damage\":{\"type\":\"integer\",\"value\":10}}"));
        assertTrue(refusal(durable).contains("(minecraft:max_damage)"));
        JsonObject identified = furnitureItem(CHAIR);
        identified.getAsJsonObject("body").add("dataComponents", JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\","
            + "\"value\":1}}"));
        identified.getAsJsonObject("body").add("persistentData", JsonParser.parseString("[{\"key\":\"theatron:item_instance\",\"type\":\"uuid\","
            + "\"value\":\"123e4567-e89b-12d3-a456-426614174000\"}]"));
        assertTrue(refusal(identified).contains("(theatron:item_instance)"));
        // Retired version 1 is refused for its version alone, never weighed against per-stack state.
        assertTrue(refusal(item(KEY, "[" + display + "," + charges + "]")).contains("capability version is retired"));
    }

    @Test
    void aSupportTagEmptyOnTheExactTargetIsRefusedWhenThePlanIsPrepared() {
        String message = refusal(profile("{\"floor\":true,\"wall\":true,\"ceiling\":true}", "[{\"effect\":\"allow\",\"tag\":\"minecraft:no_such_tag\"}]",
            "cardinal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]"));
        assertTrue(message.contains("empty on this exact target"), message);
    }

    @Test
    void theRecordRefusesWhatTheContractRefuses() {
        String revision = "a".repeat(64);
        var anchor = ContentFurnitureProfile.Cell.ANCHOR;
        var east = new ContentFurnitureProfile.Cell(1, 0, 0);
        var box = new ContentFurnitureProfile.Hitbox(0, 0, 0, 1, 1);
        Set<ContentBlockProfile.Face> faces = EnumSet.of(ContentBlockProfile.Face.FLOOR);
        java.util.function.Function<Object[], Runnable> build = args -> () -> new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces,
            List.of(), (ContentFurnitureProfile.Rotation) args[0], castCells(args[1]), castCells(args[2]), castBoxes(args[3]), revision);
        new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces, List.of(), ContentFurnitureProfile.Rotation.CARDINAL, List.of(anchor, east),
            List.of(east), List.of(box), revision);
        for (Object[] invalid : List.<Object[]>of(
            new Object[] {ContentFurnitureProfile.Rotation.DIAGONAL, List.of(anchor, east), List.of(), List.of(box)},
            new Object[] {ContentFurnitureProfile.Rotation.CARDINAL, List.of(east), List.of(), List.of(new ContentFurnitureProfile.Hitbox(1, 0, 0, 1, 1))},
            new Object[] {ContentFurnitureProfile.Rotation.CARDINAL, List.of(anchor), List.of(east), List.of(box)},
            new Object[] {ContentFurnitureProfile.Rotation.CARDINAL, List.of(anchor), List.of(), List.of(new ContentFurnitureProfile.Hitbox(0, 0, 0, 2, 1))},
            new Object[] {ContentFurnitureProfile.Rotation.CARDINAL, List.of(anchor), List.of(), java.util.Collections.nCopies(8, box)},
            new Object[] {ContentFurnitureProfile.Rotation.CARDINAL, List.of(anchor), List.of(), List.of()})) {
            assertThrows(IllegalArgumentException.class, () -> build.apply(invalid).run());
        }
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Cell(4, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Hitbox(0, 0, 0, 0, 1));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Hitbox(0, 5, 0, 1, 1));
        assertEquals(Optional.empty(), Optional.<ContentFurnitureProfile>empty());
    }

    @Test
    void accessSelectsAnExistingPermissionAndRegionAndNeverAnOwnerOrACaller() throws Exception {
        String chair = CHAIR.substring(0, CHAIR.length() - 1);
        ContentFurnitureProfile open = ContentRuntimeFixture.parse(furnitureItem(CHAIR)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertEquals(ContentFurnitureProfile.Access.NONE, open.access());
        ContentFurnitureProfile guarded = ContentRuntimeFixture.parse(furnitureItem(chair
            + ",\"access\":{\"permission\":\"guild.member\",\"region\":\"story:guild_hall\"}}")).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertEquals(new ContentFurnitureProfile.Access(Optional.of("guild.member"), Optional.of("story:guild_hall")), guarded.access());
        assertNotEquals(open.revision(), guarded.revision(), "access is part of the profile revision");
        assertEquals(new ContentFurnitureProfile.Access(Optional.empty(), Optional.of("story:hall")), ContentRuntimeFixture.parse(
            furnitureItem(chair + ",\"access\":{\"region\":\"story:hall\"}}")).capability(KEY, ContentFurnitureProfile.class).orElseThrow().access());
        for (String[] invalid : List.of(
            new String[] {"{}", ".config.access"},
            new String[] {"\"guild.member\"", ".config.access"},
            new String[] {"{\"permission\":\"guild.*\"}", ".config.access.permission"},
            new String[] {"{\"permission\":\"\"}", ".config.access.permission"},
            new String[] {"{\"permission\":7}", ".config.access.permission"},
            new String[] {"{\"permission\":\"" + "a".repeat(129) + "\"}", ".config.access.permission"},
            new String[] {"{\"region\":\"guild hall\"}", ".config.access.region"},
            new String[] {"{\"permission\":\"guild.member\",\"owner\":\"Notch\"}", ".config.access"},
            new String[] {"{\"player\":\"00000000-0000-0000-0000-000000000000\"}", ".config.access"})) {
            String message = refusal(chair + ",\"access\":" + invalid[0] + "}");
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }
        // The record refuses the same spellings.
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Access(Optional.of("guild.*"), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Access(Optional.empty(), Optional.of("guild hall")));
        assertThrows(NullPointerException.class, () -> new ContentFurnitureProfile.Access(null, Optional.empty()));
    }

    @Test
    void bedsAreCardinalSpotsOnTheirOwnFootprintCellsOutsideTheHelperBudget() throws Exception {
        String table = TABLE.substring(0, TABLE.length() - 1);
        String bed = "{\"x\":0,\"y\":0,\"z\":0,\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true}";
        String other = "{\"x\":1,\"y\":0,\"z\":0,\"facing\":2,\"skipNight\":false,\"resetPhantoms\":true}";
        ContentFurnitureProfile open = ContentRuntimeFixture.parse(furnitureItem(TABLE)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertEquals(List.of(), open.beds(), "a profile published before beds has none");
        ContentFurnitureProfile twin = ContentRuntimeFixture.parse(furnitureItem(table + ",\"beds\":[" + bed + "," + other + "]}"))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(List.of(new ContentFurnitureProfile.Bed(0, 0, 0, 0, true, true), new ContentFurnitureProfile.Bed(1, 0, 0, 2, false, true)),
            twin.beds(), "order kept, flags read");
        assertEquals(open.helpers(), twin.helpers(), "a bed spawns no entity");
        assertNotEquals(open.revision(), twin.revision(), "beds are part of the profile revision");
        assertNotEquals(open.revision(), ContentRuntimeFixture.parse(furnitureItem(table + ",\"beds\":[]}")).capability(KEY,
            ContentFurnitureProfile.class).orElseThrow().revision(), "present, even empty, beds are part of the revision");

        // A bed's cell turns with the grid by whole quarter turns; its facing is from the furniture's own facing, so it stays.
        assertEquals(new ContentFurnitureProfile.Bed(0, 0, 1, 2, false, true), twin.beds(2).get(1));
        assertEquals(new ContentFurnitureProfile.Bed(-1, 0, 0, 2, false, true), twin.beds(4).get(1));
        assertEquals(new ContentFurnitureProfile.Bed(0, 0, -1, 2, false, true), twin.beds(6).get(1));
        assertEquals(twin.beds(), twin.beds(0));
        assertEquals(twin.occupied(6).get(1), twin.beds(6).get(1).cell(), "a turned bed stays on its turned cell");

        String cell = "{\"x\":0,\"y\":0,\"z\":0,";
        for (String[] invalid : List.of(
            // type
            new String[] {"\"bed\"", ".config.beds"},
            new String[] {"[7]", ".config.beds[0]"},
            new String[] {"[" + cell + "\"facing\":0,\"skipNight\":\"yes\",\"resetPhantoms\":true}]", ".config.beds[0].skipNight"},
            new String[] {"[" + cell + "\"facing\":0,\"skipNight\":true}]", ".config.beds[0].resetPhantoms"},
            new String[] {"[" + cell + "\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true,\"yaw\":90}]", ".config.beds[0]"},
            new String[] {"[{\"x\":0.5,\"y\":0,\"z\":0,\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].x"},
            // range: a cardinal facing, a cell within the offset bound
            new String[] {"[" + cell + "\"facing\":1,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].facing"},
            new String[] {"[" + cell + "\"facing\":8,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].facing"},
            new String[] {"[" + cell + "\"facing\":-2,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].facing"},
            new String[] {"[" + cell + "\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].facing"},
            new String[] {"[{\"x\":4,\"y\":0,\"z\":0,\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0].x"},
            // footprint-bed
            new String[] {"[{\"x\":0,\"y\":1,\"z\":0,\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0]"},
            new String[] {"[{\"x\":0,\"y\":0,\"z\":1,\"facing\":0,\"skipNight\":true,\"resetPhantoms\":true}]", ".config.beds[0]"},
            // duplicate
            new String[] {"[" + bed + "," + bed.replace("\"facing\":0", "\"facing\":4") + "]", ".config.beds[1]"},
            // limit
            new String[] {"[" + String.join(",", java.util.Collections.nCopies(5, bed)) + "]", ".config.beds"})) {
            String message = refusal(table + ",\"beds\":" + invalid[0] + "}");
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }
        // rotation-geometry: a bed cannot lie at 45 degrees, even on the anchor's axis.
        String diagonal = refusal(profile("diagonal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]").replaceFirst("}$", "")
            + ",\"beds\":[" + bed + "]}");
        assertTrue(diagonal.contains("body.capabilities[0].config.rotation"), diagonal);
        ContentRuntimeFixture.parse(furnitureItem(profile("diagonal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]")
            .replaceFirst("}$", "") + ",\"beds\":[]}"));

        // The record refuses what the contract refuses.
        String revision = "a".repeat(64);
        var cells = List.of(ContentFurnitureProfile.Cell.ANCHOR, new ContentFurnitureProfile.Cell(1, 0, 0));
        var box = new ContentFurnitureProfile.Hitbox(0.5, 0, 0, 1, 1);
        Set<ContentBlockProfile.Face> faces = EnumSet.of(ContentBlockProfile.Face.FLOOR);
        java.util.function.BiFunction<ContentFurnitureProfile.Rotation, List<ContentFurnitureProfile.Bed>, ContentFurnitureProfile> build =
            (rotation, beds) -> new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces, List.of(), rotation, cells, List.of(),
                List.of(box), revision, ContentFurnitureProfile.Access.NONE, List.of(), Optional.empty(), Optional.empty(), beds);
        var inside = new ContentFurnitureProfile.Bed(0, 0, 0, 0, true, true);
        assertEquals(1, build.apply(ContentFurnitureProfile.Rotation.CARDINAL, List.of(inside)).beds().size());
        assertEquals(List.of(), new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces, List.of(), ContentFurnitureProfile.Rotation.CARDINAL,
            cells, List.of(), List.of(box), revision, ContentFurnitureProfile.Access.NONE, List.of(), Optional.empty(), Optional.empty()).beds(),
            "a profile without beds");
        for (List<ContentFurnitureProfile.Bed> invalid : List.of(
            List.of(new ContentFurnitureProfile.Bed(0, 1, 0, 0, true, true)),
            List.of(inside, new ContentFurnitureProfile.Bed(0, 0, 0, 4, false, false)),
            java.util.Collections.nCopies(5, inside))) {
            assertThrows(IllegalArgumentException.class, () -> build.apply(ContentFurnitureProfile.Rotation.CARDINAL, invalid));
        }
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces, List.of(),
            ContentFurnitureProfile.Rotation.DIAGONAL, List.of(ContentFurnitureProfile.Cell.ANCHOR), List.of(),
            List.of(new ContentFurnitureProfile.Hitbox(0, 0, 0, 1, 1)), revision, ContentFurnitureProfile.Access.NONE, List.of(),
            Optional.empty(), Optional.empty(), List.of(inside)));
        for (int facing : new int[] {1, 3, 8, -2}) {
            assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Bed(0, 0, 0, facing, true, true));
        }
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Bed(4, 0, 0, 0, true, true));
    }

    @Test
    void seatsArePointsInsideTheFootprintWithAFacingAndShareTheHelperBudget() throws Exception {
        String chair = CHAIR.substring(0, CHAIR.length() - 1);
        String table = TABLE.substring(0, TABLE.length() - 1);
        String seat = "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}";
        ContentFurnitureProfile open = ContentRuntimeFixture.parse(furnitureItem(CHAIR)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertEquals(List.of(), open.seats(), "a profile published before seats has none");
        assertEquals(2, open.helpers());
        ContentFurnitureProfile seated = ContentRuntimeFixture.parse(furnitureItem(chair + ",\"seats\":[" + seat + "]}"))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(List.of(new ContentFurnitureProfile.Seat(0, 0.5, 0, 0)), seated.seats());
        assertEquals(3, seated.helpers(), "its display, one hitbox and one seat");
        assertNotEquals(open.revision(), seated.revision(), "seats are part of the profile revision");

        // A seat's offset turns with the grid by whole quarter turns; the player faces the orientation turned by the seat's facing.
        ContentFurnitureProfile sofa = ContentRuntimeFixture.parse(furnitureItem(table + ",\"seats\":[{\"x\":1,\"y\":0.5,\"z\":0,\"facing\":0},"
            + "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":2}]}")).capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(new ContentFurnitureProfile.Seat(0, 0.5, 1, 0), sofa.seats(2).get(0));
        assertEquals(new ContentFurnitureProfile.Seat(-1, 0.5, 0, 0), sofa.seats(4).get(0));
        assertEquals(new ContentFurnitureProfile.Seat(0, 0.5, -1, 0), sofa.seats(6).get(0));
        assertEquals(90f, ContentFurnitureProfile.seatYaw(2, sofa.seats().get(0)));
        assertEquals(0f, ContentFurnitureProfile.seatYaw(6, sofa.seats().get(1)));

        String six = String.join(",", java.util.stream.IntStream.range(0, 6)
            .mapToObj(index -> "{\"x\":0,\"y\":" + index / 10.0 + ",\"z\":0,\"facing\":0}").toList());
        assertEquals(8, ContentRuntimeFixture.parse(furnitureItem(chair + ",\"seats\":[" + six + "]}")).capability(KEY,
            ContentFurnitureProfile.class).orElseThrow().helpers(), "six seats, a hitbox and the display: the whole budget");
        for (String[] invalid : List.of(
            new String[] {"\"chair\"", ".config.seats"},
            new String[] {"[7]", ".config.seats[0]"},
            new String[] {"[{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0,\"height\":1}]", ".config.seats[0]"},
            new String[] {"[{\"x\":5,\"y\":0.5,\"z\":0,\"facing\":0}]", ".config.seats[0].x"},
            new String[] {"[{\"x\":0,\"y\":\"half\",\"z\":0,\"facing\":0}]", ".config.seats[0].y"},
            new String[] {"[{\"x\":0,\"y\":0.5,\"z\":0}]", ".config.seats[0].facing"},
            new String[] {"[{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":8}]", ".config.seats[0].facing"},
            new String[] {"[{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":-1}]", ".config.seats[0].facing"},
            new String[] {"[{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":1.5}]", ".config.seats[0].facing"},
            new String[] {"[{\"x\":1,\"y\":0.5,\"z\":0,\"facing\":0}]", ".config.seats[0]"},
            new String[] {"[{\"x\":0.5,\"y\":0.5,\"z\":0,\"facing\":0}]", ".config.seats[0]"},
            new String[] {"[{\"x\":0,\"y\":1,\"z\":0,\"facing\":0}]", ".config.seats[0]"},
            new String[] {"[" + seat + "," + seat.replace("\"facing\":0", "\"facing\":4") + "]", ".config.seats[1]"},
            new String[] {"[" + six + ",{\"x\":0,\"y\":0.6,\"z\":0,\"facing\":0}]", ".config.seats"},
            new String[] {"[" + String.join(",", java.util.Collections.nCopies(9, seat)) + "]", ".config.seats"})) {
            String message = refusal(chair + ",\"seats\":" + invalid[0] + "}");
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }
        String diagonal = refusal(profile("diagonal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]", "[" + HITBOX + "]").replaceFirst("}$", "")
            + ",\"seats\":[{\"x\":0.25,\"y\":0.5,\"z\":0,\"facing\":0}]}");
        assertTrue(diagonal.contains("body.capabilities[0].config.rotation"), diagonal);

        // The record refuses what the contract refuses.
        String revision = "a".repeat(64);
        var anchor = ContentFurnitureProfile.Cell.ANCHOR;
        var box = new ContentFurnitureProfile.Hitbox(0, 0, 0, 1, 1);
        Set<ContentBlockProfile.Face> faces = EnumSet.of(ContentBlockProfile.Face.FLOOR);
        java.util.function.BiFunction<ContentFurnitureProfile.Rotation, List<ContentFurnitureProfile.Seat>, ContentFurnitureProfile> build =
            (rotation, seats) -> new ContentFurnitureProfile(ContentFurnitureProfile.ID, faces, List.of(), rotation, List.of(anchor),
                List.of(), List.of(box), revision, ContentFurnitureProfile.Access.NONE, seats);
        var inside = new ContentFurnitureProfile.Seat(0, 0.5, 0, 0);
        assertEquals(1, build.apply(ContentFurnitureProfile.Rotation.CARDINAL, List.of(inside)).seats().size());
        for (List<ContentFurnitureProfile.Seat> invalid : List.of(
            List.of(new ContentFurnitureProfile.Seat(1, 0.5, 0, 0)),
            List.of(inside, new ContentFurnitureProfile.Seat(0, 0.5, 0, 3)),
            java.util.stream.IntStream.range(0, 7).mapToObj(index -> new ContentFurnitureProfile.Seat(0, index / 10.0, 0, 0)).toList())) {
            assertThrows(IllegalArgumentException.class, () -> build.apply(ContentFurnitureProfile.Rotation.CARDINAL, invalid));
        }
        assertThrows(IllegalArgumentException.class, () -> build.apply(ContentFurnitureProfile.Rotation.DIAGONAL,
            List.of(new ContentFurnitureProfile.Seat(0.25, 0.5, 0, 0))));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Seat(4.5, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Seat(0, 0, 0, 8));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Seat(Double.NaN, 0, 0, 0));
    }

    @Test
    void storageIsOneContainerOfWholeRowsAtMostFiftyFourSlotsAndPartOfTheRevision() throws Exception {
        String chair = CHAIR.substring(0, CHAIR.length() - 1);
        ContentFurnitureProfile open = ContentRuntimeFixture.parse(furnitureItem(CHAIR)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertTrue(open.storage().isEmpty(), "a profile published before storage owns no container");
        assertEquals(0, open.capacity());
        ContentFurnitureProfile chest = ContentRuntimeFixture.parse(furnitureItem(chair + ",\"storage\":{\"rows\":6}}"))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        assertEquals(java.util.Optional.of(new ContentFurnitureProfile.Storage(6)), chest.storage());
        assertEquals(54, chest.capacity(), "six rows of nine: a double chest, the most one instance owns");
        assertNotEquals(open.revision(), chest.revision(), "storage is part of the profile revision");
        assertEquals(9, ContentRuntimeFixture.parse(furnitureItem(chair + ",\"storage\":{\"rows\":1}}"))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow().capacity());

        for (String[] invalid : List.of(
            new String[] {"\"chest\"", ".config.storage"},
            new String[] {"[{\"rows\":1}]", ".config.storage"},
            new String[] {"{}", ".config.storage.rows"},
            new String[] {"{\"rows\":0}", ".config.storage.rows"},
            new String[] {"{\"rows\":7}", ".config.storage.rows"},
            new String[] {"{\"rows\":1.5}", ".config.storage.rows"},
            new String[] {"{\"rows\":\"3\"}", ".config.storage.rows"},
            new String[] {"{\"rows\":2,\"slots\":18}", ".config.storage"},
            new String[] {"{\"rows\":2,\"type\":\"personal\"}", ".config.storage"})) {
            String message = refusal(chair + ",\"storage\":" + invalid[0] + "}");
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }

        // The record refuses what the contract refuses.
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Storage(0));
        assertThrows(IllegalArgumentException.class, () -> new ContentFurnitureProfile.Storage(7));
        assertEquals(27, new ContentFurnitureProfile.Storage(3).slots());
        assertThrows(NullPointerException.class, () -> new ContentFurnitureProfile(ContentFurnitureProfile.ID,
            EnumSet.of(ContentBlockProfile.Face.FLOOR), List.of(), ContentFurnitureProfile.Rotation.CARDINAL,
            List.of(ContentFurnitureProfile.Cell.ANCHOR), List.of(), List.of(new ContentFurnitureProfile.Hitbox(0, 0, 0, 1, 1)),
            "a".repeat(64), ContentFurnitureProfile.Access.NONE, List.of(), null));
    }

    /** Lamp states as published: every gate stated, keyed order. */
    static final String LAMP_STATES = "\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true,\"storage\":true},"
        + "{\"key\":\"lamp:on\",\"interaction\":false,\"seats\":false,\"storage\":true}],\"initialState\":\"lamp:off\","
        + "\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:on\"},{\"from\":\"lamp:on\",\"to\":\"lamp:off\",\"permission\":\"lamp.switch\"}]";

    @Test
    void statesAreKeyedWithOneInitialAndOneClickTransitionPerStateAtTheContractTheParserAndTheRecord() throws Exception {
        String chair = CHAIR.substring(0, CHAIR.length() - 1);
        ContentFurnitureProfile plain = ContentRuntimeFixture.parse(furnitureItem(CHAIR)).capability(KEY, ContentFurnitureProfile.class)
            .orElseThrow();
        assertTrue(plain.states().isEmpty(), "a profile published before states has none");
        ContentFurnitureProfile lamp = ContentRuntimeFixture.parse(furnitureItem(chair + "," + LAMP_STATES + "}"))
            .capability(KEY, ContentFurnitureProfile.class).orElseThrow();
        ContentFurnitureProfile.States states = lamp.states().orElseThrow();
        assertEquals("lamp:off", states.initial());
        assertEquals(new ContentFurnitureProfile.State("lamp:on", false, false, true), states.state("lamp:on").orElseThrow());
        assertEquals(new ContentFurnitureProfile.Transition("lamp:on", "lamp:off", Optional.of("lamp.switch")),
            states.leaving("lamp:on").orElseThrow());
        assertEquals(Optional.empty(), states.leaving("lamp:dim"));
        assertNotEquals(plain.revision(), lamp.revision(), "states are part of the profile revision");

        String two = "\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true,\"storage\":true},"
            + "{\"key\":\"lamp:on\",\"interaction\":true,\"seats\":true,\"storage\":true}]";
        String sixteen = "\"states\":[" + String.join(",", java.util.stream.IntStream.range(0, 17).mapToObj(index ->
            "{\"key\":\"lamp:level_" + index + "\",\"interaction\":true,\"seats\":true,\"storage\":true}").toList()) + "]";
        for (String[] invalid : List.of(
            new String[] {"\"states\":[],\"initialState\":\"lamp:off\"", ".config.states"},
            new String[] {"\"states\":\"lamp:off\",\"initialState\":\"lamp:off\"", ".config.states"},
            new String[] {sixteen + ",\"initialState\":\"lamp:level_0\"", ".config.states"},
            new String[] {"\"states\":[{\"key\":\"off\",\"interaction\":true,\"seats\":true,\"storage\":true}],\"initialState\":\"off\"",
                ".config.states[0].key"},
            new String[] {"\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true}],\"initialState\":\"lamp:off\"",
                ".config.states[0].storage"},
            new String[] {"\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true,\"storage\":\"yes\"}],"
                + "\"initialState\":\"lamp:off\"", ".config.states[0].storage"},
            new String[] {"\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true,\"storage\":true,\"light\":15}],"
                + "\"initialState\":\"lamp:off\"", ".config.states[0]"},
            new String[] {"\"states\":[{\"key\":\"lamp:off\",\"interaction\":true,\"seats\":true,\"storage\":true,\"program\":\"x\"}],"
                + "\"initialState\":\"lamp:off\"", ".config.states[0]"},
            new String[] {two.replace("lamp:on", "lamp:off") + ",\"initialState\":\"lamp:off\"", ".config.states[1].key"},
            new String[] {two, ".config.initialState"},
            new String[] {two + ",\"initialState\":\"lamp:dim\"", ".config.initialState"},
            new String[] {"\"initialState\":\"lamp:off\"", ".config.initialState"},
            new String[] {"\"transitions\":[]", ".config.transitions"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:dim\"}]",
                ".config.transitions[0].to"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:dim\",\"to\":\"lamp:on\"}]",
                ".config.transitions[0].from"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:off\"}]",
                ".config.transitions[0]"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:on\"},"
                + "{\"from\":\"lamp:off\",\"to\":\"lamp:on\",\"permission\":\"lamp.switch\"}]", ".config.transitions[1]"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:on\","
                + "\"permission\":\"lamp.*\"}]", ".config.transitions[0].permission"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[{\"from\":\"lamp:off\",\"to\":\"lamp:on\","
                + "\"program\":\"theatron:story.run\"}]", ".config.transitions[0]"},
            new String[] {two + ",\"initialState\":\"lamp:off\",\"transitions\":[" + String.join(",", java.util.Collections.nCopies(33,
                "{\"from\":\"lamp:off\",\"to\":\"lamp:on\"}")) + "]", ".config.transitions"})) {
            String message = refusal(chair + "," + invalid[0] + "}");
            assertTrue(message.contains("body.capabilities[0]" + invalid[1]), invalid[0] + " -> " + message);
        }

        // The record refuses what the contract refuses.
        var off = new ContentFurnitureProfile.State("lamp:off", true, true, true);
        var on = new ContentFurnitureProfile.State("lamp:on", true, true, true);
        var flip = new ContentFurnitureProfile.Transition("lamp:off", "lamp:on", Optional.empty());
        assertEquals(1, new ContentFurnitureProfile.States(List.of(off, on), "lamp:off", List.of(flip)).transitions().size());
        List<Runnable> invalid = List.of(
            () -> new ContentFurnitureProfile.States(List.of(), "lamp:off", List.of()),
            () -> new ContentFurnitureProfile.States(java.util.stream.IntStream.range(0, 17)
                .mapToObj(index -> new ContentFurnitureProfile.State("lamp:level_" + index, true, true, true)).toList(), "lamp:level_0", List.of()),
            () -> new ContentFurnitureProfile.States(List.of(off, off), "lamp:off", List.of()),
            () -> new ContentFurnitureProfile.States(List.of(off, on), "lamp:dim", List.of()),
            () -> new ContentFurnitureProfile.States(List.of(off, on), null, List.of()),
            () -> new ContentFurnitureProfile.States(List.of(off), "lamp:off", List.of(flip)),
            () -> new ContentFurnitureProfile.States(List.of(off, on), "lamp:off", List.of(flip, flip)),
            () -> new ContentFurnitureProfile.States(List.of(off, on), "lamp:off", java.util.Collections.nCopies(33, flip)),
            () -> new ContentFurnitureProfile.State("off", true, true, true),
            () -> new ContentFurnitureProfile.Transition("lamp:off", "lamp:off", Optional.empty()),
            () -> new ContentFurnitureProfile.Transition("lamp:off", "lamp:on", Optional.of("lamp.*")));
        for (Runnable build : invalid) assertThrows(IllegalArgumentException.class, build::run);
        assertThrows(NullPointerException.class, () -> new ContentFurnitureProfile.Transition("lamp:off", "lamp:on", null));
        assertThrows(NullPointerException.class, () -> new ContentFurnitureProfile(ContentFurnitureProfile.ID,
            EnumSet.of(ContentBlockProfile.Face.FLOOR), List.of(), ContentFurnitureProfile.Rotation.CARDINAL,
            List.of(ContentFurnitureProfile.Cell.ANCHOR), List.of(), List.of(new ContentFurnitureProfile.Hitbox(0, 0, 0, 1, 1)),
            "a".repeat(64), ContentFurnitureProfile.Access.NONE, List.of(), Optional.empty(), null));
        // An instance's recorded state is a state key, and each change is the next revision.
        var anchor = new com.apeyron.theatron.api.world.BlockPosition(java.util.UUID.randomUUID(), 0, 64, 0);
        var placed = new ContentFurnitureInstance(java.util.UUID.randomUUID(), KEY, anchor, 0, "a".repeat(64), 0,
            List.of(java.util.UUID.randomUUID()), List.of(anchor), List.of(), ContentFurnitureInstance.Status.COMMITTED, Optional.of("lamp:off"));
        assertEquals(new ContentFurnitureInstance(placed.instanceId(), KEY, anchor, 0, "a".repeat(64), 1, placed.entities(), List.of(anchor),
            List.of(), ContentFurnitureInstance.Status.COMMITTED, Optional.of("lamp:on")), placed.changed("lamp:on"));
        assertEquals(Optional.of("lamp:on"), placed.changed("lamp:on").removing().state());
        assertThrows(IllegalArgumentException.class, () -> placed.changed("on"));
    }

    @SuppressWarnings("unchecked")
    private static List<ContentFurnitureProfile.Cell> castCells(Object value) { return (List<ContentFurnitureProfile.Cell>) value; }

    @SuppressWarnings("unchecked")
    private static List<ContentFurnitureProfile.Hitbox> castBoxes(Object value) { return (List<ContentFurnitureProfile.Hitbox>) value; }
}
