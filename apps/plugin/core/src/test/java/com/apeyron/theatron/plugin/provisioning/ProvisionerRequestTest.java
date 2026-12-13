package com.apeyron.theatron.plugin.provisioning;

import org.junit.jupiter.api.Test;

import java.net.http.HttpRequest;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class ProvisionerRequestTest {

    @Test
    void dependencyDownloadRequestCarriesInstallationProofForTheExactQueryPath() {
        HttpRequest request = Provisioner.dependencyDownloadUrlRequest(
            "https://engine.example",
            "provider/citizens/Citizens-2.0.37-b3760.jar",
            "server-token",
            (method, path, body) -> Map.of(
                "x-theatron-proof-timestamp", "2026-08-21T12:00:00Z",
                "x-theatron-proof-nonce", "nonce-1234",
                "x-theatron-proof-body-sha256", "empty-hash",
                "x-theatron-proof-signature", method + ":" + path + ":" + body.length
            )
        );

        String signedPath = "/api/gateway/dependencies/download-url"
            + "?key=provider%2Fcitizens%2FCitizens-2.0.37-b3760.jar";
        assertEquals("https://engine.example" + signedPath, request.uri().toString());
        assertEquals("Bearer server-token", request.headers().firstValue("Authorization").orElseThrow());
        assertEquals("2026-08-21T12:00:00Z",
            request.headers().firstValue("x-theatron-proof-timestamp").orElseThrow());
        assertEquals("nonce-1234",
            request.headers().firstValue("x-theatron-proof-nonce").orElseThrow());
        assertEquals("empty-hash",
            request.headers().firstValue("x-theatron-proof-body-sha256").orElseThrow());
        assertEquals("GET:" + signedPath + ":0",
            request.headers().firstValue("x-theatron-proof-signature").orElseThrow());
    }
}
