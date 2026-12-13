package com.apeyron.theatron.module.gesture;

import java.util.Objects;
import java.util.UUID;

/** Complete immutable identity of one viewer-local projection generation, keyed on the target's subject. */
record ProjectionKey(
    long deploymentGeneration,
    long packGeneration,
    UUID subjectId,
    long subjectGeneration,
    UUID viewerId,
    long viewerGeneration,
    long projectionGeneration,
    long virtualIdGeneration
) {
    ProjectionKey {
        Objects.requireNonNull(subjectId, "subjectId");
        Objects.requireNonNull(viewerId, "viewerId");
        if (deploymentGeneration < 1 || packGeneration < 1 || subjectGeneration < 1
            || viewerGeneration < 1 || projectionGeneration < 1 || virtualIdGeneration < 1) {
            throw new IllegalArgumentException("every projection generation must be positive");
        }
    }
}
