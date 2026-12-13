package com.apeyron.theatron.plugin.runtime;

/**
 * A publication bound to an Extension code set this process does not run; the message is shown as-is on the failed
 * delivery. Extension JARs change only at a restart, so the remedy depends on which side is older: a new publication
 * waits for a restart, while an active deployment restored at boot after the restart loaded newer code needs a new
 * publication, and no restart changes that.
 */
public final class ExtensionCodeMismatchException extends Exception {
    private final String differences;

    /** A new publication that needs code this process has not loaded yet. */
    public ExtensionCodeMismatchException(String differences) {
        this(differences, "The server still runs an older extension set than this publication needs (" + differences
            + "). Restart the server to load the selected extensions, then publish again.");
    }

    private ExtensionCodeMismatchException(String differences, String message) {
        super(message);
        this.differences = differences;
    }

    /** The same differences found restoring the active deployment: the server now runs other code than it was published for. */
    public ExtensionCodeMismatchException restoring() {
        ExtensionCodeMismatchException restoring = new ExtensionCodeMismatchException(differences,
            "The published content was built for another extension set than the server now runs (" + differences
                + "). Publish again to run it with the loaded extensions.");
        restoring.setStackTrace(getStackTrace());
        return restoring;
    }
}
