package com.apeyron.theatron.plugin.runtime;

public final class DeploymentEnvelopeException extends Exception {
    public DeploymentEnvelopeException(String message) {
        super(message);
    }

    public DeploymentEnvelopeException(String message, Throwable cause) {
        super(message, cause);
    }
}
