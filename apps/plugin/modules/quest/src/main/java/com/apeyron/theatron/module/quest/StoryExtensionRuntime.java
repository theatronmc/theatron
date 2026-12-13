package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.story.StoryExternalContract;
import com.apeyron.theatron.api.story.StoryValues;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/** The public read boundary delegates only to the committed in-memory Story projection. */
final class StoryExtensionRuntime implements StoryExtensionContract, StoryExternalContract, AutoCloseable {
    private final StoryValues values;
    private final BooleanSupplier serverThread;
    private volatile boolean closed;

    StoryExtensionRuntime(StoryValues values, BooleanSupplier serverThread) {
        this.values = Objects.requireNonNull(values);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public StoryValues.ValueSnapshot read(UUID playerId, RuntimeResourceReference variable) {
        if (closed || !serverThread.getAsBoolean())
            throw new IllegalStateException("Story extension reads require an active module on the server thread");
        Objects.requireNonNull(variable, "variable");
        if (!VARIABLE_KINDS.contains(variable.kind()))
            throw new IllegalArgumentException("Unsupported Story reference kind: " + variable.kind());
        var snapshot = values.valueFor(playerId, variable.key()).orElseThrow(() ->
            new IllegalArgumentException("Unavailable Story variable: " + variable.key()));
        if (!variable.kind().equals(VARIABLE_KIND) && !variable.kind().equals(StoryExtensionContract.variableKind(snapshot.value().type())))
            throw new IllegalArgumentException("Story variable reference type does not match its definition");
        return snapshot;
    }

    @Override public void close() { closed = true; }

    @Override public StoryValues.Value readExternal(UUID playerId, RuntimeResourceReference binding) {
        if (closed || !serverThread.getAsBoolean())
            throw new IllegalStateException("External Story reads require an active module on the server thread");
        Objects.requireNonNull(binding, "binding");
        var type = values.externalValueType(binding.key()).orElseThrow(() -> new IllegalArgumentException("Unavailable external binding"));
        if (!StoryExternalContract.KINDS.contains(binding.kind())
            || !binding.kind().equals("theatron:external." + type.name().toLowerCase(java.util.Locale.ROOT)))
            throw new IllegalArgumentException("External binding reference type does not match its definition");
        return values.externalValue(playerId, binding.key());
    }
}
