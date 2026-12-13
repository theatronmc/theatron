package com.apeyron.theatron.api.runtime;

import java.util.List;

public interface RuntimeMaterializer {
    RuntimeMaterializerDescriptor descriptor();

    /** Reference namespaces owned by this materializer; registration refuses competing owners. */
    default java.util.Set<String> referenceKinds() { return java.util.Set.of(); }

    /** Resolve only requested identities from this candidate's owned resources. No provider I/O. */
    default java.util.Map<RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        java.util.Set<RuntimeResourceReference> requested
    ) throws Exception { return java.util.Map.of(); }


    PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws Exception;
}
