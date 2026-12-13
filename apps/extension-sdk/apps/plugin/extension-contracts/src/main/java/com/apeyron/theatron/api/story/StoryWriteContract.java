package com.apeyron.theatron.api.story;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** The module owns submission identity and durable completion; callers cannot replay an operation. */
public interface StoryWriteContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<StoryWriteContract> CAPABILITY = new Capability<>("theatron:story-writes", StoryWriteContract.class);

    record Request(UUID playerId, RuntimeResourceReference variable,
                   StoryState.MutationOperation operation, StoryValues.Value operand) implements EffectRequest {
        public Request {
            Objects.requireNonNull(variable, "variable");
            Objects.requireNonNull(operation, "operation");
            Objects.requireNonNull(operand, "operand");
        }
    }

    /** Completion means the transaction and committed read projection have completed. No automatic retry. */
    EffectOperation<StoryState.MutationResult> submit(Request request);
}
