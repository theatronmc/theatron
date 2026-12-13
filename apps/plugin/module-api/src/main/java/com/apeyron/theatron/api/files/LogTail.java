package com.apeyron.theatron.api.files;

import java.time.Instant;
import java.util.List;

public record LogTail(List<String> lines, boolean truncated, Instant capturedAt) {
    public LogTail {
        lines = List.copyOf(lines);
    }
}
