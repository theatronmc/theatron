package com.apeyron.theatron.plugin.runtime;

import java.util.Optional;

public record RuntimeRecoveryResult(
    Optional<String> activeDeploymentId,
    int failedIntermediateDeployments
) {
}
