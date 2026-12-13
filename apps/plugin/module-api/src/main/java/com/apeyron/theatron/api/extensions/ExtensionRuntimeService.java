package com.apeyron.theatron.api.extensions;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

/** Privileged module/kernel seam, never exposed through extension-scoped gameplay contracts. */
public interface ExtensionRuntimeService {
    Capability<ExtensionRuntimeService> CAPABILITY = new Capability<>("theatron:extension-runtime", ExtensionRuntimeService.class);
    /**
     * Called on server thread; bounded artifact I/O precedes binding. The generation is a
     * monotonic admission request counter. Re-admitting identical active code returns its existing
     * runtime generation, preserving published gameplay; graph publication owns program replacement.
     */
    CompletableFuture<RuntimeGeneration> activate(long generation, List<ArtifactRequest> admittedArtifacts);
    Optional<RuntimeGeneration> current();
}
