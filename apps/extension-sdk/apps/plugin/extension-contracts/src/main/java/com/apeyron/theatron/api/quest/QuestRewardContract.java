package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Selects a reward from an already committed Quest plan. Callers cannot supply reward payloads. */
public interface QuestRewardContract extends AtMostOnceModuleContract {
    String REWARD_KIND = "theatron:quest-reward";
    String VERSION = "1.0.0";
    Capability<QuestRewardContract> CAPABILITY = new Capability<>("theatron:quest-rewards", QuestRewardContract.class);

    record Request(UUID playerId, RuntimeResourceReference quest, String completionId, RuntimeResourceReference reward) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(quest, "quest");
            if (completionId == null || completionId.isBlank() || completionId.length() > 128)
                throw new IllegalArgumentException("Completion identity required");
            Objects.requireNonNull(reward, "reward");
        }
    }

    /** Stable reference identity; reward contents are frozen separately by publication. */
    static String referenceKey(String questKey, String actionKey) {
        try {
            var source = new com.google.gson.JsonArray(); source.add(questKey); source.add(actionKey);
            return "reward:" + java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                .digest(com.apeyron.theatron.api.runtime.CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    /** Acceptance means durable authorization, not that an offline player has already received the reward. */
    EffectOperation<QuestCompletionRewardDelivery.DispatchResult> submit(Request request);
}
