package com.apeyron.theatron.api.permission;

/** Observable health of the server-local permission provider. */
public record PermissionProviderStatus(
    State state,
    String providerVersion,
    String apiVersion,
    String requiredApiVersion,
    String reason
) {
    public enum State {
        ABSENT,
        PROVISIONED_COMPATIBLE,
        OPERATOR_COMPATIBLE,
        INCOMPATIBLE,
        UNAVAILABLE
    }

    public boolean available() {
        return state == State.PROVISIONED_COMPATIBLE || state == State.OPERATOR_COMPATIBLE;
    }
}
