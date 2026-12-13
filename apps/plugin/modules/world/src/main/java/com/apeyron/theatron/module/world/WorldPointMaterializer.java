package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;

final class WorldPointMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "theatron:world.point";
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, 1);

    private final WorldPointRuntime runtime;
    private final MainThread mainThread;

    WorldPointMaterializer(WorldPointRuntime runtime, MainThread mainThread) {
        this.runtime = runtime;
        this.mainThread = mainThread;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("world-points", RESOURCE, List.of("world"));
    }

    @Override public java.util.Set<String> referenceKinds() { return java.util.Set.of("theatron:world-point"); }

    @Override public java.util.Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        java.util.Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested) throws Exception {
        var result = new java.util.LinkedHashMap<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String>();
        for (var point : toPoints(resources)) {
            var ref = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:world-point", point.key());
            if (!requested.contains(ref)) continue;
            var source = new JsonObject(); source.addProperty("key", point.key()); source.addProperty("kind", point.kind());
            source.addProperty("world", point.world()); source.addProperty("x", point.x()); source.addProperty("y", point.y()); source.addProperty("z", point.z());
            String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(
                com.apeyron.theatron.api.runtime.CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            result.put(ref, hash);
        }
        return java.util.Map.copyOf(result);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    )
        throws InvalidRuntimeResourceException {
        List<WorldPoint> desired = toPoints(resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "world-points"; }
            @Override public void apply() {}
            @Override public void publish() throws Exception { replaceOnMainThread(desired); }
            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                try {
                    replaceOnMainThread(toPoints(previousResources));
                } catch (InvalidRuntimeResourceException e) {
                    throw new IllegalStateException(e.getMessage(), e);
                }
            }
        };
    }

    private void replaceOnMainThread(List<WorldPoint> points) throws Exception {
        CompletableFuture<Void> applied = new CompletableFuture<>();
        mainThread.execute(() -> {
            try {
                runtime.replaceAll(points);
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

    private static List<WorldPoint> toPoints(List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        java.util.ArrayList<WorldPoint> points = new java.util.ArrayList<>();
        var keys = new java.util.HashSet<String>();
        for (RuntimeResourceView resource : resources) {
            var point = toPoint(resource);
            if (!keys.add(point.key())) throw new InvalidRuntimeResourceException("Duplicate map point identity: " + point.key());
            points.add(point);
        }
        return List.copyOf(points);
    }

    private static WorldPoint toPoint(RuntimeResourceView resource) throws InvalidRuntimeResourceException {
        JsonObject body = resource.body();
        String key = string(body, "key", resource.key());
        String kind = string(body, "kind", "poi");
        if (!kind.equals("spawn") && !kind.equals("poi")) {
            throw new InvalidRuntimeResourceException(
                "Il punto \"" + key + "\" ha un tipo non valido: " + kind + ".");
        }
        return new WorldPoint(
            key,
            kind,
            string(body, "label", key),
            nullableString(body, "world"),
            integer(body, "x", 0),
            integer(body, "z", 0),
            nullableInteger(body, "y"),
            object(body, "config"));
    }

    private static JsonObject object(JsonObject source, String key) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonObject() ? value.getAsJsonObject() : new JsonObject();
    }

    private static String string(JsonObject source, String key, String fallback) {
        JsonElement value = source.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return fallback;
        String raw = value.getAsString();
        return raw.isBlank() ? fallback : raw;
    }

    private static String nullableString(JsonObject source, String key) {
        JsonElement value = source.get(key);
        if (value == null || value.isJsonNull()) return null;
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return null;
        String raw = value.getAsString();
        return raw.isBlank() ? null : raw;
    }

    private static Integer nullableInteger(JsonObject source, String key) {
        JsonElement value = source.get(key);
        if (value == null || value.isJsonNull()) return null;
        try {
            return value.getAsInt();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static int integer(JsonObject source, String key, int fallback) {
        Integer value = nullableInteger(source, key);
        return value == null ? fallback : value;
    }
}
