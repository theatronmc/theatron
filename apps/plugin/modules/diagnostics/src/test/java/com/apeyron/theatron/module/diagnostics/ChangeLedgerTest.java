package com.apeyron.theatron.module.diagnostics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Handler;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class ChangeLedgerTest {
    private static final String INTENT_ID = "00000000-0000-0000-0000-00000000000a";

    @TempDir Path data;

    @Test
    void aResultSurvivesARestartAndLeavesNoTempFile() throws IOException {
        Path file = data.resolve("change-results.json");
        ChangeLedger ledger = new ChangeLedger(file, Logger.getAnonymousLogger());
        assertTrue(ledger.claim(INTENT_ID).acquired());
        ledger.put(INTENT_ID, JsonParser.parseString("{\"outcome\":\"applied\"}").getAsJsonObject());

        ChangeLedger.Claim reopened = new ChangeLedger(file, Logger.getAnonymousLogger()).claim(INTENT_ID);
        assertFalse(reopened.acquired());
        assertEquals("applied", reopened.completed().get("outcome").getAsString());
        assertEquals(List.of("change-results.json"), names());
    }

    @Test
    void aCorruptLedgerIsMovedAsideWithAWarningInsteadOfOverwritten() throws IOException {
        Path file = data.resolve("change-results.json");
        Files.writeString(file, "{\"" + INTENT_ID + "\": {\"outcome\": \"appl");
        List<LogRecord> warnings = new ArrayList<>();
        Logger logger = Logger.getAnonymousLogger();
        logger.setUseParentHandlers(false);
        logger.addHandler(new Handler() {
            @Override public void publish(LogRecord record) { warnings.add(record); }
            @Override public void flush() {}
            @Override public void close() {}
        });
        Clock clock = Clock.fixed(Instant.ofEpochMilli(1_758_000_000_000L), ZoneOffset.UTC);

        ChangeLedger ledger = new ChangeLedger(file, logger, clock);

        Path aside = data.resolve("change-results.json.corrupt-1758000000000");
        assertEquals("{\"" + INTENT_ID + "\": {\"outcome\": \"appl", Files.readString(aside));
        assertFalse(Files.exists(file));
        assertEquals(1, warnings.size());
        assertTrue(warnings.getFirst().getMessage().contains("moved aside"));
        ChangeLedger.Claim claim = ledger.claim(INTENT_ID);
        assertTrue(claim.acquired());
        assertNull(claim.completed());

        ledger.put(INTENT_ID, new JsonObject());
        assertEquals(List.of("change-results.json", "change-results.json.corrupt-1758000000000"), names());
    }

    private List<String> names() throws IOException {
        try (var files = Files.list(data)) {
            return files.map(path -> path.getFileName().toString()).sorted().toList();
        }
    }
}
