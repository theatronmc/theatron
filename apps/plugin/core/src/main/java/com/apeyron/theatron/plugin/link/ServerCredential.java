package com.apeyron.theatron.plugin.link;

import java.util.Optional;

/**
 * The server token the engine issued, held in one place so a relink can replace the link
 * client without dropping the credential.
 *
 * <p>The plugin obtains it while consuming the Studio-issued enrollment token and publishes it here,
 * and the link replaces it each time it renews it ({@link ServerTokenRenewer}).
 *
 * <p>{@code volatile}: written on a network thread, read on the main thread.
 */
public final class ServerCredential {

    private volatile String token;

    public synchronized void set(String token) {
        this.token = token;
    }

    /**
     * Swaps in a renewed token only while {@code previous} is still the one held, so a renewal that
     * lands after a re-link or an unlink cannot resurrect the token it replaced.
     */
    public synchronized boolean replace(String previous, String next) {
        if (token == null || !token.equals(previous)) return false;
        token = next;
        return true;
    }

    /** Cleared on unlink, or when the active installation is gone. */
    public synchronized void clear() {
        this.token = null;
    }

    public Optional<String> get() {
        return Optional.ofNullable(token);
    }

    public boolean isPresent() {
        return token != null;
    }
}
