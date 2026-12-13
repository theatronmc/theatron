package com.apeyron.theatron.plugin.runtime;

public record DeploymentStagingResult(
    boolean ok,
    String message
) {
    public static DeploymentStagingResult ok(String message) {
        return new DeploymentStagingResult(true, message);
    }

    public static DeploymentStagingResult failed(String message) {
        return new DeploymentStagingResult(false, message);
    }
}
