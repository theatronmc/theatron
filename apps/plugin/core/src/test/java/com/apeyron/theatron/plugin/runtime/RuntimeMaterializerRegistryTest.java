package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RuntimeMaterializerRegistryTest {

    @Test
    void candidateDependenciesAreAvailableBeforePublicationAndCannotBeMutated() throws Exception {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        var captured = new ArrayList<RuntimeMaterializationContext>();
        var compensated = new ArrayList<RuntimeMaterializationContext>();
        registry.register("quest", new RuntimeMaterializer() {
            @Override public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor("quest", new RuntimeResourceKind("quest", 1), List.of());
            }
            @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) {
                captured.add(context);
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return "quest"; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> resources) {
                        compensated.add(previous);
                    }
                };
            }
        });
        RuntimeSnapshot first = new RuntimeSnapshot(1, List.of(resource("old-program", "theatron:flow.graph", 1)), List.of(), List.of(), "first");
        RuntimeSnapshot next = new RuntimeSnapshot(1, List.of(resource("new-program", "theatron:flow.graph", 1)), List.of(), List.of(), "next");
        var adapter = registry.activationAdapters().getFirst();
        adapter.prepare(first);
        var prepared = adapter.prepare(next);
        var original = captured.getFirst().resources();
        var candidate = captured.getLast().resources();
        assertEquals(Optional.empty(), original.find("theatron:flow.graph", "new-program"));
        assertEquals(Optional.empty(), candidate.find("theatron:flow.graph", "old-program"));
        assertEquals(Optional.empty(), candidate.find("quest", "new-program"));
        candidate.find("theatron:flow.graph", "new-program").orElseThrow().body().addProperty("injected", true);
        assertEquals(false, candidate.find("theatron:flow.graph", "new-program").orElseThrow().body().has("injected"));
        assertEquals(candidate, captured.getLast().withReferences(com.apeyron.theatron.api.runtime.RuntimeReferenceLookup.NONE).resources());
        prepared.compensate(first);
        var restored = compensated.getFirst().resources();
        assertEquals("old-program", restored.find("theatron:flow.graph", "old-program").orElseThrow().key());
        assertEquals(Optional.empty(), restored.find("theatron:flow.graph", "new-program"));
        restored.find("theatron:flow.graph", "old-program").orElseThrow().body().addProperty("injected", true);
        assertEquals(false, restored.find("theatron:flow.graph", "old-program").orElseThrow().body().has("injected"));
        prepared.compensate(null);
        assertEquals(Optional.empty(), compensated.getLast().resources().find("theatron:flow.graph", "old-program"));
    }

    @Test
    void registersProviderNeutralMaterializersInStableOrder() {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();

        registry.register("world-module", materializer("world-points", "theatron:world.point", 1));
        registry.register("npc-module", materializer("npc", "theatron:npc.definition", 1));

        assertEquals(List.of("npc-module:npc", "world-module:world-points"),
            registry.activationAdapters().stream().map(RuntimeActivationAdapter::id).toList());
        assertEquals(List.of("theatron:npc", "theatron:npc.citizens"),
            registry.entries().get(0).descriptor().requiredCapabilities());
    }

    @Test
    void rejectsDuplicateResourceKindAndVersionWithAClearMessage() {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("world-module", materializer("first", "theatron:world.point", 1));

        IllegalStateException error = assertThrows(IllegalStateException.class,
            () -> registry.register("other-module", materializer("second", "theatron:world.point", 1)));

        assertEquals(
            "Runtime materializer for theatron:world.point v1 is already registered by world-module:first",
            error.getMessage());
    }

    @Test
    void rejectsDuplicateMaterializerIdsInsideOneModule() {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("npc-module", materializer("npc", "theatron:npc.definition", 1));

        IllegalStateException error = assertThrows(IllegalStateException.class,
            () -> registry.register("npc-module", materializer("npc", "theatron:npc.placement", 1)));

        assertEquals("Runtime materializer id already registered: npc-module:npc", error.getMessage());
    }

    @Test
    void reportsUnsupportedSnapshotKindsBeforeCallingProviders() {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("npc-module", materializer("npc", "theatron:npc.definition", 1));
        RuntimeSnapshot snapshot = new RuntimeSnapshot(
            1,
            List.of(resource("spawn", "theatron:world.point", 1)),
            List.of(),
            List.of(),
            "hash");

        UnsupportedRuntimeResourceException error = assertThrows(
            UnsupportedRuntimeResourceException.class,
            () -> registry.requireSupportFor(snapshot));

        assertEquals("Risorsa non supportata: spawn (theatron:world.point v1).", error.getMessage());
    }

    @Test
    void registeredScopedFlowMaterializerMakesScopedFlowResourcesSupported() throws Exception {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("flow-module", materializer("scoped-flows", "theatron:flow.scoped", 1));
        RuntimeSnapshot snapshot = new RuntimeSnapshot(
            1,
            List.of(resource("flow:npc/npc:ada", "theatron:flow.scoped", 1)),
            List.of(),
            List.of("flow"),
            "hash");

        registry.requireSupportFor(snapshot);
    }

    @Test
    void passesTheVerifiedContextSeparatelyFromRuntimeResources() throws Exception {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        List<String> deploymentIds = new ArrayList<>();
        registry.register("flow-module", capturingMaterializer("scoped-flows", "theatron:flow.scoped", 1, deploymentIds));
        RuntimeSnapshot snapshot = new RuntimeSnapshot(
            1,
            List.of(resource("flow:npc/npc:ada", "theatron:flow.scoped", 1)),
            List.of(),
            List.of("flow"),
            "hash",
            context("deployment-123"));

        registry.activationAdapters().getFirst().prepare(snapshot).apply();

        assertEquals(List.of("deployment-123"), deploymentIds);
    }

    @Test
    void revokesMaterializerRegistration() {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();

        Registration registration = registry.register("world-module", materializer("world-points", "theatron:world.point", 1));
        registration.close();

        assertEquals(List.of(), registry.entries());
    }

    @Test
    void oneMaterializerReceivesLegacyAndCurrentSchemaVersionsAtomically() throws Exception {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        List<String> captured = new ArrayList<>();
        Registration registration = registry.register("regions", new RuntimeMaterializer() {
            @Override public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor("regions", List.of(
                    new RuntimeResourceKind("region", 1), new RuntimeResourceKind("region", 2)), List.of("regions"));
            }
            @Override public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context, List<RuntimeResourceView> resources
            ) {
                captured.addAll(resources.stream().map(RuntimeResourceView::key).toList());
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return "regions"; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> resources) {}
                };
            }
        });
        RuntimeSnapshot snapshot = new RuntimeSnapshot(1, List.of(
            resource("legacy", "region", 1), resource("polygon", "region", 2)), List.of(), List.of(), "hash");

        registry.requireSupportFor(snapshot);
        registry.activationAdapters().getFirst().prepare(snapshot);
        assertEquals(List.of("legacy", "polygon"), captured);
        registration.close();
        registry.register("v2-only", materializer("regions", "region", 2));
    }

    private static RuntimeMaterializer materializer(String id, String kind, int schemaVersion) {
        return new RuntimeMaterializer() {
            @Override
            public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor(
                    id,
                    new RuntimeResourceKind(kind, schemaVersion),
                    List.of("theatron:npc", "theatron:npc.citizens"));
            }

            @Override
            public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context,
                List<RuntimeResourceView> resources
            ) {
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return id; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(
                        RuntimeMaterializationContext previousContext,
                        List<RuntimeResourceView> previousResources
                    ) {}
                };
            }
        };
    }

    private static RuntimeMaterializer capturingMaterializer(String id, String kind, int schemaVersion, List<String> deploymentIds) {
        return new RuntimeMaterializer() {
            @Override
            public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor(
                    id,
                    new RuntimeResourceKind(kind, schemaVersion),
                    List.of("flow"));
            }

            @Override
            public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context,
                List<RuntimeResourceView> resources
            ) {
                deploymentIds.add(context.acquiredDeploymentId());
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return id; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(
                        RuntimeMaterializationContext previousContext,
                        List<RuntimeResourceView> previousResources
                    ) {}
                };
            }
        };
    }

    private static RuntimeSnapshot.RuntimeResource resource(String key, String kind, int schemaVersion) {
        return new RuntimeSnapshot.RuntimeResource(key, kind, schemaVersion, new JsonObject(), List.of(), List.of());
    }

    private static RuntimeMaterializationContext context(String deploymentId) {
        String hash = "0".repeat(64);
        return new RuntimeMaterializationContext(deploymentId, hash, "local", hash, Optional.empty(), com.apeyron.theatron.api.runtime.RuntimeReferenceLookup.NONE, com.apeyron.theatron.api.runtime.RuntimeResourceLookup.NONE);
    }
}
