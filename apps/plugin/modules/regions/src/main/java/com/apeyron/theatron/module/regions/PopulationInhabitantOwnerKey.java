package com.apeyron.theatron.module.regions;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Java mirror of the shared Population Inhabitant runtime-owner v1 contract. */
final class PopulationInhabitantOwnerKey {
    private static final String PREFIX = "theatron:pop:v1:";
    private static final int HASH_HEX_CHARACTERS = 40;

    private PopulationInhabitantOwnerKey() {}

    static String derive(String regionKey, String moduleId, int inhabitantIndex) {
        if (regionKey == null || regionKey.isEmpty()) {
            throw new IllegalArgumentException("Population Inhabitant regionKey is required");
        }
        if (moduleId == null || moduleId.isEmpty()) {
            throw new IllegalArgumentException("Population Inhabitant moduleId is required");
        }
        if (inhabitantIndex < 0) {
            throw new IllegalArgumentException("Population Inhabitant inhabitantIndex must be non-negative");
        }
        String canonical = "population-inhabitant:v1|" + lengthPrefixed(regionKey)
            + "|" + lengthPrefixed(moduleId) + "|" + inhabitantIndex;
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(canonical.getBytes(StandardCharsets.UTF_8));
            return PREFIX + HexFormat.of().formatHex(digest).substring(0, HASH_HEX_CHARACTERS);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private static String lengthPrefixed(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length + ":" + value;
    }
}
