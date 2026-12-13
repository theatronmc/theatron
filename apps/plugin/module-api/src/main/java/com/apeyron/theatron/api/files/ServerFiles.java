package com.apeyron.theatron.api.files;

import java.io.IOException;

/**
 * Read-only, kernel-enforced view of the server root (ADR-0129). Paths are relative to the server
 * working directory; denied, escaping or symlinked paths are answered as
 * {@link java.nio.file.NoSuchFileException}. No operation returns file content.
 */
public interface ServerFiles {
    /** The bounded tail of {@code logs/latest.log}. */
    LogTail tailLatestLog(int maxLines, int maxBytes) throws IOException;

    /** One page of one folder, directories first then by name; {@code ""} is the server root. */
    FileListing list(String relativePath, String cursor, int limit) throws IOException;
}
