package com.apeyron.theatron.api.files;

import java.util.List;

/** One Server File Change (ADR-0130). Paths are relative to the server root. */
public sealed interface FileChange {
    record Edit(String path, String expectedSha256, List<Replacement> replacements) implements FileChange {
        public Edit {
            replacements = List.copyOf(replacements);
        }
    }

    record Create(String path, String content) implements FileChange {}

    record Delete(String path, String expectedSha256) implements FileChange {}

    record Move(String from, String to, String expectedSha256) implements FileChange {}

    record Restore(String path, String backupId) implements FileChange {}

    record Replacement(String find, String replace) {}
}
