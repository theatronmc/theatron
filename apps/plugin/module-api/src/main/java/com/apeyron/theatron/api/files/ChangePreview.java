package com.apeyron.theatron.api.files;

import java.util.List;
import java.util.Locale;

/**
 * The dry run of one change. {@code size} is the byte size of the file the change replaces, deletes or
 * moves, or of the new file for a create. A hunk's {@code before} lines carry masked values, never
 * secrets; its {@code after} lines are shown as the change writes them, so an approver sees every written line,
 * except a line identical to a masked line of the current file, which stays masked.
 */
public record ChangePreview(ChangeOutcome outcome, List<Hunk> hunks, long size, Backup backup) {
    public ChangePreview {
        hunks = List.copyOf(hunks);
    }

    /** {@code line} is the 1-based first line of {@code before} in the current file. */
    public record Hunk(int line, List<String> before, List<String> after) {
        public Hunk {
            before = List.copyOf(before);
            after = List.copyOf(after);
        }
    }

    public enum Backup {
        KEPT, TOO_LARGE, NONE;

        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }
}
