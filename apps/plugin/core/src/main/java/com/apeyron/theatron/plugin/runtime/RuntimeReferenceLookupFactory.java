package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeContractConstraints;
import com.apeyron.theatron.api.runtime.RuntimeReferenceLookup;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/** Routes a bounded request through the captured, still-registered candidate resource owners. */
final class RuntimeReferenceLookupFactory {
    private RuntimeReferenceLookupFactory() {}

    static RuntimeReferenceLookup forSnapshot(RuntimeSnapshot snapshot,
        List<RuntimeMaterializerRegistryImpl.Entry> owners, Predicate<RuntimeMaterializerRegistryImpl.Entry> current) {
        return requested -> {
            if (requested.size() > RuntimeReferenceLookup.MAX_REFERENCES) throw new IllegalArgumentException("Too many candidate references");
            Set<RuntimeResourceReference> wanted = Set.copyOf(requested);
            Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
            for (var owner : owners) {
                Set<RuntimeResourceReference> selected = wanted.stream().filter(ref -> owner.referenceKinds().contains(ref.kind())).collect(Collectors.toUnmodifiableSet());
                if (selected.isEmpty()) continue;
                if (!current.test(owner)) throw new IllegalStateException("Candidate reference owner changed");
                var identities = owner.materializer().resolveReferences(
                    snapshot.materializationContext().withReferences(RuntimeReferenceLookup.NONE).withResources(RuntimeCandidateResources.of(snapshot)),
                    RuntimeMaterializerRegistryImpl.Entry.resourcesFor(snapshot, owner.descriptor().resources()), selected);
                if (identities == null || identities.size() > selected.size()) throw new IllegalStateException("Invalid candidate reference response");
                for (var identity : identities.entrySet()) {
                    if (!selected.contains(identity.getKey())) throw new IllegalStateException("Unrequested candidate reference identity");
                    String hash = RuntimeContractConstraints.requireSha256(identity.getValue(), "candidate resource identity");
                    if (result.putIfAbsent(identity.getKey(), hash) != null) throw new IllegalStateException("Duplicate candidate reference identity");
                }
                if (!current.test(owner)) throw new IllegalStateException("Candidate reference owner changed");
            }
            return Map.copyOf(result);
        };
    }
}
