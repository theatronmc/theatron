package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.MainThreadCall;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;

import java.util.List;
import java.util.Objects;
import java.util.Map;
import java.util.Set;
import java.util.LinkedHashMap;

/** Prepares signed Content resources off-thread and owns their bounded main-thread transition. */
final class ContentRuntimeMaterializer implements RuntimeMaterializer {
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(
        ContentItemRuntimeContract.KIND, ContentItemRuntimeContract.VERSION);

    private final MainThread mainThread;
    private final ContentDeploymentRuntime runtime;
    private final RecipeTagResolver tags;
    private final Runnable afterPublication;
    /** Runs on the main thread once a compensation brought the last-good plan back. */
    private final Runnable afterCompensation;

    ContentRuntimeMaterializer(MainThread mainThread, ContentDeploymentRuntime runtime, RecipeTagResolver tags,
                               Runnable afterPublication, Runnable afterCompensation) {
        this.mainThread = Objects.requireNonNull(mainThread, "main thread");
        this.runtime = Objects.requireNonNull(runtime, "content deployment runtime");
        this.tags = Objects.requireNonNull(tags, "recipe tag resolver");
        this.afterPublication = Objects.requireNonNull(afterPublication, "after publication");
        this.afterCompensation = Objects.requireNonNull(afterCompensation, "after compensation");
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("content", RESOURCE, List.of("content"));
    }

    @Override public Set<String> referenceKinds() { return Set.of("theatron:item"); }

    @Override public Map<RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        Set<RuntimeResourceReference> requested
    ) throws Exception {
        if (context.isLocal()) return Map.of();
        Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
        for (var item : ContentItemRuntimeContract.parseAll(context, resources, tags)) {
            var reference = new RuntimeResourceReference("theatron:item", item.key());
            var body = item.body();
            if (requested.contains(reference) && body.has("definitionSha256"))
                result.put(reference, body.get("definitionSha256").getAsString());
        }
        return Map.copyOf(result);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws Exception {
        ContentPlan next = ContentPlanParser.parse(context, resources, tags);
        ContentDeploymentRuntime.PreparedTransition transition = runtime.prepare(next);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "content"; }
            @Override public void apply() throws Exception { MainThreadCall.run(mainThread, transition::apply); }
            @Override public void publish() { /* Keep the previous policy visible until graph finalization. */ }
            @Override public void finalizePublication() throws Exception { MainThreadCall.run(mainThread, transition::publish); }
            @Override public void afterPublish() throws Exception { MainThreadCall.run(mainThread, afterPublication::run); }
            @Override public void discard() { transition.discardPrepared(); }

            @Override
            public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                transition.discardRollback();
                ContentPlan previous = ContentPlanParser.parse(previousContext, previousResources, tags);
                ContentDeploymentRuntime.PreparedTransition restore = runtime.prepare(previous);
                MainThreadCall.run(mainThread, () -> {
                    restore.apply();
                    restore.publish();
                    // The last-good generation is back: what it decided holds again, and nothing placed is removed or rewritten.
                    afterCompensation.run();
                });
            }
        };
    }
}
