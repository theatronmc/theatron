package com.apeyron.theatron.api;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import org.bukkit.plugin.Plugin;

/** Stable lifecycle implemented by every Theatron module. */
public interface TheatronModule {
    default void onLoad(ModuleContext context) throws Exception {}
    /** Adapter-owned bounded probe, invoked by the kernel before provider-backed activation. */
    default ProviderProbeResult probeProvider(String capability) {
        return ProviderProbeResult.failed("This module does not implement the requested provider probe.");
    }
    /**
     * Adapter-owned probe for the exact Paper plugin instance selected by the kernel.
     * The legacy overload remains for third-party Runtime Modules built before provider selection.
     */
    default ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        return probeProvider(capability);
    }
    /**
     * Plans a provider probe whose optional preparation is run off-main by the kernel and whose
     * verification is run on Paper's main thread. Existing modules remain main-thread-only.
     */
    default ProviderProbePlan planProviderProbe(String capability, Plugin selectedProvider) {
        return ProviderProbePlan.mainThread(() -> probeProvider(capability, selectedProvider));
    }
    default void onEnable() throws Exception {}
    default void onDisable() throws Exception {}
}
