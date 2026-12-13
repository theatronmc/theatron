package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Enumeration;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Reads an untrusted uploaded pack as the lowest-priority compiler layer. */
final class BasePackReader {
    private static final long MAX_ENTRY_BYTES = 32L * 1024 * 1024;
    private static final long RATIO_CHECK_MIN_BYTES = 1024L * 1024;
    private static final long MAX_COMPRESSION_RATIO = 100;

    private BasePackReader() {}

    /** The uploaded pack's files, each also added below the generated ones; null when the build has none. */
    static Map<String, byte[]> apply(List<CompilerInput.SourceAsset> assets, Path sources, PackEntries entries) throws IOException {
        CompilerInput.SourceAsset base = null;
        for (CompilerInput.SourceAsset asset : assets) {
            if (!"base-pack".equals(asset.kind())) continue;
            if (base != null) {
                throw new CompilationException("asset.base-pack", "assets", "only one base resource pack is allowed");
            }
            base = asset;
        }
        if (base == null) return null;
        if (!"application/zip".equals(base.mediaType()) || base.slot() != null || base.logicalPath() != null) {
            throw new CompilationException("asset.base-pack", base.bindingId(), "base resource pack metadata is invalid");
        }

        try (ZipFile zip = new ZipFile(sources.resolve(base.sha256()).toFile())) {
            ZipEntry metadata = zip.getEntry("pack.mcmeta");
            if (metadata == null || metadata.isDirectory()) {
                throw new CompilationException("base-pack.metadata", "pack.mcmeta", "base resource pack has no root pack.mcmeta");
            }
            validateMetadata(readBounded(zip, metadata));

            Enumeration<? extends ZipEntry> iterator = zip.entries();
            Map<String, byte[]> uploaded = new TreeMap<>();
            int files = 0;
            while (iterator.hasMoreElements()) {
                ZipEntry entry = iterator.nextElement();
                if (entry.isDirectory()) continue;
                files++;
                if (files > PackEntries.MAX_FILES) {
                    throw new CompilationException("limit.files", entry.getName(), "base resource-pack file limit exceeded");
                }
                validateEntry(entry);
                byte[] bytes = readBounded(zip, entry);
                entries.addBase(entry.getName(), bytes);
                uploaded.put(entry.getName(), bytes);
            }
            return uploaded;
        } catch (CompilationException error) {
            throw error;
        } catch (IOException | RuntimeException error) {
            throw new CompilationException("base-pack.invalid", base.bindingId(), "base resource pack is not a readable ZIP");
        }
    }

    /**
     * A pack declares its target format either as a single {@code pack_format} number, or as a
     * {@code min_format}/{@code max_format} range (each an integer or a {@code [major, minor]}
     * pair) — the newer form recent Minecraft packs increasingly ship without a bare
     * {@code pack_format} at all. Either declaration is accepted; only the shape is checked
     * here, since the compiler writes target-specific metadata into the final merged output
     * regardless of what the uploaded base declared.
     */
    private static void validateMetadata(byte[] bytes) {
        try {
            JsonObject root = Json.object(bytes);
            JsonObject pack = root.getAsJsonObject("pack");
            if (pack == null) throw new IllegalArgumentException();
            boolean hasPackFormat = isFormatNumber(pack.get("pack_format"));
            boolean hasFormatRange = isFormatBound(pack.get("min_format")) && isFormatBound(pack.get("max_format"));
            if (!hasPackFormat && !hasFormatRange) throw new IllegalArgumentException();
        } catch (RuntimeException error) {
            throw new CompilationException("base-pack.metadata", "pack.mcmeta", "base resource pack metadata is invalid");
        }
    }

    private static boolean isFormatNumber(JsonElement element) {
        return element != null && element.isJsonPrimitive() && element.getAsJsonPrimitive().isNumber();
    }

    /** A format bound is a bare number, or a {@code [major, minor]} pair of numbers. */
    private static boolean isFormatBound(JsonElement element) {
        if (isFormatNumber(element)) return true;
        if (element == null || !element.isJsonArray()) return false;
        JsonArray pair = element.getAsJsonArray();
        return pair.size() == 2 && isFormatNumber(pair.get(0)) && isFormatNumber(pair.get(1));
    }

    private static void validateEntry(ZipEntry entry) {
        long size = entry.getSize();
        long compressed = entry.getCompressedSize();
        if (size < 0 || size > MAX_ENTRY_BYTES) {
            throw new CompilationException("limit.asset", entry.getName(), "base resource-pack entry exceeds its byte limit");
        }
        if (size >= RATIO_CHECK_MIN_BYTES && compressed > 0 && size > compressed * MAX_COMPRESSION_RATIO) {
            throw new CompilationException("limit.compression-ratio", entry.getName(), "base resource-pack entry is suspiciously compressed");
        }
    }

    private static byte[] readBounded(ZipFile zip, ZipEntry entry) throws IOException {
        try (var input = zip.getInputStream(entry); var output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            long total = 0;
            for (int read; (read = input.read(buffer)) >= 0;) {
                total += read;
                if (total > MAX_ENTRY_BYTES) {
                    throw new CompilationException("limit.asset", entry.getName(), "base resource-pack entry exceeds its byte limit");
                }
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }
}
