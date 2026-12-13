package com.apeyron.theatron.plugin.link;

import java.util.logging.ConsoleHandler;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Drives the real {@link LinkClient} against a real engine, with no Minecraft server in
 * the way.
 *
 * <h2>Why this exists</h2>
 *
 * The wire contract is written twice — once in TypeScript
 * ({@code packages/shared-types/src/gateway.ts}) and once in Java
 * ({@link GatewayContract} and {@link Frames}) — because the two ends are different
 * languages and generation is deferred to sprint 02. Two hand-written halves of one
 * contract is the highest-risk thing in this sprint: the engine's own E2E suite proves
 * the TypeScript half against itself and would stay green while the Java half sent
 * {@code plugin_version} to a field called {@code pluginVersion}.
 *
 * <p>The alternative proof is {@code ./gradlew runServer}, which needs a real Paper server
 * — and Paper's first boot stops at Mojang's EULA, which is the operator's to accept and
 * not something a build should do on their behalf. This gets the same evidence for the
 * part that can actually be wrong (headers, URL derivation, frame encoding, fragment
 * reassembly, close-code handling) without that.
 *
 * <p>It is NOT a substitute for running on Paper. Tick safety, command registration and
 * plugin lifecycle can only be judged there.
 *
 * <h2>Usage</h2>
 *
 * <pre>
 * ./gradlew linkProbe -Pengine=http://localhost:3000 -Pkey=&lt;license key&gt; [-Pseconds=20]
 * </pre>
 */
public final class LinkProbe {

    public static void main(String[] args) throws Exception {
        String engine = System.getProperty("theatron.engine", "http://localhost:3000");
        String key = System.getProperty("theatron.key", "");
        int seconds = Integer.parseInt(System.getProperty("theatron.seconds", "15"));

        if (key.isBlank()) {
            System.err.println("Pass a license key: -Pkey=<key>");
            System.exit(2);
        }

        Logger log = Logger.getLogger("LinkProbe");
        log.setUseParentHandlers(false);
        var handler = new ConsoleHandler();
        handler.setLevel(Level.ALL);
        log.addHandler(handler);
        log.setLevel(Level.ALL);

        // Constant metrics: this probe has no server behind it, and the point is the wire,
        // not the numbers.
        ServerMetrics metrics = new ServerMetrics() {
            @Override public int onlinePlayers() { return 7; }
            @Override public double tps() { return 19.87; }
            @Override public long heapUsedMb() { return 384; }
            @Override public long heapMaxMb() { return 2048; }
        };

        var credential = new ServerCredential();
        var client = new LinkClient(
            log,
            new LinkConfig(engine),
            metrics,
            credential,
            () -> "0.2.0-probe",
            () -> "1.21.4",
            () -> "Paper"
        );

        // Prove the plain HTTP leg on its own before blaming the WebSocket leg. When the
        // link stalls, "which of the two steps never finished" is the only question worth
        // answering first, and a stalled future answers nothing by itself.
        try {
            var probeClient = java.net.http.HttpClient.newBuilder()
                .version(java.net.http.HttpClient.Version.HTTP_1_1)
                .connectTimeout(java.time.Duration.ofSeconds(5))
                .build();
            var request = java.net.http.HttpRequest
                .newBuilder(java.net.URI.create(engine + "/api/mc/auth/register"))
                // A request timeout as well as a connect timeout: the h2c hang this probe
                // exists to have caught happened AFTER connecting, so a connect timeout
                // alone would not have bounded it.
                .timeout(java.time.Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .POST(java.net.http.HttpRequest.BodyPublishers.ofString(
                    "{\"licenseKey\":\"" + key + "\"}"))
                .build();
            var response = probeClient.send(request,
                java.net.http.HttpResponse.BodyHandlers.ofString());
            System.out.println("register  : HTTP " + response.statusCode());
        } catch (Exception e) {
            System.out.println("register  : FAILED " + e);
        }

        System.out.println("→ connecting to " + engine + GatewayContract.PATH);
        client.start();

        // Poll rather than sleep-then-check, so the probe reports as soon as it knows.
        long deadline = System.currentTimeMillis() + seconds * 1000L;
        LinkClient.State finalState = client.state();
        while (System.currentTimeMillis() < deadline) {
            finalState = client.state();
            if (finalState == LinkClient.State.STOPPED) break;
            Thread.sleep(200);
        }
        finalState = client.state();

        System.out.println();
        System.out.println("state       : " + finalState);
        System.out.println("server name : " + client.serverName());
        System.out.println("linked for  : " + client.linkedForSeconds() + "s");
        System.out.println("last error  : " + client.lastError());

        client.stop();

        boolean ok = finalState == LinkClient.State.LINKED
            && client.serverName() != null;
        System.out.println();
        System.out.println(ok ? "RESULT: PASS" : "RESULT: FAIL");
        System.exit(ok ? 0 : 1);
    }
}
