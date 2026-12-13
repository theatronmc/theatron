package com.apeyron.theatron.packcompiler;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

final class ContributionBundleReader {
    private static final long MAX_FILE_BYTES = 32L * 1024 * 1024;
    // The Gesture contribution lists about 4,400 skin-independent pixel model files (ADR-0112),
    // a manifest of roughly 750 KiB.
    private static final long MAX_MANIFEST_BYTES = 1024L * 1024;

    private ContributionBundleReader() {}

    static void apply(
        List<CompilerInput.ModuleContribution> contributions,
        String exactTarget,
        Path sources,
        PackEntries output
    ) throws IOException {
        for (CompilerInput.ModuleContribution contribution : contributions.stream()
            .sorted(Comparator.comparing(CompilerInput.ModuleContribution::owner)).toList()) {
            try (ZipFile zip = new ZipFile(sources.resolve(contribution.sha256()).toFile())) {
                BundleManifest manifest = manifest(zip);
                if (manifest.contractVersion() != 1 || !contribution.owner().equals(manifest.owner())) {
                    throw new CompilationException("contribution.manifest", contribution.owner(), "contribution manifest identity is invalid");
                }
                if (manifest.exactTarget() != null && !exactTarget.equals(manifest.exactTarget())) {
                    throw new CompilationException("contribution.target", contribution.owner(), "contribution exact target does not match compiler target");
                }
                Map<String, ZipEntry> entries = index(zip, contribution.owner());
                for (BundleFile file : manifest.files().stream().sorted(Comparator.comparing(BundleFile::path)).toList()) {
                    String path = PackEntries.safePath(file.path());
                    ZipEntry entry = entries.remove("files/" + path);
                    if (entry == null || entry.isDirectory() || entry.getSize() != file.sizeBytes()
                        || file.sizeBytes() < 0 || file.sizeBytes() > MAX_FILE_BYTES) {
                        throw new CompilationException("contribution.file", path, "contribution file metadata is invalid");
                    }
                    byte[] bytes = readBounded(zip, entry);
                    String actualHash = java.util.HexFormat.of().formatHex(digest(bytes));
                    if (!actualHash.equals(file.sha256())) {
                        throw new CompilationException("contribution.integrity", path, "contribution file hash does not match");
                    }
                    output.add(path, bytes);
                }
                entries.remove("manifest.json");
                if (!entries.isEmpty()) {
                    throw new CompilationException("contribution.unlisted", contribution.owner(), "contribution contains unlisted files");
                }
            }
        }
    }

    private static BundleManifest manifest(ZipFile zip) throws IOException {
        ZipEntry entry = zip.getEntry("manifest.json");
        if (entry == null || entry.isDirectory() || entry.getSize() < 2 || entry.getSize() > MAX_MANIFEST_BYTES) {
            throw new CompilationException("contribution.manifest", "manifest.json", "contribution manifest is missing or oversized");
        }
        BundleManifest manifest = Json.read(
            new String(readBounded(zip, entry), StandardCharsets.UTF_8), BundleManifest.class);
        if (manifest == null || manifest.files() == null) {
            throw new CompilationException("contribution.manifest", "manifest.json", "contribution manifest is invalid");
        }
        return manifest;
    }

    private static Map<String, ZipEntry> index(ZipFile zip, String owner) {
        Map<String, ZipEntry> entries = new HashMap<>();
        var iterator = zip.entries();
        int count = 0;
        while (iterator.hasMoreElements()) {
            ZipEntry entry = iterator.nextElement();
            if (++count > PackEntries.MAX_FILES) {
                throw new CompilationException("limit.files", owner, "contribution file limit exceeded");
            }
            String path = PackEntries.safePath(entry.getName());
            if (entries.putIfAbsent(path, entry) != null) {
                throw new CompilationException("contribution.duplicate", path, "contribution ZIP contains duplicate paths");
            }
            long compressed = entry.getCompressedSize();
            long expanded = entry.getSize();
            if (expanded > MAX_FILE_BYTES || compressed == 0 && expanded > 0
                || compressed > 0 && expanded / (double) compressed > 100) {
                throw new CompilationException("contribution.compression", path, "contribution entry exceeds compression limits");
            }
        }
        return entries;
    }

    private static byte[] readBounded(ZipFile zip, ZipEntry entry) throws IOException {
        try (var input = zip.getInputStream(entry); var output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            long total = 0;
            for (int read; (read = input.read(buffer)) >= 0;) {
                total += read;
                if (total > MAX_FILE_BYTES) {
                    throw new CompilationException("limit.file", entry.getName(), "contribution entry exceeds its byte limit");
                }
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }

    private static byte[] digest(byte[] bytes) {
        try {
            return java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private record BundleManifest(int contractVersion, String owner, String exactTarget, List<BundleFile> files) {}
    private record BundleFile(String path, String sha256, long sizeBytes) {}
}
