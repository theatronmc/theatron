package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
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

final class RegionMaterializerTest {
    @TempDir
    Path temp;

    @Test
    void rejectsDuplicateRegionModuleIdsBeforePopulationOwnershipCanCollide() {
        RegionMaterializer materializer = materializer(new FakeRegionRuntime());
        RuntimeResourceView source = region("piazza", "Piazza", 0, 0, 16, 16);
        JsonObject body = source.body();
        JsonObject duplicate = body.getAsJsonArray("modules").get(0).getAsJsonObject().deepCopy();
        body.getAsJsonArray("modules").add(duplicate);
        RuntimeResourceView resource = new RuntimeResourceView(
            source.key(), source.kind(), source.schemaVersion(), body, source.requiredCapabilities(), source.assetHashes());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(resource)));

        assertEquals("La regione contiene due moduli con id \"module:potion-effects\".", error.getMessage());
    }

    @Test
    void refusesMalformedAttachmentsBeforeAnyProviderOrRuntimeMutation() {
        for (String json : List.of("null", "{}", "[null]", "[42]",
            "[{\"type\":\"checkpoint\"}]", "[{\"id\":\"x\"}]",
            "[{\"id\":42,\"type\":\"checkpoint\"}]",
            "[{\"id\":\" \",\"type\":\"checkpoint\"}]",
            "[{\"id\":\"x\",\"type\":null}]",
            "[{\"id\":\"x\",\"type\":\"checkpoint\",\"config\":null}]",
            "[{\"id\":\"x\",\"type\":\"checkpoint\",\"config\":[]}]")) {
            FakeRegionRuntime runtime = new FakeRegionRuntime();
            FakeRegionProvider provider = new FakeRegionProvider();
            RegionMaterializer materializer = new RegionMaterializer(runtime, provider, new DirectMainThread());
            RuntimeResourceView source = region("square", "Square", 0, 0, 16, 16);
            JsonObject body = source.body();
            body.add("modules", com.google.gson.JsonParser.parseString(json));
            RuntimeResourceView malformed = new RuntimeResourceView(source.key(), source.kind(), source.schemaVersion(),
                body, source.requiredCapabilities(), source.assetHashes());
            assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(malformed)), json);
            assertEquals(List.of(), provider.history);
            assertEquals(List.of(), runtime.history);
        }
    }

    @Test
    void publishesAFullHeightPolygonThroughTheProviderNeutralPort() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(runtime, provider, new DirectMainThread());

        var prepared = materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(region("piazza", "Piazza", 0, 0, 16, 16)));

        prepared.apply();
        assertEquals(List.of(), provider.history);
        prepared.publish();

        RegionProvider.ManagedRegion applied = provider.history.get(0).regions().get(0);
        assertEquals("piazza", applied.key());
        assertEquals("world", applied.world());
        assertEquals(List.of(
            new RegionProvider.Vertex(0, 0),
            new RegionProvider.Vertex(16, 0),
            new RegionProvider.Vertex(16, 16),
            new RegionProvider.Vertex(0, 16)
        ), applied.vertices());
        assertEquals(RegionProvider.VerticalBounds.fullHeight(), applied.verticalBounds());
        assertEquals(7, applied.priority());
        assertEquals(RegionPolicy.State.DENY, applied.policy().state(RegionPolicy.StateRule.PVP));
        assertEquals(RegionPolicy.State.ALLOW, applied.policy().state(RegionPolicy.StateRule.BUILD));
    }

    @Test
    void preservesSchemaV2ConcaveVerticesAtTheProviderBoundary() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(runtime, provider, new DirectMainThread());
        JsonObject body = region("harbour", "Harbour", 0, 0, 16, 16).body();
        JsonObject shape = new JsonObject();
        com.google.gson.JsonArray vertices = new com.google.gson.JsonArray();
        for (int[] point : List.of(
            new int[]{0, 0}, new int[]{12, 0}, new int[]{12, 4},
            new int[]{4, 4}, new int[]{4, 12}, new int[]{0, 12})) {
            JsonObject vertex = new JsonObject();
            vertex.addProperty("x", point[0]);
            vertex.addProperty("z", point[1]);
            vertices.add(vertex);
        }
        shape.add("vertices", vertices);
        shape.add("yMin", com.google.gson.JsonNull.INSTANCE);
        shape.add("yMax", com.google.gson.JsonNull.INSTANCE);
        body.add("shape", shape);
        RuntimeResourceView polygon = new RuntimeResourceView(
            "harbour", RegionMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());

        applyAndPublish(materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(polygon)));

        assertEquals(List.of(
            new RegionProvider.Vertex(0, 0),
            new RegionProvider.Vertex(12, 0),
            new RegionProvider.Vertex(12, 4),
            new RegionProvider.Vertex(4, 4),
            new RegionProvider.Vertex(4, 12),
            new RegionProvider.Vertex(0, 12)
        ), provider.history.get(0).regions().get(0).vertices());
    }

    @Test
    void appliesAuthoredRegionsFromRuntimeResources() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        RegionMaterializer materializer = materializer(runtime);

        RuntimeResourceView authored = region("piazza", "Piazza", 0, 0, 16, 16);
        JsonObject body = authored.body();
        body.add("flow", new JsonObject());
        authored = new RuntimeResourceView(authored.key(), authored.kind(), authored.schemaVersion(), body,
            authored.requiredCapabilities(), authored.assetHashes());
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(authored));
        prepared.apply();
        assertEquals(List.of(), runtime.history);
        prepared.publish();

        RuntimeRegion applied = runtime.history.get(0).get(0);
        assertEquals("piazza", applied.key());
        assertEquals("Piazza", applied.policy().message(RegionPolicy.MessageRule.ENTRY_TITLE).text());
        assertEquals(7, applied.priority());
        assertEquals(RegionPolicy.State.DENY, applied.policy().state(RegionPolicy.StateRule.PVP));
        assertEquals(1, applied.modules().size());
        assertEquals("potion-effects", applied.modules().getFirst().type());
        assertEquals("module:potion-effects", applied.modules().getFirst().id());
    }

    @Test
    void projectsSchemaV2TitlesAndResolvedParentKeyThroughBothRuntimePorts() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(runtime, provider, new DirectMainThread());
        RuntimeResourceView child = polygon("bottega", "Bottega", List.of(
            new int[]{2, 2}, new int[]{8, 2}, new int[]{8, 8}, new int[]{2, 8}), List.of());
        JsonObject body = child.body();
        body.addProperty("parentResourceKey", "direct:placement/piazza");
        JsonObject flags = body.getAsJsonObject("flags");
        flags.addProperty("entryTitle", "Benvenuto");
        flags.addProperty("exitTitle", "A presto");
        RuntimeResourceView authored = new RuntimeResourceView(
            child.key(), child.kind(), child.schemaVersion(), body,
            child.requiredCapabilities(), child.assetHashes());
        RuntimeResourceView parent = polygon("piazza", "Piazza", List.of(
            new int[]{0, 0}, new int[]{12, 0}, new int[]{12, 12}, new int[]{0, 12}), List.of());
        parent = new RuntimeResourceView(
            "direct:placement/piazza", parent.kind(), parent.schemaVersion(), parent.body(),
            parent.requiredCapabilities(), parent.assetHashes());

        applyAndPublish(materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(authored, parent)));

        RuntimeRegion runtimeRegion = runtime.history.get(0).stream()
            .filter(region -> region.key().equals("bottega"))
            .findFirst().orElseThrow();
        assertEquals("piazza", runtimeRegion.parentKey());
        assertEquals("Benvenuto", runtimeRegion.policy().message(RegionPolicy.MessageRule.ENTRY_TITLE).text());
        assertEquals("A presto", runtimeRegion.policy().message(RegionPolicy.MessageRule.EXIT_TITLE).text());
        RegionProvider.ManagedRegion managed = provider.history.get(0).regions().stream()
            .filter(region -> region.key().equals("bottega"))
            .findFirst().orElseThrow();
        assertEquals("piazza", managed.parentKey());
        org.junit.jupiter.api.Assertions.assertSame(runtimeRegion.policy(), managed.policy());
        assertEquals("Benvenuto", managed.policy().message(RegionPolicy.MessageRule.ENTRY_TITLE).text());
        assertEquals("A presto", managed.policy().message(RegionPolicy.MessageRule.EXIT_TITLE).text());
    }

    @Test
    void projectsStateEnumSetPeriodicAndMessagePolicyThroughTheProviderNeutralPort() throws Exception {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(
            new FakeRegionRuntime(), provider, new DirectMainThread());
        RuntimeResourceView source = polygon("arena", "Arena", List.of(
            new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16}), List.of());
        JsonObject body = source.body();
        JsonObject flags = body.getAsJsonObject("flags");
        flags.addProperty("itemDrop", "deny");
        flags.addProperty("mobSpawning", "allow");
        flags.addProperty("gameMode", "adventure");
        flags.addProperty("weather", "clear");
        JsonObject denied = new JsonObject(); denied.addProperty("mode", "custom");
        denied.add("entities", new com.google.gson.JsonArray()); flags.add("denySpawn", denied);
        JsonObject health = new JsonObject(); health.addProperty("mode", "damage");
        health.addProperty("amount", 1.5); health.addProperty("intervalSeconds", 4);
        health.addProperty("threshold", 2); flags.add("periodicHealth", health);
        JsonObject title = new JsonObject(); title.addProperty("mode", "custom");
        title.addProperty("text", "Arena"); flags.add("entryTitle", title);
        JsonObject silent = new JsonObject(); silent.addProperty("mode", "silent");
        flags.add("denyMessage", silent);
        RuntimeResourceView authored = new RuntimeResourceView(source.key(), source.kind(), source.schemaVersion(), body,
            source.requiredCapabilities(), source.assetHashes());

        applyAndPublish(materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(authored)));

        RegionPolicy policy = provider.history.getFirst().regions().getFirst().policy();
        assertEquals(RegionPolicy.State.DENY, policy.state(RegionPolicy.StateRule.ITEM_DROP));
        assertEquals(RegionPolicy.State.ALLOW, policy.state(RegionPolicy.StateRule.MOB_SPAWNING));
        assertEquals(RegionPolicy.GameMode.ADVENTURE, policy.gameMode());
        assertEquals(RegionPolicy.Weather.CLEAR, policy.weather());
        assertEquals(false, policy.denySpawn().inherits());
        assertEquals(List.of(), policy.denySpawn().entities());
        assertEquals(new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.DAMAGE, 1.5, 4, 2), policy.periodicHealth());
        assertEquals(RegionPolicy.Message.custom("Arena"), policy.message(RegionPolicy.MessageRule.ENTRY_TITLE));
        assertEquals(RegionPolicy.Message.silent(), policy.message(RegionPolicy.MessageRule.DENY_MESSAGE));
    }

    @Test
    void materializesRoleRulesWithoutProjectingAConflictingNativeDenial() throws Exception {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(
            new FakeRegionRuntime(), provider, new DirectMainThread());
        RuntimeResourceView source = polygon("backstage", "Backstage", List.of(
            new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16}), List.of());
        JsonObject rule = new JsonObject();
        rule.addProperty("mode", "roles");
        com.google.gson.JsonArray roleIds = new com.google.gson.JsonArray();
        roleIds.add("role-moderator");
        rule.add("roleIds", roleIds);
        JsonObject body = source.body();
        JsonObject flags = body.getAsJsonObject("flags");
        flags.add("pvp", rule.deepCopy());
        flags.add("build", rule.deepCopy());
        flags.add("entry", rule.deepCopy());
        flags.add("chestAccess", rule);
        RuntimeResourceView authored = new RuntimeResourceView(
            source.key(), source.kind(), source.schemaVersion(), body,
            source.requiredCapabilities(), source.assetHashes());

        applyAndPublish(materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(authored)));

        RegionProvider.ManagedRegion applied = provider.history.getFirst().regions().getFirst();
        assertEquals(RegionPolicy.PermissionMode.ROLES,
            applied.policy().permission(RegionPolicy.StateRule.CHEST_ACCESS).mode());
        assertEquals(java.util.Set.of("role-moderator"),
            applied.policy().permission(RegionPolicy.StateRule.CHEST_ACCESS).roleIds());
        assertEquals(RegionPolicy.State.ALLOW,
            applied.policy().state(RegionPolicy.StateRule.CHEST_ACCESS));
        assertEquals(RegionPolicy.State.ALLOW, applied.policy().state(RegionPolicy.StateRule.PVP));
        assertEquals(RegionPolicy.State.ALLOW, applied.policy().state(RegionPolicy.StateRule.BUILD));
        assertEquals(RegionPolicy.State.ALLOW, applied.policy().state(RegionPolicy.StateRule.ENTRY));
    }

    @Test
    void projectsCanonicalNobodyAndInheritRulesToNativePolicy() throws Exception {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(
            new FakeRegionRuntime(), provider, new DirectMainThread());
        RuntimeResourceView source = polygon("backstage", "Backstage", List.of(
            new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16}), List.of());
        JsonObject nobody = new JsonObject(); nobody.addProperty("mode", "nobody");
        JsonObject inherit = new JsonObject(); inherit.addProperty("mode", "inherit");
        JsonObject body = source.body();
        JsonObject flags = body.getAsJsonObject("flags");
        flags.add("pvp", nobody.deepCopy());
        flags.add("build", inherit.deepCopy());
        flags.add("entry", nobody.deepCopy());
        RuntimeResourceView authored = new RuntimeResourceView(
            source.key(), source.kind(), source.schemaVersion(), body,
            source.requiredCapabilities(), source.assetHashes());

        applyAndPublish(materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(authored)));

        RegionPolicy policy = provider.history.getFirst().regions().getFirst().policy();
        assertEquals(RegionPolicy.State.DENY, policy.state(RegionPolicy.StateRule.PVP));
        assertEquals(RegionPolicy.State.INHERIT, policy.state(RegionPolicy.StateRule.BUILD));
        assertEquals(RegionPolicy.State.DENY, policy.state(RegionPolicy.StateRule.ENTRY));
    }

    @Test
    void rejectsMalformedCuratedPolicyInsteadOfWeakeningItToInheritance() {
        RegionMaterializer materializer = materializer(new FakeRegionRuntime());
        RuntimeResourceView source = polygon("arena", "Arena", List.of(
            new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16}), List.of());
        JsonObject flags = source.body().getAsJsonObject("flags");
        flags.addProperty("itemDrop", "provider-specific-value");
        JsonObject health = new JsonObject(); health.addProperty("mode", "heal");
        health.addProperty("amount", 1); health.addProperty("intervalSeconds", 1.5);
        health.addProperty("threshold", 10); flags.add("periodicHealth", health);
        JsonObject body = source.body();
        body.add("flags", flags);
        RuntimeResourceView invalid = new RuntimeResourceView(source.key(), source.kind(), source.schemaVersion(), body,
            source.requiredCapabilities(), source.assetHashes());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(invalid)));

        assertEquals("La regione \"Arena\" contiene un valore non valido per itemDrop.", error.getMessage());
    }

    @Test
    void rejectsUnknownPolicyFieldsInsteadOfSilentlyIgnoringANewerContract() {
        RegionMaterializer materializer = materializer(new FakeRegionRuntime());
        RuntimeResourceView source = polygon("arena", "Arena", List.of(
            new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16}), List.of());
        JsonObject body = source.body();
        body.getAsJsonObject("flags").addProperty("futurePolicy", "allow");
        RuntimeResourceView invalid = new RuntimeResourceView(source.key(), source.kind(), source.schemaVersion(), body,
            source.requiredCapabilities(), source.assetHashes());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(invalid)));

        assertEquals("La regione \"Arena\" contiene un valore non valido per futurePolicy.", error.getMessage());
    }

    @Test
    void updateAndDeletionUseReplaceAll() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        RegionMaterializer materializer = materializer(runtime);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("piazza", "Piazza", 0, 0, 16, 16))));
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("porto", "Porto", 32, 32, 48, 48))));
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of()));

        assertEquals("piazza", runtime.history.get(0).get(0).key());
        assertEquals("porto", runtime.history.get(1).get(0).key());
        assertEquals(List.of(), runtime.history.get(2));
    }

    @Test
    void compensationRestoresPreviousRegions() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        RegionMaterializer materializer = materializer(runtime);
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("new", "Nuova", 10, 10, 20, 20)));

        prepared.apply();
        prepared.publish();
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("old", "Vecchia", 0, 0, 4, 4)));

        assertEquals("new", runtime.history.get(0).get(0).key());
        assertEquals("old", runtime.history.get(1).get(0).key());
    }

    @Test
    void protectedPathDoesNotPersistLegacyRegionsJson() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        RegionMaterializer materializer = materializer(runtime);
        Path legacyFile = temp.resolve("regions.json");

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("piazza", "Piazza", 0, 0, 16, 16))));

        assertFalse(Files.exists(legacyFile));
    }

    @Test
    void rejectsAuthoredHeightBoundsBeforeProviderMutation() {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(new FakeRegionRuntime(), provider, new DirectMainThread());
        for (String field : List.of("yMin", "yMax")) {
            for (String value : List.of("0", "90", "\"40\"", "true", "{}")) {
                RuntimeResourceView invalid = region("piazza", "Piazza centrale", 0, 0, 16, 16);
                JsonObject body = invalid.body();
                body.getAsJsonObject("shape").add(field, com.google.gson.JsonParser.parseString(value));
                RuntimeResourceView resource = new RuntimeResourceView(invalid.key(), invalid.kind(), 2, body, List.of(), List.of());
                assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
                    com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(resource)));
            }
        }
        assertEquals(List.of(), provider.history);
    }

    @Test
    void refusesCoercedOrOutOfRangeCoordinatesBeforeProviderMutation() {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(new FakeRegionRuntime(), provider, new DirectMainThread());
        for (String field : List.of("x", "z")) {
            for (String value : List.of("0.5", "2147483648", "-2147483649", "1e100", "\"0\"", "true", "null", "{}")) {
                RuntimeResourceView source = region("piazza", "Piazza", 0, 0, 16, 16);
                JsonObject body = source.body();
                body.getAsJsonObject("shape").getAsJsonArray("vertices").get(0).getAsJsonObject()
                    .add(field, com.google.gson.JsonParser.parseString(value));
                RuntimeResourceView resource = new RuntimeResourceView(source.key(), source.kind(), 2, body, List.of(), List.of());
                assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
                    com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(resource)), field + "=" + value);
            }
        }
        assertEquals(List.of(), provider.history);
    }

    @Test
    void preservesSmallAreasAtExtremeCoordinatesAndWidePolygons() throws Exception {
        for (List<int[]> points : List.of(
            List.of(new int[]{2147483646, 2147483646}, new int[]{2147483647, 2147483646},
                new int[]{2147483647, 2147483647}, new int[]{2147483646, 2147483647}),
            List.of(new int[]{Integer.MIN_VALUE, Integer.MIN_VALUE}, new int[]{Integer.MAX_VALUE, Integer.MIN_VALUE},
                new int[]{Integer.MAX_VALUE, Integer.MAX_VALUE}, new int[]{Integer.MIN_VALUE, Integer.MAX_VALUE}))) {
            FakeRegionRuntime runtime = new FakeRegionRuntime();
            applyAndPublish(materializer(runtime).prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
                List.of(polygon("extreme", "Extreme", points, List.of()))));
            assertEquals(points.stream().map(point -> new RuntimeRegion.Vertex(point[0], point[1])).toList(),
                runtime.history.get(0).get(0).vertices());
        }
    }

    @Test
    void rejectsAdjacentOverlapsButAllowsStraightBoundaryVertices() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        RegionMaterializer materializer = materializer(runtime);
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(polygon("overlap", "Overlap",
                List.of(new int[]{0, 0}, new int[]{10, 0}, new int[]{5, 0}, new int[]{5, 10}, new int[]{0, 10}), List.of()))));
        assertEquals(List.of(), runtime.history);
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(polygon("straight", "Straight", List.of(new int[]{0, 0}, new int[]{5, 0}, new int[]{10, 0},
                new int[]{10, 10}, new int[]{0, 10}), List.of()))));
        assertEquals(5, runtime.history.get(0).get(0).vertices().size());
    }

    @Test
    void rejectsSelfIntersectingSchemaV2PolygonsBeforeCallingTheProvider() {
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(
            new FakeRegionRuntime(), provider, new DirectMainThread());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
                List.of(polygon("crossed", "Incrociata", List.of(
                    new int[]{0, 0}, new int[]{20, 20}, new int[]{0, 10}, new int[]{10, 0}),
                    List.of()))));

        assertEquals("La regione \"Incrociata\" non ha un poligono valido: "
            + "i lati non possono intersecarsi.", error.getMessage());
        assertEquals(List.of(), provider.history);
    }

    @Test
    void rejectsZeroAreaSchemaV2PolygonsBeforeCallingTheProvider() {
        RegionMaterializer materializer = materializer(new FakeRegionRuntime());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
                List.of(polygon("line", "Linea", List.of(
                    new int[]{0, 0}, new int[]{8, 8}, new int[]{16, 16}), List.of()))));

        assertEquals("La regione \"Linea\" non ha un poligono valido: "
            + "il poligono deve racchiudere un'area.", error.getMessage());
    }

    @Test
    void rejectsKeepChunksLoadedPolygonsOverTheRuntimeLimitDuringPrepare() {
        RegionMaterializer materializer = materializer(new FakeRegionRuntime());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
                List.of(polygon("continent", "Continente", List.of(
                    new int[]{0, 0}, new int[]{1024, 0}, new int[]{1024, 1024}, new int[]{0, 1024}),
                    List.of("keep-chunks-loaded")))));

        assertEquals("La regione \"Continente\" supera il limite di 1024 chunk forzati.", error.getMessage());
    }

    @Test
    void refusesPreviousSchemaAndRectangleOnlyBodiesBeforeProviderMutation() {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        FakeRegionProvider provider = new FakeRegionProvider();
        RegionMaterializer materializer = new RegionMaterializer(runtime, provider, new DirectMainThread());
        RuntimeResourceView current = region("old", "Vecchia", 0, 0, 8, 8);
        RuntimeResourceView previous = new RuntimeResourceView(current.key(), current.kind(), 1, current.body(), List.of(), List.of());
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(previous)));
        JsonObject body = current.body();
        body.getAsJsonObject("shape").remove("vertices");
        body.getAsJsonObject("shape").addProperty("x1", 0);
        body.getAsJsonObject("shape").addProperty("z1", 0);
        body.getAsJsonObject("shape").addProperty("x2", 8);
        body.getAsJsonObject("shape").addProperty("z2", 8);
        RuntimeResourceView rectangle = new RuntimeResourceView(current.key(), current.kind(), 2, body, List.of(), List.of());
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(rectangle)));
        assertEquals(List.of(), provider.history);
        assertEquals(List.of(), runtime.history);
    }

    @Test
    void leavesMainThreadSchedulingToTheProtectedTransitionCoordinator() throws Exception {
        FakeRegionRuntime runtime = new FakeRegionRuntime();
        List<String> calls = new ArrayList<>();
        RegionMaterializer materializer = new RegionMaterializer(runtime, new FakeRegionProvider(), new DirectMainThread() {
            @Override public void execute(Runnable task) {
                calls.add("scheduled");
                task.run();
            }
        });

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(region("piazza", "Piazza", 0, 0, 16, 16))));

        assertEquals(List.of(), calls);
        assertEquals("piazza", runtime.history.get(0).get(0).key());
    }

    private static RegionMaterializer materializer(FakeRegionRuntime runtime) {
        return new RegionMaterializer(runtime, new FakeRegionProvider(), new DirectMainThread());
    }

    private static void applyAndPublish(PreparedRuntimeMaterialization prepared) throws Exception {
        prepared.apply();
        prepared.publish();
        prepared.awaitDurability();
    }

    private static RuntimeResourceView region(String key, String label, int x1, int z1, int x2, int z2) {
        return region(key, label, x1, z1, x2, z2, null, null);
    }

    private static RuntimeResourceView region(
        String key,
        String label,
        int x1,
        int z1,
        int x2,
        int z2,
        Integer yMin,
        Integer yMax
    ) {
        JsonObject body = new JsonObject();
        body.addProperty("key", key);
        body.addProperty("label", label);
        body.addProperty("world", "world");
        body.addProperty("priority", 7);
        JsonObject shape = new JsonObject();
        com.google.gson.JsonArray vertices = new com.google.gson.JsonArray();
        for (int[] point : List.of(new int[]{x1, z1}, new int[]{x2, z1}, new int[]{x2, z2}, new int[]{x1, z2})) {
            JsonObject vertex = new JsonObject(); vertex.addProperty("x", point[0]); vertex.addProperty("z", point[1]); vertices.add(vertex);
        }
        shape.add("vertices", vertices);
        if (yMin != null) shape.addProperty("yMin", yMin);
        if (yMax != null) shape.addProperty("yMax", yMax);
        body.add("shape", shape);
        JsonObject flags = new JsonObject();
        flags.addProperty("pvp", "deny");
        flags.addProperty("build", "allow");
        flags.addProperty("entry", "allow");
        flags.addProperty("entryTitle", label);
        body.add("flags", flags);
        JsonObject module = new JsonObject();
        module.addProperty("id", "module:potion-effects");
        module.addProperty("type", "potion-effects");
        module.add("config", new JsonObject());
        com.google.gson.JsonArray modules = new com.google.gson.JsonArray();
        modules.add(module);
        body.add("modules", modules);
        return new RuntimeResourceView(key, RegionMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static RuntimeResourceView polygon(
        String key,
        String label,
        List<int[]> points,
        List<String> moduleTypes
    ) {
        JsonObject body = new JsonObject();
        body.addProperty("key", key);
        body.addProperty("label", label);
        body.addProperty("world", "world");
        JsonObject shape = new JsonObject();
        com.google.gson.JsonArray vertices = new com.google.gson.JsonArray();
        for (int[] point : points) {
            JsonObject vertex = new JsonObject();
            vertex.addProperty("x", point[0]);
            vertex.addProperty("z", point[1]);
            vertices.add(vertex);
        }
        shape.add("vertices", vertices);
        body.add("shape", shape);
        body.add("flags", new JsonObject());
        com.google.gson.JsonArray modules = new com.google.gson.JsonArray();
        for (String type : moduleTypes) {
            JsonObject module = new JsonObject();
            module.addProperty("id", "module:" + type);
            module.addProperty("type", type);
            module.add("config", new JsonObject());
            modules.add(module);
        }
        body.add("modules", modules);
        return new RuntimeResourceView(key, RegionMaterializer.RESOURCE_KIND, 2, body, List.of(), List.of());
    }

    private static final class FakeRegionRuntime implements RuntimeRegionRuntime {
        final List<List<RuntimeRegion>> history = new ArrayList<>();

        @Override public void replaceAll(List<RuntimeRegion> regions) {
            history.add(List.copyOf(regions));
        }

        @Override public List<RuntimeRegion> snapshot() {
            return history.isEmpty() ? List.of() : history.get(history.size() - 1);
        }
    }

    private static final class FakeRegionProvider implements RegionProvider {
        final List<Deployment> history = new ArrayList<>();

        @Override public ApplyResult replace(Deployment deployment) {
            history.add(deployment);
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }

        @Override public List<String> containing(Position position) { return List.of(); }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "Fake Region provider"; }
    }

    private static class DirectMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }
}
