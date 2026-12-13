package com.apeyron.theatron.api.runtime;

public record RuntimeDeploymentContext(String activeDeploymentId) {
    public static final String LOCAL_DEPLOYMENT_ID = "local";
    private static final RuntimeDeploymentContext LOCAL = new RuntimeDeploymentContext(LOCAL_DEPLOYMENT_ID);

    public RuntimeDeploymentContext {
        activeDeploymentId = activeDeploymentId == null || activeDeploymentId.isBlank()
            ? LOCAL_DEPLOYMENT_ID
            : activeDeploymentId;
    }

    public static RuntimeDeploymentContext active(String activeDeploymentId) {
        return new RuntimeDeploymentContext(activeDeploymentId);
    }

    public static RuntimeDeploymentContext local() {
        return LOCAL;
    }

    public boolean isLocal() {
        return LOCAL_DEPLOYMENT_ID.equals(activeDeploymentId);
    }
}
