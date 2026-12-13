package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;

/** Entry point for the canary module jar. */
public final class CanaryModule implements TheatronModule {
    private static final int READY_TIMEOUT_TICKS = 400;
    private ModuleContext context;
    private NpcProvider provider;
    private RegionProvider regionProvider;
    private NpcProvider.ApplyResult result;
    private RegionProvider.ApplyResult regionResult;
    private RegionProvider.ApplyResult regionReplacementResult;
    private volatile boolean initialRegionDurable;
    private volatile boolean replacementRegionDurable;
    private boolean replacementStarted;
    private volatile Throwable regionFailure;
    private PopulationReleaseProbe.Observation populationObservation;
    private final NpcReleaseProbe.Completion completion = new NpcReleaseProbe.Completion();
    private Registration readinessCheck;
    private int remainingTicks;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        context.logger().info("Theatron module enabled: canary");
        provider = context.capabilities().require(NpcProvider.CAPABILITY);
        result = NpcReleaseProbe.run(provider);
        PopulationReleaseProbe.run(context.capabilities().require(RuntimeRegionRuntime.CAPABILITY));
        regionProvider = context.capabilities().require(RegionProvider.CAPABILITY);
        regionResult = RegionReleaseProbe.run(regionProvider);
        initialRegionDurable = false;
        replacementRegionDurable = false;
        replacementStarted = false;
        regionFailure = null;
        context.durableAsync().execute(() -> {
            try {
                RegionProvider.ApplyResult durable = RegionReleaseProbe.awaitDurability(regionProvider);
                initialRegionDurable = durable.durability() == RegionProvider.Durability.DURABLE;
            } catch (Throwable failure) {
                regionFailure = failure;
            }
        });
        remainingTicks = READY_TIMEOUT_TICKS;
        context.logger().info("THEATRON_RELEASE_PROBE npc-provider-actions pending");
        context.logger().info("THEATRON_RELEASE_PROBE population-inhabitant-parity pending");
        context.logger().info("THEATRON_RELEASE_PROBE region-provider-actions pending");
        readinessCheck = context.mainThread().later(1, this::pollReadiness);
    }

    private void pollReadiness() {
        readinessCheck = null;
        if (regionFailure != null) {
            context.logger().severe("THEATRON_RELEASE_PROBE region-provider-actions failed: "
                + regionFailure.getClass().getSimpleName() + ": " + regionFailure.getMessage());
            return;
        }
        if (initialRegionDurable && !replacementStarted
            && RegionReleaseProbe.ready(regionProvider, RegionReleaseProbe.INITIAL_PRIORITY)) {
            replacementStarted = true;
            regionReplacementResult = RegionReleaseProbe.replace(regionProvider);
            context.durableAsync().execute(() -> {
                try {
                    RegionProvider.ApplyResult durable = RegionReleaseProbe.awaitDurability(regionProvider);
                    replacementRegionDurable = durable.durability() == RegionProvider.Durability.DURABLE;
                } catch (Throwable failure) {
                    regionFailure = failure;
                }
            });
        }
        boolean regionsReady = replacementRegionDurable
            && RegionReleaseProbe.ready(regionProvider, RegionReleaseProbe.REPLACEMENT_PRIORITY);
        populationObservation = PopulationReleaseProbe.observe(
            context.capabilities().require(RuntimeRegionRuntime.CAPABILITY), provider).orElse(null);
        if (completion.observe(NpcReleaseProbe.ready(provider)
            && populationObservation != null
            && regionsReady)) {
            context.logger().info("THEATRON_RELEASE_PROBE npc-provider-actions passed created="
                + result.created() + " updated=" + result.updated() + " removed=" + result.removed());
            context.logger().info("THEATRON_RELEASE_PROBE region-provider-actions passed created="
                + regionResult.created() + " updated=" + regionReplacementResult.updated()
                + " removed=" + (regionResult.removed() + regionReplacementResult.removed())
                + " create=true read=true save=true replacement=true");
            context.logger().info("THEATRON_RELEASE_PROBE population-inhabitant-parity passed modules="
                + populationObservation.modules() + " inhabitants=" + populationObservation.inhabitants()
                + " patrols=" + populationObservation.patrols());
            return;
        }
        if (--remainingTicks <= 0) {
            context.logger().severe("THEATRON_RELEASE_PROBE npc-provider-actions failed: "
                + "provider materialization did not settle within " + READY_TIMEOUT_TICKS + " ticks");
            context.logger().severe("THEATRON_RELEASE_PROBE region-provider-actions failed: "
                + "provider materialization did not settle within " + READY_TIMEOUT_TICKS + " ticks");
            context.logger().severe("THEATRON_RELEASE_PROBE population-inhabitant-parity failed: "
                + "Region-owned NPC materialization did not settle within " + READY_TIMEOUT_TICKS + " ticks");
            return;
        }
        readinessCheck = context.mainThread().later(1, this::pollReadiness);
    }

    @Override
    public void onDisable() {
        if (readinessCheck != null) { readinessCheck.close(); readinessCheck = null; }
        context.logger().info("Theatron module disabled: canary");
    }
}
