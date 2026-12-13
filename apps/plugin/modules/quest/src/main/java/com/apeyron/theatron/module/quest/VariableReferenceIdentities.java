package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Same semantic projection as cloud variable freezing; no current Story State values are read. */
final class VariableReferenceIdentities {
    static final String KIND = StoryExtensionContract.VARIABLE_KIND;
    static final Set<String> KINDS = StoryExtensionContract.VARIABLE_KINDS;
    private VariableReferenceIdentities() {}

    static Map<RuntimeResourceReference, String> resolve(List<RuntimeResourceView> resources,
        Set<RuntimeResourceReference> requested) throws Exception {
        Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
        Map<String, List<RuntimeResourceReference>> wanted = new LinkedHashMap<>();
        requested.stream().filter(ref -> KINDS.contains(ref.kind())).forEach(ref ->
            wanted.computeIfAbsent(ref.key(), ignored -> new java.util.ArrayList<>()).add(ref));
        for (var resource : resources) {
            JsonObject body = resource.body();
            String key = body.get("variableKey").getAsString();
            var references = wanted.get(key);
            if (references == null) continue;
            String type = body.get("type").getAsString();
            JsonObject source = new JsonObject();
            source.addProperty("key", key); source.addProperty("schemaVersion", resource.schemaVersion());
            source.add("storyNamespace", body.remove("storyNamespace"));
            body.remove("variableKey"); source.add("body", body);
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(CanonicalJson.serialize(source).getBytes(StandardCharsets.UTF_8)));
            for (var reference : references) {
                if (!reference.kind().equals(KIND) && !reference.kind().equals(KIND + "." + type)) continue;
                if (result.putIfAbsent(reference, hash) != null) throw new IllegalArgumentException("Duplicate variable reference");
            }
        }
        return Map.copyOf(result);
    }
}
