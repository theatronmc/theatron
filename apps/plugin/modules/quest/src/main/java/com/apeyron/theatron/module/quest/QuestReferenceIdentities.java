package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestReadContract;
import com.apeyron.theatron.api.quest.QuestRewardContract;
import com.apeyron.theatron.api.runtime.CanonicalJson;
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

final class QuestReferenceIdentities {
    private QuestReferenceIdentities() {}
    private static String hash(JsonObject source) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(CanonicalJson.serialize(source).getBytes(StandardCharsets.UTF_8)));
    }
    static Map<RuntimeResourceReference, String> resolve(List<RuntimeResourceView> resources,
        Set<RuntimeResourceReference> requested) throws Exception {
        Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
        for (var resource : resources) {
            JsonObject body = resource.body();
            String key = body.get("questKey").getAsString();
            var reference = new RuntimeResourceReference(QuestReadContract.QUEST_KIND, key);
            for (var raw : body.getAsJsonObject("completionPlan").getAsJsonArray("actions")) {
                var action = raw.getAsJsonObject();
                if (!Set.of("action.quest-reward-item", "action.quest-reward-experience").contains(action.get("nodeType").getAsString())) continue;
                var reward = new RuntimeResourceReference(QuestRewardContract.REWARD_KIND,
                    QuestRewardContract.referenceKey(key, action.get("key").getAsString()));
                if (!requested.contains(reward)) continue;
                var source = new JsonObject(); source.addProperty("questKey", key);
                source.add("storyNamespace", body.get("storyNamespace")); source.add("action", action);
                if (result.putIfAbsent(reward, hash(source)) != null) throw new IllegalArgumentException("Duplicate Quest reward reference");
            }
            if (!requested.contains(reference)) continue;
            JsonObject source = new JsonObject();
            source.addProperty("key", key); source.addProperty("schemaVersion", resource.schemaVersion());
            source.add("storyNamespace", body.remove("storyNamespace"));
            body.remove("questKey"); source.add("body", body);
            String hash = hash(source);
            if (result.putIfAbsent(reference, hash) != null) throw new IllegalArgumentException("Duplicate Quest reference");
        }
        return Map.copyOf(result);
    }
}
