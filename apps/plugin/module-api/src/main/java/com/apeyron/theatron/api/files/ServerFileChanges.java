package com.apeyron.theatron.api.files;

import java.io.IOException;
import java.util.List;

/**
 * The kernel's write surface over the server root (ADR-0130), held only by the Diagnostics Module.
 * Denied, escaping and linked paths are never read or changed; secret values never leave the kernel.
 */
public interface ServerFileChanges {
    /**
     * One UTF-8 text file of at most 256 KB and 20 000 lines with secret values masked. A missing or denied path is a
     * {@link java.nio.file.NoSuchFileException}; a binary, larger or longer file is any other {@link IOException}.
     */
    FileContent read(String path) throws IOException;

    /** The kept backups of one path, newest first. A denied path is a {@link java.nio.file.NoSuchFileException}. */
    List<FileBackup> backups(String path) throws IOException;

    /** Validates the change exactly as {@link #apply} would, without touching the server root. */
    ChangePreview preview(FileChange change) throws IOException;

    ChangeResult apply(FileChange change) throws IOException;
}
