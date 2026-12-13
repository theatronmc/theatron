package com.apeyron.theatron.api.files;

import java.util.List;

/** {@code nextCursor} is opaque and {@code null} on the last page. */
public record FileListing(String path, List<FileEntry> entries, String nextCursor) {
    public FileListing {
        entries = List.copyOf(entries);
    }
}
