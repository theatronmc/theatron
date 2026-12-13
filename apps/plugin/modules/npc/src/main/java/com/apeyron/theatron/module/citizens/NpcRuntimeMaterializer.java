package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.npc.NpcDeploymentParser;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.logging.Level;
import java.util.logging.Logger;

final class NpcRuntimeMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "npc";
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, 2);

    private final NpcProvider provider;
    private final MainThread mainThread;
    private final Logger logger;

    NpcRuntimeMaterializer(NpcProvider provider, MainThread mainThread) {
        this(provider, mainThread, null);
    }

    NpcRuntimeMaterializer(NpcProvider provider, MainThread mainThread, Logger logger) {
        this.provider = provider;
        this.mainThread = mainThread;
        this.logger = logger;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("npc-runtime", RESOURCE, List.of("npc"));
    }

    @Override public java.util.Set<String> referenceKinds() { return java.util.Set.of(com.apeyron.theatron.api.npc.NpcEffectsContract.NPC_KIND); }
    @Override public java.util.Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        java.util.Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested) throws Exception {
        var result = new java.util.LinkedHashMap<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String>();
        for (var placement : deployment(resources).placements()) {
            var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference(com.apeyron.theatron.api.npc.NpcEffectsContract.NPC_KIND, placement.key());
            if (!requested.contains(reference)) continue;
            var source = new JsonObject(); source.addProperty("key", placement.key()); source.addProperty("definitionKey", placement.definitionKey());
            result.put(reference, java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(
                com.apeyron.theatron.api.runtime.CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8))));
        }
        return java.util.Map.copyOf(result);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    )
        throws InvalidRuntimeResourceException {
        NpcProvider.Deployment desired = deployment(resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "npc-runtime"; }
            @Override public void apply() {}
            @Override public void publish() throws Exception {
                try {
                    replaceOnMainThread(desired);
                } catch (Exception error) {
                    if (logger != null) logger.log(Level.SEVERE, "Citizens NPC runtime application failed", error);
                    throw new InvalidRuntimeResourceException(
                        "Impossibile applicare gli NPC con Citizens: " + failureMessage(error));
                }
            }
            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                replaceOnMainThread(deployment(previousResources));
            }
        };
    }

    private void replaceOnMainThread(NpcProvider.Deployment deployment) throws Exception {
        CompletableFuture<Void> applied = new CompletableFuture<>();
        mainThread.execute(() -> {
            try {
                provider.replace(deployment);
                applied.complete(null);
            } catch (Throwable error) {
                applied.completeExceptionally(error);
            }
        });
        try {
            applied.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw e;
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception exception) throw exception;
            if (cause instanceof Error error) throw error;
            throw new RuntimeException(cause);
        }
    }

    private static NpcProvider.Deployment deployment(List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        try {
            return NpcDeploymentParser.parse(payload(resources));
        } catch (RuntimeException e) {
            String label = resources.isEmpty() ? "NPC" : labelOf(resources.get(0));
            throw new InvalidRuntimeResourceException(
                "La risorsa NPC \"" + label + "\" non e valida: " + e.getMessage() + ".");
        }
    }

    private static JsonObject payload(List<RuntimeResourceView> resources) {
        JsonObject payload = new JsonObject();
        payload.addProperty("schemaVersion", 1);
        payload.addProperty("replace", true);
        JsonArray definitions = new JsonArray();
        JsonArray placements = new JsonArray();
        for (RuntimeResourceView resource : resources) {
            JsonObject body = resource.body();
            if (body.has("entityType")) definitions.add(body);
            else if (body.has("definitionKey")) placements.add(placement(body, resource.key()));
            else throw new IllegalArgumentException("NPC resource must be a definition or placement");
        }
        payload.add("definitions", definitions);
        payload.add("placements", placements);
        return payload;
    }

    private static JsonObject placement(JsonObject body, String fallbackKey) {
        JsonObject out = body.deepCopy();
        if (!out.has("key")) out.addProperty("key", fallbackKey);
        if (!out.has("worldKey")) out.addProperty("worldKey", string(out, "world", "world"));
        if (!out.has("position")) {
            JsonObject position = new JsonObject();
            position.addProperty("x", number(out, "x", 0));
            if (out.has("y") && !out.get("y").isJsonNull()) position.addProperty("y", number(out, "y", 64));
            position.addProperty("z", number(out, "z", 0));
            position.addProperty("yaw", number(out, "yaw", 0));
            position.addProperty("pitch", number(out, "pitch", 0));
            out.add("position", position);
        } else if (out.get("position").isJsonObject()) {
            JsonObject position = out.getAsJsonObject("position");
            if (!position.has("yaw")) position.addProperty("yaw", number(out, "yaw", 0));
            if (!position.has("pitch")) position.addProperty("pitch", number(out, "pitch", 0));
        }
        if (!out.has("overrides")) out.add("overrides", new JsonObject());
        return out;
    }

    private static String failureMessage(Throwable error) {
        Throwable current = error;
        while (current.getCause() != null && current.getCause() != current) current = current.getCause();
        String message = current.getMessage();
        return message == null || message.isBlank() ? current.getClass().getSimpleName() : message;
    }

    private static String labelOf(RuntimeResourceView resource) {
        JsonElement label = resource.body().get("label");
        if (label != null && label.isJsonPrimitive() && label.getAsJsonPrimitive().isString()
            && !label.getAsString().isBlank()) return label.getAsString();
        return resource.key();
    }

    private static String string(JsonObject source, String key, String fallback) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
            ? value.getAsString()
            : fallback;
    }

    private static double number(JsonObject source, String key, double fallback) {
        try {
            JsonElement value = source.get(key);
            return value == null || value.isJsonNull() ? fallback : value.getAsDouble();
        } catch (RuntimeException e) {
            return fallback;
        }
    }
}
