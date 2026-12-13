package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;

import java.util.List;
import java.util.Arrays;
import java.util.Optional;

public record VerifiedDeploymentEnvelope(
    String type,
    String tenantId,
    String serverId,
    String installationId,
    String acquiredDeploymentId,
    String contentHash,
    long sizeBytes,
    byte[] ciphertext,
    List<AssetRef> assetRefs,
    Optional<RuntimeMaterializationContext> materializationContext
) {
    public VerifiedDeploymentEnvelope {
        if (ciphertext == null) throw new IllegalArgumentException("ciphertext is required");
        ciphertext = Arrays.copyOf(ciphertext, ciphertext.length);
        assetRefs = assetRefs == null ? List.of() : List.copyOf(assetRefs);
        materializationContext = materializationContext == null ? Optional.empty() : materializationContext;
    }

    @Override
    public byte[] ciphertext() {
        return Arrays.copyOf(ciphertext, ciphertext.length);
    }

    public record AssetRef(String hash, String mediaType, long sizeBytes, String logicalPath) {}
}
