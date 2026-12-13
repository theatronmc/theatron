package com.apeyron.theatron.module.diagnostics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.files.ChangeOutcome;
import com.apeyron.theatron.api.files.ChangePreview;
import com.apeyron.theatron.api.files.ChangeResult;
import com.apeyron.theatron.api.files.FileBackup;
import com.apeyron.theatron.api.files.FileChange;
import com.apeyron.theatron.api.files.FileContent;
import com.apeyron.theatron.api.files.ServerFileChanges;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class DiagnosticsChangesTest {
    private static final String REQUEST_ID = "00000000-0000-0000-0000-000000000001";
    private static final String INTENT_ID = "00000000-0000-0000-0000-00000000000a";
    private static final String SECOND_INTENT_ID = "00000000-0000-0000-0000-00000000000b";
    private static final String BACKUP_ID = "00000000-0000-0000-0000-0000000000bb";
    private static final String SHA = "a".repeat(64);

    @TempDir Path data;
    private final List<Response> responses = new ArrayList<>();
    private final List<Runnable> queued = new ArrayList<>();
    private final Map<String, Consumer<JsonObject>> handlers = new HashMap<>();

    @Test
    void answersAMaskedFileWithWireFieldNames() {
        install(new FakeChanges() {
            @Override public FileContent read(String path) {
                assertEquals("server.properties", path);
                return new FileContent(path, SHA, 30, List.of("rcon.password=[masked]", "motd=hi"), List.of(1));
            }
        });

        handlers.get(DiagnosticsChanges.FILE_REQUEST).accept(json(
            "{\"requestId\":\"" + REQUEST_ID + "\",\"path\":\"server.properties\"}"));
        drain();

        assertEquals("diagnostics.file.content", responses.getFirst().type());
        assertEquals(json("{\"requestId\":\"" + REQUEST_ID + "\",\"path\":\"server.properties\",\"sha256\":\"" + SHA
            + "\",\"size\":30,\"lines\":[\"rcon.password=[masked]\",\"motd=hi\"],\"maskedLines\":[1]}"),
            responses.getFirst().payload());
    }

    @Test
    void refusedAndOversizedReadsAreUnavailable() {
        install(new FakeChanges() {
            @Override public FileContent read(String path) throws IOException {
                if (path.equals("gone.yml")) throw new NoSuchFileException(path);
                if (path.equals("plugin.jar")) throw new IOException("not text");
                return new FileContent(path, SHA, 1, List.of("x".repeat(Replies.MAX_PAYLOAD_BYTES)), List.of());
            }
        });

        for (String path : List.of("gone.yml", "plugin.jar", "huge.yml")) {
            handlers.get(DiagnosticsChanges.FILE_REQUEST).accept(json(
                "{\"requestId\":\"" + REQUEST_ID + "\",\"path\":\"" + path + "\"}"));
            drain();
        }

        assertEquals(List.of("not_found", "failed", "failed"),
            responses.stream().map(response -> response.payload().get("reason").getAsString()).toList());
        assertTrue(responses.stream().allMatch(response -> response.type().equals("diagnostics.unavailable")));
    }

    @Test
    void listsBackupsNewestFirst() {
        install(new FakeChanges() {
            @Override public List<FileBackup> backups(String path) {
                return List.of(new FileBackup(BACKUP_ID, Instant.parse("2026-09-16T10:00:00Z"), 12));
            }
        });

        handlers.get(DiagnosticsChanges.BACKUPS_REQUEST).accept(json(
            "{\"requestId\":\"" + REQUEST_ID + "\",\"path\":\"config.yml\"}"));
        drain();

        assertEquals("diagnostics.backups.list", responses.getFirst().type());
        assertEquals(json("{\"requestId\":\"" + REQUEST_ID + "\",\"path\":\"config.yml\",\"backups\":[{\"backupId\":\""
            + BACKUP_ID + "\",\"createdAt\":\"2026-09-16T10:00:00Z\",\"size\":12}]}"), responses.getFirst().payload());
    }

    @Test
    void previewsEveryOperationOfTheWireContract() {
        List<FileChange> previewed = new ArrayList<>();
        install(new FakeChanges() {
            @Override public ChangePreview preview(FileChange change) {
                previewed.add(change);
                return new ChangePreview(ChangeOutcome.APPLIED,
                    List.of(new ChangePreview.Hunk(3, List.of("a: 1"), List.of("a: 2"))), 42, ChangePreview.Backup.KEPT);
            }
        });

        for (String change : List.of(
            "{\"op\":\"edit\",\"path\":\"a.yml\",\"expectedSha256\":\"" + SHA + "\",\"replacements\":[{\"find\":\"a: 1\",\"replace\":\"a: 2\"}]}",
            "{\"op\":\"create\",\"path\":\"b.yml\",\"content\":\"b: 1\\n\"}",
            "{\"op\":\"delete\",\"path\":\"c.jar\",\"expectedSha256\":\"" + SHA + "\"}",
            "{\"op\":\"move\",\"from\":\"d.jar\",\"to\":\"d.jar.disabled\",\"expectedSha256\":\"" + SHA + "\"}",
            "{\"op\":\"restore\",\"path\":\"a.yml\",\"backupId\":\"" + BACKUP_ID + "\"}")) {
            handlers.get(DiagnosticsChanges.PREVIEW_REQUEST).accept(json(
                "{\"requestId\":\"" + REQUEST_ID + "\",\"change\":" + change + "}"));
            drain();
        }

        assertEquals(List.of(
            new FileChange.Edit("a.yml", SHA, List.of(new FileChange.Replacement("a: 1", "a: 2"))),
            new FileChange.Create("b.yml", "b: 1\n"),
            new FileChange.Delete("c.jar", SHA),
            new FileChange.Move("d.jar", "d.jar.disabled", SHA),
            new FileChange.Restore("a.yml", BACKUP_ID)), previewed);
        assertEquals("diagnostics.change.preview", responses.getFirst().type());
        assertEquals(json("{\"requestId\":\"" + REQUEST_ID + "\",\"outcome\":\"applied\",\"hunks\":[{\"line\":3,"
            + "\"before\":[\"a: 1\"],\"after\":[\"a: 2\"]}],\"size\":42,\"backup\":\"kept\"}"), responses.getFirst().payload());
    }

    @Test
    void malformedChangesAreInvalidWithoutReachingTheKernelAndMalformedIdsAreIgnored() {
        install(new FakeChanges());
        List<String> malformed = List.of(
            "null", "\"edit\"", "{\"op\":\"chmod\",\"path\":\"a\"}",
            "{\"op\":\"edit\",\"path\":\"a.yml\",\"expectedSha256\":\"" + SHA + "\",\"replacements\":[]}",
            "{\"op\":\"edit\",\"path\":\"a.yml\",\"expectedSha256\":\"" + SHA + "\",\"replacements\":[{\"find\":\"\",\"replace\":\"x\"}]}",
            "{\"op\":\"edit\",\"path\":\"a.yml\",\"expectedSha256\":\"" + SHA + "\",\"replacements\":"
                + "[" + "{\"find\":\"a\",\"replace\":\"b\"},".repeat(20) + "{\"find\":\"a\",\"replace\":\"b\"}]}",
            "{\"op\":\"create\",\"path\":\"b.yml\",\"content\":7}",
            "{\"op\":\"delete\",\"path\":\"" + "x".repeat(513) + "\",\"expectedSha256\":\"" + SHA + "\"}",
            "{\"op\":\"move\",\"from\":\"d.jar\",\"expectedSha256\":\"" + SHA + "\"}",
            "{\"op\":\"restore\",\"path\":\"a.yml\",\"backupId\":\"../x\"}");

        for (String change : malformed) {
            handlers.get(DiagnosticsChanges.PREVIEW_REQUEST).accept(json(
                "{\"requestId\":\"" + REQUEST_ID + "\",\"change\":" + change + "}"));
            drain();
        }
        handlers.get(DiagnosticsChanges.CHANGE_REQUEST).accept(json(
            "{\"intentId\":\"" + INTENT_ID + "\",\"change\":{\"op\":\"chmod\"}}"));
        drain();
        handlers.get(DiagnosticsChanges.PREVIEW_REQUEST).accept(json("{\"requestId\":\"nope\",\"change\":null}"));
        handlers.get(DiagnosticsChanges.CHANGE_REQUEST).accept(json("{\"intentId\":\"nope\",\"change\":null}"));
        handlers.get(DiagnosticsChanges.FILE_REQUEST).accept(json("{\"requestId\":\"" + REQUEST_ID + "\",\"path\":3}"));

        assertTrue(queued.isEmpty());
        assertEquals(malformed.size() + 1, responses.size());
        for (Response response : responses.subList(0, malformed.size())) {
            assertEquals("invalid", response.payload().get("outcome").getAsString());
        }
        assertEquals(json("{\"intentId\":\"" + INTENT_ID + "\",\"outcome\":\"invalid\"}"), responses.getLast().payload());
    }

    @Test
    void aRepeatedIntentAppliesOnceAndReSendsItsDurableResult() {
        AtomicInteger applies = new AtomicInteger();
        ServerFileChanges files = new FakeChanges() {
            @Override public ChangeResult apply(FileChange change) {
                applies.incrementAndGet();
                return new ChangeResult(ChangeOutcome.APPLIED, SHA, BACKUP_ID);
            }
        };
        install(files);
        Consumer<JsonObject> change = handlers.get(DiagnosticsChanges.CHANGE_REQUEST);
        JsonObject request = json("{\"intentId\":\"" + INTENT_ID + "\",\"change\":{\"op\":\"delete\",\"path\":\"c.jar\","
            + "\"expectedSha256\":\"" + SHA + "\"}}");

        change.accept(request);
        change.accept(request);
        assertEquals(1, queued.size());
        drain();
        change.accept(request);

        JsonObject expected = json("{\"intentId\":\"" + INTENT_ID + "\",\"outcome\":\"applied\",\"sha256\":\"" + SHA
            + "\",\"backupId\":\"" + BACKUP_ID + "\"}");
        assertEquals(1, applies.get());
        assertEquals(2, responses.size());
        responses.forEach(response -> {
            assertEquals("diagnostics.change.result", response.type());
            assertEquals(expected, response.payload());
        });

        handlers.clear();
        install(files);
        handlers.get(DiagnosticsChanges.CHANGE_REQUEST).accept(request);
        assertTrue(queued.isEmpty());
        assertEquals(1, applies.get());
        assertEquals(expected, responses.getLast().payload());
    }

    @Test
    void aChangeArrivingWhileAnotherAppliesFailsInsteadOfQueueing() {
        AtomicInteger applies = new AtomicInteger();
        install(new FakeChanges() {
            @Override public ChangeResult apply(FileChange change) {
                applies.incrementAndGet();
                queued.removeFirst().run();
                return ChangeResult.of(ChangeOutcome.APPLIED);
            }
        });
        Consumer<JsonObject> change = handlers.get(DiagnosticsChanges.CHANGE_REQUEST);
        String delete = "\"change\":{\"op\":\"delete\",\"path\":\"c.jar\",\"expectedSha256\":\"" + SHA + "\"}}";

        change.accept(json("{\"intentId\":\"" + INTENT_ID + "\"," + delete));
        change.accept(json("{\"intentId\":\"" + SECOND_INTENT_ID + "\"," + delete));
        queued.removeFirst().run();

        assertEquals(1, applies.get());
        assertEquals(json("{\"intentId\":\"" + SECOND_INTENT_ID + "\",\"outcome\":\"failed\"}"), responses.get(0).payload());
        assertEquals(json("{\"intentId\":\"" + INTENT_ID + "\",\"outcome\":\"applied\"}"), responses.get(1).payload());
        change.accept(json("{\"intentId\":\"" + SECOND_INTENT_ID + "\"," + delete));
        assertTrue(queued.isEmpty());
        assertEquals("failed", responses.getLast().payload().get("outcome").getAsString());
    }

    @Test
    void registersNoChangeHandlersWithoutTheKernelWriteSurface() {
        Replies replies = new Replies(queued::add, (type, payload) -> {}, Logger.getAnonymousLogger());
        assertFalse(DiagnosticsChanges.install(Optional::empty, this::ledger, frames(), replies));
        assertFalse(DiagnosticsChanges.install(() -> { throw new NoSuchMethodError("serverFileChanges"); },
            this::ledger, frames(), replies));
        assertTrue(handlers.isEmpty());
    }

    private void install(ServerFileChanges files) {
        Replies replies = new Replies(
            queued::add, (type, payload) -> responses.add(new Response(type, payload)), Logger.getAnonymousLogger());
        assertTrue(DiagnosticsChanges.install(() -> Optional.of(files), this::ledger, frames(), replies));
    }

    private ChangeLedger ledger() {
        return new ChangeLedger(data.resolve("change-results.json"), Logger.getAnonymousLogger());
    }

    private FrameRegistry frames() {
        return (type, handler) -> {
            handlers.put(type, handler);
            return () -> {};
        };
    }

    private void drain() {
        List<Runnable> tasks = new ArrayList<>(queued);
        queued.clear();
        tasks.forEach(Runnable::run);
    }

    private static JsonObject json(String value) {
        return JsonParser.parseString(value).getAsJsonObject();
    }

    private static class FakeChanges implements ServerFileChanges {
        @Override public FileContent read(String path) throws IOException {
            throw new AssertionError("unexpected read");
        }
        @Override public List<FileBackup> backups(String path) throws IOException {
            throw new AssertionError("unexpected backups");
        }
        @Override public ChangePreview preview(FileChange change) throws IOException {
            throw new AssertionError("unexpected preview");
        }
        @Override public ChangeResult apply(FileChange change) throws IOException {
            throw new AssertionError("unexpected apply");
        }
    }

    private record Response(String type, JsonObject payload) {}
}
