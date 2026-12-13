package com.apeyron.theatron.api.runtime;

import java.net.URI;
import java.util.Collections;
import java.util.Optional;
import java.util.SortedSet;
import java.util.TreeSet;
import java.util.UUID;

public record RuntimeResourcePackManifest(
    UUID uuid,
    URI uri,
    String minecraftSha1,
    String artifactSha256,
    long sizeBytes,
    boolean required,
    String prompt,
    int packFormat,
    SortedSet<String> presentationKeys,
    Optional<RuntimeBedrockPackManifest> bedrock
) {
    public static final String APPROVED_HOST = "theatron-assets.s3.de.io.cloud.ovh.net";
    private static final URI PACK_ORIGIN = URI.create(
        System.getProperty("theatron.packOrigin", "https://" + APPROVED_HOST));
    public static final long MAX_SIZE_BYTES = 128L * 1024 * 1024;

    public RuntimeResourcePackManifest {
        if (uuid == null) throw new IllegalArgumentException("resource pack uuid is required");
        requireApprovedUri(uri, "resource pack URI");
        minecraftSha1 = hash(minecraftSha1, 40, "resource pack Minecraft SHA-1");
        artifactSha256 = hash(artifactSha256, 64, "resource pack artifact SHA-256");
        requireSize(sizeBytes, "resource pack size");
        prompt = prompt == null ? "" : prompt;
        if (prompt.length() > 256) throw new IllegalArgumentException("resource pack prompt is too long");
        if (packFormat < 1 || packFormat > 1024) {
            throw new IllegalArgumentException("resource pack format is outside the supported range");
        }
        TreeSet<String> keys = new TreeSet<>(presentationKeys == null ? Collections.emptySet() : presentationKeys);
        if (keys.size() > 16_384) throw new IllegalArgumentException("resource pack presentation key limit exceeded");
        keys.forEach(RuntimeContractConstraints::requirePresentationKey);
        presentationKeys = Collections.unmodifiableSortedSet(keys);
        bedrock = bedrock == null ? Optional.empty() : bedrock;
    }

    static void requireApprovedUri(URI uri, String label) {
        requireOrigin(PACK_ORIGIN, uri, label);
    }

    static void requireOrigin(URI origin, URI uri, String label) {
        boolean local = "http".equals(origin.getScheme()) && ("localhost".equals(origin.getHost())
            || "127.0.0.1".equals(origin.getHost()) || "[::1]".equals(origin.getHost()));
        if (uri == null || origin.getHost() == null || origin.getUserInfo() != null
            || !origin.getPath().isEmpty() || origin.getQuery() != null || origin.getFragment() != null
            || (!local && !"https".equals(origin.getScheme()))
            || !origin.getScheme().equalsIgnoreCase(uri.getScheme()) || !origin.getHost().equalsIgnoreCase(uri.getHost())
            || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
            || port(origin) != port(uri) || uri.toString().length() > 2048) {
            throw new IllegalArgumentException(label + " is not on the approved HTTPS origin");
        }
    }

    private static int port(URI uri) {
        if (uri.getPort() != -1) return uri.getPort();
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    static void requireSize(long sizeBytes, String label) {
        if (sizeBytes < 1 || sizeBytes > MAX_SIZE_BYTES) {
            throw new IllegalArgumentException(label + " is outside the supported range");
        }
    }

    private static String hash(String value, int length, String label) {
        if (value == null || !value.matches("[a-f0-9]{" + length + "}")) {
            throw new IllegalArgumentException(label + " is not valid");
        }
        return value;
    }
}
