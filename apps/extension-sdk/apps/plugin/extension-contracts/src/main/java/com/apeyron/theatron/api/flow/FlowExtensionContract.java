package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import java.util.UUID;
import java.util.function.BiConsumer;

/** Versioned public Flow surface for extension execution; implementations own Bukkit access. */
public interface FlowExtensionContract {
    String VERSION = "1.0.0";
    Capability<FlowExtensionContract> CAPABILITY = new Capability<>("theatron:flow", FlowExtensionContract.class);
    Registration onJoin(BiConsumer<UUID, String> listener);
    void message(UUID playerId, String message);
}
