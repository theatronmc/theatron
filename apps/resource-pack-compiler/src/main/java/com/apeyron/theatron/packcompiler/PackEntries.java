package com.apeyron.theatron.packcompiler;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

final class PackEntries {
    static final int MAX_FILES = 65_536;
    private static final long MAX_EXPANDED_BYTES = 128L * 1024 * 1024;
    private final TreeMap<String, byte[]> entries = new TreeMap<>();
    private final Map<String, String> caseOwners = new TreeMap<>();
    private final Set<String> basePaths = new HashSet<>();
    private long expandedBytes;

    void add(String rawPath, byte[] bytes) {
        put(rawPath, bytes, false);
    }

    void addBase(String rawPath, byte[] bytes) {
        put(rawPath, bytes, true);
    }

    private void put(String rawPath, byte[] bytes, boolean base) {
        String path = safePath(rawPath);
        if (entries.size() >= MAX_FILES && !entries.containsKey(path)) {
            throw new CompilationException("limit.files", path, "resource-pack file limit exceeded");
        }
        String previousCase = caseOwners.putIfAbsent(path.toLowerCase(Locale.ROOT), path);
        if (previousCase != null && !previousCase.equals(path)) {
            throw new CompilationException("path.case-collision", path, "case-insensitive path collision");
        }
        byte[] previous = entries.get(path);
        boolean replacingBase = !base && previous != null && basePaths.remove(path);
        if (previous != null && !replacingBase) {
            throw new CompilationException("path.collision", path, "resource-pack path has multiple owners");
        }
        long withoutPrevious = previous == null ? expandedBytes : expandedBytes - previous.length;
        long nextExpandedBytes = Math.addExact(withoutPrevious, bytes.length);
        if (nextExpandedBytes > MAX_EXPANDED_BYTES) {
            throw new CompilationException("limit.output-expanded", path, "resource-pack entries exceed their byte limit");
        }
        entries.put(path, Arrays.copyOf(bytes, bytes.length));
        if (base) basePaths.add(path);
        expandedBytes = nextExpandedBytes;
    }

    TreeMap<String, byte[]> values() {
        return new TreeMap<>(entries);
    }

    static String safePath(String rawPath) {
        if (rawPath == null || rawPath.isBlank() || rawPath.startsWith("/") || rawPath.contains("\\")
            || rawPath.indexOf('\0') >= 0 || rawPath.length() > 512) {
            throw new CompilationException("path.invalid", String.valueOf(rawPath), "resource-pack path is invalid");
        }
        for (String segment : rawPath.split("/", -1)) {
            if (segment.isBlank() || segment.equals(".") || segment.equals("..")) {
                throw new CompilationException("path.traversal", rawPath, "resource-pack path escapes its root");
            }
        }
        return rawPath;
    }
}
