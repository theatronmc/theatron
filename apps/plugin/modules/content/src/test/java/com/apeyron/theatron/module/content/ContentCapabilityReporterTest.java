package com.apeyron.theatron.module.content;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.papermc.paper.datacomponent.DataComponentTypes;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.bukkit.Bukkit;
import org.bukkit.Keyed;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.mockbukkit.mockbukkit.MockBukkit;

import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ContentCapabilityReporterTest {
    /** Retired capabilities: the runtime contract's own list, and the legacy mechanics the Item field no longer carries. */
    private static final Set<String> RETIRED = Stream.concat(
        ContentItemRuntimeContract.RETIRED_CAPABILITIES.keySet().stream(), Stream.of("theatron:mechanics"))
        .collect(Collectors.toUnmodifiableSet());

    @Test
    void packagedDescriptorAdvertisesTheItemMaterializerRequirement() throws Exception {
        Set<String> provided = packagedProvides();
        assertTrue(provided.contains("content"));
        assertTrue(ContentCapabilityReporter.catalogCapabilityIds(provided, false).contains("theatron:content"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void reportsEveryItemCapabilityTheContractAcceptsFromTheMechanicRegistry() throws Exception {
        var field = ContentItemRuntimeContract.class.getDeclaredField("CAPABILITIES");
        field.setAccessible(true);
        Set<String> accepted = (Set<String>) field.get(null);

        // The registry-derived list is exactly what a plan may carry: no handler without the contract, no capability without one.
        assertEquals(accepted, ContentCapabilityReporter.ITEM_CAPABILITIES);
        assertTrue(ContentCapabilityReporter.ITEM_CAPABILITIES.containsAll(Set.of("theatron:block", "theatron:tool-class")));
        assertFalse(ContentCapabilityReporter.ITEM_CAPABILITIES.contains(ContentMechanicRegistry.RECIPES));
        assertFalse(ContentCapabilityReporter.ITEM_CAPABILITIES.contains(ContentMechanicRegistry.STATIONS));
    }

    @Test
    void thePackagedCatalogCarriesBlockAndToolClassAndNoRetiredCapability() throws Exception {
        Set<String> ids = ContentCapabilityReporter.catalogCapabilityIds(packagedProvides(), false);

        assertTrue(ids.containsAll(Set.of("theatron:content", "content:item-runtime-v1", "theatron:furniture",
            "theatron:block", "theatron:tool-class")), ids.toString());
        for (String retired : RETIRED) assertFalse(ids.contains(retired), retired);
        // Sorted, so the reported hash does not depend on set iteration order.
        assertEquals(ids.stream().sorted().toList(), new ArrayList<>(ids));
    }

    @Test
    void reportsEachCapabilityAtTheConfigVersionTheContractAccepts() throws Exception {
        JsonArray capabilities = ContentCapabilityReporter.catalogCapabilities(packagedProvides(), false);
        List<String> ids = new ArrayList<>();
        for (JsonElement raw : capabilities) {
            var capability = raw.getAsJsonObject();
            String id = capability.get("id").getAsString();
            ids.add(id);
            // Furniture's profile is version 2 (its version 1 is retired); every other capability, module ones included, is 1.
            assertEquals(ContentFurnitureProfile.ID.equals(id) ? 2 : 1, capability.get("version").getAsInt(), id);
            assertEquals(ContentItemRuntimeContract.configVersion(id), capability.get("version").getAsInt(), id);
        }
        assertTrue(ids.contains(ContentFurnitureProfile.ID), ids.toString());
        assertEquals(ContentFurnitureProfile.VERSION, ContentItemRuntimeContract.configVersion(ContentFurnitureProfile.ID));
    }

    /** The Engine's pinned catalog labels from the same fixture (link.e2e), so the two tables cannot drift apart. */
    @Test
    void labelsEachCapabilityAsTheSharedLabelFixtureDoes() throws Exception {
        Path fixtures = Path.of(java.util.Objects.requireNonNull(System.getProperty("theatron.itemFixtures"),
            "theatron.itemFixtures: the repository's specs/fixtures/items, set by the Content module's Gradle test task"));
        JsonObject labels = JsonParser.parseString(Files.readString(fixtures.resolve("runtime-capability-labels.json")))
            .getAsJsonObject();
        Set<String> provided = new java.util.HashSet<>(labels.keySet());
        provided.addAll(packagedProvides());
        List<String> reported = new ArrayList<>();
        for (JsonElement raw : ContentCapabilityReporter.catalogCapabilities(provided, false)) {
            var capability = raw.getAsJsonObject();
            String id = capability.get("id").getAsString();
            reported.add(id);
            String expected = labels.has(id) ? labels.get(id).getAsString() : id;
            assertEquals(expected, capability.get("label").getAsString(), id);
        }
        assertTrue(reported.containsAll(labels.keySet()), "every labelled id is reported with its label");
    }

    @Test
    void pinnedCatalogIsAUniqueCuratedSubsetOfThePaperSchema() {
        Set<String> paper = Stream.of(DataComponentTypes.class.getFields())
            .filter(field -> Modifier.isStatic(field.getModifiers()))
            .map(field -> field.getName()).collect(Collectors.toSet());
        Set<String> catalog = Set.copyOf(ContentCapabilityReporter.PAPER_COMPONENTS);

        assertFalse(catalog.isEmpty());
        assertEquals(catalog.size(), ContentCapabilityReporter.PAPER_COMPONENTS.size());
        assertTrue(catalog.containsAll(Set.of("CUSTOM_NAME", "LORE", "MAX_STACK_SIZE")));
        assertTrue(paper.containsAll(catalog));
    }

    @Test
    void skipsRegistrySentinelsThatHaveNoMinecraftKey() {
        Keyed unknown = () -> { throw new IllegalArgumentException("EntityType doesn't have key! Is it UNKNOWN?"); };

        assertNull(ContentCapabilityReporter.keyOf(unknown));
        assertEquals("minecraft:player", ContentCapabilityReporter.keyOf(() -> NamespacedKey.minecraft("player")));
    }

    @Test
    void reportsCapabilitiesDeclaredByLoadedModuleDescriptorsForEnginePreflight() {
        Set<String> ids = ContentCapabilityReporter.catalogCapabilityIds(
            Set.of("furniture", "regions", "player", "teleport"), false);

        assertTrue(ids.contains("theatron:furniture"));
        assertTrue(ids.contains("theatron:player"));
        assertTrue(ids.contains("theatron:teleport"));
    }

    /** The Engine's catalog has no availability flag: beds are advertised exactly where this server can show them. */
    @Test
    void advertisesFurnitureBedsOnlyWherePacketEventsCanShowThem() {
        Set<String> provided = Set.of("furniture");
        assertTrue(ContentCapabilityReporter.catalogCapabilityIds(provided, true).contains(ContentCapabilityReporter.FURNITURE_BEDS));
        assertFalse(ContentCapabilityReporter.catalogCapabilityIds(provided, false).contains(ContentCapabilityReporter.FURNITURE_BEDS));
        JsonObject entry = null;
        for (JsonElement raw : ContentCapabilityReporter.catalogCapabilities(provided, true)) {
            if (raw.getAsJsonObject().get("id").getAsString().equals(ContentCapabilityReporter.FURNITURE_BEDS)) entry = raw.getAsJsonObject();
        }
        assertTrue(entry != null, "a plain entry like the others");
        assertEquals(1, entry.get("version").getAsInt());
        assertFalse(entry.has("available"), "no field the Engine would strip");
        for (JsonElement raw : ContentCapabilityReporter.catalogCapabilities(provided, false))
            assertFalse(raw.getAsJsonObject().get("id").getAsString().equals(ContentCapabilityReporter.FURNITURE_BEDS));
    }

    @Test
    void reportsExactEnchantmentLevelsAndGameplayValueKinds() throws Exception {
        var server = MockBukkit.mock();
        try {
            NamespacedKey pickaxes = NamespacedKey.minecraft("pickaxes");
            if (Bukkit.getTag(Tag.REGISTRY_ITEMS, pickaxes, Material.class) == null) {
                // MockBukkit 1.21.4 loads no vanilla item tags; MockBukkit 26.2 already carries this one.
                server.createMaterialTag(pickaxes, Tag.REGISTRY_ITEMS, Material.DIAMOND_PICKAXE);
            }
            var context = mock(com.apeyron.theatron.api.ModuleContext.class, RETURNS_DEEP_STUBS);
            when(context.modules().providedCapabilities()).thenReturn(Set.of());
            // Paper's own item tag source, the one recipe ingredients and break rules resolve against. Neither MockBukkit
            // implements the block registry's tags, so those are supplied.
            var catalog = new ContentCapabilityReporter(context, new ContentCapabilityReporter.TagKeys() {
                @Override public java.util.Collection<String> blocks() { return List.of("minecraft:mineable/pickaxe"); }
                @Override public java.util.Collection<String> items() { return ContentCapabilityReporter.TagKeys.PAPER.items(); }
            }, () -> false).catalog();

            assertTrue(strings(catalog.getAsJsonObject("registries").getAsJsonArray("minecraft:item_tag"))
                .contains("minecraft:pickaxes"));
            assertEquals(5, catalog.getAsJsonObject("registryConstraints")
                .getAsJsonObject("minecraft:enchantment")
                .getAsJsonObject("minecraft:sharpness").get("maxLevel").getAsInt());
            assertTrue(catalog.getAsJsonObject("registries").getAsJsonArray("minecraft:block")
                .toString().contains("minecraft:stone"));
            assertEquals(1561, catalog.getAsJsonObject("registryConstraints")
                .getAsJsonObject("minecraft:material")
                .getAsJsonObject("minecraft:diamond_pickaxe").get("maxDurability").getAsInt());
            var properties = catalog.getAsJsonArray("properties");
            String enchantableKind = null;
            for (var element : properties) {
                var property = element.getAsJsonObject();
                if (property.get("key").getAsString().equals("minecraft:enchantable")) {
                    enchantableKind = property.get("valueKind").getAsString();
                }
            }
            assertEquals("integer", enchantableKind);
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void reportsTheItemAndItemTagRegistriesToolsDropsAndRecipesAreCheckedAgainst() throws Exception {
        MockBukkit.mock();
        try {
            var catalog = reporter(List.of("minecraft:pickaxes", "minecraft:logs", "minecraft:pickaxes")).catalog();
            var registries = catalog.getAsJsonObject("registries");

            List<String> items = strings(registries.getAsJsonArray("minecraft:item"));
            assertTrue(items.containsAll(List.of("minecraft:diamond_pickaxe", "minecraft:cobblestone", "minecraft:stone")));
            // Air and block-only materials are never an Item stack, so a tool or drop naming one stays refused.
            assertFalse(items.contains("minecraft:air"));
            assertFalse(items.contains("minecraft:water"));
            assertEquals(items.stream().sorted().toList(), items);
            // Sorted and unique, beside the block tags it never mixes with.
            assertEquals(List.of("minecraft:logs", "minecraft:pickaxes"), strings(registries.getAsJsonArray("minecraft:item_tag")));
            assertEquals(List.of("minecraft:mineable/pickaxe"), strings(registries.getAsJsonArray("minecraft:block_tag")));

            List<String> capabilities = new ArrayList<>();
            for (JsonElement entry : catalog.getAsJsonArray("capabilities"))
                capabilities.add(entry.getAsJsonObject().get("id").getAsString());
            assertTrue(capabilities.containsAll(List.of("theatron:block", "theatron:tool-class", "theatron:content")));
            for (String retired : RETIRED) assertFalse(capabilities.contains(retired), retired);
            // The hash covers the new registries, so a changed tag set is a changed catalog.
            var other = reporter(List.of("minecraft:pickaxes")).catalog();
            assertFalse(catalog.get("hash").getAsString().equals(other.get("hash").getAsString()));
        } finally {
            MockBukkit.unmock();
        }
    }

    /** Injected tag keys: MockBukkit 1.21.4 implements neither tag source, so this runs on both targets. */
    private static ContentCapabilityReporter reporter(List<String> itemTags) {
        var context = mock(com.apeyron.theatron.api.ModuleContext.class, RETURNS_DEEP_STUBS);
        when(context.modules().providedCapabilities()).thenReturn(Set.of("content", "content:item-runtime-v1", "furniture"));
        return new ContentCapabilityReporter(context, new ContentCapabilityReporter.TagKeys() {
            @Override public java.util.Collection<String> blocks() { return List.of("minecraft:mineable/pickaxe"); }
            @Override public java.util.Collection<String> items() { return itemTags; }
        }, () -> false);
    }

    private static Set<String> packagedProvides() throws Exception {
        try (var input = ContentCapabilityReporterTest.class.getClassLoader().getResourceAsStream("theatron-module.yml")) {
            assertTrue(input != null);
            var descriptor = org.bukkit.configuration.file.YamlConfiguration.loadConfiguration(
                new java.io.InputStreamReader(input, java.nio.charset.StandardCharsets.UTF_8));
            return Set.copyOf(descriptor.getStringList("provides"));
        }
    }

    private static List<String> strings(JsonArray array) {
        List<String> values = new ArrayList<>();
        array.forEach(value -> values.add(value.getAsString()));
        return values;
    }
}
