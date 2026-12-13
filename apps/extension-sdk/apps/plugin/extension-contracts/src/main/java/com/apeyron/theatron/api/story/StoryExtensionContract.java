package com.apeyron.theatron.api.story;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/** Versioned, synchronous memory-only Story reads. No writes, subscriptions or provider I/O. */
public interface StoryExtensionContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<StoryExtensionContract> CAPABILITY = new Capability<>("theatron:story", StoryExtensionContract.class);
    String VARIABLE_KIND = "theatron:variable";
    Set<String> VARIABLE_KINDS = Set.of(VARIABLE_KIND,
        variableKind(StoryValues.ValueType.BOOLEAN), variableKind(StoryValues.ValueType.INTEGER),
        variableKind(StoryValues.ValueType.DECIMAL), variableKind(StoryValues.ValueType.ENUM));

    static String variableKind(StoryValues.ValueType type) {
        return VARIABLE_KIND + "." + type.name().toLowerCase(Locale.ROOT);
    }

    /**
     * Reads the committed effective value (including authored defaults) for the current player.
     * Server-scoped variables share their value across players. Typed references must match the
     * active definition; unknown, unavailable or mismatched references throw, never synthesize a value.
     * A snapshot remains immutable, but separate calls need not observe the same revision.
     */
    StoryValues.ValueSnapshot read(UUID playerId, RuntimeResourceReference variable);
}
