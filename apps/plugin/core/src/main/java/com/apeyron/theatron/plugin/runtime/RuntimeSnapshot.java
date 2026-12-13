package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeDeploymentContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.google.gson.JsonObject;

import java.util.List;

public record RuntimeSnapshot(
    int formatVersion,
    List<RuntimeResource> resources,
    List<RuntimeSnapshotAsset> assets,
    List<String> requiredCapabilities,
    String contentHash,
    RuntimeMaterializationContext materializationContext
) {
    public RuntimeSnapshot(
        int formatVersion,
        List<RuntimeResource> resources,
        List<RuntimeSnapshotAsset> assets,
        List<String> requiredCapabilities,
        String contentHash
    ) {
        this(formatVersion, resources, assets, requiredCapabilities, contentHash, RuntimeMaterializationContext.local());
    }

    public RuntimeSnapshot {
        resources = List.copyOf(resources);
        assets = List.copyOf(assets);
        requiredCapabilities = List.copyOf(requiredCapabilities);
        materializationContext = materializationContext == null
            ? RuntimeMaterializationContext.local()
            : materializationContext;
    }

    public String activeDeploymentId() {
        return materializationContext.acquiredDeploymentId();
    }

    public RuntimeDeploymentContext deploymentContext() {
        return materializationContext.deploymentContext();
    }

    public record RuntimeResource(
        String key,
        String kind,
        int schemaVersion,
        JsonObject body,
        List<String> requiredCapabilities,
        List<String> assetHashes
    ) {
        public RuntimeResource {
            body = body.deepCopy();
            requiredCapabilities = List.copyOf(requiredCapabilities);
            assetHashes = List.copyOf(assetHashes);
        }

        @Override
        public JsonObject body() {
            return body.deepCopy();
        }
    }

    public record RuntimeSnapshotAsset(
        String hash,
        String mediaType,
        long sizeBytes,
        String logicalPath
    ) {}
}
