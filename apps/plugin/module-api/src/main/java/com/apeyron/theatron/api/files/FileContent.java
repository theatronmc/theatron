package com.apeyron.theatron.api.files;

import java.util.List;

/**
 * A text file of at most 20 000 lines with secret values masked; {@code size} is the real byte size, and
 * {@code sha256} is the kernel's keyed content token of the real bytes (64 lowercase hex characters, HMAC-SHA256
 * under a per-installation key, never a plain digest that could confirm a guessed secret). Pass it back as a
 * change's {@code expectedSha256}.
 */
public record FileContent(String path, String sha256, long size, List<String> lines, List<Integer> maskedLines) {
    public FileContent {
        lines = List.copyOf(lines);
        maskedLines = List.copyOf(maskedLines);
    }
}
