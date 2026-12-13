package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonParser;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

final class StoryExtensionRuntimeTest {
    @TempDir Path directory;

    @Test void externalReferenceIdentitiesMatchCloudAndRejectTypeMismatch() throws Exception {
        var vectors = JsonParser.parseString(java.nio.file.Files.readString(Path.of(
            System.getProperty("theatron.extensionFixtures"), "external-reference-identities-v1.json"))).getAsJsonArray();
        var materializer = new ExternalValueMaterializer(new ExternalValueRuntime(() -> false, java.util.logging.Logger.getAnonymousLogger()));
        for (var raw : vectors) {
            var vector = raw.getAsJsonObject(); var source = vector.getAsJsonObject("source");
            String key = source.get("key").getAsString(); var body = source.getAsJsonObject("body").deepCopy();
            var reference = new RuntimeResourceReference("theatron:external." + body.get("type").getAsString(), key);
            body.addProperty("externalKey", key);
            var resource = new RuntimeResourceView("direct:component/" + key, "external-value", 1, body, List.of("story-state"), List.of());
            assertEquals(java.util.Map.of(reference, vector.get("sha256").getAsString()),
                materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource), java.util.Set.of(reference)));
            var wrong = new RuntimeResourceReference("theatron:external.enum", key);
            assertTrue(materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource), java.util.Set.of(wrong)).isEmpty());
        }
    }

    @Test void externalReadsPreserveProviderScopeTypedFallbackAndLifecycle() throws Exception {
        try (var worker = Executors.newSingleThreadExecutor()) {
            var state = new StoryStateRuntime(directory.resolve("external.sqlite"), worker::execute, () -> false);
            var available = new AtomicBoolean(true);
            var main = new AtomicBoolean(true);
            var subjects = new java.util.ArrayList<UUID>();
            var external = new ExternalValueRuntime(available::get, java.util.logging.Logger.getAnonymousLogger(), (player, token) -> {
                subjects.add(player);
                return switch (token) { case "%flag%" -> "true"; case "%score%" -> "37"; default -> "1.25000001"; };
            });
            external.activate(java.util.Map.of(
                "external:flag", new ExternalValueRuntime.Definition("external:flag", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%flag%"),
                "external:score", new ExternalValueRuntime.Definition("external:score", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%score%"),
                "external:price", new ExternalValueRuntime.Definition("external:price", StoryValues.ValueType.DECIMAL, StoryValues.Scope.SERVER, "%price%")));
            state.externalValues(external);
            var reader = new StoryExtensionRuntime(state, main::get);
            var flag = new RuntimeResourceReference("theatron:external.boolean", "external:flag");
            var score = new RuntimeResourceReference("theatron:external.integer", "external:score");
            var price = new RuntimeResourceReference("theatron:external.decimal", "external:price");
            UUID player = UUID.randomUUID();
            assertEquals(new StoryValues.BooleanValue(true), reader.readExternal(player, flag));
            assertEquals(new StoryValues.IntegerValue(37), reader.readExternal(player, score));
            assertEquals(new StoryValues.DecimalValue("1.25000001"), reader.readExternal(player, price));
            assertEquals(java.util.Arrays.asList(player, player, null), subjects);
            assertThrows(IllegalArgumentException.class, () -> reader.readExternal(player, new RuntimeResourceReference("theatron:external.boolean", "external:score")));
            available.set(false);
            assertEquals(new StoryValues.BooleanValue(false), reader.readExternal(player, flag));
            assertEquals(new StoryValues.IntegerValue(0), reader.readExternal(player, score));
            assertEquals(new StoryValues.DecimalValue("0"), reader.readExternal(player, price));
            assertEquals(3, subjects.size(), "unavailable providers are not called");
            main.set(false);
            assertThrows(IllegalStateException.class, () -> reader.readExternal(player, score));
            main.set(true); reader.close();
            assertThrows(IllegalStateException.class, () -> reader.readExternal(player, score));
            state.close();
        }
    }

    @Test void readsRealCommittedStateWithDefaultsAndPlayerServerOwnership() throws Exception {
        try (var worker = Executors.newSingleThreadExecutor()) {
            var state = new StoryStateRuntime(directory.resolve("story.sqlite"), worker::execute, () -> false);
            try (var reader = new StoryExtensionRuntime(state, () -> true)) {
                var prepared = new QuestVariableMaterializer(state).prepare(RuntimeMaterializationContext.local(), List.of(
                    variable("story:flag", "boolean", "player", "false", "{}"),
                    variable("story:score", "integer", "player", "7", "{}"),
                    variable("story:tax", "decimal", "server", "\"1.25\"", "{\"scale\":2}"),
                    variable("story:phase", "enum", "server", "\"locked\"", "{\"values\":[\"locked\",\"open\"]}")));
                prepared.apply(); prepared.publish();
                UUID ada = UUID.randomUUID(), bob = UUID.randomUUID();
                var score = reference("integer", "score");
                var before = reader.read(ada, score);
                assertEquals(new StoryValues.IntegerValue(7), before.value());
                assertEquals(new StoryValues.BooleanValue(false), reader.read(ada, reference("boolean", "flag")).value());
                assertEquals(new StoryValues.DecimalValue("1.25"), reader.read(ada, reference("decimal", "tax")).value());
                assertEquals(new StoryValues.EnumValue("locked"), reader.read(ada, reference("enum", "phase")).value());
                state.mutate(new StoryState.Mutation(ada, "story:score", StoryState.MutationOperation.ADD,
                    new StoryValues.IntegerValue(2), "score-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);
                var after = reader.read(ada, score);
                assertEquals(new StoryValues.IntegerValue(9), after.value());
                assertTrue(after.revision() > before.revision());
                assertEquals(new StoryValues.IntegerValue(7), before.value());
                assertEquals(before, reader.read(bob, score));
                assertEquals(after, reader.read(ada, new RuntimeResourceReference(StoryExtensionContract.VARIABLE_KIND, "story:score")));
                state.mutate(new StoryState.Mutation(ada, "story:phase", StoryState.MutationOperation.SET,
                    new StoryValues.EnumValue("open"), "phase-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);
                assertEquals(new StoryValues.EnumValue("open"), reader.read(bob, reference("enum", "phase")).value());
                assertEquals(new StoryValues.EnumValue("open"), reader.read(null, reference("enum", "phase")).value());
                assertThrows(IllegalArgumentException.class, () -> reader.read(ada, reference("integer", "flag")));
                assertThrows(IllegalArgumentException.class, () -> reader.read(ada, reference("integer", "missing")));
            } finally { state.close(); }
        }
    }

    @Test void rejectsOffThreadClosedAndInvalidReadsBeforeTouchingProjection() {
        var thread = new AtomicBoolean(false);
        StoryValues forbidden = (player, key) -> { fail("Invalid read touched the state owner"); return null; };
        var reader = new StoryExtensionRuntime(forbidden, thread::get);
        UUID player = UUID.randomUUID();
        assertThrows(IllegalStateException.class, () -> reader.read(player, reference("integer", "score")));
        thread.set(true);
        assertThrows(NullPointerException.class, () -> reader.read(player, null));
        assertThrows(IllegalArgumentException.class, () -> reader.read(player, new RuntimeResourceReference("theatron:npc", "story:score")));
        reader.close(); reader.close();
        assertThrows(IllegalStateException.class, () -> reader.read(player, reference("integer", "score")));
    }

    private static RuntimeResourceReference reference(String type, String key) {
        return new RuntimeResourceReference("theatron:variable." + type, "story:" + key);
    }
    private static RuntimeResourceView variable(String key, String type, String scope, String initial, String constraints) {
        var body = JsonParser.parseString("{\"initialValue\":" + initial + ",\"constraints\":" + constraints + "}").getAsJsonObject();
        body.addProperty("variableKey", key); body.addProperty("type", type); body.addProperty("scope", scope);
        body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab");
        return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of("story-state"), List.of());
    }
}
