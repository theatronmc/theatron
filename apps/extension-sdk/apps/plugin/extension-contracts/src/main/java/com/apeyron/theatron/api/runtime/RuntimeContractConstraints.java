package com.apeyron.theatron.api.runtime;

public final class RuntimeContractConstraints {
    private static final String NAMESPACED_KEY = "[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}";

    private RuntimeContractConstraints() {}

    public static String requireNamespacedKey(String value) {
        if (value == null || !value.matches(NAMESPACED_KEY)) {
            throw new IllegalArgumentException("namespaced resource key is not valid: " + value);
        }
        return value;
    }

    /** Compiler-owned item/ prefix is additional to the authored Resource Key path budget. */
    public static String requirePresentationKey(String value) {
        if (value == null || !value.matches("[a-z0-9][a-z0-9_.-]{0,31}:(?:item/)?[a-z0-9][a-z0-9_./-]{0,95}")) {
            throw new IllegalArgumentException("presentation key is not valid: " + value);
        }
        return value;
    }

    public static String requireSha256(String value, String label) {
        if (value == null || !value.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException(label + " is not valid");
        }
        return value;
    }
}
