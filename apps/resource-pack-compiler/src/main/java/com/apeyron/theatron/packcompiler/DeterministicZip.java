package com.apeyron.theatron.packcompiler;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

final class DeterministicZip {
    private static final LocalDateTime ZIP_EPOCH = LocalDateTime.of(1980, 1, 2, 0, 0);

    private DeterministicZip() {}

    static void write(Map<String, byte[]> entries, Path destination) throws IOException {
        try (var output = new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(destination)))) {
            output.setLevel(Deflater.BEST_COMPRESSION);
            for (Map.Entry<String, byte[]> source : entries.entrySet()) {
                ZipEntry entry = new ZipEntry(source.getKey());
                entry.setTimeLocal(ZIP_EPOCH);
                entry.setExtra(new byte[0]);
                output.putNextEntry(entry);
                output.write(source.getValue());
                output.closeEntry();
            }
        }
    }
}
