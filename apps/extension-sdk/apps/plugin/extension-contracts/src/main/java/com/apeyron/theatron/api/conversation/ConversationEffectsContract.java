package com.apeyron.theatron.api.conversation;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Completion follows the dialogue session, including its actions and final player confirmation. */
public interface ConversationEffectsContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    String CONVERSATION_KIND = "theatron:conversation";
    Capability<ConversationEffectsContract> CAPABILITY = new Capability<>("theatron:conversation-effects", ConversationEffectsContract.class);
    enum Result { COMPLETED, INTERRUPTED, REJECTED }
    record Request(UUID playerId, RuntimeResourceReference conversation, String speaker, String anchorKey, WorldLocation location) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId); Objects.requireNonNull(conversation); Objects.requireNonNull(location);
            if (!CONVERSATION_KIND.equals(conversation.kind())) throw new IllegalArgumentException("Conversation reference required");
            if (speaker == null || speaker.length() > 256 || anchorKey == null || anchorKey.isBlank() || anchorKey.length() > 512)
                throw new IllegalArgumentException("Invalid conversation speaker or anchor");
        }
    }
    EffectOperation<Result> submit(Request request);
}
