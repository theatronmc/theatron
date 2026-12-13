package com.apeyron.theatron.module.rules;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.rules.ServerSettingsRuntime;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.logging.Level;
import java.util.logging.Logger;

final class ServerSettingsMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "server-settings";
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, 1);
    private static final Set<String> DIFFICULTIES = Set.of("peaceful", "easy", "normal", "hard");
    private static final Set<String> GAME_MODES = Set.of("survival", "creative", "adventure", "spectator");

    private final ServerSettingsRuntime runtime;
    private final MainThread mainThread;
    private final Logger logger;

    ServerSettingsMaterializer(ServerSettingsRuntime runtime, MainThread mainThread, Logger logger) {
        this.runtime = runtime;
        this.mainThread = mainThread;
        this.logger = logger;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("server-settings", RESOURCE, List.of("server-settings"));
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws InvalidRuntimeResourceException {
        JsonObject desired = merge(resources);
        JsonObject previous = runtime.snapshot();
        validate(resources, desired);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "server-settings"; }
            @Override public void apply() {}
            @Override public void publish() throws Exception { applySettings(desired); }
            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                applySettings(previousResources.isEmpty() ? previous : merge(previousResources));
            }
        };
    }

    private void applySettings(JsonObject settings) throws InvalidRuntimeResourceException {
        try {
            replaceOnMainThread(settings);
        } catch (Exception error) {
            logger.log(Level.SEVERE, "Server settings runtime application failed", error);
            throw new InvalidRuntimeResourceException(
                "Impossibile applicare le impostazioni server: " + failureMessage(error));
        }
    }

    private void replaceOnMainThread(JsonObject settings) throws Exception {
        CompletableFuture<Void> applied = new CompletableFuture<>();
        mainThread.execute(() -> {
            try {
                runtime.replace(settings);
                applied.complete(null);
            } catch (Throwable error) {
                applied.completeExceptionally(error);
            }
        });
        try {
            applied.get();
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw error;
        } catch (ExecutionException error) {
            Throwable cause = error.getCause();
            if (cause instanceof Exception exception) throw exception;
            if (cause instanceof Error fatal) throw fatal;
            throw new RuntimeException(cause);
        }
    }

    private static String failureMessage(Throwable error) {
        Throwable current = error;
        while (current.getCause() != null && current.getCause() != current) current = current.getCause();
        String message = current.getMessage();
        return message == null || message.isBlank() ? current.getClass().getSimpleName() : message;
    }

    private static JsonObject merge(List<RuntimeResourceView> resources) {
        JsonObject merged = new JsonObject();
        for (RuntimeResourceView resource : resources) {
            for (var entry : resource.body().entrySet()) merged.add(entry.getKey(), entry.getValue().deepCopy());
        }
        return merged;
    }

    private static void validate(List<RuntimeResourceView> resources, JsonObject settings)
        throws InvalidRuntimeResourceException {
        String label = resources.isEmpty() ? "Impostazioni server" : labelOf(resources.get(0));
        validateEnum(settings, "difficulty", DIFFICULTIES, label);
        validateEnum(settings, "defaultGameMode", GAME_MODES, label);
    }

    private static void validateEnum(JsonObject settings, String key, Set<String> allowed, String label)
        throws InvalidRuntimeResourceException {
        JsonElement value = settings.get(key);
        if (value == null || value.isJsonNull()) return;
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new InvalidRuntimeResourceException(
                "La risorsa \"" + label + "\" ha un valore non valido per " + key + ".");
        }
        String normalized = value.getAsString().toLowerCase(Locale.ROOT);
        if (!allowed.contains(normalized)) {
            throw new InvalidRuntimeResourceException(
                "La risorsa \"" + label + "\" ha un valore non valido per " + key + ".");
        }
    }

    private static String labelOf(RuntimeResourceView resource) {
        JsonObject body = resource.body();
        JsonElement label = body.get("label");
        if (label != null && label.isJsonPrimitive() && label.getAsJsonPrimitive().isString()
            && !label.getAsString().isBlank()) {
            return label.getAsString();
        }
        return resource.key();
    }
}
