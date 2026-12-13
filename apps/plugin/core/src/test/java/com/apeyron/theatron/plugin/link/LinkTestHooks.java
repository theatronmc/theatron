package com.apeyron.theatron.plugin.link;

import java.util.Optional;
import java.util.logging.Logger;

/** Lets tests outside this package build a real client and deliver a close code without a WebSocket server. */
public final class LinkTestHooks {
    private LinkTestHooks() { }

    public static LinkClient client() {
        ServerCredential credential = new ServerCredential();
        credential.set("server-token");
        return new LinkClient(Logger.getLogger("test"), new LinkConfig("http://127.0.0.1:1"), new ServerMetrics() {
            @Override public int onlinePlayers() { return 0; }
            @Override public double tps() { return 0; }
            @Override public long heapUsedMb() { return 0; }
            @Override public long heapMaxMb() { return 0; }
        }, credential, () -> "0.2.0", () -> "1.21.8", () -> "Paper", Optional::empty,
            (type, payload) -> { }, (state, lastError, serverName) -> { });
    }

    public static void close(LinkClient client, int closeCode) {
        client.onDisconnected(closeCode, "test close");
    }
}
