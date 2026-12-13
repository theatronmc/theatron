package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;

import java.util.Optional;

/** Immutable presentation projection owned by one acquired deployment. */
public record RuntimePresentation(
    String acquiredDeploymentId,
    String runtimeSnapshotHash,
    String exactTarget,
    String presentationInputHash,
    Optional<RuntimeResourcePackManifest> resourcePack
) {
    public RuntimePresentation {
        RuntimeMaterializationContext validated = RuntimeMaterializationContext.verified(
            acquiredDeploymentId, runtimeSnapshotHash, exactTarget, presentationInputHash, resourcePack == null ? null : resourcePack.orElse(null));
        acquiredDeploymentId = validated.acquiredDeploymentId();
        runtimeSnapshotHash = validated.runtimeSnapshotHash();
        exactTarget = validated.exactTarget();
        presentationInputHash = validated.presentationInputHash();
        resourcePack = validated.resourcePack();
    }

    public static RuntimePresentation from(RuntimeMaterializationContext context) {
        return new RuntimePresentation(
            context.acquiredDeploymentId(), context.runtimeSnapshotHash(), context.exactTarget(),
            context.presentationInputHash(), context.resourcePack());
    }
}
