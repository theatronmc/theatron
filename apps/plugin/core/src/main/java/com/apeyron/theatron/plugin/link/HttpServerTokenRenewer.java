package com.apeyron.theatron.plugin.link;

import com.apeyron.theatron.plugin.runtime.InstallationProofSigner;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The engine-backed {@link ServerTokenRenewer}: a proof-signed, empty-bodied {@code POST}, then the
 * fresh token is written into {@code installation.json} before anyone uses it.
 *
 * <p>The write is a compare-and-set on the token it replaces ({@link TokenStore}), so a renewal that
 * finishes after a re-link cannot put the old installation's token back. A failed write is logged
 * and the token is still used: the one on disk stays renewable on the next start.
 */
public final class HttpServerTokenRenewer implements ServerTokenRenewer {

    public static final String PATH = "/api/mc/installations/server-token";

    /** Persists a renewed token in place of {@code previous}; returns false when {@code previous} is no longer stored. */
    @FunctionalInterface
    public interface TokenStore {
        boolean replace(String previous, String next) throws IOException;
    }

    private final Logger log;
    private final HttpClient http;
    private final Supplier<String> engineUrl;
    private final Supplier<Optional<InstallationProofSigner>> signer;
    private final TokenStore store;

    public HttpServerTokenRenewer(
        Logger log,
        HttpClient http,
        Supplier<String> engineUrl,
        Supplier<Optional<InstallationProofSigner>> signer,
        TokenStore store
    ) {
        this.log = log;
        this.http = http;
        this.engineUrl = engineUrl;
        this.signer = signer;
        this.store = store;
    }

    @Override
    public CompletableFuture<String> renew(String currentToken) {
        Optional<InstallationProofSigner> proof = signer.get();
        if (proof.isEmpty()) {
            return CompletableFuture.failedFuture(
                new Refused("this server has no installation identity to renew its token with"));
        }
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(engineUrl.get() + PATH))
            .timeout(TheatronHttp.REQUEST_TIMEOUT)
            .header("Authorization", "Bearer " + currentToken)
            .POST(HttpRequest.BodyPublishers.noBody());
        proof.get().proofHeaders("POST", PATH, new byte[0]).forEach(request::header);
        return http.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString())
            .thenApply(response -> {
                int status = response.statusCode();
                if (status == 401 || status == 403) {
                    throw new Refused("the engine refused to renew this server's token (HTTP " + status + ")");
                }
                if (status != 200) {
                    throw new CompletionException(new IOException(
                        "the engine could not renew the server token (HTTP " + status + ")"));
                }
                String fresh = token(response.body());
                persist(currentToken, fresh);
                return fresh;
            });
    }

    private void persist(String previous, String fresh) {
        try {
            if (!store.replace(previous, fresh)) {
                log.warning("[Theatron] Renewed the server token, but installation.json no longer holds the one it "
                    + "replaces (re-linked meanwhile?); not overwriting it.");
            }
        } catch (IOException | RuntimeException e) {
            log.log(Level.WARNING, "[Theatron] Renewed the server token but could not save it to installation.json; "
                + "using it for this run. The saved one will be renewed again at the next start.", e);
        }
    }

    private static String token(String body) {
        try {
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            String token = json.getAsJsonObject("serverToken").get("token").getAsString();
            if (token.isBlank()) throw new IllegalStateException("blank");
            return token;
        } catch (RuntimeException e) {
            throw new CompletionException(new IOException("the engine returned an unreadable renewed token"));
        }
    }
}
