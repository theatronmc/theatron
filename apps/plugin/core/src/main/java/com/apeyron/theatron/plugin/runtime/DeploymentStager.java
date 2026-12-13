package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.GatewayContract;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.PrivateKey;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Downloads and locally stages sealed deployments.
 *
 * <p>All work here is HTTP, filesystem, SQLite and crypto. It belongs on the runtime-store
 * executor, never on Paper's main thread. When an ack reporter is supplied, it reports only after
 * local staging has been persisted or after staging has failed.
 */
public final class DeploymentStager {

    private static final int RANGE_CHUNK_BYTES = 4 * 1024 * 1024;
    private static final byte[] EMPTY_BODY = new byte[0];

    private final Supplier<String> engineUrl;
    private final Supplier<Optional<String>> token;
    private final InstallationProofSigner proofSigner;
    private final SealedDeploymentEnvelopeVerifier verifier;
    private final PrivateKey installationWrappingPrivateKey;
    private final RuntimeStore store;
    private final Path stagingDirectory;
    private final HttpClient http;
    private final DeploymentAckReporter ackReporter;

    public DeploymentStager(
        Supplier<String> engineUrl,
        Supplier<Optional<String>> token,
        InstallationProofSigner proofSigner,
        SealedDeploymentEnvelopeVerifier verifier,
        PrivateKey installationWrappingPrivateKey,
        RuntimeStore store,
        Path stagingDirectory,
        HttpClient http
    ) {
        this(engineUrl, token, proofSigner, verifier, installationWrappingPrivateKey, store,
            stagingDirectory, http, null);
    }

    public DeploymentStager(
        Supplier<String> engineUrl,
        Supplier<Optional<String>> token,
        InstallationProofSigner proofSigner,
        SealedDeploymentEnvelopeVerifier verifier,
        PrivateKey installationWrappingPrivateKey,
        RuntimeStore store,
        Path stagingDirectory,
        HttpClient http,
        Consumer<String> outbound
    ) {
        this.engineUrl = engineUrl;
        this.token = token;
        this.proofSigner = proofSigner;
        this.verifier = verifier;
        this.installationWrappingPrivateKey = installationWrappingPrivateKey;
        this.store = store;
        this.stagingDirectory = stagingDirectory;
        this.http = http;
        this.ackReporter = outbound == null ? null : new DeploymentAckReporter(outbound);
    }

    public DeploymentStagingResult stage(Frames.DeploymentAvailable notice) {
        RuntimeThreadGuards.assertNotMainThread("download, verifica e SQLite");
        if (notice == null) return DeploymentStagingResult.failed("Deployment non valido.");
        if (notice.protocolVersion() != GatewayContract.PROTOCOL_VERSION) {
            return fail(notice, "unsupported-format", "Versione deployment non supportata.");
        }
        Optional<String> currentToken = token.get();
        if (currentToken.isEmpty()) return fail(notice, "server-not-linked", "Server non collegato all'Engine.");

        try {
            Files.createDirectories(stagingDirectory);
            byte[] runtimeEnvelopeBytes = download(notice.runtimeEnvelopePath(),
                notice.runtimeEnvelopeSizeBytes(), currentToken.get(), stagingFile(notice.deliveryId(), "runtime"));
            OpenedDeploymentEnvelope runtime = verifier.open(
                new String(runtimeEnvelopeBytes, java.nio.charset.StandardCharsets.UTF_8),
                installationWrappingPrivateKey);
            if (!notice.acquiredDeploymentId().equals(runtime.verified().acquiredDeploymentId())) {
                return fail(notice, "wrong-deployment", "Deployment ricevuto per un'altra pubblicazione.");
            }
            if (!notice.runtimeSnapshotContentHash().equals(runtime.verified().contentHash())) {
                return fail(notice, "content-mismatch", "Deployment ricevuto con contenuto diverso.");
            }

            RuntimeDeployment deployment = new RuntimeDeployment(
                notice.deliveryId(),
                notice.deliveryId(),
                notice.acquiredDeploymentId(),
                notice.runtimeSnapshotContentHash(),
                RuntimeDeploymentStatus.STAGED,
                runtimeEnvelopeBytes);

            List<RuntimeAsset> assets = new ArrayList<>();
            for (Frames.DeploymentAssetRef ref : notice.assetEnvelopeRefs()) {
                byte[] assetEnvelopeBytes = download(ref.envelopePath(), 0L, currentToken.get(),
                    stagingFile(notice.deliveryId(), ref.hash().replaceAll("[^a-zA-Z0-9.-]", "_")));
                OpenedDeploymentEnvelope asset = verifier.open(
                    new String(assetEnvelopeBytes, java.nio.charset.StandardCharsets.UTF_8),
                    installationWrappingPrivateKey);
                if (!"asset".equals(asset.verified().type())) {
                    return fail(notice, "asset-invalid", "Asset deployment non valido.");
                }
                if (!ref.hash().equals(asset.verified().contentHash())
                    || ref.sizeBytes() != asset.verified().sizeBytes()) {
                    return fail(notice, "asset-mismatch", "Asset deployment diverso dalla pubblicazione.");
                }
                assets.add(new RuntimeAsset(
                    asset.verified().contentHash(),
                    asset.verified().sizeBytes(),
                    assetEnvelopeBytes,
                    Optional.of(java.time.Instant.now())));
            }

            Optional<RuntimePresentation> presentation = runtime.verified().materializationContext()
                .map(RuntimePresentation::from);
            store.stageDeployment(deployment, assets, presentation);
            if (ackReporter != null) ackReporter.staged(deployment);
            return DeploymentStagingResult.ok("Deployment scaricato e verificato.");
        } catch (DeploymentEnvelopeException e) {
            return fail(notice, "envelope-invalid", e.getMessage());
        } catch (IOException e) {
            return fail(notice, "local-file-unavailable", "Spazio o file locale non disponibile.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            // Shutdown is not a terminal delivery failure. Reconnect replays the durable notice.
            return DeploymentStagingResult.failed("Download interrotto; ripresa al prossimo collegamento.");
        } catch (SQLException e) {
            return fail(notice, "runtime-store-unavailable", "Archivio runtime locale non disponibile.");
        }
    }

    private DeploymentStagingResult fail(Frames.DeploymentAvailable notice, String reasonCode, String message) {
        if (ackReporter != null && notice != null) {
            ackReporter.failed(notice.deliveryId(), notice.runtimeSnapshotContentHash(), reasonCode, message);
        }
        return DeploymentStagingResult.failed(message);
    }

    public CompletableFuture<DeploymentStagingResult> stageAsync(
        Frames.DeploymentAvailable notice,
        Executor executor
    ) {
        return CompletableFuture.supplyAsync(() -> stage(notice), executor);
    }

    public CompletableFuture<DeploymentStagingResult> stageAsync(
        Frames.DeploymentAvailable notice,
        RuntimeIoExecutor executor
    ) {
        return executor.submit(
            () -> stage(notice),
            () -> DeploymentStagingResult.failed(
                "Deployment in coda: riprova tra poco, il deployment precedente resta attivo."));
    }

    private byte[] download(String path, long expectedSize, String token, Path part)
        throws IOException, InterruptedException {
        long existing = Files.exists(part) ? Files.size(part) : 0L;
        if (expectedSize > 0 && existing > expectedSize) {
            Files.delete(part);
            existing = 0L;
        }
        long offset = existing;
        while (expectedSize <= 0 || offset < expectedSize) {
            long end = expectedSize > 0
                ? Math.min(expectedSize - 1, offset + RANGE_CHUNK_BYTES - 1)
                : offset + RANGE_CHUNK_BYTES - 1;
            HttpRequest request = request(path, token, offset, end);
            HttpResponse<byte[]> response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() == 200) {
                Files.write(part, response.body(), StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
                return Files.readAllBytes(part);
            }
            // Asset envelope length is unknown before the first response. A repeated reference
            // or replay can therefore resume at EOF; callers still verify the sealed bytes.
            if (response.statusCode() == 416 && expectedSize <= 0 && offset > 0
                && response.headers().firstValue("Content-Range").orElse("")
                    .equals("bytes */" + offset)) {
                return Files.readAllBytes(part);
            }
            if (response.statusCode() != 206) {
                throw new IOException("deployment download answered HTTP " + response.statusCode());
            }
            Files.write(part, response.body(), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            offset += response.body().length;
            long total = contentRangeTotal(response.headers().firstValue("Content-Range"));
            if (expectedSize <= 0) expectedSize = total;
            if (response.body().length == 0) throw new IOException("deployment download made no progress");
        }
        return Files.readAllBytes(part);
    }

    private HttpRequest request(String path, String token, long start, long end) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(engineUrl.get() + path))
            .timeout(Duration.ofMinutes(5))
            .header("Authorization", "Bearer " + token)
            .GET();
        if (start > 0 || end >= 0) builder.header("Range", "bytes=" + start + "-" + end);
        for (Map.Entry<String, String> header : proofSigner.proofHeaders("GET", path, EMPTY_BODY).entrySet()) {
            builder.header(header.getKey(), header.getValue());
        }
        return builder.build();
    }

    private Path stagingFile(String deliveryId, String suffix) {
        return stagingDirectory.resolve(deliveryId + "." + suffix + ".envelope.part");
    }

    private static long contentRangeTotal(Optional<String> header) throws IOException {
        if (header.isEmpty()) return -1L;
        int slash = header.get().lastIndexOf('/');
        if (slash < 0) return -1L;
        try {
            return Long.parseLong(header.get().substring(slash + 1));
        } catch (NumberFormatException e) {
            throw new IOException("deployment range response is invalid", e);
        }
    }
}
