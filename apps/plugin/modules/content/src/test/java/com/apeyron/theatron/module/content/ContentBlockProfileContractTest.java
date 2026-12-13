package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The plugin half of the theatron:block contract, its parser and its record: every negative case at each layer. */
final class ContentBlockProfileContractTest {
    /**
     * Ticket 09: every physics policy at its default (a bulb's redstone is always allow), which keeps the instance as
     * placed except {@code blastResistant}: false by default since 2026-09-11, matching Oraxen and vanilla, so a
     * profile using this fixture unmodified is destroyed by an explosion.
     */
    static final String PHYSICS = "\"physics\":{\"immovable\":true,\"fluids\":\"resist\",\"blastResistant\":false,\"flammable\":false,"
        + "\"redstone\":\"deny\"}";
    static final String STONE = "{\"shape\":\"full\",\"backing\":\"minecraft:stone\",\"state\":{},\"orientation\":\"fixed\","
        + "\"faces\":{\"floor\":true,\"wall\":true,\"ceiling\":true},\"supportFilters\":[],\"breakRules\":[],"
        + "\"interactions\":[],\"nativeUse\":\"deny\"," + PHYSICS + "}";

    /** Ticket 06: {@link #STONE} as a {@code shape} block on {@code backing}, with this orientation and declared state. */
    static String shaped(String shape, String orientation, String backing, String state) {
        String config = STONE.replace("\"shape\":\"full\"", "\"shape\":\"" + shape + "\"")
            .replace("\"orientation\":\"fixed\"", "\"orientation\":\"" + orientation + "\"")
            .replace("minecraft:stone", backing).replace("\"state\":{}", "\"state\":" + state);
        // Ticket 09: a bulb keeps its native redstone, so its published policy is always allow.
        return shape.equals("bulb") ? withPhysics(config, "\"redstone\":\"deny\"", "\"redstone\":\"allow\"") : config;
    }

    /** {@code config} with one physics policy restated: {@code from} (as published) becomes {@code to}. */
    static String withPhysics(String config, String from, String to) {
        int physics = config.indexOf("\"physics\":{");
        int end = config.indexOf('}', physics);
        return config.substring(0, physics) + config.substring(physics, end).replace(from, to) + config.substring(end);
    }

    static final String STAIR = shaped("stair", "horizontal", "minecraft:oak_stairs", "{\"waterlogged\":\"false\"}");
    static final String TRAPDOOR = shaped("trapdoor", "horizontal", "minecraft:oak_trapdoor",
        "{\"open\":\"false\",\"powered\":\"false\",\"waterlogged\":\"false\"}");
    static final String GRATE = shaped("grate", "fixed", "minecraft:waxed_copper_grate", "{\"waterlogged\":\"false\"}");
    static final String BULB = shaped("bulb", "fixed", "minecraft:waxed_copper_bulb", "{\"lit\":\"true\",\"powered\":\"false\"}");
    private static final String KEY = "theatron:lightning_sword";

    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    /** The frozen fixture as a stackable Item whose only capability is a block profile with {@code config}. */
    static JsonObject blockItem(String config) throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        JsonObject body = fixture.getAsJsonObject("body");
        body.add("capabilities", JsonParser.parseString(
            "[{\"id\":\"theatron:block\",\"version\":1,\"config\":" + config + "}]"));
        body.add("recipes", new JsonArray());
        body.add("persistentData", new JsonArray());
        body.add("dataComponents", JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\",\"value\":64}}"));
        return fixture;
    }

    /** The target's item tags as these tests need them: MockBukkit 1.21.4 has none, and the members must be fixed. */
    static final RecipeTagResolver TAGS = tag -> switch (tag) {
        case "minecraft:logs" -> List.of("minecraft:spruce_log", "minecraft:oak_log", "minecraft:birch_log");
        case "minecraft:pickaxes" -> List.of("minecraft:diamond_pickaxe", "minecraft:iron_pickaxe");
        case "minecraft:cluster_max_harvestables" -> List.of("minecraft:diamond_pickaxe", "minecraft:golden_pickaxe");
        case "minecraft:shovels" -> List.of("minecraft:iron_shovel");
        default -> List.of();
    };

    /** The published shape every drop entry needs (Ticket 04): guaranteed, non-Fortune, either Silk Touch. */
    static final String DROP_DEFAULTS = "\"chance\":1,\"silkTouch\":\"either\",\"fortune\":false";
    private static final String CHISEL_RULE = "{\"tool\":{\"class\":\"theatron:chisel\"},\"hardness\":2,\"toolDamage\":1,\"silkTouch\":false,"
        + "\"drops\":[{\"item\":\"theatron:lightning_sword\",\"amountMin\":1,\"amountMax\":1," + DROP_DEFAULTS + "}]}";
    private static final String DIAMOND_RULE = "{\"tool\":{\"material\":\"minecraft:diamond_pickaxe\"},\"hardness\":1.5,\"toolDamage\":2,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:cobblestone\",\"amountMin\":2,\"amountMax\":2," + DROP_DEFAULTS + "}]}";
    private static final String PICKAXES_RULE = "{\"tool\":{\"tag\":\"minecraft:pickaxes\"},\"hardness\":3,\"toolDamage\":1,\"silkTouch\":false,\"drops\":[]}";
    /** One rule of each specificity (Ticket 03). */
    static final String RULES = "[" + CHISEL_RULE + "," + DIAMOND_RULE + "," + PICKAXES_RULE + "]";
    static final String FALLBACK = "{\"hardness\":20,\"toolDamage\":0,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:gravel\",\"amountMin\":1,\"amountMax\":1," + DROP_DEFAULTS + "}]}";
    private static final String OK_RULE = "{\"tool\":{\"class\":\"theatron:chisel\"},\"hardness\":2,\"toolDamage\":1,\"silkTouch\":false,\"drops\":[]}";

    /** {@link #STONE} with these break rules and, unless null, this fallback. */
    static String breaking(String rules, String fallback) {
        return STONE.replace("\"breakRules\":[]", "\"breakRules\":" + rules + (fallback == null ? "" : ",\"breakFallback\":" + fallback));
    }

    /** Parsed against {@link #TAGS}, as the materializer parses against the target's registry. */
    static ContentPlan parseWithTags(JsonObject fixture) throws Exception {
        return ContentPlanParser.parse(ContentRuntimeFixture.context(), List.of(ContentRuntimeFixture.resource(fixture)), TAGS);
    }

    private static String rules(String... rules) { return "[" + String.join(",", rules) + "]"; }

    private static String withTool(String tool) { return OK_RULE.replace("{\"class\":\"theatron:chisel\"}", tool); }

    private static String withDrops(String drops) { return OK_RULE.replace("\"drops\":[]", "\"drops\":" + drops); }

    /** A fully-shaped published drop (Ticket 04) naming a native material, overridable field by field. */
    private static String drop(String field, String material, int amountMin, int amountMax) {
        return "{\"" + field + "\":\"" + material + "\",\"amountMin\":" + amountMin + ",\"amountMax\":" + amountMax + "," + DROP_DEFAULTS + "}";
    }

    @Test
    void parsesAFullBlockIntoAnImmutableProfileWhoseRevisionIsItsCanonicalCapability() throws Exception {
        String config = STONE.replace("\"supportFilters\":[]",
            "\"supportFilters\":[{\"effect\":\"deny\",\"tag\":\"minecraft:logs\"},{\"effect\":\"allow\",\"block\":\"minecraft:stone\"}]")
            .replace("\"ceiling\":true", "\"ceiling\":false");
        JsonObject fixture = blockItem(config);
        var profile = ContentRuntimeFixture.parse(fixture).capability(KEY, ContentBlockProfile.class).orElseThrow();

        assertEquals(ContentBlockProfile.Shape.FULL, profile.shape());
        assertEquals("minecraft:stone", profile.backing());
        assertEquals(Map.of(), profile.state());
        assertEquals(EnumSet.of(ContentBlockProfile.Face.FLOOR, ContentBlockProfile.Face.WALL), profile.faces());
        assertEquals(Set.of("minecraft:spruce_log", "minecraft:oak_log", "minecraft:birch_log"),
            profile.supportFilters().get(0).matches());
        assertEquals(ContentBlockProfile.revision(fixture.getAsJsonObject("body").getAsJsonArray("capabilities")
            .get(0).getAsJsonObject()), profile.revision());
        assertEquals("minecraft:stone", profile.nativeData());
        assertThrows(UnsupportedOperationException.class, () -> profile.faces().clear());
        assertThrows(UnsupportedOperationException.class, () -> profile.supportFilters().clear());
        // Deny wins; with an allow filter present, only what it allows may support the block.
        assertTrue(profile.allowsSupport("minecraft:stone"));
        assertEquals(false, profile.allowsSupport("minecraft:oak_log"));
        assertEquals(false, profile.allowsSupport("minecraft:dirt"));

        // An edit to the Item's presentation keeps the revision; an edit to the profile does not.
        JsonObject renamed = blockItem(config);
        renamed.getAsJsonObject("body").getAsJsonObject("presentation").addProperty("name", "Altro nome");
        assertEquals(profile.revision(), ContentRuntimeFixture.parse(renamed).capability(KEY, ContentBlockProfile.class)
            .orElseThrow().revision());
        assertTrue(!profile.revision().equals(ContentRuntimeFixture.parse(blockItem(STONE))
            .capability(KEY, ContentBlockProfile.class).orElseThrow().revision()));
    }

    @Test
    void theContractRefusesEveryInvalidProfileAgainstTheExactTarget() throws Exception {
        String nine = "[" + String.join(",", java.util.stream.IntStream.range(0, 9)
            .mapToObj(index -> "{\"effect\":\"allow\",\"block\":\"minecraft:stone\"}").toList()) + "]";
        String[][] cases = {
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[],\"hardness\":2"), "config.hardness"},
            {STONE.replace("\"shape\":\"full\",", ""), "config.shape"},
            // Every shape is available since Ticket 08: a slab is placed fixed but backed by a slab, a door is placed horizontal.
            {STONE.replace("\"full\"", "\"slab\""), "config.backing"},
            {STONE.replace("\"full\"", "\"door\""), "config.orientation"},
            {STONE.replace("\"full\"", "\"cube\""), "config.shape"},
            {STONE.replace("\"backing\":\"minecraft:stone\",", ""), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:air"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:paper"), "config.backing"},
            {STONE.replace("minecraft:stone", "theatron:stone"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:glass"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:sand"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:note_block"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:crafting_table"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:oak_log"), "config.backing"},
            {STONE.replace("minecraft:stone", "minecraft:barrier"), "config.backing"},
            {STONE.replace("\"state\":{},", ""), "config.state"},
            {STONE.replace("\"state\":{}", "\"state\":{\"axis\":\"y\"}"), "config.state.axis"},
            {STONE.replace("\"state\":{}", "\"state\":{\"axis\":1}"), "config.state.axis"},
            {STONE.replace("\"faces\":{\"floor\":true,\"wall\":true,\"ceiling\":true},", ""), "config.faces"},
            {STONE.replace(",\"ceiling\":true", ""), "config.faces.ceiling"},
            {STONE.replace("\"ceiling\":true", "\"ceiling\":true,\"roof\":true"), "config.faces.roof"},
            {STONE.replace("\"floor\":true", "\"floor\":\"yes\""), "config.faces.floor"},
            {STONE.replace("true", "false"), "config.faces"},
            {STONE.replace(",\"supportFilters\":[]", ""), "config.supportFilters"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":" + nine), "config.supportFilters"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:stone\",\"tag\":\"minecraft:logs\"}]"), "config.supportFilters[0]"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\"}]"), "config.supportFilters[0]"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:stone\",\"when\":1}]"), "config.supportFilters[0].when"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"maybe\",\"block\":\"minecraft:stone\"}]"), "config.supportFilters[0].effect"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:paper\"}]"), "config.supportFilters[0].block"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"tag\":\"theatron:logs\"}]"), "config.supportFilters[0].tag"},
            {STONE.replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"allow\",\"block\":\"minecraft:stone\"},{\"effect\":\"deny\",\"block\":\"minecraft:stone\"}]"), "config.supportFilters[1].block"},
        };
        assertDoesNotThrow(() -> ContentRuntimeFixture.parse(blockItem(STONE)));
        for (String[] invalid : cases) {
            JsonObject fixture = blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentRuntimeFixture.parse(fixture), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"),
                invalid[0] + " -> " + message);
        }
        // No planned shape is refused as unavailable any more (Ticket 08 made the last two, slab and door, placeable).
        for (ContentBlockProfile.Shape shape : ContentBlockProfile.Shape.values()) assertTrue(shape.available(), shape.name());
    }

    @Test
    void everyShapeRefusesABackingAHoeTillsAtTheContractAndTheRecord() throws Exception {
        assertEquals(Set.of("minecraft:dirt", "minecraft:coarse_dirt", "minecraft:rooted_dirt", "minecraft:grass_block",
            "minecraft:dirt_path"), ContentBlockProfile.TILLABLE_BACKINGS);
        for (String backing : ContentBlockProfile.TILLABLE_BACKINGS) {
            JsonObject fixture = blockItem(STONE.replace("minecraft:stone", backing));
            String message = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture)).getMessage();
            assertTrue(message.endsWith("body.capabilities[0].config.backing: a hoe tills this backing without any event to guard: "
                + backing), message);
            assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, backing, Map.of(),
                Set.of(ContentBlockProfile.Face.FLOOR), List.of(), "c".repeat(64)));
        }
    }

    @Test
    void aBlockProfileCannotShareItsItemWithFurnitureOrABackpackAndTheRetiredPlaceableIsRefusedOutright() throws Exception {
        for (String other : List.of(
            "{\"id\":\"theatron:furniture\",\"version\":2,\"config\":" + ContentFurnitureProfileContractTest.CHAIR + "}",
            "{\"id\":\"theatron:backpack\",\"version\":1,\"config\":{\"rows\":3}}")) {
            JsonObject fixture = blockItem(STONE);
            fixture.getAsJsonObject("body").add("dataComponents",
                JsonParser.parseString("{\"minecraft:max_stack_size\":{\"type\":\"integer\",\"value\":1}}"));
            fixture.getAsJsonObject("body").getAsJsonArray("capabilities").add(JsonParser.parseString(other));
            assertEquals(KEY + " body.capabilities: block profile cannot be combined with furniture or backpack capabilities",
                assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture)).getMessage(), other);
        }
        // Sprint 134 Ticket 12: a display placeable is no combination to weigh; the capability itself is retired.
        JsonObject placeable = blockItem(STONE);
        placeable.getAsJsonObject("body").getAsJsonArray("capabilities").add(JsonParser.parseString(
            "{\"id\":\"theatron:placeable\",\"version\":1,\"config\":{\"faces\":{\"floor\":true,\"roof\":false,\"wall\":false},"
                + "\"directional\":\"none\",\"supportMode\":\"deny\",\"supportBlocks\":[],\"supportTags\":[]}}"));
        assertEquals(KEY + " body.capabilities[1].id: capability is retired: theatron:placeable (display placeables are no longer"
                + " published; a custom block is theatron:block)",
            assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(placeable)).getMessage());
    }

    @Test
    void theParserRefusesASupportTagThatIsEmptyOnThisTarget() throws Exception {
        JsonObject fixture = blockItem(STONE.replace("\"supportFilters\":[]",
            "\"supportFilters\":[{\"effect\":\"allow\",\"tag\":\"minecraft:leaves\"}]"));
        String message = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture)).getMessage();
        assertTrue(message.contains("block support tag is empty on this exact target: minecraft:leaves"), message);
    }

    /** Ticket 05: {@link #STONE} answering a right click as "ring". */
    static final String BELL = STONE.replace("\"interactions\":[]", "\"interactions\":[{\"id\":\"ring\",\"click\":\"right\",\"sneaking\":\"any\"}]");

    @Test
    void interactionBindingsAndTheNativeUsePolicyParseIntoTheProfileAndChangeItsRevision() throws Exception {
        var profile = ContentRuntimeFixture.parse(blockItem(BELL)).capability(KEY, ContentBlockProfile.class).orElseThrow();
        assertEquals(List.of(new ContentBlockProfile.Interaction("ring", ContentBlockProfile.Click.RIGHT, ContentBlockProfile.Sneaking.ANY)),
            profile.interactions());
        assertEquals(ContentBlockProfile.NativeUse.DENY, profile.nativeUse());
        assertEquals(List.of("ring"), profile.bindings(ContentBlockProfile.Click.RIGHT, true));
        assertEquals(List.of(), profile.bindings(ContentBlockProfile.Click.LEFT, false));
        assertTrue(!profile.revision().equals(ContentRuntimeFixture.parse(blockItem(STONE)).capability(KEY, ContentBlockProfile.class)
            .orElseThrow().revision()), "a binding is part of the profile");
        var allowed = ContentRuntimeFixture.parse(blockItem(TRAPDOOR.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\"")))
            .capability(KEY, ContentBlockProfile.class).orElseThrow();
        assertEquals(ContentBlockProfile.NativeUse.ALLOW, allowed.nativeUse());
        // Two bindings may answer the same click; a sneaking filter narrows one.
        var several = ContentRuntimeFixture.parse(blockItem(STONE.replace("\"interactions\":[]", "\"interactions\":["
            + "{\"id\":\"knock\",\"click\":\"any\",\"sneaking\":\"standing\"},{\"id\":\"ring\",\"click\":\"right\",\"sneaking\":\"any\"},"
            + "{\"id\":\"secret\",\"click\":\"right\",\"sneaking\":\"sneaking\"}]"))).capability(KEY, ContentBlockProfile.class).orElseThrow();
        assertEquals(List.of("knock", "ring"), several.bindings(ContentBlockProfile.Click.RIGHT, false));
        assertEquals(List.of("ring", "secret"), several.bindings(ContentBlockProfile.Click.RIGHT, true));
        assertEquals(List.of("knock"), several.bindings(ContentBlockProfile.Click.LEFT, false));
        assertEquals(List.of(), several.bindings(ContentBlockProfile.Click.LEFT, true));
    }

    @Test
    void theContractAndTheRecordRefuseEveryInvalidBindingAndNativeUsePolicy() throws Exception {
        String ring = "{\"id\":\"ring\",\"click\":\"right\",\"sneaking\":\"any\"}";
        String many = "[" + String.join(",", java.util.stream.IntStream.range(0, 33)
            .mapToObj(index -> ring.replace("\"ring\"", "\"b" + index + "\"")).toList()) + "]";
        String[][] cases = {
            {STONE.replace(",\"interactions\":[]", ""), "config.interactions"},
            {STONE.replace(",\"nativeUse\":\"deny\"", ""), "config.nativeUse"},
            {STONE.replace("\"interactions\":[]", "\"interactions\":{}"), "config.interactions"},
            {STONE.replace("\"interactions\":[]", "\"interactions\":" + many), "config.interactions"},
            {STONE.replace("\"interactions\":[]", "\"interactions\":[\"ring\"]"), "config.interactions[0]"},
            {BELL.replace("\"ring\"", "\"ring bell\""), "config.interactions[0].id"},
            {BELL.replace("\"ring\"", "\"-ring\""), "config.interactions[0].id"},
            {BELL.replace("\"id\":\"ring\",", ""), "config.interactions[0].id"},
            {BELL.replace("\"right\"", "\"middle\""), "config.interactions[0].click"},
            {BELL.replace("\"click\":\"right\",", ""), "config.interactions[0].click"},
            {BELL.replace("\"sneaking\":\"any\"", "\"sneaking\":\"crouching\""), "config.interactions[0].sneaking"},
            {BELL.replace(",\"sneaking\":\"any\"", ""), "config.interactions[0].sneaking"},
            {BELL.replace("\"sneaking\":\"any\"}", "\"sneaking\":\"any\",\"button\":\"left\"}"), "config.interactions[0].button"},
            {STONE.replace("\"interactions\":[]", "\"interactions\":[" + ring + "," + ring.replace("right", "left") + "]"), "config.interactions[1].id"},
            {STONE.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"open\""), "config.nativeUse"},
            {STONE.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), "config.nativeUse"},
            {STAIR.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), "config.nativeUse"},
            {GRATE.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), "config.nativeUse"},
            {BULB.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""), "config.nativeUse"},
        };
        for (String[] invalid : cases) {
            JsonObject fixture = blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentRuntimeFixture.parse(fixture), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
        assertTrue(assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(blockItem(
            STONE.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""))) ).getMessage()
            .endsWith("a full block's backing has no native use to allow"));

        String revision = "c".repeat(64);
        var faces = Set.of(ContentBlockProfile.Face.FLOOR);
        var binding = new ContentBlockProfile.Interaction("ring", ContentBlockProfile.Click.RIGHT, ContentBlockProfile.Sneaking.ANY);
        java.util.function.BiFunction<List<ContentBlockProfile.Interaction>, ContentBlockProfile.NativeUse, ContentBlockProfile> full =
            (interactions, nativeUse) -> new ContentBlockProfile(ContentBlockProfile.ID, ContentBlockProfile.Shape.FULL,
                ContentBlockProfile.Orientation.FIXED, "minecraft:stone", Map.of(), faces, List.of(), ContentBlockProfile.Breaking.NONE,
                interactions, nativeUse, revision);
        assertDoesNotThrow(() -> full.apply(List.of(binding), ContentBlockProfile.NativeUse.DENY));
        assertThrows(IllegalArgumentException.class, () -> full.apply(java.util.stream.IntStream.range(0, 33).mapToObj(index ->
            new ContentBlockProfile.Interaction("b" + index, ContentBlockProfile.Click.ANY, ContentBlockProfile.Sneaking.ANY)).toList(),
            ContentBlockProfile.NativeUse.DENY));
        assertThrows(IllegalArgumentException.class, () -> full.apply(List.of(binding, binding), ContentBlockProfile.NativeUse.DENY));
        assertThrows(IllegalArgumentException.class, () -> full.apply(List.of(), ContentBlockProfile.NativeUse.ALLOW));
        assertThrows(NullPointerException.class, () -> full.apply(List.of(), null));
        for (String id : new String[] {"", "-ring", "a".repeat(65), "ring bell", null})
            assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Interaction(id, ContentBlockProfile.Click.LEFT,
                ContentBlockProfile.Sneaking.ANY), String.valueOf(id));
        assertThrows(NullPointerException.class, () -> new ContentBlockProfile.Interaction("ring", null, ContentBlockProfile.Sneaking.ANY));
        assertThrows(NullPointerException.class, () -> new ContentBlockProfile.Interaction("ring", ContentBlockProfile.Click.LEFT, null));
    }

    @Test
    void theRecordRefusesWhatTheContractRefuses() {
        String revision = "c".repeat(64);
        var faces = Set.of(ContentBlockProfile.Face.FLOOR);
        var stone = new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.ALLOW, Optional.of("minecraft:stone"),
            Optional.empty(), Set.of("minecraft:stone"));
        assertDoesNotThrow(() -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces, List.of(stone), revision));
        for (ContentBlockProfile.Shape shape : ContentBlockProfile.Shape.values()) {
            if (shape == ContentBlockProfile.Shape.FULL) continue;
            assertThrows(IllegalArgumentException.class, () -> profile(shape, "minecraft:stone", Map.of(), faces, List.of(), revision));
        }
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "stone", Map.of(), faces, List.of(), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), Set.of(), List.of(), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces, List.of(stone, stone), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces,
            java.util.stream.IntStream.range(0, 9).mapToObj(index -> new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.DENY,
                Optional.of("minecraft:b" + index), Optional.empty(), Set.of("minecraft:b" + index))).toList(), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of("Axis", "y"), faces, List.of(), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone",
            java.util.stream.IntStream.range(0, 17).boxed().collect(java.util.stream.Collectors.toMap(index -> "p" + index, index -> "a")),
            faces, List.of(), revision));
        assertThrows(IllegalArgumentException.class, () -> profile(ContentBlockProfile.Shape.FULL, "minecraft:stone", Map.of(), faces, List.of(), "not-a-revision"));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.ALLOW,
            Optional.of("minecraft:stone"), Optional.of("minecraft:logs"), Set.of("minecraft:stone")));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.ALLOW,
            Optional.empty(), Optional.of("minecraft:logs"), Set.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.SupportFilter(ContentBlockProfile.Effect.ALLOW,
            Optional.of("minecraft:stone"), Optional.empty(), Set.of("minecraft:dirt")));
    }

    @Test
    void breakRulesParseIntoOneDeterministicMostSpecificSelection() throws Exception {
        var profile = parseWithTags(blockItem(breaking(RULES, FALLBACK))).capability(KEY, ContentBlockProfile.class).orElseThrow();
        var rules = profile.breaking();
        assertEquals(3, rules.rules().size());
        assertEquals(new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.TAG, "minecraft:pickaxes",
            Set.of("minecraft:diamond_pickaxe", "minecraft:iron_pickaxe")), rules.rules().get(2).tool());
        assertEquals(Optional.of(new ContentBlockProfile.BreakOutcome(20, 0, false, List.of(
            new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:gravel"), 1, 1, 1,
                ContentBlockProfile.SilkTouchRequirement.EITHER, false)))), rules.fallback());
        assertThrows(UnsupportedOperationException.class, () -> rules.rules().clear());

        var chisel = new ToolIdentity(Optional.of("theatron:mason_chisel"), Optional.of("theatron:chisel"), "minecraft:diamond_pickaxe",
            Set.of("minecraft:pickaxes"));
        var diamond = new ToolIdentity(Optional.empty(), Optional.empty(), "minecraft:diamond_pickaxe", Set.of("minecraft:pickaxes"));
        var iron = new ToolIdentity(Optional.empty(), Optional.empty(), "minecraft:iron_pickaxe", Set.of("minecraft:pickaxes"));
        var hand = new ToolIdentity(Optional.empty(), Optional.empty(), "minecraft:air", Set.of());
        assertEquals(0, rules.select(chisel).orElseThrow().rule(), "a class beats the material and tag the same stack has");
        assertEquals(1, rules.select(diamond).orElseThrow().rule(), "a material beats a tag");
        assertEquals(2, rules.select(iron).orElseThrow().rule());
        assertEquals(-1, rules.select(hand).orElseThrow().rule(), "anything else takes the fallback");
        assertEquals(20, rules.select(hand).orElseThrow().outcome().hardness());

        // The order rules are written in never decides.
        JsonObject reversed = blockItem(breaking(rules(PICKAXES_RULE, DIAMOND_RULE, CHISEL_RULE), FALLBACK));
        var backwards = parseWithTags(reversed).capability(KEY, ContentBlockProfile.class).orElseThrow().breaking();
        for (var tool : List.of(chisel, diamond, iron, hand)) {
            assertEquals(rules.select(tool).orElseThrow().outcome(), backwards.select(tool).orElseThrow().outcome());
        }
        // No fallback: a tool no rule names selects nothing (the backing's hardness, no drops, Paper's wear).
        var without = parseWithTags(blockItem(breaking(RULES, null))).capability(KEY, ContentBlockProfile.class).orElseThrow();
        assertTrue(without.breaking().select(hand).isEmpty());
        assertEquals(ContentBlockProfile.Breaking.NONE, ContentRuntimeFixture.parse(blockItem(STONE))
            .capability(KEY, ContentBlockProfile.class).orElseThrow().breaking());
        // The rules are part of the profile, so of its revision.
        assertTrue(!without.revision().equals(profile.revision()));
    }

    @Test
    void theContractRefusesEveryInvalidBreakRuleAgainstTheExactTargetAndThePlan() throws Exception {
        String seventeen = rules(java.util.stream.IntStream.range(0, 17)
            .mapToObj(index -> OK_RULE.replace("theatron:chisel", "theatron:tool_" + index)).toArray(String[]::new));
        String sixteenWithTwoDrops = rules(java.util.stream.IntStream.range(0, 16)
            .mapToObj(index -> withDrops("[" + drop("material", "minecraft:stone", 1, 1) + "," + drop("material", "minecraft:stone", 1, 1) + "]")
                .replace("theatron:chisel", "theatron:tool_" + index)).toArray(String[]::new));
        String fullStacks = "[" + String.join(",", java.util.Collections.nCopies(5, drop("material", "minecraft:stone", 64, 64))) + "]";
        String[][] cases = {
            {STONE.replace(",\"breakRules\":[]", ""), "config.breakRules"},
            {breaking("{}", null), "config.breakRules"},
            {breaking(seventeen, null), "config.breakRules"},
            {breaking("[7]", null), "config.breakRules[0]"},
            // The rule's own Silk Touch flag (Ticket 04: drops the block's own Item) is a boolean, not any other type.
            {breaking(rules(OK_RULE.replace("\"silkTouch\":false", "\"silkTouch\":\"yes\"")), null), "config.breakRules[0].silkTouch"},
            {breaking(rules(withTool("{}")), null), "config.breakRules[0].tool"},
            {breaking(rules(withTool("{\"class\":\"theatron:chisel\",\"tag\":\"minecraft:pickaxes\"}")), null), "config.breakRules[0].tool"},
            {breaking(rules(withTool("{\"item\":\"theatron:chisel\"}")), null), "config.breakRules[0].tool.item"},
            {breaking(rules(withTool("{\"class\":\"minecraft:pickaxe\"}")), null), "config.breakRules[0].tool.class"},
            {breaking(rules(withTool("{\"class\":\"Chisel\"}")), null), "config.breakRules[0].tool.class"},
            {breaking(rules(withTool("{\"material\":\"minecraft:water\"}")), null), "config.breakRules[0].tool.material"},
            {breaking(rules(withTool("{\"material\":\"minecraft:marble\"}")), null), "config.breakRules[0].tool.material"},
            {breaking(rules(withTool("{\"tag\":\"theatron:pickaxes\"}")), null), "config.breakRules[0].tool.tag"},
            {breaking(rules(OK_RULE, OK_RULE.replace("\"hardness\":2", "\"hardness\":4")), null), "config.breakRules[1].tool.class"},
            {breaking(rules(withTool("{\"material\":\"minecraft:diamond_pickaxe\"}"), withTool("{\"material\":\"minecraft:diamond_pickaxe\"}")), null),
                "config.breakRules[1].tool.material"},
            {breaking(rules(withTool("{\"tag\":\"minecraft:pickaxes\"}"), withTool("{\"tag\":\"minecraft:pickaxes\"}")), null), "config.breakRules[1].tool.tag"},
            {breaking(rules(OK_RULE.replace("\"hardness\":2", "\"hardness\":-1")), null), "config.breakRules[0].hardness"},
            {breaking(rules(OK_RULE.replace("\"hardness\":2", "\"hardness\":100.5")), null), "config.breakRules[0].hardness"},
            {breaking(rules(OK_RULE.replace("\"hardness\":2", "\"hardness\":\"2\"")), null), "config.breakRules[0].hardness"},
            {breaking(rules(OK_RULE.replace("\"hardness\":2,", "")), null), "config.breakRules[0].hardness"},
            {breaking(rules(OK_RULE.replace("\"toolDamage\":1", "\"toolDamage\":10001")), null), "config.breakRules[0].toolDamage"},
            {breaking(rules(OK_RULE.replace("\"toolDamage\":1", "\"toolDamage\":1.5")), null), "config.breakRules[0].toolDamage"},
            {breaking(rules(OK_RULE.replace("\"toolDamage\":1,", "")), null), "config.breakRules[0].toolDamage"},
            {breaking(rules(OK_RULE.replace("\"silkTouch\":false,", "")), null), "config.breakRules[0].silkTouch"},
            {breaking(rules(OK_RULE.replace(",\"drops\":[]", "")), null), "config.breakRules[0].drops"},
            {breaking(rules(withDrops("[7]")), null), "config.breakRules[0].drops[0]"},
            // Neither an Item nor a material: combination, checked before an entry's amount range is even read.
            {breaking(rules(withDrops("[{\"amountMin\":1,\"amountMax\":1," + DROP_DEFAULTS + "}]")), null), "config.breakRules[0].drops[0]"},
            {breaking(rules(withDrops("[{\"item\":\"theatron:lightning_sword\",\"material\":\"minecraft:stone\"}]")), null),
                "config.breakRules[0].drops[0]"},
            {breaking(rules(withDrops("[{\"item\":\"minecraft:stone\"}]")), null), "config.breakRules[0].drops[0].item"},
            {breaking(rules(withDrops("[{\"material\":\"minecraft:water\"}]")), null), "config.breakRules[0].drops[0].material"},
            {breaking(rules(withDrops("[" + drop("material", "minecraft:stone", 0, 1) + "]")), null), "config.breakRules[0].drops[0].amountMin"},
            {breaking(rules(withDrops("[" + drop("material", "minecraft:stone", 1, 65) + "]")), null), "config.breakRules[0].drops[0].amountMax"},
            // A range whose maximum is less than its minimum has no reading.
            {breaking(rules(withDrops("[" + drop("material", "minecraft:stone", 5, 4) + "]")), null), "config.breakRules[0].drops[0].amountMax"},
            {breaking(rules(withDrops("[{\"material\":\"minecraft:stone\",\"amountMin\":1,\"amountMax\":1,\"chance\":1.5,"
                + "\"silkTouch\":\"either\",\"fortune\":false}]")), null), "config.breakRules[0].drops[0].chance"},
            {breaking(rules(withDrops("[{\"material\":\"minecraft:stone\",\"amountMin\":1,\"amountMax\":1,\"chance\":1,"
                + "\"silkTouch\":\"sometimes\",\"fortune\":false}]")), null), "config.breakRules[0].drops[0].silkTouch"},
            {breaking(rules(withDrops("[{\"material\":\"minecraft:stone\",\"amountMin\":1,\"amountMax\":1,\"chance\":1,"
                + "\"silkTouch\":\"either\",\"fortune\":\"yes\"}]")), null), "config.breakRules[0].drops[0].fortune"},
            {breaking(rules(withDrops("[{\"material\":\"minecraft:stone\"}]")), null), "config.breakRules[0].drops[0].amountMin"},
            {breaking(rules(withDrops(fullStacks)), null), "config.breakRules[0].drops"},
            {breaking(sixteenWithTwoDrops, "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":["
                + drop("material", "minecraft:stone", 1, 1) + "]}"), "config.breakRules"},
            {breaking("[]", "7"), "config.breakFallback"},
            {breaking("[]", "{\"tool\":{\"class\":\"theatron:chisel\"},\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":[]}"),
                "config.breakFallback.tool"},
            {breaking("[]", "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false}"), "config.breakFallback.drops"},
            // Bedrock is never broken by a player, so no rule could time it, and bedrock operations must never reach an instance.
            {STONE.replace("minecraft:stone", "minecraft:bedrock"), "config.backing"},
            // What only the plan and the target's tags can say: dependency closure, empty tags, tags sharing an item.
            {breaking(rules(withDrops("[" + drop("item", "theatron:granite", 1, 1) + "]")), null), "config.breakRules[0].drops[0].item"},
            {breaking("[]", "{\"hardness\":1,\"toolDamage\":0,\"silkTouch\":false,\"drops\":[" + drop("item", "theatron:granite", 1, 1) + "]}"),
                "config.breakFallback.drops[0].item"},
            {breaking(rules(withTool("{\"tag\":\"minecraft:leaves\"}")), null), "config.breakRules[0].tool.tag"},
            {breaking(rules(withTool("{\"tag\":\"minecraft:pickaxes\"}"), withTool("{\"tag\":\"minecraft:cluster_max_harvestables\"}")), null),
                "config.breakRules[1].tool.tag"},
        };
        assertDoesNotThrow(() -> parseWithTags(blockItem(breaking(RULES, FALLBACK))));
        // Different specificities may overlap; tags that share no item may both be named.
        assertDoesNotThrow(() -> parseWithTags(blockItem(breaking(rules(withTool("{\"material\":\"minecraft:diamond_pickaxe\"}"),
            withTool("{\"tag\":\"minecraft:pickaxes\"}")), null))));
        assertDoesNotThrow(() -> parseWithTags(blockItem(breaking(rules(withTool("{\"tag\":\"minecraft:pickaxes\"}"),
            withTool("{\"tag\":\"minecraft:shovels\"}")), null))));
        assertDoesNotThrow(() -> parseWithTags(blockItem(breaking(rules(withDrops(fullStacks.replace("," + drop("material", "minecraft:stone", 64, 64) + "]", "]"))), null))),
            "256 units is the most one break drops");
        for (String[] invalid : cases) {
            JsonObject fixture = blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class, () -> parseWithTags(fixture), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
    }

    @Test
    void theBreakRecordsRefuseWhatTheContractRefuses() {
        var chisel = new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.CLASS, "theatron:chisel", Set.of());
        var pickaxes = new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.TAG, "minecraft:pickaxes",
            Set.of("minecraft:diamond_pickaxe", "minecraft:iron_pickaxe"));
        var outcome = new ContentBlockProfile.BreakOutcome(1, 1, false, List.of());
        var either = ContentBlockProfile.SilkTouchRequirement.EITHER;
        var stone = new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 64, 64, 1, either, false);
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.CLASS, "minecraft:pickaxe", Set.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.CLASS, "theatron:chisel",
            Set.of("minecraft:stone")));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.MATERIAL,
            "minecraft:diamond_pickaxe", Set.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.TAG, "minecraft:pickaxes", Set.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.empty(), 1, 1, 1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.of("theatron:marble"), Optional.of("minecraft:stone"), 1, 1, 1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.of("minecraft:stone"), Optional.empty(), 1, 1, 1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 0, 1, 1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 65, 1, either, false));
        // A range whose maximum is less than its minimum; a chance outside [0, 1]; a null Silk Touch requirement.
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 5, 4, 1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 1, -0.1, either, false));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 1, 1.1, either, false));
        assertThrows(NullPointerException.class, () -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 1, 1, null, false));
        assertDoesNotThrow(() -> new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 3, 0, either, true));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(-1, 0, false, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(Double.NaN, 0, false, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(100.5, 0, false, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(1, -1, false, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(1, 10_001, false, List.of()));
        assertDoesNotThrow(() -> new ContentBlockProfile.BreakOutcome(1, 0, false, java.util.Collections.nCopies(4, stone)));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.BreakOutcome(1, 0, false, java.util.Collections.nCopies(5, stone)));
        // Silk Touch drops the block's own Item is a plain boolean: true or false, no third state.
        assertDoesNotThrow(() -> new ContentBlockProfile.BreakOutcome(1, 0, true, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Breaking(java.util.stream.IntStream.range(0, 17)
            .mapToObj(index -> new ContentBlockProfile.BreakRule(new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.CLASS,
                "theatron:tool_" + index, Set.of()), outcome)).toList(), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Breaking(List.of(
            new ContentBlockProfile.BreakRule(chisel, outcome), new ContentBlockProfile.BreakRule(chisel, outcome)), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Breaking(List.of(new ContentBlockProfile.BreakRule(pickaxes, outcome),
            new ContentBlockProfile.BreakRule(new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.TAG, "minecraft:cluster_max_harvestables",
                Set.of("minecraft:diamond_pickaxe", "minecraft:golden_pickaxe")), outcome)), Optional.empty()));
        assertDoesNotThrow(() -> new ContentBlockProfile.Breaking(List.of(new ContentBlockProfile.BreakRule(pickaxes, outcome),
            new ContentBlockProfile.BreakRule(new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.TAG, "minecraft:shovels",
                Set.of("minecraft:iron_shovel")), outcome)), Optional.empty()));
        var one = new ContentBlockProfile.Drop(Optional.empty(), Optional.of("minecraft:stone"), 1, 1, 1, either, false);
        var two = new ContentBlockProfile.BreakOutcome(1, 0, false, List.of(one, one));
        List<ContentBlockProfile.BreakRule> sixteen = java.util.stream.IntStream.range(0, 16)
            .mapToObj(index -> new ContentBlockProfile.BreakRule(new ContentBlockProfile.ToolMatcher(ContentBlockProfile.ToolKind.CLASS,
                "theatron:tool_" + index, Set.of()), two)).toList();
        assertDoesNotThrow(() -> new ContentBlockProfile.Breaking(sixteen, Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile.Breaking(sixteen,
            Optional.of(new ContentBlockProfile.BreakOutcome(1, 0, false, List.of(one)))));
    }

    private static ContentBlockProfile profile(ContentBlockProfile.Shape shape, String backing, Map<String, String> state,
                                               Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> filters,
                                               String revision) {
        return profile(shape, ContentBlockShapes.orientations(shape).get(0), backing, state, faces, filters, revision);
    }

    private static ContentBlockProfile profile(ContentBlockProfile.Shape shape, ContentBlockProfile.Orientation orientation, String backing,
                                               Map<String, String> state, Set<ContentBlockProfile.Face> faces,
                                               List<ContentBlockProfile.SupportFilter> filters, String revision) {
        return new ContentBlockProfile(ContentBlockProfile.ID, shape, orientation, backing, state, faces, filters,
            ContentBlockProfile.Breaking.NONE, revision);
    }

    /** Asserts the contract refuses each config at its path: {@code {config, path under body.capabilities[0]}}. */
    private static void refusedAt(String[][] cases) throws Exception {
        for (String[] invalid : cases) {
            JsonObject fixture = blockItem(invalid[0]);
            String message = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture), invalid[0])
                .getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), invalid[0] + " -> " + message);
        }
    }

    private static ContentBlockProfile parsed(String config) throws Exception {
        return ContentRuntimeFixture.parse(blockItem(config)).capability(KEY, ContentBlockProfile.class).orElseThrow();
    }

    @Test
    void stairsTrapdoorsGratesAndBulbsParseWithTheirOrientationAndExactlyTheirDeclaredState() throws Exception {
        var stair = parsed(STAIR);
        assertEquals(ContentBlockProfile.Shape.STAIR, stair.shape());
        assertEquals(ContentBlockProfile.Orientation.HORIZONTAL, stair.orientation());
        assertEquals(Map.of("waterlogged", "false"), stair.state());
        var trapdoor = parsed(TRAPDOOR);
        assertEquals(ContentBlockProfile.Orientation.HORIZONTAL, trapdoor.orientation());
        assertEquals(Map.of("open", "false", "powered", "false", "waterlogged", "false"), trapdoor.state());
        assertEquals(ContentBlockProfile.Orientation.FIXED, parsed(GRATE).orientation());
        assertEquals(Map.of("lit", "true", "powered", "false"), parsed(BULB).state());
        // Unwaxed copper weathers: accepted, because weathering an owned cell is denied (BlockFormEvent), as are scraping
        // and waxing (EntityChangeBlockEvent). An iron trapdoor opens only by redstone, which is denied too.
        for (String config : List.of(GRATE.replace("waxed_copper_grate", "copper_grate"),
            BULB.replace("waxed_copper_bulb", "copper_bulb").replace("\"lit\":\"true\"", "\"lit\":\"false\""),
            STAIR.replace("oak_stairs", "cut_copper_stairs"), TRAPDOOR.replace("oak_trapdoor", "iron_trapdoor"),
            TRAPDOOR.replace("\"open\":\"false\"", "\"open\":\"true\""))) {
            assertDoesNotThrow(() -> parsed(config), config);
        }
    }

    @Test
    void everyShapeRefusesABackingOrientationOrDeclaredStateItCannotCarry() throws Exception {
        refusedAt(new String[][] {
            {STAIR.replace("\"orientation\":\"horizontal\"", "\"orientation\":\"fixed\""), "config.orientation"},
            {STAIR.replace("\"orientation\":\"horizontal\",", ""), "config.orientation"},
            {STAIR.replace("\"horizontal\"", "\"diagonal\""), "config.orientation"},
            {GRATE.replace("\"fixed\"", "\"axis\""), "config.orientation"},
            {BULB.replace("\"fixed\"", "\"facing\""), "config.orientation"},
            // The backing must actually carry the shape's block data on this exact target.
            {STAIR.replace("minecraft:oak_stairs", "minecraft:stone"), "config.backing"},
            {TRAPDOOR.replace("minecraft:oak_trapdoor", "minecraft:oak_stairs"), "config.backing"},
            {GRATE.replace("minecraft:waxed_copper_grate", "minecraft:barrier"), "config.backing"},
            {BULB.replace("minecraft:waxed_copper_bulb", "minecraft:redstone_lamp"), "config.backing"},
            {shaped("full", "fixed", "minecraft:oak_stairs", "{}"), "config.backing"},
            {shaped("full", "fixed", "minecraft:observer", "{}"), "config.backing"},
            {shaped("full", "axis", "minecraft:stone", "{}"), "config.backing"},
            {shaped("full", "facing", "minecraft:dispenser", "{\"triggered\":\"false\"}"), "config.backing"},
            // A golem pattern takes a carved pumpkin or jack o'lantern out of the world without any event.
            {shaped("full", "horizontal", "minecraft:carved_pumpkin", "{}"), "config.backing"},
            {shaped("full", "horizontal", "minecraft:jack_o_lantern", "{}"), "config.backing"},
            // The declared state: exactly the shape's own properties, each at a value it can be placed with.
            {STAIR.replace("\"state\":{\"waterlogged\":\"false\"}", "\"state\":{}"), "config.state"},
            {STAIR.replace("\"waterlogged\":\"false\"", "\"waterlogged\":\"true\""), "config.state.waterlogged"},
            {STAIR.replace("\"waterlogged\":\"false\"", "\"waterlogged\":\"false\",\"facing\":\"north\""), "config.state.facing"},
            {STAIR.replace("\"waterlogged\":\"false\"", "\"waterlogged\":\"false\",\"shape\":\"inner_left\""), "config.state.shape"},
            {TRAPDOOR.replace("\"powered\":\"false\"", "\"powered\":\"true\""), "config.state.powered"},
            {TRAPDOOR.replace("\"open\":\"false\",", ""), "config.state"},
            {BULB.replace("\"powered\":\"false\"", "\"powered\":\"true\""), "config.state.powered"},
            {BULB.replace("\"lit\":\"true\"", "\"lit\":\"on\""), "config.state.lit"},
        });
    }

    @Test
    void directionalFullBlocksParseWhereTheTargetDescribesTheirOrientation() throws Exception {
        // MockBukkit 1.21.4 gives logs, glazed terracotta and observers no axis or facing data: nothing to validate against.
        org.junit.jupiter.api.Assumptions.assumeTrue(org.bukkit.Material.OAK_LOG.createBlockData() instanceof org.bukkit.block.data.Orientable
            && org.bukkit.Material.OBSERVER.createBlockData() instanceof org.bukkit.block.data.Directional,
            "MockBukkit on this target describes no axis or facing for logs, glazed terracotta and observers");
        assertEquals(ContentBlockProfile.Orientation.AXIS, parsed(shaped("full", "axis", "minecraft:oak_log", "{}")).orientation());
        assertEquals(ContentBlockProfile.Orientation.HORIZONTAL,
            parsed(shaped("full", "horizontal", "minecraft:white_glazed_terracotta", "{}")).orientation());
        assertEquals(Map.of("powered", "false"), parsed(shaped("full", "facing", "minecraft:observer", "{\"powered\":\"false\"}")).state());
        refusedAt(new String[][] {
            {shaped("full", "axis", "minecraft:oak_log", "{\"axis\":\"y\"}"), "config.state.axis"},
            {shaped("full", "fixed", "minecraft:oak_log", "{}"), "config.backing"},
            {shaped("full", "horizontal", "minecraft:oak_log", "{}"), "config.backing"},
            // Glazed terracotta faces only the four sides; an observer also up and down, with its redstone flag declared.
            {shaped("full", "facing", "minecraft:white_glazed_terracotta", "{}"), "config.backing"},
            {shaped("full", "horizontal", "minecraft:observer", "{\"powered\":\"false\"}"), "config.backing"},
            {shaped("full", "facing", "minecraft:observer", "{}"), "config.state"},
            {shaped("full", "facing", "minecraft:observer", "{\"powered\":\"true\"}"), "config.state.powered"},
            {shaped("full", "facing", "minecraft:observer", "{\"powered\":\"false\",\"facing\":\"up\"}"), "config.state.facing"},
        });
    }

    @Test
    void theRecordRefusesAShapesOrientationBackingNameOrDeclaredStateItCannotCarry() {
        String revision = "c".repeat(64);
        var faces = Set.of(ContentBlockProfile.Face.FLOOR);
        var stair = ContentBlockProfile.Shape.STAIR;
        var horizontal = ContentBlockProfile.Orientation.HORIZONTAL;
        var full = ContentBlockProfile.Shape.FULL;
        Map<String, String> dry = Map.of("waterlogged", "false");
        assertDoesNotThrow(() -> profile(stair, horizontal, "minecraft:oak_stairs", dry, faces, List.of(), revision));
        assertDoesNotThrow(() -> profile(full, ContentBlockProfile.Orientation.FACING, "minecraft:observer", Map.of("powered", "false"), faces,
            List.of(), revision));
        assertDoesNotThrow(() -> profile(ContentBlockProfile.Shape.TRAPDOOR, horizontal, "minecraft:iron_trapdoor",
            Map.of("open", "true", "powered", "false", "waterlogged", "false"), faces, List.of(), revision));
        assertDoesNotThrow(() -> profile(ContentBlockProfile.Shape.BULB, ContentBlockProfile.Orientation.FIXED, "minecraft:copper_bulb",
            Map.of("lit", "true", "powered", "false"), faces, List.of(), revision));
        List<org.junit.jupiter.api.function.Executable> refused = List.of(
            () -> profile(stair, ContentBlockProfile.Orientation.FIXED, "minecraft:oak_stairs", dry, faces, List.of(), revision),
            () -> profile(stair, horizontal, "minecraft:stone", dry, faces, List.of(), revision),
            () -> profile(stair, horizontal, "minecraft:oak_stairs", Map.of(), faces, List.of(), revision),
            () -> profile(stair, horizontal, "minecraft:oak_stairs", Map.of("waterlogged", "true"), faces, List.of(), revision),
            () -> profile(stair, horizontal, "minecraft:oak_stairs", Map.of("waterlogged", "false", "facing", "north"), faces, List.of(), revision),
            () -> profile(full, ContentBlockProfile.Orientation.FIXED, "minecraft:oak_stairs", Map.of(), faces, List.of(), revision),
            () -> profile(full, horizontal, "minecraft:carved_pumpkin", Map.of(), faces, List.of(), revision),
            () -> profile(full, ContentBlockProfile.Orientation.AXIS, "minecraft:oak_log", Map.of("axis", "y"), faces, List.of(), revision),
            () -> profile(full, ContentBlockProfile.Orientation.FIXED, "minecraft:stone", Map.of("powered", "false"), faces, List.of(), revision),
            () -> profile(ContentBlockProfile.Shape.BULB, ContentBlockProfile.Orientation.FIXED, "minecraft:copper_bulb",
                Map.of("lit", "true", "powered", "true"), faces, List.of(), revision),
            () -> profile(ContentBlockProfile.Shape.GRATE, ContentBlockProfile.Orientation.FIXED, "minecraft:copper_grate",
                Map.of("waterlogged", "false", "lit", "false"), faces, List.of(), revision),
            () -> new ContentBlockProfile(ContentBlockProfile.ID, full, null, "minecraft:stone", Map.of(), faces, List.of(),
                ContentBlockProfile.Breaking.NONE, revision));
        for (var invalid : refused) assertThrows(RuntimeException.class, invalid);
    }
}
