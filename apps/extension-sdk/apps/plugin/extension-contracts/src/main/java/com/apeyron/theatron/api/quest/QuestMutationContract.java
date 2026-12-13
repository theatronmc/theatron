package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Apply only the Story change declared by a committed Quest, with its durable operation identity. */
public interface QuestMutationContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<QuestMutationContract> CAPABILITY = new Capability<>("theatron:quest-mutations", QuestMutationContract.class);
    record Request(UUID playerId, RuntimeResourceReference quest, String completionId, String actionKey,
                   RuntimeResourceReference variable, RuntimeResourceReference source) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId); Objects.requireNonNull(quest); Objects.requireNonNull(variable);
            if (completionId == null || completionId.isBlank() || completionId.length() > 128
                || actionKey == null || actionKey.isBlank() || actionKey.length() > 256) throw new IllegalArgumentException("Invalid committed Quest change");
        }
    }
    EffectOperation<Boolean> submit(Request request);
}
