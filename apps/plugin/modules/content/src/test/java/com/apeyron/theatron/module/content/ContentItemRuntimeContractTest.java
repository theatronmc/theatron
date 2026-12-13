package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ContentItemRuntimeContractTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);

    @BeforeAll
    static void startServer() {
        MockBukkit.mock();
    }

    @AfterAll
    static void stopServer() {
        MockBukkit.unmock();
    }

    @Test
    void rejectsLegacyMechanicsWithoutSilentlyDroppingAcceptedActions() throws Exception {
        JsonObject frozen;
        try (var input = ContentItemRuntimeContractTest.class.getResourceAsStream("/v1/content-item.legacy-mechanics.json")) {
            frozen = JsonParser.parseString(new String(java.util.Objects.requireNonNull(input).readAllBytes(),
                StandardCharsets.UTF_8)).getAsJsonObject();
        }
        var original = frozen.deepCopy();
        var legacy = resource(frozen);
        // The historical payload still carries the display placeable Sprint 134 Ticket 12 retired: refused first, explicitly.
        assertEquals("theatron:lightning_sword body.capabilities[0].id: capability is retired: theatron:placeable"
            + " (display placeables are no longer published; a custom block is theatron:block)",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(legacy, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());
        // Without it, its legacy mechanics are refused exactly as before.
        JsonObject withoutPlaceable = frozen.deepCopy();
        withoutPlaceable.getAsJsonObject("body").add("capabilities", new com.google.gson.JsonArray());
        assertEquals("theatron:lightning_sword body.mechanics: legacy mechanics require canonical Item programs and a fresh publication",
            assertThrows(InvalidRuntimeResourceException.class, () -> parse(resource(withoutPlaceable), context(PRESENTATION_HASH),
                ContentItemRuntimeContractTest::resolveTag)).getMessage());
        assertEquals(original, frozen, "Refusal must not rewrite the historical payload");
    }

    @Test
    void parsesTheCanonicalContentContract() throws Exception {
        String raw = fixture();
        JsonObject fixture = JsonParser.parseString(raw).getAsJsonObject();

        List<NormalizedContentItem> items = ContentItemRuntimeContract.parseAll(
            context(PRESENTATION_HASH), List.of(resource(fixture)), ContentItemRuntimeContractTest::resolveTag);

        assertEquals(raw, CanonicalJson.serialize(fixture));
        assertEquals("theatron:lightning_sword", items.getFirst().key());
        assertEquals("minecraft:paper", items.getFirst().carrierMaterial());
        assertEquals("theatron:item/lightning_sword", items.getFirst().presentationKey());
    }

    @Test
    void rejectsCommandsAndCompilerOwnedModelDataWithStableDiagnostics() throws Exception {
        RuntimeResourceView command = mutated(body -> body.add("mechanics", JsonParser.parseString(
            "[{\"actions\":[{\"type\":\"command\"}]}]")));
        InvalidRuntimeResourceException commandError = assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(command, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));
        assertEquals("theatron:lightning_sword body.mechanics: legacy mechanics require canonical Item programs and a fresh publication",
            commandError.getMessage());

        RuntimeResourceView modelData = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "integer");
            component.addProperty("value", 7);
            body.getAsJsonObject("dataComponents").add("minecraft:custom_model_data", component);
        });
        InvalidRuntimeResourceException modelError = assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(modelData, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));
        assertEquals("theatron:lightning_sword body.dataComponents.minecraft:custom_model_data: presentation data is compiler-owned",
            modelError.getMessage());
    }

    @Test
    void rejectsUnknownVersionsUnnamespacedIdsAndPresentationMismatches() throws Exception {
        JsonObject fixture = JsonParser.parseString(fixture()).getAsJsonObject();
        RuntimeResourceView unknownVersion = new RuntimeResourceView(
            fixture.get("key").getAsString(), fixture.get("kind").getAsString(), 2,
            fixture.getAsJsonObject("body"), List.of(), List.of());
        assertEquals(
            "theatron:lightning_sword schemaVersion: expected theatron:content.item v1",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(unknownVersion, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        fixture.addProperty("key", "lightning_sword");
        assertEquals(
            "lightning_sword key: namespaced key is not valid",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource(fixture), context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        assertEquals(
            "theatron:lightning_sword: presentation input hash does not match deployment",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource(JsonParser.parseString(fixture()).getAsJsonObject()), context("b".repeat(64)),
                    ContentItemRuntimeContractTest::resolveTag))
                .getMessage());
    }

    @Test
    void rejectsEmptyTargetTagsBrokenReferencesAndOversizedFields() throws Exception {
        assertEquals(
            "theatron:lightning_sword body.recipes[0].ingredients.A.tag: tag must resolve to 1..256 target entries",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource(JsonParser.parseString(fixture()).getAsJsonObject()), context(PRESENTATION_HASH), tag -> List.of()))
                .getMessage());

        assertEquals(
            "theatron:lightning_sword body.recipes[0].ingredients.A.tag: tag expansion contains an invalid target material",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(
                    resource(JsonParser.parseString(fixture()).getAsJsonObject()),
                    context(PRESENTATION_HASH),
                    tag -> List.of("minecraft:oak_log", "minecraft:oak_log")))
                .getMessage());

        RuntimeResourceView broken = mutated(body -> body.getAsJsonArray("recipes").get(1).getAsJsonObject()
            .getAsJsonArray("ingredients").get(1).getAsJsonObject().addProperty("contentKey", "theatron:missing"));
        assertEquals(
            "theatron:lightning_sword body.recipes[1].ingredients[1].contentKey: content item reference does not exist",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(broken, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        RuntimeResourceView oversized = mutated(body -> body.getAsJsonObject("presentation").addProperty("name", "x".repeat(513)));
        assertEquals(
            "theatron:lightning_sword body.presentation.name: non-empty string is required",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(oversized, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());
    }

    @Test
    void rejectsRecipeCountsThatCannotBeRepresentedByMinecraft() throws Exception {
        RuntimeResourceView expandedShapeless = mutated(body -> body.getAsJsonArray("recipes").get(1)
            .getAsJsonObject().getAsJsonArray("ingredients").get(0).getAsJsonObject()
            .addProperty("amount", 9));
        assertEquals(
            "theatron:lightning_sword body.recipes[1].ingredients: expanded ingredient count exceeds 9",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(expandedShapeless, context(PRESENTATION_HASH),
                    ContentItemRuntimeContractTest::resolveTag)).getMessage());

        RuntimeResourceView oversizedResult = mutated(body -> body.getAsJsonArray("recipes").get(0)
            .getAsJsonObject().addProperty("resultAmount", 2));
        assertEquals(
            "theatron:lightning_sword body.recipes[0].resultAmount: result amount exceeds the item stack capacity of 1",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(oversizedResult, context(PRESENTATION_HASH),
                    ContentItemRuntimeContractTest::resolveTag)).getMessage());
    }

    @Test
    void gatesRecipesByPermissionAndBoundsCookingExperience() throws Exception {
        RuntimeResourceView gated = mutated(body -> body.getAsJsonArray("recipes").get(0)
            .getAsJsonObject().addProperty("permission", "theatron.recipe.gated"));
        parse(gated, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView malformed = mutated(body -> body.getAsJsonArray("recipes").get(0)
            .getAsJsonObject().addProperty("permission", "not a permission"));
        assertEquals(
            "theatron:lightning_sword body.recipes[0].permission: recipe permission is invalid",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(malformed, context(PRESENTATION_HASH),
                    ContentItemRuntimeContractTest::resolveTag)).getMessage());

        // Experience is bounded at 1,000 here as well as in the authoring schema; the authoring
        // layer never reaches this contract, so a drift between them fails only on a real publish.
        RuntimeResourceView richCooking = cooking(5_000);
        assertEquals(
            "theatron:lightning_sword body.recipes[0].experience: number is outside the supported range",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(richCooking, context(PRESENTATION_HASH),
                    ContentItemRuntimeContractTest::resolveTag)).getMessage());
        parse(cooking(1_000), context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);
    }

    @Test
    void vanillaPolicyCapabilityRequiresAnExplicitSubstitutionDecision() throws Exception {
        // The projection always emits every field, so the contract requires every field.
        parse(withVanillaPolicy(policy("true", "[]")), context(PRESENTATION_HASH),
            ContentItemRuntimeContractTest::resolveTag);
        parse(withVanillaPolicy(policy("false", "[\"anvil\",\"grindstone\"]")),
            context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView untyped = withVanillaPolicy(policy("\"yes\"", "[]"));
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(untyped, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView unsupported = withVanillaPolicy(policy("false", "[\"brewing\"]"));
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(unsupported, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView unknownField = withVanillaPolicy(
            "{\"allowInVanillaRecipes\":false,\"preventRenaming\":false,"
                + "\"disableVanillaInteractions\":false,\"breaksFromCactus\":true,"
                + "\"canStripLogs\":false,\"compostable\":false,\"piglinsIgnoreWhenEquipped\":false,"
                + "\"deniedTransformations\":[],\"allowRenaming\":true}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(unknownField, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView missingField = withVanillaPolicy("{\"allowInVanillaRecipes\":true}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(missingField, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));
    }

    @Test
    void vanillaPolicyCapabilityRequiresExplicitWorldAndEquipmentDecisions() throws Exception {
        // Sprint 133's world/equipment half of the same capability: log stripping, composting and
        // piglin neutrality while equipped. Same requirement as the Sprint 132 half above — the
        // projection always emits every field, so the contract requires every field, typed.
        parse(withVanillaPolicy(policy("false", "[]", "true", "true", "true")),
            context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView missingCanStripLogs = withVanillaPolicy(
            "{\"allowInVanillaRecipes\":false,\"preventRenaming\":false,"
                + "\"disableVanillaInteractions\":false,\"breaksFromCactus\":true,"
                + "\"compostable\":false,\"piglinsIgnoreWhenEquipped\":false,\"deniedTransformations\":[]}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(missingCanStripLogs, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView untypedCompostable = withVanillaPolicy(
            "{\"allowInVanillaRecipes\":false,\"preventRenaming\":false,"
                + "\"disableVanillaInteractions\":false,\"breaksFromCactus\":true,"
                + "\"canStripLogs\":false,\"compostable\":\"yes\",\"piglinsIgnoreWhenEquipped\":false,"
                + "\"deniedTransformations\":[]}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(untypedCompostable, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView missingPiglinsIgnoreWhenEquipped = withVanillaPolicy(
            "{\"allowInVanillaRecipes\":false,\"preventRenaming\":false,"
                + "\"disableVanillaInteractions\":false,\"breaksFromCactus\":true,"
                + "\"canStripLogs\":false,\"compostable\":false,\"deniedTransformations\":[]}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(missingPiglinsIgnoreWhenEquipped, context(PRESENTATION_HASH),
                ContentItemRuntimeContractTest::resolveTag));

        RuntimeResourceView untypedPiglinsIgnoreWhenEquipped = withVanillaPolicy(
            "{\"allowInVanillaRecipes\":false,\"preventRenaming\":false,"
                + "\"disableVanillaInteractions\":false,\"breaksFromCactus\":true,"
                + "\"canStripLogs\":false,\"compostable\":false,\"piglinsIgnoreWhenEquipped\":1,"
                + "\"deniedTransformations\":[]}");
        assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(untypedPiglinsIgnoreWhenEquipped, context(PRESENTATION_HASH),
                ContentItemRuntimeContractTest::resolveTag));
    }

    private static RuntimeResourceView cooking(int experience) throws Exception {
        return mutated(body -> {
            com.google.gson.JsonArray recipes = new com.google.gson.JsonArray();
            recipes.add(JsonParser.parseString("""
                {"key":"theatron:smelt","type":"cooking","station":"furnace","resultAmount":1,
                 "ingredient":{"type":"material","material":"minecraft:stone"},
                 "experience":%d,"cookingTime":200}
                """.formatted(experience)));
            body.add("recipes", recipes);
        });
    }

    private static String policy(String substitution, String denied) {
        return policy(substitution, denied, "false", "false", "false");
    }

    private static String policy(
        String substitution, String denied, String canStripLogs, String compostable, String piglinsIgnoreWhenEquipped
    ) {
        return "{\"allowInVanillaRecipes\":" + substitution
            + ",\"preventRenaming\":false,\"disableVanillaInteractions\":false,"
            + "\"breaksFromCactus\":true,\"canStripLogs\":" + canStripLogs
            + ",\"compostable\":" + compostable
            + ",\"piglinsIgnoreWhenEquipped\":" + piglinsIgnoreWhenEquipped
            + ",\"deniedTransformations\":" + denied + "}";
    }

    private static RuntimeResourceView withVanillaPolicy(String config) throws Exception {
        return mutated(body -> {
            com.google.gson.JsonArray capabilities = new com.google.gson.JsonArray();
            capabilities.add(JsonParser.parseString("""
                {"id":"theatron:vanilla-policy","version":1,"config":%s}
                """.formatted(config)));
            body.add("capabilities", capabilities);
        });
    }

    @Test
    void backpackCapabilityRequiresPhysicalItemsToBeUnstackable() throws Exception {
        RuntimeResourceView stacked = mutated(body -> {
            body.getAsJsonObject("dataComponents").getAsJsonObject("minecraft:max_stack_size")
                .addProperty("value", 2);
            body.getAsJsonArray("capabilities").add(backpack(3));
        });

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(stacked, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        assertEquals("theatron:lightning_sword body.dataComponents.minecraft:max_stack_size: "
            + "backpack items must have a maximum stack size of 1", error.getMessage());
    }

    @Test
    void chargesCapabilityBoundsItsMaximumAndItsExhaustionPolicy() throws Exception {
        for (String config : List.of("{\"maximum\":3}", "{\"maximum\":3,\"exhaustion\":\"inert\"}",
            "{\"maximum\":1000000,\"exhaustion\":\"consume\"}")) {
            RuntimeResourceView valid = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:charges\",\"version\":1,\"config\":" + config + "}")));
            assertDoesNotThrow(() -> parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), config);
        }
        for (String[] invalid : new String[][] {
            {"{\"maximum\":0}", "config.maximum"}, {"{\"maximum\":1000001}", "config.maximum"}, {"{}", "config.maximum"},
            {"{\"maximum\":3,\"exhaustion\":\"destroy\"}", "config.exhaustion"},
            {"{\"maximum\":3,\"exhaustion\":1}", "config.exhaustion"},
            {"{\"maximum\":3,\"exhuastion\":\"consume\"}", "config.exhuastion"}}) {
            RuntimeResourceView resource = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:charges\",\"version\":1,\"config\":" + invalid[0] + "}")));
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[\\d+]\\." + java.util.regex.Pattern.quote(invalid[1]) + ":.*"), message);
        }
    }

    @Test
    void smeltingCapabilityAcceptsOnlyAnEmptyV1Config() throws Exception {
        RuntimeResourceView valid = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
            "{\"id\":\"theatron:smelting\",\"version\":1,\"config\":{}}")));
        assertDoesNotThrow(() -> parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));
        for (String[] invalid : new String[][] {
            {"{\"id\":\"theatron:smelting\",\"version\":1,\"config\":{\"playSound\":true}}", "config"},
            {"{\"id\":\"theatron:smelting\",\"version\":1,\"config\":{\"experience\":false}}", "config"},
            {"{\"id\":\"theatron:smelting\",\"version\":2,\"config\":{}}", "version"},
            {"{\"id\":\"theatron:smelting\",\"version\":1}", "config"}}) {
            RuntimeResourceView resource = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(invalid[0])));
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[\\d+]\\." + java.util.regex.Pattern.quote(invalid[1]) + ":.*"),
                invalid[0] + " -> " + message);
        }
    }

    @Test
    void equippedEffectsCapabilityValidatesEveryFieldAgainstTheExactTarget() throws Exception {
        String speed = "{\"effect\":\"minecraft:speed\",\"amplifier\":1,\"ambient\":false,\"particles\":true,\"icon\":true}";
        String armor = "\"slots\":[\"chest\",\"feet\",\"head\",\"legs\"]";
        for (String config : List.of(
            "{\"effects\":[" + speed + "]," + armor + "}",
            "{\"effects\":[" + speed + "," + speed.replace("speed", "haste") + "],"
                + "\"slots\":[\"main-hand\",\"off-hand\",\"head\",\"chest\",\"legs\",\"feet\"]}",
            "{\"effects\":[" + speed.replace("\"amplifier\":1", "\"amplifier\":255") + "]," + armor + ",\"fullSet\":\"theatron:warden\"}")) {
            RuntimeResourceView valid = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:equipped-effects\",\"version\":1,\"config\":" + config + "}")));
            assertDoesNotThrow(() -> parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), config);
        }
        String nine = String.join(",", java.util.Collections.nCopies(9, speed));
        for (String[] invalid : new String[][] {
            {"{" + armor + "}", "config.effects"},
            {"{\"effects\":[]," + armor + "}", "config.effects"},
            {"{\"effects\":[" + nine + "]," + armor + "}", "config.effects"},
            {"{\"effects\":[\"minecraft:speed\"]," + armor + "}", "config.effects[0]"},
            {"{\"effects\":[" + speed.replace("minecraft:speed", "minecraft:not_an_effect") + "]," + armor + "}", "config.effects[0].effect"},
            {"{\"effects\":[" + speed.replace("minecraft:speed", "Speed") + "]," + armor + "}", "config.effects[0].effect"},
            {"{\"effects\":[" + speed + "," + speed + "]," + armor + "}", "config.effects[1].effect"},
            {"{\"effects\":[" + speed.replace("\"amplifier\":1", "\"amplifier\":-1") + "]," + armor + "}", "config.effects[0].amplifier"},
            {"{\"effects\":[" + speed.replace("\"amplifier\":1", "\"amplifier\":256") + "]," + armor + "}", "config.effects[0].amplifier"},
            {"{\"effects\":[" + speed.replace("\"amplifier\":1", "\"amplifier\":1.5") + "]," + armor + "}", "config.effects[0].amplifier"},
            {"{\"effects\":[" + speed.replace("\"amplifier\":1,", "") + "]," + armor + "}", "config.effects[0].amplifier"},
            {"{\"effects\":[" + speed.replace("\"ambient\":false,", "") + "]," + armor + "}", "config.effects[0].ambient"},
            {"{\"effects\":[" + speed.replace("\"particles\":true", "\"particles\":\"yes\"") + "]," + armor + "}", "config.effects[0].particles"},
            {"{\"effects\":[" + speed.replace("}", ",\"duration\":20}") + "]," + armor + "}", "config.effects[0].duration"},
            {"{\"effects\":[" + speed + "]}", "config.slots"},
            {"{\"effects\":[" + speed + "],\"slots\":[]}", "config.slots"},
            {"{\"effects\":[" + speed + "],\"slots\":[\"body\"]}", "config.slots"},
            {"{\"effects\":[" + speed + "],\"slots\":[\"any\"]}", "config.slots"},
            {"{\"effects\":[" + speed + "],\"slots\":[\"mainhand\"]}", "config.slots"},
            {"{\"effects\":[" + speed + "],\"slots\":[\"head\",\"head\"]}", "config.slots"},
            {"{\"effects\":[" + speed + "]," + armor + ",\"fullSet\":\"Warden\"}", "config.fullSet"},
            {"{\"effects\":[" + speed + "],\"slots\":[\"head\",\"main-hand\"],\"fullSet\":\"theatron:warden\"}", "config.slots"},
            {"{\"effects\":[" + speed + "]," + armor + ",\"requiresFullSet\":true}", "config.requiresFullSet"}}) {
            RuntimeResourceView resource = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:equipped-effects\",\"version\":1,\"config\":" + invalid[0] + "}")));
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[\\d+]\\." + java.util.regex.Pattern.quote(invalid[1]) + ":.*"),
                invalid[0] + " -> " + message);
        }
    }

    @Test
    void bedrockBreakingCapabilityRequiresAnExplicitBoundedPolicy() throws Exception {
        String valid = "{\"materials\":[\"minecraft:bedrock\"],\"breakTicks\":40,\"worlds\":[\"world\",\"world_nether\"],"
            + "\"regions\":[],\"floorLayers\":1,\"ceilingLayers\":0,\"dropChance\":0,\"toolDamage\":25}";
        for (String config : List.of(valid,
            valid.replace("\"breakTicks\":40", "\"breakTicks\":1200").replace("\"regions\":[]", "\"regions\":[\"theatron:quarry\",\"spawn/mines\"]")
                .replace("\"floorLayers\":1", "\"floorLayers\":16").replace("\"ceilingLayers\":0", "\"ceilingLayers\":5")
                .replace("\"dropChance\":0", "\"dropChance\":0.125"),
            valid.replace("\"breakTicks\":40", "\"breakTicks\":1").replace("\"dropChance\":0", "\"dropChance\":1")
                .replace("\"toolDamage\":25", "\"toolDamage\":0"))) {
            RuntimeResourceView accepted = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:bedrock-breaking\",\"version\":1,\"config\":" + config + "}")));
            assertDoesNotThrow(() -> parse(accepted, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), config);
        }
        String seventeen = "[" + String.join(",", java.util.stream.IntStream.range(0, 17).mapToObj(index -> "\"w" + index + "\"").toList()) + "]";
        for (String[] invalid : new String[][] {
            {valid.replace("\"materials\":[\"minecraft:bedrock\"],", ""), "config.materials"},
            {valid.replace("[\"minecraft:bedrock\"]", "[]"), "config.materials"},
            {valid.replace("[\"minecraft:bedrock\"]", "[\"minecraft:barrier\"]"), "config.materials"},
            {valid.replace("[\"minecraft:bedrock\"]", "[\"minecraft:bedrock\",\"minecraft:bedrock\"]"), "config.materials"},
            {valid.replace("\"breakTicks\":40,", ""), "config.breakTicks"},
            {valid.replace("\"breakTicks\":40", "\"breakTicks\":0"), "config.breakTicks"},
            {valid.replace("\"breakTicks\":40", "\"breakTicks\":1201"), "config.breakTicks"},
            {valid.replace("\"breakTicks\":40", "\"breakTicks\":2.5"), "config.breakTicks"},
            {valid.replace("\"worlds\":[\"world\",\"world_nether\"],", ""), "config.worlds"},
            {valid.replace("[\"world\",\"world_nether\"]", "[]"), "config.worlds"},
            {valid.replace("[\"world\",\"world_nether\"]", seventeen), "config.worlds"},
            {valid.replace("[\"world\",\"world_nether\"]", "[\"world\",\"world\"]"), "config.worlds"},
            {valid.replace("[\"world\",\"world_nether\"]", "[\"bad world\"]"), "config.worlds[0]"},
            {valid.replace("\"regions\":[],", ""), "config.regions"},
            {valid.replace("\"regions\":[]", "\"regions\":" + seventeen), "config.regions"},
            {valid.replace("\"regions\":[]", "\"regions\":[\"theatron:quarry\",\"theatron:quarry\"]"), "config.regions"},
            {valid.replace("\"regions\":[]", "\"regions\":[\"no spaces\"]"), "config.regions[0]"},
            {valid.replace("\"floorLayers\":1", "\"floorLayers\":-1"), "config.floorLayers"},
            {valid.replace("\"ceilingLayers\":0", "\"ceilingLayers\":17"), "config.ceilingLayers"},
            {valid.replace("\"ceilingLayers\":0,", ""), "config.ceilingLayers"},
            {valid.replace("\"dropChance\":0", "\"dropChance\":1.5"), "config.dropChance"},
            {valid.replace("\"dropChance\":0", "\"dropChance\":\"0.5\""), "config.dropChance"},
            {valid.replace("\"toolDamage\":25", "\"toolDamage\":10001"), "config.toolDamage"},
            {valid.replace(",\"toolDamage\":25", ""), "config.toolDamage"},
            {valid.replace("}", ",\"hardness\":5}"), "config.hardness"}}) {
            RuntimeResourceView resource = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:bedrock-breaking\",\"version\":1,\"config\":" + invalid[0] + "}")));
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[\\d+]\\." + java.util.regex.Pattern.quote(invalid[1]) + ":.*"),
                invalid[0] + " -> " + message);
        }
    }

    @Test
    void toolClassCapabilityRequiresAQualifiedNonVanillaClassKey() throws Exception {
        RuntimeResourceView valid = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
            "{\"id\":\"theatron:tool-class\",\"version\":1,\"config\":{\"classKey\":\"theatron:excavator\"}}")));
        assertDoesNotThrow(() -> parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        for (String[] invalid : new String[][] {
            {"{}", "config.classKey"},
            {"{\"classKey\":7}", "config.classKey"},
            {"{\"classKey\":\"\"}", "config.classKey"},
            {"{\"classKey\":\"not namespaced\"}", "config.classKey"},
            {"{\"classKey\":\"bad key:excavator\"}", "config.classKey"},
            {"{\"classKey\":\"minecraft:excavator\"}", "config.classKey"},
            {"{\"classKey\":\"theatron:" + "a".repeat(120) + "\"}", "config.classKey"},
            {"{\"classKey\":\"theatron:excavator\",\"tier\":2}", "config.tier"}}) {
            RuntimeResourceView resource = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:tool-class\",\"version\":1,\"config\":" + invalid[0] + "}")));
            String message = assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag), invalid[0]).getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[\\d+]\\." + java.util.regex.Pattern.quote(invalid[1]) + ":.*"),
                invalid[0] + " -> " + message);
        }
    }

    @Test
    void backpackCapabilityCannotBeCombinedWithWorldPlacement() throws Exception {
        RuntimeResourceView furniture = mutated(body -> {
            JsonObject capability = new JsonObject();
            capability.addProperty("id", "theatron:furniture");
            capability.addProperty("version", 2);
            capability.add("config", com.google.gson.JsonParser.parseString(ContentFurnitureProfileContractTest.CHAIR));
            body.getAsJsonArray("capabilities").add(capability);
            body.getAsJsonArray("capabilities").add(backpack(3));
        });

        InvalidRuntimeResourceException furnitureError = assertThrows(InvalidRuntimeResourceException.class,
            () -> parse(furniture, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag));

        assertEquals("theatron:lightning_sword body.capabilities: backpack cannot be combined with furniture capabilities",
            furnitureError.getMessage());
    }

    /**
     * Sprint 134 Ticket 12: {@code theatron:placeable} is refused with its own explicit message, whatever its config (the old
     * published form included), never as merely unknown; no runtime accepts it any more.
     */
    @Test
    void theRetiredDisplayPlaceableIsRefusedWithAnExplicitCode() throws Exception {
        for (String config : List.of("{}", "{\"faces\":{\"floor\":true,\"roof\":false,\"wall\":false},\"directional\":\"none\","
            + "\"supportMode\":\"deny\",\"supportBlocks\":[\"minecraft:stone\"],\"supportTags\":[]}")) {
            RuntimeResourceView placeable = mutated(body -> body.getAsJsonArray("capabilities").add(JsonParser.parseString(
                "{\"id\":\"theatron:placeable\",\"version\":1,\"config\":" + config + "}")));
            assertEquals("theatron:lightning_sword body.capabilities[0].id: capability is retired: theatron:placeable"
                + " (display placeables are no longer published; a custom block is theatron:block)",
                assertThrows(InvalidRuntimeResourceException.class,
                    () -> parse(placeable, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage(), config);
        }
        assertTrue(ContentItemRuntimeContract.RETIRED_CAPABILITIES.containsKey("theatron:placeable"));
    }

    @Test
    void deeplyValidatesStructuredDataComponents() throws Exception {
        RuntimeResourceView food = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "object");
            JsonObject value = new JsonObject();
            value.addProperty("nutrition", 4);
            value.addProperty("saturation", 1.2);
            value.addProperty("unsafe", true);
            component.add("value", value);
            body.getAsJsonObject("dataComponents").add("minecraft:food", component);
        });

        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:food.value.unsafe: field is not supported",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(food, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        RuntimeResourceView equippable = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "object");
            JsonObject value = new JsonObject();
            value.addProperty("slot", "chest");
            value.addProperty("model", "theatron:equipment/lightning");
            component.add("value", value);
            body.getAsJsonObject("dataComponents").add("minecraft:equippable", component);
        });
        assertEquals(
            "theatron:lightning_sword: presentation key is absent from resource pack: theatron:equipment/lightning",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(equippable, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
            .getMessage());
    }

    @Test
    void rejectsNonItemMaterialsAndFloatOverflowDuringPreparation() throws Exception {
        RuntimeResourceView carrier = mutated(body -> body.getAsJsonObject("carrier")
            .addProperty("material", "minecraft:water"));
        assertEquals(
            "theatron:lightning_sword body.carrier.material: carrier material is not an item on this exact target",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(carrier, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        RuntimeResourceView ingredient = mutated(body -> body.getAsJsonArray("recipes").get(0).getAsJsonObject()
            .getAsJsonObject("ingredients").getAsJsonObject("B").addProperty("material", "minecraft:water"));
        assertEquals(
            "theatron:lightning_sword body.recipes[0].ingredients.B.material: material is not an item on this exact target",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(ingredient, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        assertEquals(
            "theatron:lightning_sword body.recipes[0].ingredients.A.tag: tag expansion contains an invalid target material",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(resource(JsonParser.parseString(fixture()).getAsJsonObject()), context(PRESENTATION_HASH),
                    tag -> List.of("minecraft:water")))
                .getMessage());

        RuntimeResourceView floatOverflow = mutated(body -> {
            JsonObject value = body.getAsJsonArray("persistentData").get(0).getAsJsonObject();
            // Use a non-reserved key: theatron:item_instance now requires type uuid regardless of
            // what this case wants to test, so reusing it here would trip that check first.
            value.addProperty("key", "theatron:overflow_probe");
            value.addProperty("type", "float");
            value.addProperty("value", 1e300);
        });
        assertEquals(
            "theatron:lightning_sword body.persistentData[0].value: persistent data value does not match type float",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(floatOverflow, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        // theatron:item_charges is plugin-managed (see PaperContentItemFactory); an author must
        // never be able to declare it directly, regardless of the declared type.
        RuntimeResourceView declaredCharges = mutated(body -> {
            var entry = new JsonObject();
            entry.addProperty("key", "theatron:item_charges");
            entry.addProperty("type", "integer");
            entry.addProperty("value", 999_999_999);
            body.getAsJsonArray("persistentData").add(entry);
        });
        assertEquals(
            "theatron:lightning_sword body.persistentData[1].key: theatron:item_charges is plugin-managed and must not be declared in persistentData; use the theatron:charges capability instead",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(declaredCharges, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());
    }

    @Test
    void rejectsDamageableAndStatefulItemsThatWouldBecomeStackable() throws Exception {
        RuntimeResourceView damageable = mutated(body -> {
            body.getAsJsonObject("dataComponents").getAsJsonObject("minecraft:max_stack_size")
                .addProperty("value", 2);
            JsonObject component = new JsonObject();
            component.addProperty("type", "integer");
            component.addProperty("value", 100);
            body.getAsJsonObject("dataComponents").add("minecraft:max_damage", component);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:max_stack_size: damageable or stateful items cannot be stackable",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(damageable, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());
    }

    @Test
    void rejectsDamageOutsideTheConfiguredMaximumBeforePaperMaterialization() throws Exception {
        RuntimeResourceView invalid = mutated(body -> {
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_sword");
            JsonObject components = body.getAsJsonObject("dataComponents");
            JsonObject maxDamage = new JsonObject();
            maxDamage.addProperty("type", "integer");
            maxDamage.addProperty("value", 10);
            components.add("minecraft:max_damage", maxDamage);
            JsonObject damage = new JsonObject();
            damage.addProperty("type", "integer");
            damage.addProperty("value", 11);
            components.add("minecraft:damage", damage);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:damage: damage cannot exceed max damage",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(invalid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());
    }

    @Test
    void validatesExactTargetAttributeAndEnchantmentRegistries() throws Exception {
        RuntimeResourceView unknownAttribute = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "list");
            component.add("value", JsonParser.parseString("[{\"key\":\"theatron:damage\",\"attribute\":\"minecraft:not_an_attribute\",\"amount\":1,\"operation\":\"add-value\",\"slot\":\"any\"}]"));
            body.getAsJsonObject("dataComponents").add("minecraft:attribute_modifiers", component);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:attribute_modifiers.value[0].attribute: attribute is not registered on exact target",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(unknownAttribute, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        RuntimeResourceView invalidEnchantment = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "object");
            component.add("value", JsonParser.parseString("{\"minecraft:sharpness\":6}"));
            body.getAsJsonObject("dataComponents").add("minecraft:enchantments", component);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:enchantments.value.minecraft:sharpness: enchantment level exceeds exact-target maximum",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(invalidEnchantment, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());

        RuntimeResourceView duplicateAttribute = mutated(body -> {
            JsonObject component = new JsonObject();
            component.addProperty("type", "list");
            component.add("value", JsonParser.parseString("[{\"key\":\"theatron:damage\",\"attribute\":\"minecraft:attack_damage\",\"amount\":1,\"operation\":\"add-value\",\"slot\":\"any\"},{\"key\":\"theatron:damage\",\"attribute\":\"minecraft:attack_speed\",\"amount\":1,\"operation\":\"add-value\",\"slot\":\"any\"}]"));
            body.getAsJsonObject("dataComponents").add("minecraft:attribute_modifiers", component);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:attribute_modifiers.value[1].key: duplicate attribute modifier key",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(duplicateAttribute, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag))
                .getMessage());
    }

    @Test
    void validatesNativeConsumptionComponentsAndRemainderClosure() throws Exception {
        RuntimeResourceView valid = mutated(body -> body.getAsJsonObject("dataComponents").add(
            "minecraft:consumable", JsonParser.parseString("""
                {"type":"object","value":{"consumeSeconds":1.6,"animation":"eat",
                "sound":"minecraft:entity.generic.eat","particles":true,"effects":[
                {"type":"apply-status-effects","probability":1,"effects":[{"effect":"minecraft:speed",
                "durationTicks":200,"amplifier":1,"ambient":false,"particles":true,"icon":true}]},
                {"type":"remove-status-effects","effects":["minecraft:poison"]},
                {"type":"clear-all-status-effects"},{"type":"teleport-randomly","diameter":16},
                {"type":"play-sound","sound":"minecraft:entity.player.burp"}]}}
                """).getAsJsonObject()));
        JsonObject body = valid.body();
        body.getAsJsonObject("dataComponents").add("minecraft:use_remainder",
            JsonParser.parseString("{\"type\":\"namespaced-key\",\"value\":\"theatron:lightning_sword\"}"));
        body.getAsJsonObject("dataComponents").add("minecraft:use_cooldown",
            JsonParser.parseString("{\"type\":\"object\",\"value\":{\"seconds\":2.5,\"group\":\"theatron:potions\"}}"));
        parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView missing = mutated(candidate -> {
            candidate.getAsJsonObject("dataComponents").add("minecraft:use_remainder",
                JsonParser.parseString("{\"type\":\"namespaced-key\",\"value\":\"theatron:missing\"}"));
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:use_remainder.value: remainder item is absent from this deployment",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(missing, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        RuntimeResourceView malformed = mutated(candidate -> {
            JsonObject consumable = JsonParser.parseString("""
                {"type":"object","value":{"consumeSeconds":1.6,"animation":"eat",
                "sound":"minecraft:entity.generic.eat","particles":true,"effects":[]}}
                """).getAsJsonObject().getAsJsonObject("value");
            consumable.remove("effects");
            JsonObject component = new JsonObject();
            component.addProperty("type", "object");
            component.add("value", consumable);
            candidate.getAsJsonObject("dataComponents").add("minecraft:consumable", component);
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:consumable.value.effects: array is required",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(malformed, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        JsonObject secondFixture = JsonParser.parseString(fixture()).getAsJsonObject();
        secondFixture.addProperty("key", "theatron:bottle");
        secondFixture.getAsJsonObject("body").getAsJsonObject("dataComponents").add("minecraft:use_remainder",
            JsonParser.parseString("{\"type\":\"namespaced-key\",\"value\":\"theatron:lightning_sword\"}"));
        RuntimeResourceView cycleStart = mutated(candidate -> candidate.getAsJsonObject("dataComponents").add(
            "minecraft:use_remainder",
            JsonParser.parseString("{\"type\":\"namespaced-key\",\"value\":\"theatron:bottle\"}")));
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:use_remainder.value: remainder dependencies contain a cycle",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> ContentItemRuntimeContract.parseAll(context(PRESENTATION_HASH),
                    List.of(cycleStart, resource(secondFixture)), ContentItemRuntimeContractTest::resolveTag)).getMessage());
    }

    @Test
    void validatesExactTargetToolRulesAndDurabilityPolicy() throws Exception {
        RuntimeResourceView valid = mutated(body -> {
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_pickaxe");
            body.getAsJsonObject("dataComponents").add("minecraft:tool", JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":8.5,"damagePerBlock":1,"rules":[
                {"blocks":["minecraft:stone","minecraft:iron_ore"],"speed":8.5,"correctForDrops":true},
                {"tags":["minecraft:mineable/pickaxe"],"speed":6.0,"correctForDrops":false}]}}
                """));
        });
        parse(valid, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView paperToolWithExplicitMaxDamage = mutated(body -> {
            body.getAsJsonObject("dataComponents").add("minecraft:max_stack_size", JsonParser.parseString(
                "{\"type\":\"integer\",\"value\":1}"));
            body.getAsJsonObject("dataComponents").add("minecraft:max_damage", JsonParser.parseString(
                "{\"type\":\"integer\",\"value\":32}"));
            body.getAsJsonObject("dataComponents").add("minecraft:tool", JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":8.5,"damagePerBlock":1,"rules":[]}}
                """));
        });
        parse(paperToolWithExplicitMaxDamage, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag);

        RuntimeResourceView invalidSpeed = mutated(body -> {
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_pickaxe");
            body.getAsJsonObject("dataComponents").add("minecraft:tool", JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":1025,"damagePerBlock":1,"rules":[]}}
                """));
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:tool.value.defaultMiningSpeed: number is outside the supported range",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(invalidSpeed, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        RuntimeResourceView invalidBlock = mutated(body -> {
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_pickaxe");
            body.getAsJsonObject("dataComponents").add("minecraft:tool", JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":8.5,"damagePerBlock":1,"rules":[
                {"blocks":["minecraft:not_a_block"]}]}}
                """));
        });
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:tool.value.rules[0].blocks[0]: block is not registered on exact target",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(invalidBlock, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());

        RuntimeResourceView invalidCarrier = mutated(body -> body.getAsJsonObject("dataComponents").add(
            "minecraft:tool", JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":8.5,"damagePerBlock":1,"rules":[]}}
                """)));
        assertEquals(
            "theatron:lightning_sword body.dataComponents.minecraft:tool: tool requires a damageable carrier material",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> parse(invalidCarrier, context(PRESENTATION_HASH), ContentItemRuntimeContractTest::resolveTag)).getMessage());
    }

    @Test
    void maximumAuthoredKeyRetainsItsEntireGeneratedPresentationPath() throws Exception {
        String key = "n".repeat(32) + ":" + "p".repeat(96);
        String presentation = "n".repeat(32) + ":item/" + "p".repeat(96);
        JsonObject fixture = JsonParser.parseString(fixture()).getAsJsonObject();
        fixture.addProperty("key", key);
        fixture.getAsJsonObject("body").add("recipes", new com.google.gson.JsonArray());
        fixture.getAsJsonObject("body").add("mechanics", new com.google.gson.JsonArray());
        fixture.getAsJsonObject("body").getAsJsonObject("presentation").addProperty("key", presentation);
        parse(resource(fixture), context(PRESENTATION_HASH, presentation), ContentItemRuntimeContractTest::resolveTag);
        fixture.getAsJsonObject("body").getAsJsonObject("presentation").addProperty("key", presentation + "x");
        assertThrows(InvalidRuntimeResourceException.class, () -> parse(resource(fixture), context(PRESENTATION_HASH, presentation), ContentItemRuntimeContractTest::resolveTag));
    }

    private static void parse(
        RuntimeResourceView resource,
        RuntimeMaterializationContext context,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        ContentItemRuntimeContract.parseAll(context, List.of(resource), tagResolver);
    }

    private static RuntimeResourceView mutated(java.util.function.Consumer<JsonObject> mutation) throws Exception {
        JsonObject fixture = JsonParser.parseString(fixture()).getAsJsonObject();
        mutation.accept(fixture.getAsJsonObject("body"));
        return resource(fixture);
    }

    private static RuntimeResourceView resource(JsonObject fixture) {
        return new RuntimeResourceView(
            fixture.get("key").getAsString(),
            fixture.get("kind").getAsString(),
            fixture.get("schemaVersion").getAsInt(),
            fixture.getAsJsonObject("body"),
            List.of("content"),
            List.of("b".repeat(64)));
    }

    private static RuntimeMaterializationContext context(String presentationHash) { return context(presentationHash, "theatron:item/lightning_sword"); }

    private static RuntimeMaterializationContext context(String presentationHash, String presentationKey) {
        RuntimeResourcePackManifest pack = new RuntimeResourcePackManifest(
            UUID.fromString("123e4567-e89b-12d3-a456-426614174001"),
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip"),
            "e".repeat(40),
            "d".repeat(64),
            4096,
            true,
            "Theatron story assets",
            46,
            new TreeSet<>(List.of(presentationKey)),
            Optional.empty());
        return RuntimeMaterializationContext.verified(
            "acq_R7m2kP9", "f".repeat(64), "paper-1.21.4", presentationHash, pack);
    }

    private static List<String> resolveTag(String tag) {
        return "minecraft:logs".equals(tag) ? List.of("minecraft:oak_log", "minecraft:birch_log") : List.of();
    }

    private static JsonObject backpack(int rows) {
        JsonObject backpack = new JsonObject();
        backpack.addProperty("id", "theatron:backpack");
        backpack.addProperty("version", 1);
        JsonObject config = new JsonObject();
        config.addProperty("rows", rows);
        backpack.add("config", config);
        return backpack;
    }

    private static String fixture() throws Exception {
        try (var input = ContentItemRuntimeContractTest.class.getResourceAsStream("/v1/content-item.valid.json")) {
            return new String(java.util.Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8).stripTrailing();
        }
    }
}
