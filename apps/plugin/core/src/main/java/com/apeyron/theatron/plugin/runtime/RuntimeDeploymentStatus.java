package com.apeyron.theatron.plugin.runtime;

public enum RuntimeDeploymentStatus {
    STAGED("staged"),
    PREPARED("prepared"),
    APPLYING("applying"),
    ACTIVE("active"),
    FAILED("failed");

    private final String wireName;

    RuntimeDeploymentStatus(String wireName) {
        this.wireName = wireName;
    }

    public String wireName() {
        return wireName;
    }

    public static RuntimeDeploymentStatus fromWireName(String wireName) {
        for (RuntimeDeploymentStatus status : values()) {
            if (status.wireName.equals(wireName)) return status;
        }
        throw new IllegalArgumentException("unknown runtime deployment status: " + wireName);
    }
}
