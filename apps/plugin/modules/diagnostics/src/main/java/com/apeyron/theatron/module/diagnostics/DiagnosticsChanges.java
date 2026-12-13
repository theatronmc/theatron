package com.apeyron.theatron.module.diagnostics;

import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.files.ChangeOutcome;
import com.apeyron.theatron.api.files.ChangePreview;
import com.apeyron.theatron.api.files.ChangeResult;
import com.apeyron.theatron.api.files.FileBackup;
import com.apeyron.theatron.api.files.FileChange;
import com.apeyron.theatron.api.files.FileContent;
import com.apeyron.theatron.api.files.ServerFileChanges;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/**
 * Answers the Server File Change frames (ADR-0130): masked file reads, backup lists and dry runs one of each
 * kind at a time, and approved changes one at a time. A change arriving while another applies is answered
 * {@code failed} rather than queued, so nothing applies behind the engine's back; every result is recorded
 * against its intent before it is sent, and a repeated intent re-sends that result.
 */
final class DiagnosticsChanges {
    static final String FILE_REQUEST = "diagnostics.file.request";
    static final String FILE_CONTENT = "diagnostics.file.content";
    static final String BACKUPS_REQUEST = "diagnostics.backups.request";
    static final String BACKUPS_LIST = "diagnostics.backups.list";
    static final String PREVIEW_REQUEST = "diagnostics.change.preview.request";
    static final String PREVIEW = "diagnostics.change.preview";
    static final String CHANGE_REQUEST = "diagnostics.change.request";
    static final String CHANGE_RESULT = "diagnostics.change.result";
    static final int MAX_REPLACEMENTS = 20;

    private final ServerFileChanges files;
    private final ChangeLedger ledger;
    private final Replies replies;
    private final AtomicBoolean fileBusy = new AtomicBoolean();
    private final AtomicBoolean backupsBusy = new AtomicBoolean();
    private final AtomicBoolean previewBusy = new AtomicBoolean();
    private final AtomicBoolean applying = new AtomicBoolean();

    DiagnosticsChanges(ServerFileChanges files, ChangeLedger ledger, Replies replies) {
        this.files = files;
        this.ledger = ledger;
        this.replies = replies;
    }

    /** Registers the change handlers, or nothing when the kernel withholds the write surface. */
    static boolean install(
        Supplier<Optional<ServerFileChanges>> serverFileChanges,
        Supplier<ChangeLedger> ledger,
        FrameRegistry frames,
        Replies replies
    ) {
        Optional<ServerFileChanges> files;
        try {
            files = serverFileChanges.get();
        } catch (LinkageError olderKernel) {
            files = Optional.empty();
        }
        if (files.isEmpty()) {
            replies.logger().warning("Theatron diagnostics: this kernel grants no server file changes; update Theatron");
            return false;
        }
        DiagnosticsChanges changes = new DiagnosticsChanges(files.get(), ledger.get(), replies);
        frames.on(FILE_REQUEST, changes::handleFile);
        frames.on(BACKUPS_REQUEST, changes::handleBackups);
        frames.on(PREVIEW_REQUEST, changes::handlePreview);
        frames.on(CHANGE_REQUEST, changes::handleChange);
        return true;
    }

    void handleFile(JsonObject request) {
        String requestId = Replies.string(request, "requestId");
        String path = Replies.path(request, "path");
        if (!Replies.uuid(requestId) || path == null) return;
        replies.singleFlight(fileBusy, requestId, () -> {
            FileContent content = files.read(path);
            JsonObject payload = Replies.identity(requestId);
            payload.addProperty("path", content.path());
            payload.addProperty("sha256", content.sha256());
            payload.addProperty("size", content.size());
            payload.add("lines", strings(content.lines()));
            JsonArray masked = new JsonArray();
            content.maskedLines().forEach(masked::add);
            payload.add("maskedLines", masked);
            replies.answer(FILE_CONTENT, requestId, payload);
        });
    }

    void handleBackups(JsonObject request) {
        String requestId = Replies.string(request, "requestId");
        String path = Replies.path(request, "path");
        if (!Replies.uuid(requestId) || path == null) return;
        replies.singleFlight(backupsBusy, requestId, () -> {
            JsonArray backups = new JsonArray();
            for (FileBackup backup : files.backups(path)) {
                JsonObject value = new JsonObject();
                value.addProperty("backupId", backup.backupId());
                value.addProperty("createdAt", backup.createdAt().toString());
                value.addProperty("size", backup.size());
                backups.add(value);
            }
            JsonObject payload = Replies.identity(requestId);
            payload.addProperty("path", path);
            payload.add("backups", backups);
            replies.answer(BACKUPS_LIST, requestId, payload);
        });
    }

    void handlePreview(JsonObject request) {
        String requestId = Replies.string(request, "requestId");
        if (!Replies.uuid(requestId)) return;
        FileChange change = change(request.get("change"));
        replies.singleFlight(previewBusy, requestId, () -> {
            ChangePreview preview = change == null
                ? new ChangePreview(ChangeOutcome.INVALID, List.of(), 0, ChangePreview.Backup.NONE)
                : files.preview(change);
            JsonArray hunks = new JsonArray();
            for (ChangePreview.Hunk hunk : preview.hunks()) {
                JsonObject value = new JsonObject();
                value.addProperty("line", hunk.line());
                value.add("before", strings(hunk.before()));
                value.add("after", strings(hunk.after()));
                hunks.add(value);
            }
            JsonObject payload = Replies.identity(requestId);
            payload.addProperty("outcome", preview.outcome().wire());
            payload.add("hunks", hunks);
            payload.addProperty("size", preview.size());
            payload.addProperty("backup", preview.backup().wire());
            replies.answer(PREVIEW, requestId, payload);
        });
    }

    void handleChange(JsonObject request) {
        String intentId = Replies.string(request, "intentId");
        if (!Replies.uuid(intentId)) return;
        ChangeLedger.Claim claim = ledger.claim(intentId);
        if (claim.completed() != null) {
            replies.send(CHANGE_RESULT, claim.completed());
            return;
        }
        if (!claim.acquired()) return;
        FileChange change = change(request.get("change"));
        try {
            replies.execute(() -> {
                if (!applying.compareAndSet(false, true)) {
                    replies.logger().warning("Theatron diagnostics refused change " + intentId + ": another change is applying");
                    settle(intentId, ChangeResult.of(ChangeOutcome.FAILED));
                    return;
                }
                try {
                    settle(intentId, apply(intentId, change));
                } finally {
                    applying.set(false);
                }
            });
        } catch (RuntimeException rejected) {
            ledger.release(intentId);
            throw rejected;
        }
    }

    private ChangeResult apply(String intentId, FileChange change) {
        if (change == null) return ChangeResult.of(ChangeOutcome.INVALID);
        try {
            return files.apply(change);
        } catch (IOException | RuntimeException failure) {
            replies.logger().warning("Theatron diagnostics change " + intentId + " failed: " + failure);
            return ChangeResult.of(ChangeOutcome.FAILED);
        }
    }

    private void settle(String intentId, ChangeResult result) {
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", intentId);
        payload.addProperty("outcome", result.outcome().wire());
        if (result.sha256() != null) payload.addProperty("sha256", result.sha256());
        if (result.backupId() != null) payload.addProperty("backupId", result.backupId());
        try {
            ledger.put(intentId, payload);
        } catch (IOException failure) {
            replies.logger().warning("Theatron diagnostics could not record change " + intentId + ": " + failure);
        }
        replies.send(CHANGE_RESULT, payload);
    }

    /** The wire {@code DiagnosticsChange}, or null when any field is missing, mistyped or out of bounds. */
    static FileChange change(JsonElement element) {
        if (element == null || !element.isJsonObject()) return null;
        JsonObject change = element.getAsJsonObject();
        String op = Replies.string(change, "op");
        if (op == null) return null;
        String path = Replies.path(change, "path");
        String expectedSha256 = Replies.string(change, "expectedSha256");
        return switch (op) {
            case "edit" -> {
                List<FileChange.Replacement> replacements = replacements(change.get("replacements"));
                yield path == null || expectedSha256 == null || replacements == null
                    ? null : new FileChange.Edit(path, expectedSha256, replacements);
            }
            case "create" -> {
                String content = Replies.string(change, "content");
                yield path == null || content == null ? null : new FileChange.Create(path, content);
            }
            case "delete" -> path == null || expectedSha256 == null ? null : new FileChange.Delete(path, expectedSha256);
            case "move" -> {
                String from = Replies.path(change, "from");
                String to = Replies.path(change, "to");
                yield from == null || to == null || expectedSha256 == null
                    ? null : new FileChange.Move(from, to, expectedSha256);
            }
            case "restore" -> {
                String backupId = Replies.string(change, "backupId");
                yield path == null || !Replies.uuid(backupId) ? null : new FileChange.Restore(path, backupId);
            }
            default -> null;
        };
    }

    private static List<FileChange.Replacement> replacements(JsonElement element) {
        if (element == null || !element.isJsonArray()) return null;
        JsonArray array = element.getAsJsonArray();
        if (array.isEmpty() || array.size() > MAX_REPLACEMENTS) return null;
        List<FileChange.Replacement> replacements = new ArrayList<>();
        for (JsonElement item : array) {
            if (!item.isJsonObject()) return null;
            String find = Replies.string(item.getAsJsonObject(), "find");
            String replace = Replies.string(item.getAsJsonObject(), "replace");
            if (find == null || find.isEmpty() || replace == null) return null;
            replacements.add(new FileChange.Replacement(find, replace));
        }
        return replacements;
    }

    private static JsonArray strings(List<String> values) {
        JsonArray array = new JsonArray();
        values.forEach(array::add);
        return array;
    }
}
