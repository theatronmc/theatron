package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.permission.PermissionRoleResolver;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.region.RegionProvider;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.bukkit.plugin.Plugin;

/** Entry point for the regions module jar. */
public final class RegionsModule implements TheatronModule {
    private ModuleContext context;
    private RegionRuntime runtime;
    private RegionReadRuntime regionReads;
    private RegionEventsRuntime regionEvents;
    private Registration regionReadBinding;
    private WorldGuardRegionIntegration worldGuard;
    private final List<Registration> registrations = new ArrayList<>();

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        return switch (capability) {
            case ProviderCapabilities.WORLD_EDIT_API_V7 -> RegionsProviderProbe.worldEdit();
            case ProviderCapabilities.WORLD_GUARD_API_V7 -> RegionsProviderProbe.worldGuard();
            default -> ProviderProbeResult.failed(
                "Regions does not consume provider capability " + capability + ".");
        };
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (selectedProvider == null || !selectedProvider.isEnabled()) {
            return ProviderProbeResult.failed("The selected Regions provider is unavailable.");
        }
        return switch (capability) {
            case ProviderCapabilities.WORLD_EDIT_API_V7 ->
                selectedProviderMatches(selectedProvider, List.of("WorldEdit", "FastAsyncWorldEdit"))
                    ? RegionsProviderProbe.worldEdit()
                    : ProviderProbeResult.failed("The selected plugin does not provide WorldEdit API v7.");
            case ProviderCapabilities.WORLD_GUARD_API_V7 ->
                selectedProviderMatches(selectedProvider, List.of("WorldGuard"))
                    ? RegionsProviderProbe.worldGuard()
                    : ProviderProbeResult.failed("The selected plugin does not provide WorldGuard API v7.");
            default -> ProviderProbeResult.failed(
                "Regions does not consume provider capability " + capability + ".");
        };
    }

    private static boolean selectedProviderMatches(Plugin plugin, List<String> accepted) {
        var names = new java.util.HashSet<String>();
        names.add(plugin.getPluginMeta().getName().toLowerCase(java.util.Locale.ROOT));
        plugin.getPluginMeta().getProvidedPlugins().stream()
            .map(value -> value.toLowerCase(java.util.Locale.ROOT)).forEach(names::add);
        return accepted.stream().map(value -> value.toLowerCase(java.util.Locale.ROOT))
            .anyMatch(names::contains);
    }

    @Override
    public void onEnable() {
        AtomicReference<NpcProvider> npcs = new AtomicReference<>();
        AtomicReference<PermissionRoleResolver> roleResolver = new AtomicReference<>();
        worldGuard = new WorldGuardRegionIntegration(context);
        worldGuard.enable();
        RegionProvider provider = worldGuard.provider();
        RegionPopulator populations = new RegionPopulator(context.logger(), npcs::get);
        runtime = new RegionRuntime(context.logger(), populations, provider);
        registrations.add(context.capabilities().provide(
            com.apeyron.theatron.api.region.RuntimeRegionRuntime.CAPABILITY, runtime));
        regionReads = new RegionReadRuntime(runtime::regionKeyForResource, runtime::containing, id -> {
            var world = org.bukkit.Bukkit.getWorld(id);
            return world == null ? null : world.getName();
        }, org.bukkit.Bukkit::isPrimaryThread);
        regionReadBinding = context.capabilities().provide(
            com.apeyron.theatron.api.region.RegionReadContract.CAPABILITY, regionReads);
        regionEvents = new RegionEventsRuntime(runtime::resourceKeyForRegion, name -> {
            var world = org.bukkit.Bukkit.getWorld(name);
            return world == null ? null : world.getUID();
        }, org.bukkit.Bukkit::isPrimaryThread, context.logger());
        registrations.add(runtime.onMembership(regionEvents::membership));
        registrations.add(context.capabilities().provide(
            com.apeyron.theatron.api.region.RegionEventsContract.CAPABILITY, regionEvents));
        registrations.add(context.runtimeMaterializers().register(
            new RegionMaterializer(runtime, provider, context.mainThread())));
        RegionAuthorization authorization = new RegionAuthorizationService(
            runtime::permissionRulesAt, roleResolver::get, provider::nativeAllows);
        registrations.add(context.listeners().register(
            new RegionListener(runtime, authorization, context.logger())));
        registrations.add(context.capabilities().watch(NpcProvider.CAPABILITY, npcProvider -> {
            npcs.set(npcProvider);
            populations.refreshProvider();
        }, () -> npcs.set(null)));
        registrations.add(context.capabilities().watch(ContentProvider.CAPABILITY, runtime::bindContentProvider,
            () -> runtime.bindContentProvider(null)));
        registrations.add(context.capabilities().watch(
            PermissionRoleResolver.CAPABILITY, roleResolver::set, () -> roleResolver.set(null)));
        registrations.add(context.mainThread().repeating(
            RegionRuntime.TICK_PERIOD, RegionRuntime.TICK_PERIOD, runtime::tick));
        context.logger().info("Theatron module enabled: regions");
    }

    @Override
    public void onDisable() {
        if (regionEvents != null) { regionEvents.close(); regionEvents = null; }
        if (regionReads != null) { regionReads.close(); regionReads = null; }
        if (regionReadBinding != null) { regionReadBinding.close(); regionReadBinding = null; }
        if (runtime != null) runtime.close();
        for (int index = registrations.size() - 1; index >= 0; index--) {
            registrations.get(index).close();
        }
        registrations.clear();
        if (worldGuard != null) {
            worldGuard.disable();
            worldGuard = null;
        }
        context.logger().info("Theatron module disabled: regions");
    }
}
