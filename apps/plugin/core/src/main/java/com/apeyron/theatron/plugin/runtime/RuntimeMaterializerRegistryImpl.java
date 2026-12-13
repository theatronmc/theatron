package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;

public final class RuntimeMaterializerRegistryImpl {

    private final Map<String, Entry> byId = new LinkedHashMap<>();
    private final Map<RuntimeResourceKind, String> ownerByKind = new LinkedHashMap<>();

    private final Map<String, String> ownerByReferenceKind = new LinkedHashMap<>();

    public Registration register(String moduleId, RuntimeMaterializer materializer) {
        if (moduleId == null || moduleId.isBlank()) throw new IllegalArgumentException("module id is required");
        if (materializer == null) throw new IllegalArgumentException("runtime materializer is required");
        RuntimeMaterializerDescriptor descriptor = materializer.descriptor();
        String ownedId = moduleId + ":" + descriptor.id();
        Set<String> referenceKinds = Set.copyOf(materializer.referenceKinds());
        if (referenceKinds.size() > 128) throw new IllegalArgumentException("Too many owned reference kinds");
        referenceKinds.forEach(kind -> new RuntimeResourceReference(kind, "validation"));
        Entry entry;
        synchronized (this) {
            if (byId.containsKey(ownedId)) {
                throw new IllegalStateException("Runtime materializer id already registered: " + ownedId);
            }
            for (RuntimeResourceKind resource : descriptor.resources()) {
                String existing = ownerByKind.get(resource);
                if (existing != null) {
                    throw new IllegalStateException("Runtime materializer for " + resource.kind()
                        + " v" + resource.schemaVersion() + " is already registered by " + existing);
                }
            }
            for (String kind : referenceKinds) if (ownerByReferenceKind.containsKey(kind))
                throw new IllegalStateException("Extension reference kind already owned: " + kind);
            entry = new Entry(moduleId, ownedId, descriptor, materializer, referenceKinds);
            byId.put(ownedId, entry);
            descriptor.resources().forEach(resource -> ownerByKind.put(resource, ownedId));
            referenceKinds.forEach(kind -> ownerByReferenceKind.put(kind, ownedId));
        }
        return () -> unregister(entry);
    }

    public synchronized List<Entry> entries() {
        return byId.values().stream()
            .sorted(Comparator.comparing(Entry::ownedId))
            .toList();
    }

    public List<RuntimeActivationAdapter> activationAdapters() {
        List<Entry> captured = entries();
        return captured.stream().map(entry -> entry.toActivationAdapter(snapshot ->
            RuntimeReferenceLookupFactory.forSnapshot(snapshot, captured, this::isCurrent))).toList();
    }

    public synchronized void clear() {
        byId.clear();
        ownerByKind.clear();
        ownerByReferenceKind.clear();
    }

    public void requireSupportFor(RuntimeSnapshot snapshot) throws UnsupportedRuntimeResourceException {
        Map<RuntimeResourceKind, String> supported;
        synchronized (this) {
            supported = Map.copyOf(ownerByKind);
        }
        for (RuntimeSnapshot.RuntimeResource resource : snapshot.resources()) {
            RuntimeResourceKind kind = new RuntimeResourceKind(resource.kind(), resource.schemaVersion());
            if (!supported.containsKey(kind)) {
                throw new UnsupportedRuntimeResourceException("Risorsa non supportata: " + resource.key()
                    + " (" + resource.kind() + " v" + resource.schemaVersion() + ").");
            }
        }
    }

    private synchronized boolean isCurrent(Entry entry) { return byId.get(entry.ownedId()) == entry; }

    private synchronized void unregister(Entry entry) {
        if (!isCurrent(entry)) return;
        byId.remove(entry.ownedId());
        entry.descriptor().resources().forEach(ownerByKind::remove);
        entry.referenceKinds().forEach(ownerByReferenceKind::remove);
    }

    public record Entry(
        String moduleId,
        String ownedId,
        RuntimeMaterializerDescriptor descriptor,
        RuntimeMaterializer materializer,
        Set<String> referenceKinds
    ) {
        RuntimeActivationAdapter toActivationAdapter(java.util.function.Function<RuntimeSnapshot, com.apeyron.theatron.api.runtime.RuntimeReferenceLookup> lookup) {
            return new RuntimeActivationAdapter() {
                @Override public String id() { return ownedId; }

                @Override
                public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) throws Exception {
                    List<RuntimeResourceView> current = resourcesFor(snapshot, descriptor.resources());
                    PreparedRuntimeMaterialization prepared = materializer.prepare(
                        snapshot.materializationContext().withReferences(lookup.apply(snapshot)).withResources(RuntimeCandidateResources.of(snapshot)), current);
                    return new PreparedRuntimeModule() {
                        @Override public String id() { return ownedId; }
                        @Override public void apply() throws Exception { prepared.apply(); }
                        @Override public void publish() throws Exception { prepared.publish(); }
                        @Override public void awaitDurability() throws Exception { prepared.awaitDurability(); }
                        @Override public void finalizePublication() throws Exception { prepared.finalizePublication(); }
                        @Override public void afterPublish() throws Exception { prepared.afterPublish(); }
                        @Override public void discard() throws Exception { prepared.discard(); }

                        @Override
                        public void compensate(RuntimeSnapshot previousSnapshot) throws Exception {
                            List<RuntimeResourceView> previous = previousSnapshot == null
                                ? List.of()
                                : resourcesFor(previousSnapshot, descriptor.resources());
                            prepared.compensate(
                                previousSnapshot == null
                                    ? com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local()
                                    : previousSnapshot.materializationContext()
                                        .withReferences(lookup.apply(previousSnapshot))
                                        .withResources(RuntimeCandidateResources.of(previousSnapshot)),
                                previous);
                        }
                        @Override public void awaitCompensationDurability() throws Exception {
                            prepared.awaitCompensationDurability();
                        }
                    };
                }
            };
        }

        static List<RuntimeResourceView> resourcesFor(RuntimeSnapshot snapshot, List<RuntimeResourceKind> kinds) {
            List<RuntimeResourceView> resources = new ArrayList<>();
            for (RuntimeSnapshot.RuntimeResource resource : snapshot.resources()) {
                boolean supported = kinds.stream().anyMatch(kind ->
                    kind.kind().equals(resource.kind()) && kind.schemaVersion() == resource.schemaVersion());
                if (!supported) continue;
                resources.add(new RuntimeResourceView(
                    resource.key(),
                    resource.kind(),
                    resource.schemaVersion(),
                    resource.body(),
                    resource.requiredCapabilities(),
                    resource.assetHashes()));
            }
            return List.copyOf(resources);
        }
    }
}
