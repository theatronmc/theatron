package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.MainThreadCall;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;

import java.util.List;
import java.util.Objects;

/** Prepares signed HUD definitions off-thread and publishes one immutable plan on the main thread. */
final class HudRuntimeMaterializer implements RuntimeMaterializer {
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(
        HudDefinitionRuntimeContract.KIND, HudDefinitionRuntimeContract.VERSION);

    private final MainThread mainThread;
    private final ActiveHudRuntime runtime;
    private final Runnable refresh;

    HudRuntimeMaterializer(MainThread mainThread, ActiveHudRuntime runtime) {
        this(mainThread, runtime, () -> {});
    }

    HudRuntimeMaterializer(MainThread mainThread, ActiveHudRuntime runtime, Runnable refresh) {
        this.mainThread = Objects.requireNonNull(mainThread, "main thread");
        this.runtime = Objects.requireNonNull(runtime, "active HUD runtime");
        this.refresh = Objects.requireNonNull(refresh, "HUD refresh");
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("hud", RESOURCE, List.of("hud"));
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws Exception {
        HudPlan next = HudPlanParser.parse(context, resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "hud"; }
            @Override public void apply() {}

            @Override public void publish() throws Exception {
                MainThreadCall.run(mainThread, () -> runtime.activate(next));
            }

            @Override public void afterPublish() throws Exception {
                MainThreadCall.run(mainThread, refresh::run);
            }

            @Override
            public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                HudPlan previous = HudPlanParser.parse(previousContext, previousResources);
                MainThreadCall.run(mainThread, () -> runtime.activate(previous));
            }
        };
    }
}
