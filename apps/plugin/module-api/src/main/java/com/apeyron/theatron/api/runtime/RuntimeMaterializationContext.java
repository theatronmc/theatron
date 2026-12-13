package com.apeyron.theatron.api.runtime;

import java.util.Optional;

public record RuntimeMaterializationContext(
    String acquiredDeploymentId,
    String runtimeSnapshotHash,
    String exactTarget,
    String presentationInputHash,
    Optional<RuntimeResourcePackManifest> resourcePack,
    RuntimeReferenceLookup references,
    RuntimeResourceLookup resources
) {
    private static final String EMPTY_HASH = "0".repeat(64);
    private static final RuntimeMaterializationContext LOCAL = new RuntimeMaterializationContext(
        RuntimeDeploymentContext.LOCAL_DEPLOYMENT_ID,
        EMPTY_HASH,
        "local",
        EMPTY_HASH,
        Optional.empty(), RuntimeReferenceLookup.NONE, RuntimeResourceLookup.NONE);

    public RuntimeMaterializationContext {
        if (acquiredDeploymentId == null || acquiredDeploymentId.isBlank() || acquiredDeploymentId.length() > 128) {
            throw new IllegalArgumentException("acquired deployment id is required");
        }
        runtimeSnapshotHash = RuntimeContractConstraints.requireSha256(runtimeSnapshotHash, "runtime snapshot hash");
        if (exactTarget == null || !exactTarget.matches("paper-[a-zA-Z0-9.-]{1,48}|local")) {
            throw new IllegalArgumentException("exact runtime target is not valid");
        }
        presentationInputHash = RuntimeContractConstraints.requireSha256(
            presentationInputHash, "presentation input hash");
        resourcePack = resourcePack == null ? Optional.empty() : resourcePack;
        references = java.util.Objects.requireNonNull(references, "candidate reference lookup");
        resources = java.util.Objects.requireNonNull(resources, "candidate resource lookup");
    }

    public static RuntimeMaterializationContext verified(
        String acquiredDeploymentId,
        String runtimeSnapshotHash,
        String exactTarget,
        String presentationInputHash,
        RuntimeResourcePackManifest resourcePack
    ) {
        return new RuntimeMaterializationContext(
            acquiredDeploymentId,
            runtimeSnapshotHash,
            exactTarget,
            presentationInputHash,
            Optional.ofNullable(resourcePack), RuntimeReferenceLookup.NONE, RuntimeResourceLookup.NONE);
    }

    public RuntimeMaterializationContext withReferences(RuntimeReferenceLookup lookup) {
        return new RuntimeMaterializationContext(acquiredDeploymentId, runtimeSnapshotHash, exactTarget,
            presentationInputHash, resourcePack, lookup, resources);
    }

    public RuntimeMaterializationContext withResources(RuntimeResourceLookup lookup) {
        return new RuntimeMaterializationContext(acquiredDeploymentId, runtimeSnapshotHash, exactTarget,
            presentationInputHash, resourcePack, references, lookup);
    }

    public static RuntimeMaterializationContext local() {
        return LOCAL;
    }

    public RuntimeDeploymentContext deploymentContext() {
        return RuntimeDeploymentContext.active(acquiredDeploymentId);
    }

    public boolean isLocal() {
        return RuntimeDeploymentContext.LOCAL_DEPLOYMENT_ID.equals(acquiredDeploymentId);
    }

    public void requirePresentation(String resourceKey, String resourcePresentationInputHash, String presentationKey)
        throws InvalidRuntimeResourceException {
        if (!presentationInputHash.equals(resourcePresentationInputHash)) {
            throw new InvalidRuntimeResourceException(resourceKey + ": presentation input hash does not match deployment");
        }
        RuntimeResourcePackManifest manifest = resourcePack.orElseThrow(() ->
            new InvalidRuntimeResourceException(resourceKey + ": presentation requires a resource pack"));
        if (!manifest.presentationKeys().contains(presentationKey)) {
            throw new InvalidRuntimeResourceException(resourceKey + ": presentation key is absent from resource pack: "
                + presentationKey);
        }
    }
}
