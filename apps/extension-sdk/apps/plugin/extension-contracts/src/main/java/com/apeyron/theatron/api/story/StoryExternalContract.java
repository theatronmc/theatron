package com.apeyron.theatron.api.story;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.Set;
import java.util.UUID;

/** Server-thread reads of authored external bindings through the module's bounded provider circuit. */
public interface StoryExternalContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<StoryExternalContract> CAPABILITY = new Capability<>("theatron:story-external", StoryExternalContract.class);
    Set<String> KINDS = Set.of("theatron:external.boolean", "theatron:external.integer", "theatron:external.decimal");
    /** Preserves the Story module's false/zero fallback for an unavailable configured provider. */
    StoryValues.Value readExternal(UUID playerId, RuntimeResourceReference binding);
}
