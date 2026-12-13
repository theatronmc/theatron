package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;

import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;

/**
 * Hands each published deployment's Bedrock Pack manifest to the module (ADR-0152 §3). It reads only
 * the verified resource-pack manifest, so it owns a resource kind no snapshot carries, and it acts
 * after publication: a Bedrock Pack never holds a deployment back (ADR-0152 §5).
 */
final class BedrockPackMaterializer implements RuntimeMaterializer {
    private final Consumer<Optional<RuntimeBedrockPackManifest>> published;

    BedrockPackMaterializer(Consumer<Optional<RuntimeBedrockPackManifest>> published) {
        this.published = published;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("bedrock-pack", new RuntimeResourceKind("theatron:bedrock.pack", 1), List.of());
    }

    @Override
    public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) {
        Optional<RuntimeBedrockPackManifest> manifest = context.resourcePack().flatMap(RuntimeResourcePackManifest::bedrock);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "bedrock-pack"; }
            @Override public void apply() { }
            @Override public void publish() { }
            @Override public void afterPublish() { published.accept(manifest); }
            @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> previousResources) { }
        };
    }
}
