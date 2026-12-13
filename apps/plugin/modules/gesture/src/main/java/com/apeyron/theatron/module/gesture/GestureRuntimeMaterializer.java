package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.MainThreadCall;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import java.util.List;

final class GestureRuntimeMaterializer implements RuntimeMaterializer {
    private final MainThread main;
    private final CompiledGestureRuntime runtime;
    private final GesturePackSource source;
    private final String target;
    GestureRuntimeMaterializer(MainThread main, CompiledGestureRuntime runtime, GesturePackSource source, String target) {
        this.main = main; this.runtime = runtime; this.source = source; this.target = target;
    }
    @Override public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("gesture", new RuntimeResourceKind("theatron:gesture.bundle", 1), List.of("gesture"));
    }
    @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws Exception {
        if (resources.size() > 1 || !resources.isEmpty() && !target.equals(context.exactTarget()))
            throw new IllegalArgumentException("Gesture deployment target or bundle count");
        GestureAssets next;
        GesturePackSource.Retention retention;
        if (resources.isEmpty()) { next = null; retention = GesturePackSource.Retention.NONE; }
        else {
            var pack = context.resourcePack().orElseThrow();
            byte[] bytes = source.read(pack);
            next = GestureAssets.decode(context, resources.getFirst().body(), bytes);
            retention = source.retain(pack, bytes);
        }
        return new PreparedRuntimeMaterialization() {
            private GestureAssets previous;
            private boolean published;
            private boolean compensated;
            @Override public String id() { return "gesture"; }
            @Override public void apply() throws Exception { MainThreadCall.run(main, runtime::beginTransition); }
            @Override public void publish() throws Exception {
                MainThreadCall.run(main, () -> { previous = runtime.assets(); runtime.publish(next); published = true; });
            }
            @Override public void afterPublish() throws Exception {
                if (compensated) return;
                MainThreadCall.run(main, () -> { runtime.retirePrevious(previous); runtime.endTransition(); });
                retention.keep();
            }
            @Override public void compensate(RuntimeMaterializationContext old, List<RuntimeResourceView> resources) throws Exception {
                compensated = true;
                MainThreadCall.run(main, () -> { if (published) runtime.publish(previous); runtime.endTransition(); });
            }
            @Override public void discard() throws Exception { retention.close(); }
            @Override public void awaitCompensationDurability() throws Exception { retention.close(); }
        };
    }
}
