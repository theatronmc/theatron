package com.apeyron.theatron.module.diagnostics;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.NoSuchFileException;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;
import java.util.logging.Logger;

/** Off-thread, one-at-a-time answers to `diagnostics.*` requests, and the frame field readers they share. */
final class Replies {
    static final String UNAVAILABLE = "diagnostics.unavailable";
    /** Below the engine's 1 MiB frame cap, leaving room for the envelope. */
    static final int MAX_PAYLOAD_BYTES = 1_000_000;
    static final int MAX_PATH_CHARS = 512;

    private final Executor async;
    private final BiConsumer<String, JsonObject> send;
    private final Logger logger;

    Replies(Executor async, BiConsumer<String, JsonObject> send, Logger logger) {
        this.async = async;
        this.send = send;
        this.logger = logger;
    }

    /** Runs {@code work} off-thread unless one of its kind is running, which answers {@code busy}. */
    void singleFlight(AtomicBoolean busy, String requestId, Work work) {
        if (!busy.compareAndSet(false, true)) {
            unavailable(requestId, "busy");
            return;
        }
        try {
            async.execute(() -> {
                try {
                    work.run();
                } catch (NoSuchFileException missing) {
                    unavailable(requestId, "not_found");
                } catch (IOException | RuntimeException failure) {
                    logger.warning("Theatron diagnostics read failed: " + failure);
                    unavailable(requestId, "failed");
                } finally {
                    busy.set(false);
                }
            });
        } catch (RuntimeException rejected) {
            busy.set(false);
            throw rejected;
        }
    }

    void execute(Runnable task) {
        async.execute(task);
    }

    /** Sends a request answer, or {@code failed} when it would not fit in one frame. */
    void answer(String type, String requestId, JsonObject payload) {
        if (payload.toString().getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
            unavailable(requestId, "failed");
            return;
        }
        send.accept(type, payload);
    }

    void send(String type, JsonObject payload) {
        send.accept(type, payload);
    }

    void unavailable(String requestId, String reason) {
        JsonObject payload = identity(requestId);
        payload.addProperty("reason", reason);
        send.accept(UNAVAILABLE, payload);
    }

    Logger logger() {
        return logger;
    }

    static JsonObject identity(String requestId) {
        JsonObject payload = new JsonObject();
        payload.addProperty("requestId", requestId);
        return payload;
    }

    static String string(JsonObject value, String key) {
        JsonElement element = value.get(key);
        return element != null && element.isJsonPrimitive() && element.getAsJsonPrimitive().isString()
            ? element.getAsString() : null;
    }

    static String path(JsonObject value, String key) {
        String path = string(value, key);
        return path != null && path.length() <= MAX_PATH_CHARS ? path : null;
    }

    static boolean uuid(String value) {
        try {
            return value != null && UUID.fromString(value).toString().equals(value);
        } catch (IllegalArgumentException failure) {
            return false;
        }
    }

    @FunctionalInterface
    interface Work {
        void run() throws IOException;
    }
}
