package com.apeyron.theatron.plugin.runtime;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

public final class InstallationEnrollmentClient {

    private static final Gson GSON = new Gson();
    private static final Duration TIMEOUT = Duration.ofSeconds(20);

    private final HttpClient http;

    public InstallationEnrollmentClient(HttpClient http) {
        this.http = http;
    }

    public static InstallationEnrollmentAttempt prepare(String enrollmentToken)
        throws java.security.GeneralSecurityException {
        InstallationIdentityStore.GeneratedKeys keys = InstallationIdentityStore.generateKeys();
        return new InstallationEnrollmentAttempt(
            UUID.randomUUID().toString(),
            enrollmentToken,
            keys.proofPublicKeyPem(),
            keys.proofPrivateKeyPem(),
            keys.wrappingPublicKeyPem(),
            keys.wrappingPrivateKeyPem());
    }

    public InstallationIdentity enroll(String engineUrl, InstallationEnrollmentAttempt attempt)
        throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("enrollmentRequestId", attempt.requestId());
        body.addProperty("enrollmentToken", attempt.enrollmentToken());
        body.addProperty("proofPublicKeyPem", attempt.proofPublicKeyPem());
        body.addProperty("wrappingPublicKeyPem", attempt.wrappingPublicKeyPem());

        HttpRequest request = HttpRequest.newBuilder(URI.create(engineUrl + "/api/mc/installations/enroll"))
            .timeout(TIMEOUT)
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(GSON.toJson(body)))
            .build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() == 401) {
            throw new InstallationEnrollmentRejectedException(
                "The link token is invalid, expired, or already used.", false);
        }
        if (response.statusCode() != 201) {
            throw new InstallationEnrollmentRejectedException(
                "Theatron rejected the link request: HTTP " + response.statusCode() + ".",
                retryableStatus(response.statusCode()),
                retryAfterMillis(response.headers().firstValue("Retry-After").orElse(null), Instant.now()));
        }

        JsonObject json = JsonParser.parseString(response.body()).getAsJsonObject();
        JsonObject token = json.getAsJsonObject("serverToken");
        return new InstallationIdentity(
            string(json, "installationId"),
            string(json, "tenantId"),
            string(json, "serverId"),
            string(json, "proofKeyFingerprint"),
            string(json, "wrappingKeyFingerprint"),
            string(token, "token"),
            attempt.proofPrivateKeyPem(),
            attempt.wrappingPrivateKeyPem());
    }

    static boolean retryableStatus(int status) {
        return status == 408 || status == 425 || status == 429 || status >= 500;
    }

    static long retryAfterMillis(String value, Instant now) {
        if (value == null || value.isBlank()) return 1_000L;
        try {
            long seconds = Long.parseLong(value.trim());
            return Math.min(Duration.ofMinutes(5).toMillis(), Math.max(1_000L, seconds * 1_000L));
        } catch (NumberFormatException ignored) {
            try {
                long millis = Duration.between(
                    now,
                    ZonedDateTime.parse(value.trim(), DateTimeFormatter.RFC_1123_DATE_TIME).toInstant())
                    .toMillis();
                return Math.min(Duration.ofMinutes(5).toMillis(), Math.max(1_000L, millis));
            } catch (RuntimeException invalidDate) {
                return 1_000L;
            }
        }
    }

    private static String string(JsonObject json, String field) {
        var value = json == null ? null : json.get(field);
        if (value == null || !value.isJsonPrimitive() || value.getAsString().isBlank()) {
            throw new IllegalStateException(
                "Theatron returned an incomplete response: " + field + " is missing.");
        }
        return value.getAsString();
    }
}
