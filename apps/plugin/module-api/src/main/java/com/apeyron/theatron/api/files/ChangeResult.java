package com.apeyron.theatron.api.files;

/**
 * The content token ({@link FileContent#sha256()}) of the file the change left behind and the {@code backupId}
 * it kept; either may be null.
 */
public record ChangeResult(ChangeOutcome outcome, String sha256, String backupId) {
    public static ChangeResult of(ChangeOutcome outcome) {
        return new ChangeResult(outcome, null, null);
    }
}
