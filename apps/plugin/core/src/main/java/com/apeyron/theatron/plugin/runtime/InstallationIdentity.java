package com.apeyron.theatron.plugin.runtime;

public record InstallationIdentity(
    String installationId,
    String tenantId,
    String serverId,
    String proofKeyFingerprint,
    String wrappingKeyFingerprint,
    String serverToken,
    String proofPrivateKeyPem,
    String wrappingPrivateKeyPem
) {}
