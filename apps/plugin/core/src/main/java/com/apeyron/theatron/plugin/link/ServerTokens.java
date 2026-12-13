package com.apeyron.theatron.plugin.link;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;

/**
 * Reads the {@code exp} of a server token, UNVERIFIED — only to decide when to renew it. The engine
 * verifies every token it is shown; a wrong reading here costs one early or one late renewal.
 */
public final class ServerTokens {

    /** Renew once less than this is left: a weekly window outlasts a long outage or a stopped server. */
    public static final Duration RENEW_BEFORE = Duration.ofDays(7);

    private ServerTokens() {}

    public static Optional<Instant> expiresAt(String token) {
        if (token == null) return Optional.empty();
        String[] parts = token.split("\\.");
        if (parts.length != 3) return Optional.empty();
        try {
            String json = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            JsonObject payload = JsonParser.parseString(json).getAsJsonObject();
            var exp = payload.get("exp");
            if (exp == null || !exp.isJsonPrimitive() || !exp.getAsJsonPrimitive().isNumber()) {
                return Optional.empty();
            }
            return Optional.of(Instant.ofEpochSecond(exp.getAsLong()));
        } catch (RuntimeException unreadable) {
            return Optional.empty();
        }
    }

    public static boolean expired(String token, Instant now) {
        return expiresAt(token).map(exp -> !exp.isAfter(now)).orElse(false);
    }

    public static boolean renewalDue(String token, Instant now) {
        return expiresAt(token).map(exp -> exp.isBefore(now.plus(RENEW_BEFORE))).orElse(false);
    }
}
