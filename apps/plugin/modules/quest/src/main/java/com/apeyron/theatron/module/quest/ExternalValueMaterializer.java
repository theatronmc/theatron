package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.*;

final class ExternalValueMaterializer implements RuntimeMaterializer {
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind("external-value", 1);
    private final ExternalValueRuntime runtime;
    ExternalValueMaterializer(ExternalValueRuntime runtime) { this.runtime = runtime; }
    @Override public RuntimeMaterializerDescriptor descriptor() { return new RuntimeMaterializerDescriptor("external-values", RESOURCE, List.of("story-state")); }
    @Override public Set<String> referenceKinds() { return com.apeyron.theatron.api.story.StoryExternalContract.KINDS; }
    @Override public Map<RuntimeResourceReference, String> resolveReferences(RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources, Set<RuntimeResourceReference> requested) throws Exception {
        parse(resources);
        Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
        for (RuntimeResourceView resource : resources) {
            JsonObject body = resource.body();
            String key = body.remove("externalKey").getAsString();
            RuntimeResourceReference reference = new RuntimeResourceReference("theatron:external." + body.get("type").getAsString(), key);
            if (!requested.contains(reference)) continue;
            JsonObject source = new JsonObject();
            source.addProperty("key", key); source.addProperty("schemaVersion", resource.schemaVersion()); source.add("body", body);
            String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                .digest(CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            result.put(reference, hash);
        }
        return Map.copyOf(result);
    }
    @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        Map<String, ExternalValueRuntime.Definition> desired = parse(resources);
        return new PreparedRuntimeMaterialization() {
            private Map<String, ExternalValueRuntime.Definition> previous;
            @Override public String id() { return "external-values"; }
            @Override public void apply() { previous = runtime.definitions(); }
            @Override public void publish() { runtime.activate(desired); }
            @Override public void compensate(RuntimeMaterializationContext previousContext, List<RuntimeResourceView> previousResources) { runtime.activate(previous); }
        };
    }
    private static Map<String, ExternalValueRuntime.Definition> parse(List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
        Map<String, ExternalValueRuntime.Definition> out = new LinkedHashMap<>();
        for (RuntimeResourceView resource : resources) {
            JsonObject body = resource.body(); String key = string(resource, body, "externalKey");
            StoryValues.ValueType type;
            StoryValues.Scope scope;
            try { type = StoryValues.ValueType.valueOf(string(resource, body, "type").toUpperCase()); scope = StoryValues.Scope.valueOf(string(resource, body, "scope").toUpperCase()); }
            catch (IllegalArgumentException error) { throw invalid(resource, "dichiara type o scope non supportato"); }
            if (type == StoryValues.ValueType.ENUM) throw invalid(resource, "usa il tipo enum non supportato");
            String papiToken = string(resource, body, "papiToken");
            if (!papiToken.matches("%[^%\\r\\n]{1,126}%")) throw invalid(resource, "dichiara un token PAPI non valido");
            if (out.putIfAbsent(key, new ExternalValueRuntime.Definition(key, type, scope, papiToken)) != null) throw invalid(resource, "duplica " + key);
        }
        return Map.copyOf(out);
    }
    private static String string(RuntimeResourceView resource, JsonObject body, String key) throws InvalidRuntimeResourceException { JsonElement value = body.get(key); if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString() || value.getAsString().isBlank()) throw invalid(resource, "non dichiara " + key); return value.getAsString(); }
    private static InvalidRuntimeResourceException invalid(RuntimeResourceView resource, String message) { return new InvalidRuntimeResourceException("L'External Value \"" + resource.key() + "\" " + message + "."); }
}
