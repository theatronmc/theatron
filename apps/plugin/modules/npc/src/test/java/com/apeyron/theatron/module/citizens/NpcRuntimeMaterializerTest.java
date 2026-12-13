package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class NpcRuntimeMaterializerTest {
    private static final String SCALE = "theatron:npc.appearance.scale";

    @Test void npcReferenceFreezesPlacementAndDefinitionIdentity() throws Exception {
        var materializer = materializer(new FakeNpcProvider());
        var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:npc", "ada");
        var source = new JsonObject(); source.addProperty("key", "ada"); source.addProperty("definitionKey", "npc:ada");
        String expected = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(
            com.apeyron.theatron.api.runtime.CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        assertEquals(Map.of(reference, expected), materializer.resolveReferences(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1)), java.util.Set.of(reference)));
        assertTrue(materializer.resolveReferences(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(definition("npc:ada", "Ada")), java.util.Set.of(reference)).isEmpty());
    }

    @Test
    void firstApplyCreatesNpcFromDefinitionAndPlacementResources() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);

        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1)));
        prepared.apply();
        assertEquals(List.of(), provider.keys());
        prepared.publish();

        assertEquals(List.of("ada"), provider.keys());
        assertEquals("Ada", provider.last.definitions().get(0).name());
        assertEquals("ada", provider.last.placements().get(0).key());
    }

    @Test
    void updateKeepsTheAuthoredKeyAndDoesNotExposeProviderNumericIds() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1))));
        provider.reassignNumericIds();
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada nuova"), placement("ada", "npc:ada", 5))));

        assertEquals(List.of("ada"), provider.keys());
        assertEquals("Ada nuova", provider.last.definitions().get(0).name());
        assertEquals("ada", provider.last.placements().get(0).key());
    }

    @Test
    void missingPlacementDeletesTheExistingNpcThroughReplaceAll() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1))));
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"))));

        assertEquals(List.of(), provider.keys());
    }

    @Test
    void compensationRestoresPreviousDeployment() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:new", "Nuova"), placement("new", "npc:new", 9)));

        prepared.apply();
        prepared.publish();
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:old", "Vecchia"), placement("old", "npc:old", 1)));

        assertEquals(List.of("old"), provider.keys());
    }

    @Test
    void restartOfflineRebuildsPlayerScaleFromProtectedRuntimeSnapshotWithoutProviderCache() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);
        var context = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.verified(
            "acq-npc-scale-restart", "a".repeat(64), exactTarget(), "b".repeat(64), null);
        var snapshot = List.of(playerDefinitionWithScale("npc:ada", "Ada", 2), placement("ada", "npc:ada", 1));

        applyAndPublish(materializer.prepare(context, snapshot));
        provider.clearCacheOnly();
        applyAndPublish(materializer.prepare(context, snapshot));

        assertEquals(List.of("ada"), provider.keys());
        assertEquals("minecraft:player", provider.last.definitions().get(0).entityType());
        assertEquals(
            2,
            provider.last.definitions().get(0).properties().get(SCALE).value()
                .getAsJsonObject().get("scale").getAsDouble());
    }

    @Test
    void manualCacheEditsAreReconciledBackToTheProtectedSnapshot() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        NpcRuntimeMaterializer materializer = materializer(provider);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1))));
        provider.manualRename("ada", "Manomessa");
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1))));

        assertEquals("Ada", provider.namesByKey.get("ada"));
    }

    @Test
    void conflictingFlatAndNestedAnglesAreRejectedAtTheMaterializerBoundary() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        var resources = List.of(
            definition("npc:ada", "Ada"),
            placementWithOrientation("ada", "npc:ada", 1, 135.5, -12.25));

        assertThrows(InvalidRuntimeResourceException.class, () -> applyAndPublish(materializer(provider).prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), resources)));
    }

    @Test
    void partialNestedAnglesInLegacyResourcesInheritFlatValuesOrZeroDefaults() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        JsonObject body = placement("ada", "npc:ada", 1).body();
        body.addProperty("yaw", 135.5);
        JsonObject nested = new JsonObject();
        nested.addProperty("x", 1);
        nested.addProperty("z", 2);
        body.add("position", nested);

        applyAndPublish(materializer(provider).prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(definition("npc:ada", "Ada"), new RuntimeResourceView(
                "direct:placement/ada", NpcRuntimeMaterializer.RESOURCE_KIND, 2,
                body, List.of(), List.of()))));

        assertEquals(135.5f, provider.last.placements().get(0).position().yaw());
        assertEquals(0f, provider.last.placements().get(0).position().pitch());
    }

    @Test
    void appliesThroughTheProvidedMainThreadScheduler() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        List<String> calls = new ArrayList<>();
        NpcRuntimeMaterializer materializer = new NpcRuntimeMaterializer(provider, new DirectMainThread() {
            @Override public void execute(Runnable task) {
                calls.add("scheduled");
                task.run();
            }
        });

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1))));

        assertEquals(List.of("scheduled"), calls);
        assertEquals(List.of("ada"), provider.keys());
    }

    @Test
    void refusesEmbeddedGraphsBeforeChangingNpcs() {
        FakeNpcProvider provider = new FakeNpcProvider();
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer(provider).prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(
                definition("npc:ada", "Ada"), placement("npc:ada", "npc:ada", 1), flow("npc:ada"))));
        assertTrue(provider.keys().isEmpty());
    }

    @Test
    void exposesTheProviderFailureThatPreventsActivation() throws Exception {
        FakeNpcProvider provider = new FakeNpcProvider();
        provider.failure = new IllegalStateException("Citizens non riesce a salvare Voddy");

        InvalidRuntimeResourceException error = assertThrows(
            InvalidRuntimeResourceException.class,
            () -> applyAndPublish(materializer(provider).prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(
                definition("npc:ada", "Ada"), placement("ada", "npc:ada", 1)
            )))
        );

        assertTrue(error.getMessage().contains("Citizens non riesce a salvare Voddy"));
    }

    private static NpcRuntimeMaterializer materializer(FakeNpcProvider provider) {
        return new NpcRuntimeMaterializer(provider, new DirectMainThread());
    }

    private static String exactTarget() {
        return System.getProperty("theatron.target", "paper-1.21.4");
    }

    private static void applyAndPublish(PreparedRuntimeMaterialization prepared) throws Exception {
        prepared.apply();
        prepared.publish();
    }

    private static class DirectMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }

    private static RuntimeResourceView definition(String id, String name) {
        JsonObject body = new JsonObject();
        body.addProperty("schemaVersion", 2);
        body.addProperty("id", id);
        body.addProperty("name", name);
        body.addProperty("entityType", "minecraft:villager");
        JsonObject lifecycle = new JsonObject();
        lifecycle.addProperty("mode", "persistent");
        JsonObject respawn = new JsonObject();
        respawn.addProperty("enabled", true);
        respawn.addProperty("delaySeconds", 30);
        lifecycle.add("respawn", respawn);
        body.add("lifecycle", lifecycle);
        body.add("properties", new JsonObject());
        body.add("traits", new JsonArray());
        body.add("extensions", new JsonObject());
        return new RuntimeResourceView("direct:definition/" + id, NpcRuntimeMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static RuntimeResourceView playerDefinitionWithScale(String id, String name, double scale) {
        JsonObject body = definition(id, name).body();
        body.addProperty("entityType", "minecraft:player");
        JsonObject scaleValue = new JsonObject();
        scaleValue.addProperty("scale", scale);
        JsonObject property = new JsonObject();
        property.addProperty("type", "object");
        property.add("value", scaleValue);
        body.getAsJsonObject("properties").add(SCALE, property);
        return new RuntimeResourceView(
            "direct:definition/" + id,
            NpcRuntimeMaterializer.RESOURCE_KIND,
            2,
            body,
            List.of(),
            List.of());
    }

    private static RuntimeResourceView placement(String key, String definitionKey, int x) {
        JsonObject body = new JsonObject();
        body.addProperty("key", key);
        body.addProperty("definitionKey", definitionKey);
        body.addProperty("worldKey", "world");
        body.addProperty("x", x);
        body.addProperty("z", 2);
        return new RuntimeResourceView("direct:placement/" + key, NpcRuntimeMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static RuntimeResourceView placementWithOrientation(String key, String definitionKey, int x, double yaw, double pitch) {
        JsonObject body = placement(key, definitionKey, x).body();
        body.addProperty("yaw", yaw);
        body.addProperty("pitch", pitch);
        JsonObject nested = new JsonObject();
        nested.addProperty("x", x);
        nested.addProperty("z", 2);
        nested.addProperty("yaw", -45);
        nested.addProperty("pitch", 25);
        body.add("position", nested);
        return new RuntimeResourceView("direct:placement/" + key, NpcRuntimeMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static RuntimeResourceView flow(String ownerKey) {
        JsonObject body = new JsonObject();
        body.addProperty("scope", "npc");
        body.addProperty("ownerKey", ownerKey);
        body.add("nodes", new JsonArray());
        body.add("edges", new JsonArray());
        return new RuntimeResourceView("flow:npc/" + ownerKey, NpcRuntimeMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static final class FakeNpcProvider implements NpcProvider {
        private final Map<String, Integer> numericIdsByKey = new LinkedHashMap<>();
        private final Map<String, String> namesByKey = new LinkedHashMap<>();
        private int nextNumericId = 1;
        private RuntimeException failure;
        NpcProvider.Deployment last = new NpcProvider.Deployment(List.of(), List.of());

        @Override public ApplyResult replace(Deployment deployment) {
            if (failure != null) throw failure;
            numericIdsByKey.keySet().removeIf(key -> deployment.placements().stream().noneMatch(p -> p.key().equals(key)));
            namesByKey.keySet().removeIf(key -> deployment.placements().stream().noneMatch(p -> p.key().equals(key)));
            Map<String, Definition> definitions = new LinkedHashMap<>();
            for (Definition definition : deployment.definitions()) definitions.put(definition.id(), definition);
            for (Placement placement : deployment.placements()) numericIdsByKey.putIfAbsent(placement.key(), nextNumericId++);
            for (Placement placement : deployment.placements()) {
                Definition definition = definitions.get(placement.definitionKey());
                if (definition != null) namesByKey.put(placement.key(), definition.name());
            }
            last = deployment;
            return new ApplyResult(0, 0, 0, List.of());
        }

        @Override public String describe() { return "Fake Citizens"; }

        List<String> keys() {
            return new ArrayList<>(numericIdsByKey.keySet());
        }

        void reassignNumericIds() {
            nextNumericId = 100;
            for (String key : List.copyOf(numericIdsByKey.keySet())) numericIdsByKey.put(key, nextNumericId++);
        }

        void clearCacheOnly() {
            numericIdsByKey.clear();
            namesByKey.clear();
        }

        void manualRename(String key, String name) {
            namesByKey.put(key, name);
        }
    }
}
