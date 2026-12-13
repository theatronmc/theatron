package com.apeyron.theatron.plugin.link;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * The link renews its own 30-day server token. The engine is not dialled for real (port 1 refuses), so every
 * assertion is about what the client asked its {@link ServerTokenRenewer} and what it did with the answer.
 */
final class LinkClientTokenRenewalTest {

    private final ServerCredential credential = new ServerCredential();
    private final List<String> renewed = new CopyOnWriteArrayList<>();
    private LinkClient client;

    @AfterEach
    void stop() {
        if (client != null) client.stop();
    }

    @Test
    void anAlreadyExpiredTokenIsRenewedBeforeTheFirstConnect() {
        String expired = token(Instant.now().minus(Duration.ofDays(1)));
        credential.set(expired);
        client = client(current -> CompletableFuture.completedFuture(fresh(current)));

        client.start();

        await(() -> credential.get().orElseThrow().startsWith("fresh"));
        assertEquals(List.of(expired), renewed);
        assertEquals(LinkClient.State.RETRYING, awaitState(LinkClient.State.RETRYING),
            "It dials with the renewed token; only the unreachable test engine keeps it retrying");
    }

    @Test
    void aTokenWithinAWeekOfExpiryIsRenewedProactively() {
        String expiring = token(Instant.now().plus(Duration.ofDays(3)));
        credential.set(expiring);
        client = client(current -> CompletableFuture.completedFuture(fresh(current)));

        client.start();

        await(() -> !renewed.isEmpty());
        assertEquals(List.of(expiring), renewed);
    }

    @Test
    void aFreshTokenIsNotRenewed() {
        credential.set(token(Instant.now().plus(Duration.ofDays(20))));
        client = client(current -> CompletableFuture.completedFuture(fresh(current)));

        client.start();

        awaitState(LinkClient.State.RETRYING);
        assertTrue(renewed.isEmpty());
    }

    @Test
    void aRefusedHandshakeRenewsInsteadOfDroppingTheCredential() {
        String valid = token(Instant.now().plus(Duration.ofDays(20)));
        credential.set(valid);
        client = client(current -> CompletableFuture.completedFuture(fresh(current)));
        client.start();
        awaitState(LinkClient.State.RETRYING);

        client.onDisconnected(GatewayContract.CLOSE_UNAUTHORIZED, "invalid credential");

        assertEquals(valid, credential.get().orElseThrow(), "The token stays: it is what the renewal presents");
        await(() -> !renewed.isEmpty());
        assertEquals(List.of(valid), renewed);
        assertTrue(credential.get().orElseThrow().startsWith("fresh"));
    }

    @Test
    void aRefusedRenewalRetriesSlowlyAndKeepsTheInstallation() {
        String expired = token(Instant.now().minus(Duration.ofDays(1)));
        credential.set(expired);
        client = client(current -> CompletableFuture.failedFuture(
            new ServerTokenRenewer.Refused("HTTP 401")));

        client.start();

        // A 401 also covers a skewed clock or rotated engine keys: not terminal, but not eager either.
        assertEquals(LinkClient.State.RETRYING, awaitState(LinkClient.State.RETRYING));
        assertEquals(LinkClient.RENEWAL_REFUSED, client.lastError());
        assertTrue(client.retryDelayMillis() > LinkClient.REFUSED_RENEWAL_BACKOFF_MS / 2 - 60_000,
            "next attempt in " + client.retryDelayMillis() + " ms");
        assertEquals(List.of(expired), renewed);
        assertEquals(expired, credential.get().orElseThrow(), "Nothing is deleted on a refusal");
    }

    @Test
    void anUnreachableEngineRetriesTheRenewalOfAnExpiredToken() {
        String expired = token(Instant.now().minus(Duration.ofDays(1)));
        credential.set(expired);
        client = client(current -> CompletableFuture.failedFuture(new java.io.IOException("connection refused")));

        client.start();

        assertEquals(LinkClient.State.RETRYING, awaitState(LinkClient.State.RETRYING));
        assertTrue(client.lastError().contains("could not renew the server token"), client.lastError());
        assertEquals(expired, credential.get().orElseThrow());
    }

    @Test
    void aLinkedClientRenewsInTheBackgroundWhenDue() {
        String valid = token(Instant.now().plus(Duration.ofDays(20)));
        credential.set(valid);
        client = client(current -> CompletableFuture.completedFuture(fresh(current)));
        client.start();
        awaitState(LinkClient.State.RETRYING);

        client.renewIfDue();
        assertTrue(renewed.isEmpty(), "Not due yet");

        String expiring = token(Instant.now().plus(Duration.ofDays(2)));
        credential.set(expiring);
        client.renewIfDue();

        await(() -> credential.get().orElseThrow().startsWith("fresh"));
        assertEquals(List.of(expiring), renewed);
    }

    @Test
    void aRenewalLandingAfterARelinkDoesNotOverwriteTheNewCredential() {
        String expiring = token(Instant.now().plus(Duration.ofDays(2)));
        credential.set(expiring);
        CompletableFuture<String> pending = new CompletableFuture<>();
        client = client(current -> pending);
        client.start();
        await(() -> !renewed.isEmpty());

        credential.set("relinked-token");
        pending.complete("fresh-for-the-old-installation");

        assertEquals("relinked-token", credential.get().orElseThrow());
    }

    @Test
    void readsTheExpiryWithoutVerifying() {
        Instant exp = Instant.ofEpochSecond(1_800_000_000L);

        assertEquals(Optional.of(exp), ServerTokens.expiresAt(token(exp)));
        assertEquals(Optional.empty(), ServerTokens.expiresAt("not-a-jwt"));
        assertEquals(false, ServerTokens.renewalDue("not-a-jwt", Instant.now()));
    }

    private LinkClient client(Function<String, CompletableFuture<String>> renew) {
        return new LinkClient(
            Logger.getLogger("test"),
            new LinkConfig("http://127.0.0.1:1"),
            new ServerMetrics() {
                @Override public int onlinePlayers() { return 0; }
                @Override public double tps() { return 0; }
                @Override public long heapUsedMb() { return 0; }
                @Override public long heapMaxMb() { return 0; }
            },
            credential,
            () -> "0.4.2",
            () -> "1.21.11",
            () -> "Paper",
            () -> false,
            () -> null,
            Optional::empty,
            (type, payload) -> { },
            (state, lastError, serverName) -> { },
            current -> {
                renewed.add(current);
                return renew.apply(current);
            });
    }

    private static String fresh(String previous) {
        return "fresh." + Integer.toHexString(previous.hashCode()) + ".sig";
    }

    private static String token(Instant exp) {
        Base64.Encoder encoder = Base64.getUrlEncoder().withoutPadding();
        return encoder.encodeToString("{\"alg\":\"RS256\"}".getBytes(StandardCharsets.UTF_8)) + "."
            + encoder.encodeToString(("{\"type\":\"mc-server\",\"exp\":" + exp.getEpochSecond() + "}")
                .getBytes(StandardCharsets.UTF_8))
            + ".signature";
    }

    private LinkClient.State awaitState(LinkClient.State expected) {
        await(() -> client.state() == expected);
        return client.state();
    }

    private static void await(BooleanSupplier condition) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            if (condition.getAsBoolean()) return;
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                fail("interrupted");
            }
        }
        if (!condition.getAsBoolean()) fail("condition not met within 10s");
    }
}
