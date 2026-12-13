package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.function.Consumer;

final class PermissionRuntimeMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "server-permissions";
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, 1);
    private final PermissionProvider provider;
    private final PermissionBindingStore bindings;
    private final Consumer<String> fingerprintPublished;

    PermissionRuntimeMaterializer(PermissionProvider provider) { this(provider, new PermissionBindingStore(), ignored -> {}); }
    PermissionRuntimeMaterializer(PermissionProvider provider, PermissionBindingStore bindings) { this(provider, bindings, ignored -> {}); }
    PermissionRuntimeMaterializer(PermissionProvider provider, PermissionBindingStore bindings, Consumer<String> fingerprintPublished) {
        this.provider = provider; this.bindings = bindings; this.fingerprintPublished = fingerprintPublished;
    }

    @Override public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("server-permissions", RESOURCE, List.of("permissions"));
    }

    @Override public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources
    ) throws Exception {
        if (resources.isEmpty()) {
            return new PreparedRuntimeMaterialization() {
                @Override public String id() { return "server-permissions"; }
                @Override public void apply() {}
                @Override public void publish() {}
                @Override public void compensate(
                    RuntimeMaterializationContext previousContext,
                    List<RuntimeResourceView> previousResources
                ) {}
            };
        }
        if (resources.size() != 1) throw invalid("exactly one server permission resource is required");
        JsonObject desired = resources.get(0).body().deepCopy();
        validate(desired);
        PermissionProviderSnapshot before = provider.snapshotFor(desired);
        JsonObject previousBindings = bindings.snapshot();
        String expected = desired.get("expectedProviderFingerprint").getAsString();
        boolean alreadyApplied = bindings.isApplied(context.acquiredDeploymentId(), before.fingerprint(), desired);
        if (!alreadyApplied && !expected.equals(before.fingerprint())) {
            throw invalid("provider state changed; Refresh before publishing");
        }
        if (!alreadyApplied) rejectUnboundCollisions(desired, before.state());
        desired.remove("expectedProviderFingerprint");
        return new PreparedRuntimeMaterialization() {
            private boolean mutationAttempted;
            private boolean restored;
            private String appliedFingerprint = alreadyApplied ? before.fingerprint() : null;
            @Override public String id() { return "server-permissions"; }
            @Override public void apply() throws Exception {
                if (alreadyApplied) return;
                mutationAttempted = true;
                provider.apply(desired.deepCopy());
                appliedFingerprint = provider.snapshot().fingerprint();
                bindings.markApplied(desired, context.acquiredDeploymentId(), appliedFingerprint);
            }
            @Override public void publish() throws Exception {
                bindings.promoteApplied(desired, context.acquiredDeploymentId(), appliedFingerprint);
                fingerprintPublished.accept(appliedFingerprint);
            }
            @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> ignored)
                throws Exception {
                if (!mutationAttempted || restored) return;
                provider.restore(before);
                bindings.restoreAndPersist(previousBindings);
                restored = true;
            }
        };
    }

    private static void validate(JsonObject body) throws InvalidRuntimeResourceException {
        JsonElement fingerprint = body.get("expectedProviderFingerprint");
        if (fingerprint == null || !fingerprint.isJsonPrimitive() || fingerprint.getAsString().isBlank()) {
            throw invalid("expected provider fingerprint is required");
        }
        if (!body.has("roles") || !body.get("roles").isJsonArray()
            || !body.has("tracks") || !body.get("tracks").isJsonArray()) {
            throw invalid("roles and tracks must be arrays");
        }
    }

    private static void rejectUnboundCollisions(JsonObject desired, JsonObject observed) throws InvalidRuntimeResourceException {
        JsonObject baseline = desired.has("managedBaseline") && desired.get("managedBaseline").isJsonObject()
            ? desired.getAsJsonObject("managedBaseline") : new JsonObject();
        for (String kind : List.of("roles", "tracks")) {
            java.util.Set<String> managed = keys(baseline, kind);
            java.util.Set<String> current = keys(observed, kind);
            for (String key : keys(desired, kind)) {
                if (current.contains(key) && !managed.contains(key)) throw invalid("provider key collision for " + key);
            }
        }
    }

    private static java.util.Set<String> keys(JsonObject state, String kind) {
        java.util.Set<String> out = new java.util.HashSet<>();
        if (!state.has(kind) || !state.get(kind).isJsonArray()) return out;
        for (JsonElement item : state.getAsJsonArray(kind)) {
            JsonObject value = item.getAsJsonObject();
            if (value.has("providerKey")) out.add(value.get("providerKey").getAsString());
        }
        return out;
    }

    private static InvalidRuntimeResourceException invalid(String reason) {
        return new InvalidRuntimeResourceException("Permission configuration is invalid: " + reason + ".");
    }
}
