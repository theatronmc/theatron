package com.apeyron.theatron.module.rules;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.rules.ServerSettingsRuntime;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ServerSettingsMaterializerTest {
    @Test
    void appliesThroughTheMainThreadSeamInsteadOfTheDeploymentWorker() throws Exception {
        AtomicReference<String> mutationThread = new AtomicReference<>();
        FakeServerSettingsRuntime runtime = new FakeServerSettingsRuntime() {
            @Override public void replace(JsonObject settings) {
                mutationThread.set(Thread.currentThread().getName());
                super.replace(settings);
            }
        };

        try (DedicatedMainThread mainThread = new DedicatedMainThread()) {
            ServerSettingsMaterializer materializer = new ServerSettingsMaterializer(
                runtime, mainThread, Logger.getAnonymousLogger());

            applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "normal", null))));
        }

        assertEquals("paper-main-test", mutationThread.get());
    }

    @Test
    void reportsTheRuntimeCauseWhenServerSettingsCannotBeApplied() throws Exception {
        FakeServerSettingsRuntime runtime = new FakeServerSettingsRuntime() {
            @Override public void replace(JsonObject settings) {
                throw new IllegalStateException("setter rejected maxPlayers");
            }
        };
        ServerSettingsMaterializer materializer = materializer(runtime);
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings(
            "server:settings", "Impostazioni", "normal", null)));

        InvalidRuntimeResourceException error = assertThrows(
            InvalidRuntimeResourceException.class, () -> {
                prepared.apply();
                prepared.publish();
            });

        assertEquals(
            "Impossibile applicare le impostazioni server: setter rejected maxPlayers",
            error.getMessage());
    }

    @Test
    void appliesServerSettingsFromRuntimeResources() throws Exception {
        FakeServerSettingsRuntime runtime = new FakeServerSettingsRuntime();
        ServerSettingsMaterializer materializer = materializer(runtime);

        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "normal", null)));
        prepared.apply();
        assertEquals(List.of(), runtime.history);
        prepared.publish();

        assertEquals("normal", runtime.history.get(0).get("difficulty").getAsString());
        assertEquals(true, runtime.history.get(0).getAsJsonObject("rules").get("pvp").getAsBoolean());
        assertEquals(2, runtime.history.get(0).getAsJsonObject("operationalSettings")
            .get("maxPlayers").getAsInt());
        assertEquals(7, runtime.history.get(0).getAsJsonObject("operationalSettings")
            .get("viewDistance").getAsInt());
    }

    @Test
    void updateReplacesTheSettingsProjection() throws Exception {
        FakeServerSettingsRuntime runtime = new FakeServerSettingsRuntime();
        ServerSettingsMaterializer materializer = materializer(runtime);

        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "normal", null))));
        applyAndPublish(materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "hard", "creative"))));

        assertEquals("normal", runtime.history.get(0).get("difficulty").getAsString());
        assertEquals("hard", runtime.history.get(1).get("difficulty").getAsString());
        assertEquals("creative", runtime.history.get(1).get("defaultGameMode").getAsString());
    }

    @Test
    void invalidValueNamesTheResource() {
        ServerSettingsMaterializer materializer = materializer(new FakeServerSettingsRuntime());

        InvalidRuntimeResourceException error = assertThrows(InvalidRuntimeResourceException.class,
            () -> materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni server", "lunare", null))));

        assertEquals("La risorsa \"Impostazioni server\" ha un valore non valido per difficulty.",
            error.getMessage());
    }

    @Test
    void compensationRestoresPreviousResources() throws Exception {
        FakeServerSettingsRuntime runtime = new FakeServerSettingsRuntime();
        ServerSettingsMaterializer materializer = materializer(runtime);
        var prepared = materializer.prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "hard", null)));

        prepared.apply();
        prepared.publish();
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of(settings("server:settings", "Impostazioni", "easy", null)));

        assertEquals("hard", runtime.history.get(0).get("difficulty").getAsString());
        assertEquals("easy", runtime.history.get(1).get("difficulty").getAsString());
    }

    private static RuntimeResourceView settings(String key, String label, String difficulty, String gameMode) {
        JsonObject body = new JsonObject();
        body.addProperty("label", label);
        body.addProperty("difficulty", difficulty);
        if (gameMode != null) body.addProperty("defaultGameMode", gameMode);
        JsonObject rules = new JsonObject();
        rules.addProperty("pvp", true);
        body.add("rules", rules);
        JsonObject operational = new JsonObject();
        operational.addProperty("maxPlayers", 2);
        operational.addProperty("viewDistance", 7);
        operational.addProperty("simulationDistance", 5);
        operational.addProperty("whitelistEnabled", true);
        operational.addProperty("enforceWhitelist", true);
        body.add("operationalSettings", operational);
        return new RuntimeResourceView(key, ServerSettingsMaterializer.RESOURCE_KIND, 1, body, List.of(), List.of());
    }

    private static ServerSettingsMaterializer materializer(ServerSettingsRuntime runtime) {
        return new ServerSettingsMaterializer(runtime, new ImmediateMainThread(), Logger.getAnonymousLogger());
    }

    private static void applyAndPublish(PreparedRuntimeMaterialization prepared) throws Exception {
        prepared.apply();
        prepared.publish();
    }

    private static class FakeServerSettingsRuntime implements ServerSettingsRuntime {
        final List<JsonObject> history = new ArrayList<>();

        @Override public void replace(JsonObject settings) {
            history.add(settings.deepCopy());
        }

        @Override public JsonObject snapshot() {
            return history.isEmpty() ? new JsonObject() : history.get(history.size() - 1).deepCopy();
        }
    }

    private static final class DedicatedMainThread implements MainThread, AutoCloseable {
        private final ExecutorService executor = Executors.newSingleThreadExecutor(task -> {
            Thread thread = new Thread(task);
            thread.setName("paper-main-test");
            return thread;
        });

        @Override public void execute(Runnable task) {
            executor.execute(task);
        }

        @Override public Registration later(long delayTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }

        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }

        @Override public void close() throws InterruptedException {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    private static final class ImmediateMainThread implements MainThread {
        @Override public void execute(Runnable task) {
            task.run();
        }

        @Override public Registration later(long delayTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }

        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
    }
}
