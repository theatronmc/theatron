package com.apeyron.theatron.module.content;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ContentMechanicRegistryTest {
    @Test
    void focusedHandlersApplyAndCloseInDeterministicReverseOrder() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentPlan plan = planWithEveryHandler();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        ContentMechanicRegistry.PreparedContentMechanics prepared = registry.prepare(plan);

        prepared.apply();
        prepared.close();
        prepared.close();

        // theatron:recipes is synthetic: required by the plan carrying items, not by a capability.
        assertEquals(List.of(
            "apply:theatron:backpack",
            "apply:theatron:recipes",
            "apply:theatron:smelting",
            "apply:theatron:stations",
            "close:theatron:stations",
            "close:theatron:smelting",
            "close:theatron:recipes",
            "close:theatron:backpack"), calls);
    }

    /** The retired display placeable and the retired version 1 display furniture have no deployment handler; the runtime
     * contract refuses both first. */
    @Test
    void theRetiredDisplayFormsHaveNoStandardHandler() {
        var ids = ContentMechanicRegistry.standardHandlers(platform(new ArrayList<>(), null, null)).stream()
            .map(ContentMechanicRegistry.ContentMechanicHandler::id).toList();
        assertFalse(ids.contains("theatron:placeable"), ids.toString());
        assertFalse(ids.contains(ContentMechanicRegistry.FURNITURE), ids.toString());
        assertFalse(ContentMechanicRegistry.MODULE_OWNED.contains("theatron:placeable"));
    }

    /** Furniture is only a profile now, read by the module-scoped furniture runtime, never by a deployment handler. */
    @Test
    void furnitureIsModuleOwnedAndActivatesThroughTheStandardHandlers() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentPlan profiled = ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(
            ContentFurnitureProfileContractTest.CHAIR));
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        ContentMechanicRegistry.PreparedContentMechanics prepared = registry.prepare(profiled);
        prepared.apply();
        prepared.close();

        assertEquals(List.of("apply:theatron:recipes", "close:theatron:recipes"), calls);
        assertTrue(ContentMechanicRegistry.MODULE_OWNED.contains(ContentMechanicRegistry.FURNITURE));
    }

    @Test
    void aPlanWithItemsButNoRecipesStillInstallsTheMatcher() throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        ContentPlan.ItemDefinition sword = source.items().get("theatron:lightning_sword");
        ContentPlan.ItemDefinition bare = new ContentPlan.ItemDefinition(sword.key(), sword.carrierMaterial(),
            sword.presentation(), sword.components(), List.of(), sword.persistentData(), sword.interactionBindings());
        ContentPlan itemsOnly = new ContentPlan(source.presentationInputHash(), Map.of(bare.key(), bare), Map.of());
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));

        registry.prepare(itemsOnly).apply();
        registry.prepare(ContentPlan.empty(source.presentationInputHash())).apply();

        // Every item refuses vanilla substitution by default; that needs the matcher even with no
        // recipes of its own. A plan with no items at all has nothing to protect.
        assertEquals(List.of("apply:theatron:recipes"), calls);
    }

    @Test
    void equippedEffectsAreModuleOwnedSoNoDeploymentHandlerPreparesThem() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        var equipped = new ContentPlan.EquippedEffectsCapability(ContentMechanicRegistry.EQUIPPED_EFFECTS,
            List.of(new ContentPlan.EquippedEffect("minecraft:speed", 0, false, true, true)),
            java.util.Set.of(ContentPlan.EquipmentSlot.HEAD), java.util.Optional.empty());

        registry.prepare(StatefulContentFixture.plan(equipped)).apply();

        // Its grants outlive generations inside the module runtime; a handler would end them per deployment.
        assertEquals(List.of("apply:theatron:recipes"), calls);
    }

    @Test
    void smeltingActivatesThroughItsOwnStandardHandler() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        var prepared = registry.prepare(StatefulContentFixture.plan(
            new ContentPlan.SmeltingCapability(ContentMechanicRegistry.SMELTING)));

        prepared.apply();
        prepared.close();

        // Deployment-owned, like soulbound: its listener reads this plan's recipes and ends with the generation.
        assertFalse(ContentMechanicRegistry.MODULE_OWNED.contains(ContentMechanicRegistry.SMELTING));
        assertEquals(List.of("apply:theatron:recipes", "apply:theatron:smelting",
            "close:theatron:smelting", "close:theatron:recipes"), calls);
    }

    @Test
    void bedrockBreakingIsModuleOwnedAndActivatesThroughTheStandardHandlers() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        var bedrock = new ContentPlan.BedrockBreakingCapability(ContentMechanicRegistry.BEDROCK_BREAKING,
            java.util.Set.of("minecraft:bedrock"), 40, java.util.Set.of("world"), java.util.Set.of(), 1, 0, 0, 25);

        registry.prepare(StatefulContentFixture.plan(bedrock)).apply();

        // The Item runtime's dig listener reads it from the active plan; no deployment handler exists for it.
        assertEquals(List.of("apply:theatron:recipes"), calls);
    }

    @Test
    void toolClassIsModuleOwnedAndActivatesThroughTheStandardHandlers() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        var toolClass = new ToolClassCapability(ContentMechanicRegistry.TOOL_CLASS, "theatron:excavator");

        registry.prepare(StatefulContentFixture.plan(toolClass)).apply();

        // Read on demand by the tool identity resolver; nothing needs to run while it is idle.
        assertEquals(List.of("apply:theatron:recipes"), calls);
    }

    @Test
    void blockProfilesAreModuleOwnedAndActivateThroughTheStandardHandlers() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
        var block = new ContentBlockProfile(ContentMechanicRegistry.BLOCK, ContentBlockProfile.Shape.FULL,
            ContentBlockProfile.Orientation.FIXED, "minecraft:stone",
            Map.of(), java.util.Set.of(ContentBlockProfile.Face.FLOOR), List.of(), ContentBlockProfile.Breaking.NONE, "c".repeat(64));

        registry.prepare(StatefulContentFixture.plan(block)).apply();

        // Content's module-scoped block runtime reads it from the active plan; its instances outlive every generation.
        assertTrue(ContentMechanicRegistry.MODULE_OWNED.contains(ContentMechanicRegistry.BLOCK));
        assertEquals(List.of("apply:theatron:recipes"), calls);
    }

    @Test
    void chargesRepairAndVanillaPolicyActivateThroughTheStandardHandlers() throws Exception {
        // Every capability id used to require a handler of its own, so a plan carrying any of these
        // was refused at activation with "missing content mechanic handler". None has one: charges and
        // repair are applied by interaction admission, and the vanilla policy by the synthetic handlers.
        var cases = new java.util.LinkedHashMap<ContentPlan.CapabilityDefinition, List<String>>();
        cases.put(new ContentPlan.ChargeCapability(ContentMechanicRegistry.CHARGES, 3),
            List.of("apply:theatron:recipes"));
        cases.put(new ContentPlan.RepairActionCapability(ContentMechanicRegistry.REPAIR_ACTION, "use", "minecraft:iron_ingot", 10),
            List.of("apply:theatron:recipes"));
        cases.put(new ContentPlan.VanillaPolicyCapability(ContentMechanicRegistry.VANILLA_POLICY,
                true, false, false, true, false, false, false, java.util.Set.of()),
            List.of("apply:theatron:recipes", "apply:theatron:stations"));
        for (var entry : cases.entrySet()) {
            List<String> calls = new ArrayList<>();
            ContentMechanicRegistry registry = new ContentMechanicRegistry(
                ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));
            registry.prepare(StatefulContentFixture.plan(entry.getKey())).apply();
            assertEquals(entry.getValue(), calls, entry.getKey().id());
        }
    }

    @Test
    void missingHandlerFailsPreparationBeforeMutation() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(List.of());

        IllegalArgumentException error = assertThrows(
            IllegalArgumentException.class, () -> registry.prepare(planWithEveryHandler()));

        assertEquals("missing content mechanic handler: theatron:backpack", error.getMessage());
        assertEquals(List.of(), calls);
    }

    @Test
    void partiallyFailingHandlerAndEarlierHandlersAreClosedInReverseOrder() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentMechanicRegistry registry = new ContentMechanicRegistry(ContentMechanicRegistry.standardHandlers(
            platform(calls, "theatron:smelting", "theatron:recipes")));
        ContentMechanicRegistry.PreparedContentMechanics prepared = registry.prepare(planWithEveryHandler());

        Exception error = assertThrows(Exception.class, prepared::apply);

        assertEquals("partial mechanic apply", error.getMessage());
        assertEquals(1, error.getSuppressed().length);
        assertEquals(List.of(
            "apply:theatron:backpack",
            "apply:theatron:recipes",
            "apply:theatron:smelting",
            "close:theatron:smelting",
            "close:theatron:recipes",
            "close:theatron:backpack"), calls);
    }

    @Test
    void failedHandlerCleanupRemainsEligibleForRetry() throws Exception {
        List<String> calls = new ArrayList<>();
        AtomicBoolean firstFailure = new AtomicBoolean(true);
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers((id, plan) -> new ContentMechanicRegistry.PreparedMechanicHandler() {
                @Override public void apply() {}

                @Override
                public void close() {
                    calls.add("close:" + id);
                    if (id.equals("theatron:smelting") && firstFailure.getAndSet(false)) {
                        throw new IllegalStateException("temporary cleanup failure");
                    }
                }
            }));
        ContentMechanicRegistry.PreparedContentMechanics prepared = registry.prepare(planWithEveryHandler());
        prepared.apply();

        assertThrows(Exception.class, prepared::close);
        prepared.close();
        prepared.close();

        assertEquals(2, calls.stream().filter("close:theatron:smelting"::equals).count());
        assertEquals(1, calls.stream().filter("close:theatron:recipes"::equals).count());
    }

    @Test
    void plainCustomItemPreparesRecipesWithoutTheRetiredGenericHandler() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentPlan plan = ContentRuntimeFixture.parse(List.of(ContentRuntimeFixture.resource(
            isolatedItem(ContentRuntimeFixture.json(), "theatron:plain_fixture"))));
        ContentMechanicRegistry registry = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(platform(calls, null, null)));

        ContentMechanicRegistry.PreparedContentMechanics prepared = registry.prepare(plan);
        prepared.apply();
        prepared.close();

        assertEquals(List.of("apply:theatron:recipes", "close:theatron:recipes"), calls);
    }

    private static ContentMechanicRegistry.MechanicPlatform platform(
        List<String> calls,
        String failingApply,
        String failingClose
    ) {
        return (id, plan) -> new ContentMechanicRegistry.PreparedMechanicHandler() {
            @Override
            public void apply() {
                calls.add("apply:" + id);
                if (id.equals(failingApply)) throw new IllegalStateException("partial mechanic apply");
            }

            @Override
            public void close() {
                calls.add("close:" + id);
                if (id.equals(failingClose)) throw new IllegalStateException("mechanic cleanup failed");
            }
        };
    }

    private static ContentPlan planWithEveryHandler() throws Exception {
        JsonObject base = ContentRuntimeFixture.json();
        JsonObject smeltingItem = isolatedItem(base, "theatron:smelting_fixture");
        var smeltingCapabilities = smeltingItem.getAsJsonObject("body").getAsJsonArray("capabilities");
        JsonObject smelting = new JsonObject();
        smelting.addProperty("id", "theatron:smelting");
        smelting.addProperty("version", 1);
        smelting.add("config", new JsonObject());
        smeltingCapabilities.add(smelting);
        JsonObject backpackItem = isolatedItem(base, "theatron:backpack_fixture");
        var backpackCapabilities = backpackItem.getAsJsonObject("body").getAsJsonArray("capabilities");
        JsonObject backpack = new JsonObject();
        backpack.addProperty("id", "theatron:backpack");
        backpack.addProperty("version", 1);
        JsonObject backpackConfig = new JsonObject();
        backpackConfig.addProperty("rows", 3);
        backpack.add("config", backpackConfig);
        backpackCapabilities.add(backpack);
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(base),
            ContentRuntimeFixture.resource(smeltingItem),
            ContentRuntimeFixture.resource(backpackItem)));
    }

    private static JsonObject isolatedItem(JsonObject source, String key) {
        JsonObject item = source.deepCopy();
        item.addProperty("key", key);
        JsonObject body = item.getAsJsonObject("body");
        body.add("capabilities", new JsonArray());
        body.add("recipes", new JsonArray());
        body.add("mechanics", new JsonArray());
        return item;
    }
}
