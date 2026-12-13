package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import com.apeyron.theatron.api.npc.NpcActivityLifecycle;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;

/** Citizens-owned implementation of the provider-neutral NPC Definition v2 port. */
public final class CitizensModule implements TheatronModule {
    private ModuleContext context;
    private CitizensV2Provider provider;
    private NpcCapabilityReporter reporter;
    private Registration providerRegistration;
    private Registration activityLifecycleRegistration;
    private Registration effectsRegistration;
    private CitizensNpcRenderTargets renderTargets;
    private Registration renderTargetRegistration;
    private Registration catalogRegistration;
    private Registration adminClearRegistration;
    private Registration adminRemoveRegistration;
    private Registration wanderRegistration;
    private Registration listenerRegistration;
    private Registration runtimeMaterializerRegistration;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        return probeProvider(capability, Bukkit.getPluginManager().getPlugin("Citizens"));
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.CITIZENS_API_V2.equals(capability)) {
            return ProviderProbeResult.failed("NPC does not consume provider capability " + capability + ".");
        }
        return CitizensProviderProbe.probe(selectedProvider);
    }

    @Override
    public void onEnable() {
        NpcEntityTypeCatalog.assertSupportedByPaperRuntime();
        Plugin kernel = Bukkit.getPluginManager().getPlugin("Theatron");
        if (kernel == null) throw new IllegalStateException("Theatron kernel plugin unavailable");
        ConversationProvider conversations = context.capabilities().find(ConversationProvider.CAPABILITY)
            .orElseThrow(() -> new IllegalStateException("Theatron conversation capability unavailable"));
        provider = new CitizensV2Provider(kernel, context.dataFolder(), conversations,
            () -> context.capabilities().find(FlowTriggerRuntime.CAPABILITY).orElse(null),
            () -> context.capabilities().find(com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY).orElse(null),
            () -> context.capabilities().find(com.apeyron.theatron.api.world.WorldPointRuntime.CAPABILITY).orElse(null));
        renderTargets = new CitizensNpcRenderTargets(context.mainThread(), provider);
        provider.setRenderTargetInvalidator(renderTargets::invalidate);
        listenerRegistration = context.listeners().register(provider);
        providerRegistration = context.capabilities().provide(NpcProvider.CAPABILITY, provider);
        effectsRegistration = context.capabilities().provide(com.apeyron.theatron.api.npc.NpcEffectsContract.CAPABILITY, provider);
        activityLifecycleRegistration = context.capabilities().provide(NpcActivityLifecycle.CAPABILITY, provider);
        renderTargetRegistration = context.capabilities().provide(
            NpcRenderTargetProvider.CAPABILITY, renderTargets);
        runtimeMaterializerRegistration = context.runtimeMaterializers().register(
            new NpcRuntimeMaterializer(provider, context.mainThread(), context.logger()));
        reporter = new NpcCapabilityReporter(context, provider.describe());
        catalogRegistration = context.frames().on("npc.capabilities.request", ignored -> reporter.report());
        // The kernel owns /theatron npc. These local frames keep that legacy command surface
        // pointed at the same v2 registry that dashboard publishes use.
        adminClearRegistration = context.frames().on("npc.admin.clear", ignored -> clearFromOperator());
        adminRemoveRegistration = context.frames().on("npc.admin.remove", this::removeFromOperator);
        wanderRegistration = context.mainThread().repeating(20, 20, provider::tick);
        reporter.report();
        // Protected runtime restore is driven only by the active sealed deployment.
        context.logger().info("Theatron Citizens module enabled: " + provider.describe());
    }

    private void clearFromOperator() {
        int removed = provider.removeAll();
        context.logger().info("NPC v2 operator clear: removed=" + removed);
    }

    private void removeFromOperator(JsonObject payload) {
        if (!payload.has("placementKey") || !payload.get("placementKey").isJsonPrimitive()) return;
        String placementKey = payload.get("placementKey").getAsString();
        if (!provider.remove(placementKey)) return;
        context.logger().info("NPC v2 operator remove: " + placementKey);
    }

    @Override
    public void onDisable() {
        // Revoke the public snapshot seam before any Citizens entity can be suspended.
        if (renderTargetRegistration != null) {
            renderTargetRegistration.close(); renderTargetRegistration = null;
        }
        if (renderTargets != null) {
            renderTargets.close(); renderTargets = null;
        }
        if (provider != null) provider.setRenderTargetInvalidator(null);
        if (wanderRegistration != null) { wanderRegistration.close(); wanderRegistration = null; }
        if (listenerRegistration != null) { listenerRegistration.close(); listenerRegistration = null; }
        if (runtimeMaterializerRegistration != null) {
            runtimeMaterializerRegistration.close(); runtimeMaterializerRegistration = null;
        }
        if (catalogRegistration != null) { catalogRegistration.close(); catalogRegistration = null; }
        if (adminClearRegistration != null) { adminClearRegistration.close(); adminClearRegistration = null; }
        if (adminRemoveRegistration != null) { adminRemoveRegistration.close(); adminRemoveRegistration = null; }
        if (effectsRegistration != null) { effectsRegistration.close(); effectsRegistration = null; }
        if (activityLifecycleRegistration != null) { activityLifecycleRegistration.close(); activityLifecycleRegistration = null; }
        if (providerRegistration != null) { providerRegistration.close(); providerRegistration = null; }
        if (provider != null) provider.suspend();
        context.logger().info("Theatron Citizens module disabled");
    }
}
