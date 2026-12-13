package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class WorldPointMaterializerTest {
    @TempDir
    Path temp;

    @Test
    void freezesTheSamePointIdentityAsTheCloudAndRefusesDuplicateKeys() throws Exception {
        var vectors = com.google.gson.JsonParser.parseString(Files.readString(Path.of(
            System.getProperty("theatron.extensionFixtures"), "world-point-reference-identities-v1.json"))).getAsJsonArray();
        var materializer = materializer(new FakeWorldPointRuntime());
        var context = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local();
        for (var raw : vectors) {
            var vector = raw.getAsJsonObject(); var source = vector.getAsJsonObject("source");
            var resource = new RuntimeResourceView("direct:placement/point:town", "theatron:world.point", 1, source, List.of("world"), List.of());
            var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:world-point", "point:town");
            assertEquals(vector.get("sha256").getAsString(), materializer.resolveReferences(context, List.of(resource), java.util.Set.of(reference)).get(reference));
            assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(context, List.of(resource, resource)));
        }
    }

    @Test
    void appliesAuthoredPointsFromRuntimeResources() throws Exception {
        FakeWorldPointRuntime runtime = new FakeWorldPointRuntime();
        WorldPointMaterializer materializer = materializer(runtime);

        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("spawn", "spawn", "Ingresso", 10, 20)));
        prepared.apply();
        assertEquals(List.of(), runtime.history);
        prepared.publish();

        assertEquals(1, runtime.history.size());
        assertEquals(List.of(new WorldPoint("spawn", "spawn", "Ingresso", null, 10, 20, null, new JsonObject())),
            runtime.history.get(0));
    }

    @Test
    void deletedPointsDisappearThroughReplaceAll() throws Exception {
        FakeWorldPointRuntime runtime = new FakeWorldPointRuntime();
        WorldPointMaterializer materializer = materializer(runtime);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("spawn", "spawn", "Ingresso", 10, 20))));
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of()));

        assertEquals(List.of(), runtime.history.get(1));
    }

    @Test
    void compensationRestoresThePreviousSnapshotResources() throws Exception {
        FakeWorldPointRuntime runtime = new FakeWorldPointRuntime();
        WorldPointMaterializer materializer = materializer(runtime);
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("new", "poi", "Nuovo", 30, 40)));

        prepared.apply();
        prepared.publish();
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("old", "poi", "Vecchio", 1, 2)));

        assertEquals("new", runtime.history.get(0).get(0).key());
        assertEquals("old", runtime.history.get(1).get(0).key());
    }

    @Test
    void protectedPathDoesNotPersistLegacyPointsJson() throws Exception {
        FakeWorldPointRuntime runtime = new FakeWorldPointRuntime();
        WorldPointMaterializer materializer = materializer(runtime);
        Path legacyFile = temp.resolve("points.json");

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("spawn", "spawn", "Ingresso", 10, 20))));

        assertFalse(Files.exists(legacyFile));
    }

    @Test
    void invalidPointKindNamesTheAuthoredPoint() {
        WorldPointMaterializer materializer = materializer(new FakeWorldPointRuntime());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("portal", "portal", "Portale", 10, 20))));

        assertEquals("Il punto \"portal\" ha un tipo non valido: portal.", error.getMessage());
    }

    @Test
    void npcIsNotAWorldPointRuntimeKindAnymore() {
        WorldPointMaterializer materializer = materializer(new FakeWorldPointRuntime());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("fabbro", "npc", "Fabbro", 10, 20))));

        assertEquals("Il punto \"fabbro\" ha un tipo non valido: npc.", error.getMessage());
    }

    @Test
    void appliesThroughTheProvidedMainThreadScheduler() throws Exception {
        FakeWorldPointRuntime runtime = new FakeWorldPointRuntime();
        List<String> calls = new ArrayList<>();
        WorldPointMaterializer materializer = new WorldPointMaterializer(runtime, new DirectMainThread() {
            @Override public void execute(Runnable task) {
                calls.add("scheduled");
                task.run();
            }
        });

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(point("spawn", "spawn", "Ingresso", 10, 20))));

        assertEquals(List.of("scheduled"), calls);
        assertEquals("spawn", runtime.history.get(0).get(0).key());
    }

    private static WorldPointMaterializer materializer(FakeWorldPointRuntime runtime) {
        return new WorldPointMaterializer(runtime, new DirectMainThread());
    }

    private static void applyAndPublish(PreparedRuntimeMaterialization prepared) throws Exception {
        prepared.apply();
        prepared.publish();
    }

    private static RuntimeResourceView point(String key, String kind, String label, int x, int z) {
        JsonObject body = new JsonObject();
        body.addProperty("key", key);
        body.addProperty("kind", kind);
        body.addProperty("label", label);
        body.addProperty("x", x);
        body.addProperty("z", z);
        body.add("config", new JsonObject());
        return new RuntimeResourceView(key, WorldPointMaterializer.RESOURCE_KIND, 1, body, List.of(), List.of());
    }

    private static final class FakeWorldPointRuntime implements WorldPointRuntime {
        final List<List<WorldPoint>> history = new ArrayList<>();

        @Override public void replaceAll(List<WorldPoint> points) {
            history.add(List.copyOf(points));
        }

        @Override public List<WorldPoint> snapshot() {
            return history.isEmpty() ? List.of() : history.get(history.size() - 1);
        }
    }

    private static class DirectMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }
}
