package com.apeyron.theatron.module.diagnostics;

import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.files.FileEntry;
import com.apeyron.theatron.api.files.FileListing;
import com.apeyron.theatron.api.files.LogTail;
import com.apeyron.theatron.api.files.ServerFiles;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/** Answers `diagnostics.*` request frames off the main thread, one read of each kind at a time. */
final class DiagnosticsRequests {
    static final String LOG_REQUEST = "diagnostics.log.request";
    static final String LOG_SNAPSHOT = "diagnostics.log.snapshot";
    static final String FILES_REQUEST = "diagnostics.files.request";
    static final String FILES_PAGE = "diagnostics.files.page";
    static final int MAX_LINES = 500;
    static final int MAX_BYTES = 256 * 1024;
    static final int MAX_CURSOR_CHARS = 128;
    static final int PAGE_SIZE = 1000;

    private final ServerFiles files;
    private final Replies replies;
    private final AtomicBoolean logBusy = new AtomicBoolean();
    private final AtomicBoolean filesBusy = new AtomicBoolean();

    DiagnosticsRequests(ServerFiles files, Replies replies) {
        this.files = files;
        this.replies = replies;
    }

    /** Registers both request handlers, or nothing when the kernel predates the server file surface. */
    static boolean install(Supplier<ServerFiles> serverFiles, FrameRegistry frames, Replies replies) {
        ServerFiles files;
        try {
            files = serverFiles.get();
        } catch (LinkageError | UnsupportedOperationException missing) {
            replies.logger().warning("Theatron diagnostics disabled: this kernel has no server file surface; update Theatron");
            return false;
        }
        DiagnosticsRequests requests = new DiagnosticsRequests(files, replies);
        frames.on(LOG_REQUEST, requests::handleLog);
        frames.on(FILES_REQUEST, requests::handleFiles);
        return true;
    }

    void handleLog(JsonObject request) {
        String requestId = Replies.string(request, "requestId");
        Integer maxLines = bounded(request, "maxLines", MAX_LINES);
        Integer maxBytes = bounded(request, "maxBytes", MAX_BYTES);
        if (!Replies.uuid(requestId) || maxLines == null || maxBytes == null) return;
        replies.singleFlight(logBusy, requestId, () -> {
            LogTail tail = files.tailLatestLog(maxLines, maxBytes);
            JsonArray lines = new JsonArray();
            tail.lines().forEach(line -> lines.add(LogRedaction.redactLine(line)));
            JsonObject payload = Replies.identity(requestId);
            payload.add("lines", lines);
            payload.addProperty("truncated", tail.truncated());
            payload.addProperty("capturedAt", tail.capturedAt().toString());
            replies.send(LOG_SNAPSHOT, payload);
        });
    }

    void handleFiles(JsonObject request) {
        String requestId = Replies.string(request, "requestId");
        String path = Replies.path(request, "path");
        JsonElement cursorValue = request.get("cursor");
        boolean cursorAbsent = cursorValue == null || cursorValue.isJsonNull();
        String cursor = cursorAbsent ? null : Replies.string(request, "cursor");
        if (!Replies.uuid(requestId) || path == null) return;
        if (!cursorAbsent && (cursor == null || cursor.length() > MAX_CURSOR_CHARS)) return;
        replies.singleFlight(filesBusy, requestId, () -> {
            FileListing listing = files.list(path, cursor, PAGE_SIZE);
            JsonArray entries = new JsonArray();
            for (FileEntry entry : listing.entries()) {
                JsonObject value = new JsonObject();
                value.addProperty("name", entry.name());
                value.addProperty("kind", entry.kind().name().toLowerCase(Locale.ROOT));
                value.addProperty("size", entry.size());
                value.addProperty("modifiedAt", entry.modifiedAt().toString());
                entries.add(value);
            }
            JsonObject payload = Replies.identity(requestId);
            payload.addProperty("path", listing.path());
            payload.add("entries", entries);
            payload.add("nextCursor", listing.nextCursor() == null ? JsonNull.INSTANCE : new JsonPrimitive(listing.nextCursor()));
            replies.send(FILES_PAGE, payload);
        });
    }

    private static Integer bounded(JsonObject value, String key, int max) {
        JsonElement element = value.get(key);
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isNumber()) return null;
        try {
            int number = element.getAsBigDecimal().intValueExact();
            return number >= 1 && number <= max ? number : null;
        } catch (ArithmeticException notAnInteger) {
            return null;
        }
    }
}
