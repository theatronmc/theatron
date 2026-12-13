package com.apeyron.theatron.plugin.runtime;

import java.sql.SQLException;

public final class RuntimeStoreValidationException extends SQLException {
    public RuntimeStoreValidationException(String message) {
        super(message);
    }

    public RuntimeStoreValidationException(String message, Throwable cause) {
        super(message, cause);
    }
}
