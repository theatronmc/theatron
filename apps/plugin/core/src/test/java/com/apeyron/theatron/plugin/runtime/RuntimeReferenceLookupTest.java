package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import static org.junit.jupiter.api.Assertions.*;

class RuntimeReferenceLookupTest {
    private static final RuntimeResourceReference REF = new RuntimeResourceReference("fixture:variable", "story:score");
    private static final String HASH = "a".repeat(64);

    @Test void compensationReferencesResolvePreviousSnapshotRatherThanCandidate() throws Exception {
        var registry = new RuntimeMaterializerRegistryImpl();
        var restored = new AtomicReference<RuntimeMaterializationContext>();
        registry.register("variables", owner("variables", "variable", Set.of(REF.kind()), (context, resources, requested) ->
            Map.of(REF, resources.getFirst().body().get("identity").getAsString()), ignored -> {}));
        registry.register("reader", new RuntimeMaterializer() {
            @Override public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor("reader", new RuntimeResourceKind("graph", 1), List.of());
            }
            @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) {
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return "reader"; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> old) { restored.set(previous); }
                };
            }
        });
        var firstBody = new JsonObject(); firstBody.addProperty("identity", HASH);
        var nextBody = new JsonObject(); nextBody.addProperty("identity", "b".repeat(64));
        var first = new RuntimeSnapshot(1, List.of(new RuntimeSnapshot.RuntimeResource("variable", "variable", 1,
            firstBody, List.of(), List.of())), List.of(), List.of(), HASH);
        var next = new RuntimeSnapshot(1, List.of(new RuntimeSnapshot.RuntimeResource("variable", "variable", 1,
            nextBody, List.of(), List.of())), List.of(), List.of(), "b".repeat(64));
        var prepared = registry.activationAdapters().stream().filter(adapter -> adapter.id().equals("reader:reader"))
            .findFirst().orElseThrow().prepare(next);
        prepared.compensate(first);
        assertEquals(Map.of(REF, HASH), restored.get().references().resolve(Set.of(REF)));
        prepared.compensate(null);
        assertEquals(Map.of(), restored.get().references().resolve(Set.of(REF)));
    }
    @FunctionalInterface private interface Resolver {
        Map<RuntimeResourceReference, String> resolve(RuntimeMaterializationContext context, List<RuntimeResourceView> resources, Set<RuntimeResourceReference> requested) throws Exception;
    }
    private static RuntimeMaterializer owner(String id, String resource, Set<String> kinds, Resolver resolver, java.util.function.Consumer<RuntimeMaterializationContext> capture) {
        return new RuntimeMaterializer() {
            @Override public RuntimeMaterializerDescriptor descriptor() { return new RuntimeMaterializerDescriptor(id, new RuntimeResourceKind(resource, 1), List.of()); }
            @Override public Set<String> referenceKinds() { return kinds; }
            @Override public Map<RuntimeResourceReference, String> resolveReferences(RuntimeMaterializationContext context, List<RuntimeResourceView> resources, Set<RuntimeResourceReference> requested) throws Exception { return resolver.resolve(context, resources, requested); }
            @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) {
                capture.accept(context);
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return id; }
                    @Override public void apply() {}
                    @Override public void publish() {}
                    @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> old) {}
                };
            }
        };
    }
    private static RuntimeReferenceLookup lookup(RuntimeMaterializerRegistryImpl registry) throws Exception {
        AtomicReference<RuntimeMaterializationContext> captured = new AtomicReference<>();
        var reader = registry.register("reader", owner("reader", "graph", Set.of(), (c, r, q) -> Map.of(), captured::set));
        try {
            JsonObject body = new JsonObject(); body.addProperty("value", "candidate");
            var snapshot = new RuntimeSnapshot(1, List.of(
                new RuntimeSnapshot.RuntimeResource("variable", "variable", 1, body, List.of(), List.of()),
                new RuntimeSnapshot.RuntimeResource("foreign", "unowned", 1, body, List.of(), List.of())), List.of(), List.of(), HASH);
            registry.activationAdapters().stream().filter(adapter -> adapter.id().equals("reader:reader")).findFirst().orElseThrow().prepare(snapshot);
            return captured.get().references();
        } finally { reader.close(); }
    }
    @Test void routesOnlyDeclaredKindsToOwnedCandidateResources() throws Exception {
        var registry = new RuntimeMaterializerRegistryImpl(); AtomicInteger calls = new AtomicInteger();
        registry.register("variables", owner("variables", "variable", Set.of(REF.kind()), (context, resources, requested) -> {
            calls.incrementAndGet(); assertEquals(1, resources.size());
            assertEquals("candidate", resources.getFirst().body().get("value").getAsString());
            assertEquals(Map.of(), context.references().resolve(requested));
            return Map.of(REF, HASH);
        }, ignored -> {}));
        var lookup = lookup(registry);
        assertEquals(Map.of(), lookup.resolve(Set.of(new RuntimeResourceReference("other:kind", "missing"))));
        assertEquals(0, calls.get());
        assertEquals(Map.of(REF, HASH), lookup.resolve(Set.of(REF))); assertEquals(1, calls.get());
    }
    @Test void refusesDuplicateOwnersAndUnsolicitedOrMalformedIdentityResponses() throws Exception {
        for (Map<RuntimeResourceReference, String> response : List.of(Map.of(REF, "bad"), Map.of(new RuntimeResourceReference("fixture:variable", "other"), HASH))) {
            var registry = new RuntimeMaterializerRegistryImpl();
            registry.register("variables", owner("variables", "variable", Set.of(REF.kind()), (c, r, q) -> response, ignored -> {}));
            assertThrows(IllegalStateException.class, () -> registry.register("duplicate", owner("duplicate", "different", Set.of(REF.kind()), (c, r, q) -> Map.of(), ignored -> {})));
            var lookup = lookup(registry);
            assertThrows(Exception.class, () -> lookup.resolve(Set.of(REF)));
        }
    }
    @Test void staleOwnersCannotAnswerAndOldRegistrationCannotRemoveReplacement() throws Exception {
        var registry = new RuntimeMaterializerRegistryImpl();
        var owner = owner("variables", "variable", Set.of(REF.kind()), (c, r, q) -> Map.of(REF, HASH), ignored -> {});
        Registration old = registry.register("variables", owner); var stale = lookup(registry);
        old.close(); Registration replacement = registry.register("variables", owner); old.close();
        assertThrows(IllegalStateException.class, () -> stale.resolve(Set.of(REF)));
        assertEquals(Map.of(REF, HASH), lookup(registry).resolve(Set.of(REF)));
        replacement.close();
    }
    @Test void ownerRemovalDuringLookupAndExcessiveRequestsFailClosed() throws Exception {
        var registry = new RuntimeMaterializerRegistryImpl(); AtomicReference<Registration> registration = new AtomicReference<>();
        AtomicInteger calls = new AtomicInteger();
        registration.set(registry.register("variables", owner("variables", "variable", Set.of(REF.kind()), (c, r, q) -> {
            calls.incrementAndGet(); registration.get().close(); return Map.of(REF, HASH);
        }, ignored -> {})));
        var lookup = lookup(registry);
        Set<RuntimeResourceReference> excessive = IntStream.range(0, 129).mapToObj(i -> new RuntimeResourceReference(REF.kind(), "key" + i)).collect(Collectors.toSet());
        assertThrows(IllegalArgumentException.class, () -> lookup.resolve(excessive)); assertEquals(0, calls.get());
        assertThrows(IllegalStateException.class, () -> lookup.resolve(Set.of(REF))); assertEquals(1, calls.get());
    }
}
