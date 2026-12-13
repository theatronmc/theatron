package com.apeyron.theatron.api.runtime;

import java.net.URI;
import java.util.List;
import java.util.UUID;

/**
 * The Bedrock Pack of the same build (ADR-0152 §3): the {@code .mcpack} and its Geyser item mappings,
 * both on the approved assets host. The kernel verifies and exposes it; it never downloads it.
 */
public record RuntimeBedrockPackManifest(
    URI uri,
    String sha256,
    long sizeBytes,
    UUID uuid,
    List<Integer> version,
    URI mappingsUri,
    String mappingsSha256,
    long mappingsSizeBytes
) {
    public RuntimeBedrockPackManifest {
        RuntimeResourcePackManifest.requireApprovedUri(uri, "Bedrock Pack URI");
        sha256 = RuntimeContractConstraints.requireSha256(sha256, "Bedrock Pack SHA-256");
        RuntimeResourcePackManifest.requireSize(sizeBytes, "Bedrock Pack size");
        if (uuid == null) throw new IllegalArgumentException("Bedrock Pack uuid is required");
        if (version == null || version.size() != 3 || version.stream().anyMatch(part -> part == null || part < 0)) {
            throw new IllegalArgumentException("Bedrock Pack version is three non-negative integers");
        }
        version = List.copyOf(version);
        RuntimeResourcePackManifest.requireApprovedUri(mappingsUri, "Bedrock mappings URI");
        mappingsSha256 = RuntimeContractConstraints.requireSha256(mappingsSha256, "Bedrock mappings SHA-256");
        RuntimeResourcePackManifest.requireSize(mappingsSizeBytes, "Bedrock mappings size");
    }
}
