package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ContentPlanParserTest {
    @Test void rejectsMalformedInteractionPoliciesBeforeMaterialization() throws Exception {
        for (String value : List.of("null", "{}",
            "[{\"id\":\"use\",\"cooldownTicks\":0.5,\"consumeOne\":false}]",
            "[{\"id\":\"use\",\"cooldownTicks\":72001,\"consumeOne\":false}]",
            "[{\"id\":\"use\",\"cooldownTicks\":0,\"consumeOne\":\"true\"}]",
            "[{\"id\":\"use\",\"permission\":\"bad permission\",\"cooldownTicks\":0,\"consumeOne\":false}]",
            "[{\"id\":\"use\",\"cooldownTicks\":0,\"consumeOne\":false,\"program\":{}}]",
            "[{\"id\":\"use\",\"cooldownTicks\":0,\"consumeOne\":false},{\"id\":\"use\",\"cooldownTicks\":0,\"consumeOne\":false}]")) {
            var fixture = ContentRuntimeFixture.json();
            fixture.getAsJsonObject("body").add("interactions", com.google.gson.JsonParser.parseString(value));
            assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture), value);
        }
    }

    @Test void refusesMoreThan128BindingsAcrossTheActivePlan() throws Exception {
        var resources = new java.util.ArrayList<com.apeyron.theatron.api.runtime.RuntimeResourceView>();
        for (int item = 0; item < 5; item++) {
            var fixture = ContentRuntimeFixture.json();
            fixture.addProperty("key", "theatron:item_" + item);
            fixture.getAsJsonObject("body").add("recipes", new com.google.gson.JsonArray());
            fixture.getAsJsonObject("body").add("mechanics", new com.google.gson.JsonArray());
            var bindings = new com.google.gson.JsonArray();
            for (int index = 0; index < 32; index++) {
                var binding = new JsonObject();
                binding.addProperty("id", "use_" + index);
                binding.addProperty("cooldownTicks", 0);
                binding.addProperty("consumeOne", false);
                bindings.add(binding);
            }
            fixture.getAsJsonObject("body").add("interactions", bindings);
            resources.add(ContentRuntimeFixture.resource(fixture));
        }
        var context = ContentRuntimeFixture.context().withResources((kind, key) -> {
            String item = key.substring("item:interaction/".length(), key.lastIndexOf('/'));
            String binding = key.substring(key.lastIndexOf('/') + 1);
            var graph = ItemInteractionProgramPlanTest.program();
            for (var raw : graph.getAsJsonObject("compiled").getAsJsonArray("nodes")) {
                var config = raw.getAsJsonObject().getAsJsonObject("configuration");
                config.getAsJsonObject("item").addProperty("key", item);
                if (config.has("bindingId")) config.addProperty("bindingId", binding);
            }
            return java.util.Optional.of(new com.apeyron.theatron.api.runtime.RuntimeResourceView(key, kind, 1, graph, List.of(), List.of()));
        });
        assertEquals(128, ContentRuntimeFixture.parse(context, resources.subList(0, 4)).interactionPrograms().size());
        var error = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(context, resources));
        assertEquals("active item interaction limit exceeded", error.getMessage());
    }

    @Test void refusesMoreThan128RecipesAcrossTheActivePlan() throws Exception {
        var resources = new java.util.ArrayList<com.apeyron.theatron.api.runtime.RuntimeResourceView>();
        for (int item = 0; item < 5; item++) {
            var fixture = ContentRuntimeFixture.json();
            fixture.addProperty("key", "theatron:item_" + item);
            fixture.getAsJsonObject("body").add("mechanics", new com.google.gson.JsonArray());
            fixture.getAsJsonObject("body").add("interactions", new com.google.gson.JsonArray());
            var recipes = new com.google.gson.JsonArray();
            for (int index = 0; index < 32; index++) {
                recipes.add(com.google.gson.JsonParser.parseString("""
                    {"key":"theatron:cut_%d_%d","type":"stonecutting","resultAmount":1,
                     "ingredient":{"type":"material","material":"minecraft:stone"}}
                    """.formatted(item, index)));
            }
            fixture.getAsJsonObject("body").add("recipes", recipes);
            resources.add(ContentRuntimeFixture.resource(fixture));
        }
        var context = ContentRuntimeFixture.context();
        assertEquals(128, ContentRuntimeFixture.parse(context, resources.subList(0, 4)).recipes().size());
        var error = assertThrows(InvalidRuntimeResourceException.class,
            () -> ContentRuntimeFixture.parse(context, resources));
        assertEquals("active recipe limit exceeded: 160 > 128", error.getMessage());
    }

    @Test void readsFrozenInteractionPolicyWithoutEmbeddingAnotherGraphInterpreter() throws Exception {
        var fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("interactions", com.google.gson.JsonParser.parseString("""
            [{"id":"use","permission":"items.use","cooldownTicks":20,"consumeOne":true}]
            """));
        var context = ContentRuntimeFixture.context().withResources((kind, key) -> java.util.Optional.of(
            new com.apeyron.theatron.api.runtime.RuntimeResourceView(key, kind, 1, ItemInteractionProgramPlanTest.program(), List.of(), List.of())));
        var item = ContentRuntimeFixture.parse(context, List.of(ContentRuntimeFixture.resource(fixture))).items().get("theatron:lightning_sword");
        assertEquals(List.of(new ContentPlan.InteractionBinding("use", java.util.Optional.of("items.use"), 20, true)),
            item.interactionBindings());
        assertThrows(UnsupportedOperationException.class, () -> item.interactionBindings().clear());
    }

    @Test
    void producesAnImmutableTypedPlanForRecipesAndSpecializedCapabilities() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();

        assertEquals(ContentRuntimeFixture.PRESENTATION_HASH, plan.presentationInputHash());
        assertEquals(List.of("theatron:lightning_sword"), plan.items().keySet().stream().toList());
        ContentPlan.ItemDefinition item = plan.items().get("theatron:lightning_sword");
        assertEquals("minecraft:paper", item.carrierMaterial());
        assertEquals("theatron:item/lightning_sword", item.presentation().key());
        assertInstanceOf(ContentPlan.IntegerComponent.class, item.components().getFirst());
        // Sprint 134 Ticket 12 retired the frozen fixture's display placeable: the Item carries no capability any more.
        assertEquals(List.of(), item.capabilities());
        assertEquals(ContentPlan.PersistentType.UUID, item.persistentData().getFirst().type());

        assertInstanceOf(ContentPlan.ShapedRecipeDefinition.class,
            plan.recipes().get("theatron:lightning_sword_shaped"));
        assertInstanceOf(ContentPlan.ShapelessRecipeDefinition.class,
            plan.recipes().get("theatron:lightning_sword_shapeless"));
        assertInstanceOf(ContentPlan.CookingRecipeDefinition.class,
            plan.recipes().get("theatron:lightning_sword_cooking"));
        assertInstanceOf(ContentPlan.StonecuttingRecipeDefinition.class,
            plan.recipes().get("theatron:lightning_sword_stonecutting"));
        ContentPlan.ShapedRecipeDefinition shaped = (ContentPlan.ShapedRecipeDefinition)
            plan.recipes().get("theatron:lightning_sword_shaped");
        ContentPlan.TagIngredient tag = (ContentPlan.TagIngredient) shaped.ingredients().get('A');
        assertEquals(List.of("minecraft:birch_log", "minecraft:oak_log", "minecraft:spruce_log"),
            tag.resolvedMaterials());
        ContentPlan.ShapelessRecipeDefinition shapeless = (ContentPlan.ShapelessRecipeDefinition)
            plan.recipes().get("theatron:lightning_sword_shapeless");
        assertInstanceOf(ContentPlan.MaterialIngredient.class, shapeless.ingredients().getFirst());
        assertInstanceOf(ContentPlan.ContentIngredient.class, shapeless.ingredients().get(1));

        assertThrows(UnsupportedOperationException.class, () -> plan.items().clear());
        assertThrows(UnsupportedOperationException.class, () -> item.capabilities().clear());
        assertThrows(UnsupportedOperationException.class, () -> tag.resolvedMaterials().clear());
    }

    @Test
    void rejectsDuplicateRecipeKeysAcrossItems() throws Exception {
        JsonObject first = ContentRuntimeFixture.json();
        JsonObject second = first.deepCopy();
        second.addProperty("key", "theatron:second_item");
        second.getAsJsonObject("body").getAsJsonObject("presentation")
            .addProperty("key", "theatron:item/lightning_sword");

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> ContentRuntimeFixture.parse(List.of(
                ContentRuntimeFixture.resource(first), ContentRuntimeFixture.resource(second))));

        assertEquals("duplicate recipe key: theatron:lightning_sword_shaped", error.getMessage());
    }

    /** Sprint 134 Ticket 12: the parser never makes a plan of the retired display placeable; its contract refuses it first. */
    @Test
    void refusesTheRetiredDisplayPlaceableBeforeAnythingIsParsed() throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"theatron:placeable\",\"version\":1,\"config\":{\"faces\":{\"floor\":true,\"roof\":false,\"wall\":false},"
                + "\"directional\":\"none\",\"supportMode\":\"deny\",\"supportBlocks\":[],\"supportTags\":[]}}]"));

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> ContentRuntimeFixture.parse(fixture));

        assertEquals("theatron:lightning_sword body.capabilities[0].id: capability is retired: theatron:placeable"
            + " (display placeables are no longer published; a custom block is theatron:block)", error.getMessage());
    }

    @Test void parsesEquippedEffectsIntoAnImmutableGrant() throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString("""
            [{"id":"theatron:equipped-effects","version":1,"config":{"effects":[
              {"effect":"minecraft:speed","amplifier":1,"ambient":false,"particles":true,"icon":false}],
              "slots":["chest","feet","head","legs"],"fullSet":"theatron:warden"}}]"""));

        var capability = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword")
            .capability(ContentPlan.EquippedEffectsCapability.class).orElseThrow();

        assertEquals(List.of(new ContentPlan.EquippedEffect("minecraft:speed", 1, false, true, false)), capability.effects());
        assertEquals(ContentPlan.EquippedEffectsCapability.ARMOR, capability.slots());
        assertEquals(java.util.Optional.of("theatron:warden"), capability.fullSet());
        assertThrows(UnsupportedOperationException.class, () -> capability.slots().clear());
        assertThrows(UnsupportedOperationException.class, () -> capability.effects().clear());
    }

    @Test void parsesSmeltingIntoAConfigFreeCapability() throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"theatron:smelting\",\"version\":1,\"config\":{}}]"));

        assertEquals(java.util.Optional.of(new ContentPlan.SmeltingCapability("theatron:smelting")),
            ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword")
                .capability(ContentPlan.SmeltingCapability.class));
    }

    @Test void anEquippedEffectsRecordRefusesWhatTheContractRefuses() {
        var speed = new ContentPlan.EquippedEffect("minecraft:speed", 0, false, true, true);
        var head = java.util.Set.of(ContentPlan.EquipmentSlot.HEAD);
        java.util.Optional<String> none = java.util.Optional.empty();
        assertThrows(IllegalArgumentException.class, () -> new ContentPlan.EquippedEffect("minecraft:speed", 256, false, true, true));
        assertThrows(IllegalArgumentException.class, () -> new ContentPlan.EquippedEffect("minecraft:speed", -1, false, true, true));
        assertThrows(IllegalArgumentException.class, () -> new ContentPlan.EquippedEffect(" ", 0, false, true, true));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(), head, none));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(speed, speed), head, none));
        List<ContentPlan.EquippedEffect> nine = java.util.stream.IntStream.range(0, 9)
            .mapToObj(index -> new ContentPlan.EquippedEffect("minecraft:effect_" + index, 0, false, true, true)).toList();
        assertThrows(IllegalArgumentException.class, () -> equipped(nine, head, none));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(speed), java.util.Set.of(), none));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(speed), java.util.Set.of(ContentPlan.EquipmentSlot.ANY), none));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(speed), java.util.Set.of(ContentPlan.EquipmentSlot.BODY), none));
        assertThrows(IllegalArgumentException.class, () -> equipped(List.of(speed),
            java.util.Set.of(ContentPlan.EquipmentSlot.HEAD, ContentPlan.EquipmentSlot.MAIN_HAND), java.util.Optional.of("theatron:warden")));
    }

    @Test void parsesBedrockBreakingIntoAnImmutablePolicy() throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString("""
            [{"id":"theatron:bedrock-breaking","version":1,"config":{"materials":["minecraft:bedrock"],"breakTicks":200,
              "worlds":["world","world_nether"],"regions":["theatron:quarry"],"floorLayers":1,"ceilingLayers":5,
              "dropChance":0.25,"toolDamage":50}}]"""));

        var capability = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword")
            .capability(ContentPlan.BedrockBreakingCapability.class).orElseThrow();

        assertEquals(new ContentPlan.BedrockBreakingCapability("theatron:bedrock-breaking", java.util.Set.of("minecraft:bedrock"), 200,
            java.util.Set.of("world", "world_nether"), java.util.Set.of("theatron:quarry"), 1, 5, 0.25, 50), capability);
        assertThrows(UnsupportedOperationException.class, () -> capability.worlds().clear());
        assertThrows(UnsupportedOperationException.class, () -> capability.regions().clear());
    }

    @Test void parsesToolClassIntoAnImmutableClassification() throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"theatron:tool-class\",\"version\":1,\"config\":{\"classKey\":\"theatron:excavator\"}}]"));

        var capability = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword")
            .capability(ToolClassCapability.class).orElseThrow();

        assertEquals(new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator"), capability);
    }

    @Test void aToolClassRecordRefusesWhatTheContractRefuses() {
        new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator");
        assertThrows(IllegalArgumentException.class, () -> new ToolClassCapability(ToolClassCapability.ID, null));
        assertThrows(IllegalArgumentException.class, () -> new ToolClassCapability(ToolClassCapability.ID, ""));
        assertThrows(IllegalArgumentException.class, () -> new ToolClassCapability(ToolClassCapability.ID, "not namespaced"));
        assertThrows(IllegalArgumentException.class, () -> new ToolClassCapability(ToolClassCapability.ID, "minecraft:excavator"));
        assertThrows(IllegalArgumentException.class,
            () -> new ToolClassCapability(ToolClassCapability.ID, "theatron:" + "a".repeat(120)));
    }

    @Test void parsesEachVanillaPolicyFlagIntoItsOwnFieldAndRefusesAnUntypedOrMissingOne() throws Exception {
        // Seven booleans in a row: a transposed argument compiles and passes any all-false or all-true case,
        // so each Sprint 133 flag is enabled alone and must surface alone.
        for (String flag : List.of("canStripLogs", "compostable", "piglinsIgnoreWhenEquipped")) {
            var policy = ContentRuntimeFixture.parse(withVanillaPolicy(vanillaPolicy(flag, "true")))
                .items().get("theatron:lightning_sword").capability(ContentPlan.VanillaPolicyCapability.class).orElseThrow();
            assertEquals(List.of(flag), enabledFlags(policy), flag);
            assertEquals(java.util.Set.of(ContentPlan.VanillaTransformation.ANVIL), policy.deniedTransformations());
        }
        // Gson reads "yes" as false: the parser path must refuse it, not quietly leave the flag off.
        for (String flag : List.of("canStripLogs", "compostable", "piglinsIgnoreWhenEquipped")) {
            for (String value : List.of("\"yes\"", "1", "null")) {
                JsonObject untyped = withVanillaPolicy(vanillaPolicy(flag, value));
                assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(untyped), flag + "=" + value);
            }
            JsonObject missing = withVanillaPolicy(vanillaPolicy(flag, "true"));
            missing.getAsJsonObject("body").getAsJsonArray("capabilities").get(0).getAsJsonObject()
                .getAsJsonObject("config").remove(flag);
            assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(missing), flag + " missing");
        }
        JsonObject unknown = withVanillaPolicy(vanillaPolicy("canStripLogs", "true").replace("{", "{\"canStripLog\":true,"));
        assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(unknown), "a misspelt flag");
    }

    private static JsonObject withVanillaPolicy(String config) throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").add("capabilities", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"theatron:vanilla-policy\",\"version\":1,\"config\":" + config + "}]"));
        return fixture;
    }

    /** Every flag false except {@code flag}, written verbatim as {@code value}; anvil is denied. */
    private static String vanillaPolicy(String flag, String value) {
        StringBuilder json = new StringBuilder("{");
        for (String name : List.of("allowInVanillaRecipes", "preventRenaming", "disableVanillaInteractions", "breaksFromCactus",
                "canStripLogs", "compostable", "piglinsIgnoreWhenEquipped"))
            json.append('"').append(name).append("\":").append(name.equals(flag) ? value : "false").append(',');
        return json.append("\"deniedTransformations\":[\"anvil\"]}").toString();
    }

    private static List<String> enabledFlags(ContentPlan.VanillaPolicyCapability policy) {
        var flags = new java.util.LinkedHashMap<String, Boolean>();
        flags.put("allowInVanillaRecipes", policy.allowInVanillaRecipes());
        flags.put("preventRenaming", policy.preventRenaming());
        flags.put("disableVanillaInteractions", policy.disableVanillaInteractions());
        flags.put("breaksFromCactus", policy.breaksFromCactus());
        flags.put("canStripLogs", policy.canStripLogs());
        flags.put("compostable", policy.compostable());
        flags.put("piglinsIgnoreWhenEquipped", policy.piglinsIgnoreWhenEquipped());
        return flags.entrySet().stream().filter(java.util.Map.Entry::getValue).map(java.util.Map.Entry::getKey).toList();
    }

    @Test void aBedrockBreakingRecordRefusesWhatTheContractRefuses() {
        var bedrock = java.util.Set.of("minecraft:bedrock");
        var world = java.util.Set.of("world");
        java.util.Set<String> none = java.util.Set.of();
        var seventeen = java.util.stream.IntStream.range(0, 17).mapToObj(index -> "w" + index).collect(java.util.stream.Collectors.toSet());
        bedrockBreaking(bedrock, 1_200, world, java.util.Set.of("theatron:quarry"), 16, 16, 1, 10_000);
        bedrockBreaking(bedrock, 1, world, none, 0, 0, 0, 0);
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(none, 40, world, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(java.util.Set.of("minecraft:barrier"), 40, world, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 0, world, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 1_201, world, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, none, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, java.util.Set.of(" "), none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, seventeen, none, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, seventeen, 1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, none, -1, 0, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, none, 1, 17, 0, 0));
        for (double chance : new double[] {-0.1, 1.0001, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, none, 1, 0, chance, 0));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, none, 1, 0, 0, -1));
        assertThrows(IllegalArgumentException.class, () -> bedrockBreaking(bedrock, 40, world, none, 1, 0, 0, 10_001));
    }

    private static ContentPlan.BedrockBreakingCapability bedrockBreaking(
        java.util.Set<String> materials, int breakTicks, java.util.Set<String> worlds, java.util.Set<String> regions,
        int floorLayers, int ceilingLayers, double dropChance, int toolDamage
    ) {
        return new ContentPlan.BedrockBreakingCapability("theatron:bedrock-breaking", materials, breakTicks, worlds, regions,
            floorLayers, ceilingLayers, dropChance, toolDamage);
    }

    private static ContentPlan.EquippedEffectsCapability equipped(
        List<ContentPlan.EquippedEffect> effects, java.util.Set<ContentPlan.EquipmentSlot> slots, java.util.Optional<String> set
    ) {
        return new ContentPlan.EquippedEffectsCapability("theatron:equipped-effects", effects, slots, set);
    }
}
