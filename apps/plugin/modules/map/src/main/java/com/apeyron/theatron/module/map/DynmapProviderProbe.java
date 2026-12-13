package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;
import java.util.logging.Logger;
import java.util.function.Consumer;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;
import org.dynmap.DynmapCommonAPI;

/** Bounded, read-only compatibility rehearsal for the Dynmap surfaces consumed by Map. */
final class DynmapProviderProbe {
    private DynmapProviderProbe() {}

    static ProviderProbePlan plan(
        Plugin dynmap,
        Logger logger,
        Consumer<MapProvider> selection
    ) {
        if (dynmap == null) {
            return failedPlan("Dynmap is not installed.");
        }
        if (!dynmap.isEnabled()) {
            return failedPlan("The selected Dynmap provider is disabled.");
        }
        if (!(dynmap instanceof DynmapCommonAPI)) {
            return failedPlan("The selected Dynmap plugin does not expose Dynmap API v3.");
        }
        Path dataFolder = dynmap.getDataFolder().toPath();
        return ProviderProbePlan.async(() -> {
            DynmapMapProvider.DynmapConfig config =
                DynmapMapProvider.readConfiguration(dataFolder, logger);
            return () -> verifyPrepared(dynmap, config, selection);
        });
    }

    private static ProviderProbePlan failedPlan(String reason) {
        return ProviderProbePlan.mainThread(() -> ProviderProbeResult.failed(reason));
    }

    private static ProviderProbeResult verifyPrepared(
        Plugin dynmap,
        DynmapMapProvider.DynmapConfig config,
        Consumer<MapProvider> selection
    ) {
        if (!dynmap.isEnabled()) {
            return ProviderProbeResult.failed("The selected Dynmap provider is disabled.");
        }
        if (!(dynmap instanceof DynmapCommonAPI)) {
            return ProviderProbeResult.failed(
                "The selected Dynmap plugin does not expose Dynmap API v3.");
        }
        if (config == null) {
            return ProviderProbeResult.failed(
                "Dynmap configuration does not expose a usable flat map.");
        }
        try {
            DynmapMapProvider provider = DynmapMapProvider.fromPrepared(dynmap, config);
            List<String> worlds = Bukkit.getWorlds().stream().map(world -> world.getName()).toList();
            ProviderProbeResult result = probe(
                provider.apiForProbe(), provider.mapManagerForProbe(), worlds,
                provider.mapPrefixForProbe());
            if (result.usable()) selection.accept(provider);
            return result;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError failure) {
            String message = failure.getMessage();
            return ProviderProbeResult.failed(failure.getClass().getSimpleName()
                + (message == null || message.isBlank() ? "" : ": " + message));
        }
    }

    static ProviderProbeResult probe(
        DynmapCommonAPI api,
        Object mapManager,
        Collection<String> loadedWorlds,
        String mapPrefix
    ) {
        if (api == null) return ProviderProbeResult.failed("Dynmap API is unavailable.");
        if (mapManager == null) return ProviderProbeResult.failed("Dynmap map manager is unavailable.");
        try {
            String version = api.getDynmapCoreVersion();
            if (version == null || version.isBlank()) {
                return ProviderProbeResult.failed("Dynmap API did not report a core version.");
            }
            api.getPauseFullRadiusRenders();
            api.getPauseUpdateRenders();

            for (String world : loadedWorlds) {
                if (DynmapMapProvider.hasMapPrefix(mapManager, world, mapPrefix)) {
                    return ProviderProbeResult.passed();
                }
            }
            return ProviderProbeResult.failed(
                "Dynmap has no configured world exposing the selected map interface.");
        } catch (ReflectiveOperationException | RuntimeException | LinkageError failure) {
            String message = failure.getMessage();
            return ProviderProbeResult.failed(failure.getClass().getSimpleName()
                + (message == null || message.isBlank() ? "" : ": " + message));
        }
    }

}
