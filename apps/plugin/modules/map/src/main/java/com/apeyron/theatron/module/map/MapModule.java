package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import org.bukkit.Bukkit;
import com.apeyron.theatron.api.world.WorldMapCatalog;
import java.util.concurrent.atomic.AtomicReference;
import org.bukkit.plugin.Plugin;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.world.WorldLoadEvent;
import org.bukkit.event.world.WorldUnloadEvent;

/** Entry point for the map module jar. */
public final class MapModule implements TheatronModule {
    @FunctionalInterface
    interface ProviderPlanner {
        ProviderProbePlan plan(
            ModuleContext context,
            Plugin selectedProvider,
            java.util.function.Consumer<MapProvider> selection
        );
    }

    private final ProviderPlanner providerPlanner;
    private ModuleContext context;
    private MapProvider probedProvider;
    private MapSync sync;
    private MapViewportRuntime viewports;
    private Registration capability;
    private Registration catalogCapability;
    private final AtomicReference<WorldMapCatalog.Snapshot> catalogSnapshot = new AtomicReference<>(WorldMapCatalog.Snapshot.unavailable());

    public MapModule() {
        this((context, selectedProvider, selection) ->
            DynmapProviderProbe.plan(selectedProvider, context.logger(), selection));
    }

    MapModule(ProviderPlanner providerPlanner) {
        this.providerPlanner = java.util.Objects.requireNonNull(providerPlanner);
    }

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        return probeProvider(capability, Bukkit.getPluginManager().getPlugin("dynmap"));
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.DYNMAP_API_V3.equals(capability)) {
            return ProviderProbeResult.failed(
                "Map does not consume provider capability " + capability + ".");
        }
        if (!(probedProvider instanceof DynmapMapProvider provider)
            || provider.selectedPluginForProbe() != selectedProvider) {
            return ProviderProbeResult.failed(
                "The selected Dynmap provider changed; restart before revalidating Map.");
        }
        return DynmapProviderProbe.probe(
            provider.apiForProbe(),
            mapManager(provider),
            Bukkit.getWorlds().stream().map(world -> world.getName()).toList(),
            provider.mapPrefixForProbe());
    }

    @Override
    public ProviderProbePlan planProviderProbe(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.DYNMAP_API_V3.equals(capability)) {
            return ProviderProbePlan.mainThread(() -> ProviderProbeResult.failed(
                "Map does not consume provider capability " + capability + "."));
        }
        return providerPlanner.plan(context, selectedProvider, provider -> probedProvider = provider);
    }

    private static Object mapManager(DynmapMapProvider provider) {
        try {
            return provider.mapManagerForProbe();
        } catch (ReflectiveOperationException | RuntimeException | LinkageError failure) {
            throw new IllegalStateException(failure);
        }
    }

    @Override
    public void onEnable() {
        MapProvider provider = selectedProvider();
        capability = context.capabilities().provide(MapProvider.CAPABILITY, provider);
        MapCatalog catalog = new MapCatalog();
        Bukkit.getWorlds().forEach(world -> catalog.knownWorld(world.getName()));
        catalogCapability = context.capabilities().provide(WorldMapCatalog.CAPABILITY, catalogSnapshot::get);
        viewports = new MapViewportRuntime(provider, context::sendMapBatch, context::send);
        sync = new MapSync(context.logger(), provider, catalog, catalogSnapshot::set, viewports::providerChanged);
        context.frames().on("map.viewport.request", viewports::request);
        context.frames().on("map.viewport.renew", viewports::renew);
        MapControlRuntime controls = new MapControlRuntime(
            provider, context.mainThread(), context::send, sync::resync);
        context.frames().on("map.render.full.start", controls::fullStart);
        context.frames().on("map.render.full.resume", controls::fullResume);
        context.frames().on("map.render.cancel", controls::cancel);
        context.frames().on("map.rendering.pause", controls::pause);
        context.frames().on("map.rendering.resume", controls::resume);
        context.frames().on("link.ready", ignored -> sync.resync());
        context.listeners().register(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void load(WorldLoadEvent event) { catalog.knownWorld(event.getWorld().getName()); sync.resync(); }
            @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
            public void unload(WorldUnloadEvent event) { sync.resync(); }
        });
        sync.start();
        sync.resync();
        context.logger().info("Theatron module enabled: map (" + provider.describe() + ")");
    }

    MapProvider selectedProvider() {
        if (probedProvider == null) {
            throw new IllegalStateException("Dynmap provider was not selected by the compatibility probe");
        }
        return probedProvider;
    }

    @Override
    public void onDisable() {
        if (catalogCapability != null) catalogCapability.close();
        catalogSnapshot.set(WorldMapCatalog.Snapshot.unavailable());
        if (viewports != null) viewports.close();
        if (sync != null) sync.stop();
        if (capability != null) capability.close();
        context.logger().info("Theatron module disabled: map");
    }
}
