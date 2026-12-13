package com.apeyron.theatron.module.bedrock;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Which verified packs a Bedrock player is offered at login and which one each session loaded
 * (ADR-0152 §3). The pack in service goes on top; the one current at server start stays under it
 * until the restart, because the running Geyser still has the definitions of Items it textures.
 * Both sit above Geyser's integrated pack (priority -50). Geyser's session threads read this; the
 * main thread changes it.
 */
final class BedrockPackSessions {
    static final int CURRENT_PRIORITY = 50;
    static final int START_PRIORITY = 40;
    private static final String NONE = "";

    /** What one session loaded, measured against the pack in service. */
    enum Loaded {
        CURRENT,
        /** No pack, or an older one: a rejoin gets the current pack. */
        OTHER,
        /** Geyser never asked for this session's packs. */
        UNSEEN
    }

    private volatile BedrockPackInstaller.Pack current;
    private volatile BedrockPackInstaller.Pack start;
    /**
     * XUID → the SHA-256 of the pack that session loaded, {@link #NONE} before any. Kept across the
     * install: a player still logging in when the pack went into service is not online yet, and is
     * told to rejoin as they arrive. One small entry per Bedrock player until the restart.
     */
    private final Map<String, String> loaded = new ConcurrentHashMap<>();

    Optional<BedrockPackInstaller.Pack> current() {
        return Optional.ofNullable(current);
    }

    /** The packs a Bedrock player may still be sent, which the installer must not delete. */
    Set<String> kept() {
        return Stream.of(current, start).filter(Objects::nonNull)
            .map(BedrockPackInstaller.Pack::sha256).collect(Collectors.toUnmodifiableSet());
    }

    /**
     * Puts a verified pack in service. The first one this process installs is also the start pack.
     *
     * @param online the XUIDs of the Bedrock players online now
     * @return those whose session loaded an older pack: each is told once, as the pack changes
     */
    synchronized List<String> install(BedrockPackInstaller.Pack pack, Collection<String> online) {
        if (pack.equals(current)) return List.of();
        if (start == null) start = pack;
        current = pack;
        return online.stream().filter(xuid -> !pack.sha256().equals(loaded.get(xuid))).toList();
    }

    Loaded loaded(String xuid, BedrockPackInstaller.Pack pack) {
        String sha = loaded.get(xuid);
        if (sha == null) return Loaded.UNSEEN;
        return sha.equals(pack.sha256()) ? Loaded.CURRENT : Loaded.OTHER;
    }

    /** Geyser's pack event for one session: offers ours, then remembers what it loaded. */
    void offerTo(ProviderApis.PackSession session) {
        BedrockPackInstaller.Pack now = current;
        BedrockPackInstaller.Pack first = start;
        if (now != null) session.offer(now.file(), CURRENT_PRIORITY);
        if (first != null && !first.equals(now)) session.offer(first.file(), START_PRIORITY);
        loaded.put(session.xuid(), now == null ? NONE : now.sha256());
    }
}
