package com.apeyron.theatron.plugin.extensions;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.logging.LogRecord;
import java.util.logging.Logger;

/** One logger per extension, writing through the host plugin's logger with the extension ID as prefix. */
final class ExtensionLoggers {
    private final Logger parent;
    private final Map<String, Logger> loggers = new ConcurrentHashMap<>();

    ExtensionLoggers(Logger parent) { this.parent = parent; }

    Logger get(String extensionId) {
        return loggers.computeIfAbsent(extensionId, id -> {
            var logger = new Logger(parent.getName() + "." + id, null) {
                @Override public void log(LogRecord record) {
                    record.setMessage("[" + id + "] " + record.getMessage());
                    parent.log(record);
                }
            };
            logger.setParent(parent);
            return logger;
        });
    }
}
