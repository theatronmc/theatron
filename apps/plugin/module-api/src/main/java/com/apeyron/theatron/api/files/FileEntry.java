package com.apeyron.theatron.api.files;

import java.time.Instant;

public record FileEntry(String name, Kind kind, long size, Instant modifiedAt) {
    public enum Kind { DIRECTORY, FILE }
}
