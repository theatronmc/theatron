package com.apeyron.theatron.plugin.link;

import java.util.concurrent.CompletableFuture;

/**
 * Trades the server token for a fresh one, authenticated by the installation proof
 * ({@code POST /api/mc/installations/server-token}).
 *
 * <p>The token is minted for 30 days; without this a linked server fell off the link a month after
 * it was installed and only a re-link from Studio brought it back. The engine accepts a token that
 * already expired (within its renewal grace), so a server that was offline past the expiry recovers
 * on its own too.
 *
 * <p>Completes with the fresh token, or exceptionally: {@link Refused} when the engine refused this
 * installation (superseded by a re-link, server deactivated or removed — or a skewed clock), which
 * the link retries only slowly; anything else is retried with the normal backoff.
 */
@FunctionalInterface
public interface ServerTokenRenewer {

    CompletableFuture<String> renew(String currentToken);

    /** For clients with no installation behind them (the link probe): every renewal is a retryable failure. */
    static ServerTokenRenewer unavailable() {
        return current -> CompletableFuture.failedFuture(
            new IllegalStateException("server token renewal is not available"));
    }

    /** The engine refused to renew this installation's token. Fast retries cannot fix it; a re-link can. */
    final class Refused extends RuntimeException {
        public Refused(String message) {
            super(message);
        }
    }
}
