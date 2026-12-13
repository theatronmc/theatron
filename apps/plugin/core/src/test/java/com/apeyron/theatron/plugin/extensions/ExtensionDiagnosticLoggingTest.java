package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.extensions.host.lifecycle.RuntimeDiagnostic;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ExtensionDiagnosticLoggingTest {
    @Test void repeatedSubmissionsAndCooldownsStayOutOfNormalConsole() {
        List<LogRecord> records = new ArrayList<>();
        Logger logger = logger(Level.INFO, records);
        for (int i = 0; i < 100; i++) {
            log(logger, "effect.submitted", null, null);
            log(logger, "execution.action-failed", "item.use-cooldown", null);
            log(logger, "graph.execution-failed", "item.use-cooldown", null);
        }
        assertTrue(records.isEmpty());
        log(logger, "execution.action-failed", "item.invalid", null);
        log(logger, "graph.execution-failed", "item.invalid", null);
        assertEquals(1, records.size());
        assertEquals(Level.WARNING, records.getFirst().getLevel());
        assertNull(records.getFirst().getThrown());
    }

    @Test void debugRetainsSubmissionAndRefusalDetails() {
        List<LogRecord> records = new ArrayList<>();
        Logger logger = logger(Level.FINE, records);
        log(logger, "effect.submitted", null, null);
        log(logger, "execution.action-failed", "item.use-cooldown", null);
        log(logger, "graph.execution-failed", "item.use-cooldown", null);
        assertEquals(3, records.size());
        assertTrue(records.stream().allMatch(record -> record.getLevel() == Level.FINE));
        assertTrue(records.stream().allMatch(record -> record.getMessage().contains("generation=2: details")));
    }

    @Test void unexpectedExceptionsAndOperationalWarningsRemainVisible() {
        List<LogRecord> records = new ArrayList<>();
        Logger logger = logger(Level.INFO, records);
        var failure = new IllegalStateException("provider broke");
        log(logger, "execution.failed", null, failure);
        log(logger, "graph.execution-failed", null, failure);
        log(logger, "execution.timeout", null, null);
        log(logger, "generation.module-lost", null, null);
        assertEquals(4, records.size());
        assertTrue(records.stream().allMatch(record -> record.getLevel() == Level.WARNING));
        assertSame(failure, records.getFirst().getThrown());
    }

    private static void log(Logger logger, String code, String outcome, Throwable cause) {
        ExtensionCoordinator.logDiagnostic(logger,
            new RuntimeDiagnostic(code, "theatron:item", "theatron:item.use", 2, "details", cause, outcome));
    }

    private static Logger logger(Level level, List<LogRecord> records) {
        Logger logger = Logger.getAnonymousLogger();
        logger.setUseParentHandlers(false);
        logger.setLevel(level);
        logger.addHandler(new Handler() {
            @Override public void publish(LogRecord record) { records.add(record); }
            @Override public void flush() { }
            @Override public void close() { }
        });
        return logger;
    }
}
