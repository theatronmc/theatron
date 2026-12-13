package com.apeyron.theatron.api.provider;

import java.util.Set;

/** Stable identifiers for the public provider API contracts consumed by Runtime Modules. */
public final class ProviderCapabilities {
    public static final String CITIZENS_API_V2 = "citizens.api.v2";
    public static final String DYNMAP_API_V3 = "dynmap.api.v3";
    public static final String PACKET_EVENTS_API_V2 = "packetevents.api.v2";
    public static final String LUCK_PERMS_API_V5 = "luckperms.api.v5";
    public static final String WORLD_GUARD_API_V7 = "worldguard.api.v7";
    public static final String WORLD_EDIT_API_V7 = "worldedit.api.v7";

    public static final Set<String> ALL = Set.of(
        CITIZENS_API_V2,
        DYNMAP_API_V3,
        PACKET_EVENTS_API_V2,
        LUCK_PERMS_API_V5,
        WORLD_GUARD_API_V7,
        WORLD_EDIT_API_V7
    );

    private ProviderCapabilities() {}
}
