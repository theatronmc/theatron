package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonObject;
import java.util.List;

record CompilerInput(
    int contractVersion,
    String exactTarget,
    String compilerVersion,
    String presentationInputHash,
    String modulePlanHash,
    String requirement,
    List<RuntimeResource> contentResources,
    List<RuntimeResource> hudResources,
    List<SourceAsset> assets,
    List<ModuleContribution> contributions,
    /** The server has Bedrock Support on: the build also writes a Bedrock Pack (ADR-0152). Absent in JSON means off. */
    boolean bedrock
) {
    CompilerInput(int contractVersion, String exactTarget, String compilerVersion, String presentationInputHash,
                  String modulePlanHash, String requirement, List<RuntimeResource> contentResources,
                  List<RuntimeResource> hudResources, List<SourceAsset> assets, List<ModuleContribution> contributions) {
        this(contractVersion, exactTarget, compilerVersion, presentationInputHash, modulePlanHash, requirement,
            contentResources, hudResources, assets, contributions, false);
    }

    record RuntimeResource(
        String key,
        String kind,
        int schemaVersion,
        JsonObject body,
        List<String> requiredCapabilities,
        List<String> assetHashes
    ) {}

    record SourceAsset(
        String ownerKey,
        String bindingId,
        String kind,
        String sha256,
        long sizeBytes,
        String mediaType,
        String sourceKey,
        String logicalPath,
        String slot,
        /** A texture of a Presentation Variant's model: that model asset's bindingId; null on the base model's. */
        String forModel
    ) {
        SourceAsset(String ownerKey, String bindingId, String kind, String sha256, long sizeBytes, String mediaType,
                    String sourceKey, String logicalPath, String slot) {
            this(ownerKey, bindingId, kind, sha256, sizeBytes, mediaType, sourceKey, logicalPath, slot, null);
        }
    }

    record ModuleContribution(
        String owner,
        int contractVersion,
        String sha256,
        long sizeBytes,
        String sourceKey
    ) {}
}
