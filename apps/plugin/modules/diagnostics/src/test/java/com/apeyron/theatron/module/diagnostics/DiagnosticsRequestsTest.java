package com.apeyron.theatron.module.diagnostics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.files.FileEntry;
import com.apeyron.theatron.api.files.FileListing;
import com.apeyron.theatron.api.files.LogTail;
import com.apeyron.theatron.api.files.ServerFiles;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.AccessDeniedException;
import java.nio.file.NoSuchFileException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;

final class DiagnosticsRequestsTest {
    private static final String REQUEST_ID = "00000000-0000-0000-0000-000000000001";
    private static final String SECOND_ID = "00000000-0000-0000-0000-000000000002";
    private static final Instant CAPTURED = Instant.parse("2026-09-16T10:00:00Z");

    private final List<Response> responses = new ArrayList<>();
    private final List<Runnable> queued = new ArrayList<>();
    private final Map<String, Consumer<JsonObject>> handlers = new HashMap<>();

    @Test
    void answersARedactedLogSnapshot() {
        install(() -> new FakeFiles() {
            @Override public LogTail tailLatestLog(int maxLines, int maxBytes) {
                assertEquals(200, maxLines);
                assertEquals(65536, maxBytes);
                return new LogTail(List.of("Steve[/198.51.100.4:50000] logged in"), true, CAPTURED);
            }
        });

        handlers.get(DiagnosticsRequests.LOG_REQUEST).accept(logRequest(REQUEST_ID, 200, 65536));
        drain();

        Response snapshot = responses.getFirst();
        assertEquals("diagnostics.log.snapshot", snapshot.type());
        assertEquals(REQUEST_ID, snapshot.payload().get("requestId").getAsString());
        assertEquals("Steve[/[ip]] logged in", snapshot.payload().getAsJsonArray("lines").get(0).getAsString());
        assertTrue(snapshot.payload().get("truncated").getAsBoolean());
        assertEquals("2026-09-16T10:00:00Z", snapshot.payload().get("capturedAt").getAsString());
    }

    @Test
    void answersAFilesPageWithWireFieldNames() {
        install(() -> new FakeFiles() {
            @Override public FileListing list(String relativePath, String cursor, int limit) {
                assertEquals("plugins", relativePath);
                assertEquals("abc", cursor);
                assertEquals(1000, limit);
                return new FileListing("plugins", List.of(
                    new FileEntry("Theatron", FileEntry.Kind.DIRECTORY, 0, CAPTURED),
                    new FileEntry("theatron.jar", FileEntry.Kind.FILE, 1024, CAPTURED)), null);
            }
        });

        handlers.get(DiagnosticsRequests.FILES_REQUEST).accept(filesRequest(REQUEST_ID, "plugins", "abc"));
        drain();

        JsonObject page = responses.getFirst().payload();
        assertEquals("diagnostics.files.page", responses.getFirst().type());
        assertEquals(REQUEST_ID, page.get("requestId").getAsString());
        assertEquals("plugins", page.get("path").getAsString());
        assertTrue(page.get("nextCursor").isJsonNull());
        assertEquals("directory", page.getAsJsonArray("entries").get(0).getAsJsonObject().get("kind").getAsString());
        JsonObject file = page.getAsJsonArray("entries").get(1).getAsJsonObject();
        assertEquals("theatron.jar", file.get("name").getAsString());
        assertEquals("file", file.get("kind").getAsString());
        assertEquals(1024, file.get("size").getAsLong());
        assertEquals("2026-09-16T10:00:00Z", file.get("modifiedAt").getAsString());
    }

    @Test
    void mapsMissingOrDeniedPathsToNotFoundAndOtherFailuresToFailed() {
        install(() -> new FakeFiles() {
            @Override public FileListing list(String relativePath, String cursor, int limit) throws IOException {
                if (relativePath.equals("gone")) throw new NoSuchFileException(relativePath);
                throw new AccessDeniedException(relativePath);
            }
        });

        handlers.get(DiagnosticsRequests.FILES_REQUEST).accept(filesRequest(REQUEST_ID, "gone", null));
        drain();
        handlers.get(DiagnosticsRequests.FILES_REQUEST).accept(filesRequest(SECOND_ID, "locked", null));
        drain();

        assertEquals("diagnostics.unavailable", responses.get(0).type());
        assertEquals("not_found", responses.get(0).payload().get("reason").getAsString());
        assertEquals(SECOND_ID, responses.get(1).payload().get("requestId").getAsString());
        assertEquals("failed", responses.get(1).payload().get("reason").getAsString());
    }

    @Test
    void secondConcurrentReadOfTheSameKindIsBusy() {
        install(() -> new FakeFiles() {
            @Override public LogTail tailLatestLog(int maxLines, int maxBytes) {
                return new LogTail(List.of(), false, CAPTURED);
            }
            @Override public FileListing list(String relativePath, String cursor, int limit) {
                return new FileListing("", List.of(), null);
            }
        });

        handlers.get(DiagnosticsRequests.LOG_REQUEST).accept(logRequest(REQUEST_ID, 10, 10));
        handlers.get(DiagnosticsRequests.LOG_REQUEST).accept(logRequest(SECOND_ID, 10, 10));
        handlers.get(DiagnosticsRequests.FILES_REQUEST).accept(filesRequest(SECOND_ID, "", null));

        assertEquals(1, responses.size());
        assertEquals(SECOND_ID, responses.getFirst().payload().get("requestId").getAsString());
        assertEquals("busy", responses.getFirst().payload().get("reason").getAsString());
        assertEquals(2, queued.size());

        drain();
        handlers.get(DiagnosticsRequests.LOG_REQUEST).accept(logRequest(SECOND_ID, 10, 10));
        drain();
        assertEquals("diagnostics.log.snapshot", responses.getLast().type());
    }

    @Test
    void ignoresMalformedRequests() {
        install(FakeFiles::new);
        Consumer<JsonObject> log = handlers.get(DiagnosticsRequests.LOG_REQUEST);
        Consumer<JsonObject> files = handlers.get(DiagnosticsRequests.FILES_REQUEST);

        log.accept(logRequest("not-a-uuid", 10, 10));
        log.accept(logRequest("00000000-0000-0000-0000-00000000000A", 10, 10));
        log.accept(logRequest(REQUEST_ID, 0, 10));
        log.accept(logRequest(REQUEST_ID, 501, 10));
        log.accept(logRequest(REQUEST_ID, 10, 262145));
        JsonObject fractional = logRequest(REQUEST_ID, 10, 10);
        fractional.addProperty("maxLines", 1.5);
        log.accept(fractional);
        files.accept(filesRequest(REQUEST_ID, "x".repeat(513), null));
        files.accept(filesRequest(REQUEST_ID, "", "c".repeat(129)));
        JsonObject numericPath = filesRequest(REQUEST_ID, "", null);
        numericPath.addProperty("path", 7);
        files.accept(numericPath);
        files.accept(new JsonObject());

        assertTrue(responses.isEmpty());
        assertTrue(queued.isEmpty());
    }

    @Test
    void registersNoHandlersWhenTheKernelLacksTheServerFileSurface() {
        assertFalse(installed(() -> { throw new AbstractMethodError("serverFiles"); }));
        assertTrue(handlers.isEmpty());
    }

    private void install(Supplier<ServerFiles> files) {
        assertTrue(installed(files));
    }

    private boolean installed(Supplier<ServerFiles> files) {
        FrameRegistry frames = (type, handler) -> {
            handlers.put(type, handler);
            return () -> {};
        };
        Replies replies = new Replies(
            queued::add, (type, payload) -> responses.add(new Response(type, payload)), Logger.getAnonymousLogger());
        return DiagnosticsRequests.install(files, frames, replies);
    }

    private void drain() {
        List<Runnable> tasks = new ArrayList<>(queued);
        queued.clear();
        tasks.forEach(Runnable::run);
    }

    private static JsonObject logRequest(String requestId, int maxLines, int maxBytes) {
        JsonObject request = new JsonObject();
        request.addProperty("requestId", requestId);
        request.addProperty("maxLines", maxLines);
        request.addProperty("maxBytes", maxBytes);
        return request;
    }

    private static JsonObject filesRequest(String requestId, String path, String cursor) {
        JsonObject request = new JsonObject();
        request.addProperty("requestId", requestId);
        request.addProperty("path", path);
        if (cursor != null) request.addProperty("cursor", cursor);
        return request;
    }

    private static class FakeFiles implements ServerFiles {
        @Override public LogTail tailLatestLog(int maxLines, int maxBytes) throws IOException {
            throw new AssertionError("unexpected log read");
        }
        @Override public FileListing list(String relativePath, String cursor, int limit) throws IOException {
            throw new AssertionError("unexpected listing");
        }
    }

    private record Response(String type, JsonObject payload) {}
}
