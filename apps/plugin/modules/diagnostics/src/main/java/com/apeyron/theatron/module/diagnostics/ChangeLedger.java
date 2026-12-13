package com.apeyron.theatron.module.diagnostics;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.util.HashSet;
import java.util.Set;
import java.util.logging.Logger;

/**
 * The durable result of every Server File Change Intent this server settled, so none applies twice. It is
 * written like the kernel's file changes (a synced temp file, an atomic move, a synced folder); the module
 * cannot reach the kernel's helper, so the sequence is repeated here.
 */
final class ChangeLedger {
    private static final int MAX_RESULTS = 4096;
    private final Path file;
    private final JsonObject results;
    private final Set<String> inFlight = new HashSet<>();

    ChangeLedger(Path file, Logger logger) {
        this(file, logger, Clock.systemUTC());
    }

    ChangeLedger(Path file, Logger logger, Clock clock) {
        this.file = file;
        this.results = read(file, logger, clock);
    }

    /** Acquired for a new intent; otherwise the stored result, or null while the intent is still applying. */
    synchronized Claim claim(String intentId) {
        if (results.has(intentId)) return new Claim(false, results.getAsJsonObject(intentId).deepCopy());
        return new Claim(inFlight.add(intentId), null);
    }

    synchronized void release(String intentId) {
        inFlight.remove(intentId);
    }

    /** Records the result in memory first, so a failed write still refuses a repeat until restart. */
    synchronized void put(String intentId, JsonObject result) throws IOException {
        if (results.size() >= MAX_RESULTS) results.remove(results.keySet().iterator().next());
        results.add(intentId, result.deepCopy());
        inFlight.remove(intentId);
        Path folder = file.getParent();
        Files.createDirectories(folder);
        Path replacement = file.resolveSibling(file.getFileName() + ".tmp");
        try (FileChannel channel = FileChannel.open(replacement,
            StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING)) {
            ByteBuffer bytes = ByteBuffer.wrap(results.toString().getBytes(StandardCharsets.UTF_8));
            while (bytes.hasRemaining()) channel.write(bytes);
            channel.force(true);
        }
        Files.move(replacement, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        try (FileChannel channel = FileChannel.open(folder, StandardOpenOption.READ)) {
            channel.force(true);
        } catch (AccessDeniedException windows) {
            // Windows cannot open a folder as a channel; NTFS journals the rename.
        }
    }

    /**
     * The stored results. An unreadable ledger is moved aside, not silently treated as empty in place: the
     * next write would erase the only record of which intents already applied.
     */
    private static JsonObject read(Path file, Logger logger, Clock clock) {
        if (!Files.isRegularFile(file)) return new JsonObject();
        try {
            return JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        } catch (IOException | RuntimeException unreadable) {
            Path aside = file.resolveSibling(file.getFileName() + ".corrupt-" + clock.millis());
            try {
                Files.move(file, aside);
                logger.warning("Theatron diagnostics: change ledger " + file.getFileName() + " is unreadable ("
                    + unreadable + "); moved aside to " + aside.getFileName() + " and starting empty");
            } catch (IOException moveFailed) {
                logger.warning("Theatron diagnostics: change ledger " + file.getFileName() + " is unreadable ("
                    + unreadable + ") and could not be moved aside (" + moveFailed + "); starting empty");
            }
            return new JsonObject();
        }
    }

    record Claim(boolean acquired, JsonObject completed) {}
}
