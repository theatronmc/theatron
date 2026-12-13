package com.apeyron.theatron.plugin.runtime;

public record InstallationEnrollmentAttempt(
    String requestId,
    String enrollmentToken,
    String proofPublicKeyPem,
    String proofPrivateKeyPem,
    String wrappingPublicKeyPem,
    String wrappingPrivateKeyPem
) {}
