package com.apeyron.theatron.module.bedrock;

import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * ADR-0147 §6: enabling Bedrock must not change which Java clients can join. Where Theatron
 * INSTALLED ViaVersion, a Java client ViaVersion translates is refused unless it is a Floodgate
 * (Bedrock) player: {@code block-versions} alone cannot tell Geyser's Java client from a real one of
 * the same version. An adopted ViaVersion is the operator's choice and is never guarded.
 *
 * <p>Fail-closed per player, never fleet-wide: while the guard is on, a player whose protocol or
 * Bedrock identity cannot be read is refused alone; the guard itself is off only when ViaVersion is
 * not running (then Paper admits its own protocol and nothing else).
 */
final class JavaAccessGuard {
    /** The lookups the guard needs, each of which may fail. */
    interface Probe {
        /** ViaVersion is enabled and Theatron installed it. */
        boolean guarded();
        Optional<Boolean> floodgatePlayer(UUID player);
        OptionalInt viaPlayerProtocol(UUID player);
        OptionalInt viaServerProtocol();
        /** Paper's own protocol, the fallback when ViaVersion cannot say. */
        OptionalInt paperProtocol();
    }

    private JavaAccessGuard() {}

    /** The kick message for this player, or empty to admit. A failing lookup counts as unknown. */
    static Optional<String> check(Probe probe, UUID player, String serverVersion) {
        if (!safe(probe::guarded).orElse(false)) return Optional.empty();
        Optional<Boolean> floodgate = safe(() -> probe.floodgatePlayer(player).orElse(null));
        OptionalInt server = safeInt(probe::viaServerProtocol);
        if (server.isEmpty()) server = safeInt(probe::paperProtocol);
        return refusal(true, floodgate, safeInt(() -> probe.viaPlayerProtocol(player)), server, serverVersion);
    }

    /**
     * @param guarded         ViaVersion is running and Theatron installed it
     * @param floodgatePlayer the player joined through Geyser; empty when Floodgate cannot say, which
     *                        counts as not Bedrock (Java access stays closed)
     * @param playerProtocol  the protocol ViaVersion saw the client speak; empty or negative when
     *                        unknown, which is refused
     * @param serverProtocol  the server's own protocol; empty when unreadable, which is refused
     * @return the kick message, or empty to admit
     */
    static Optional<String> refusal(
        boolean guarded, Optional<Boolean> floodgatePlayer, OptionalInt playerProtocol,
        OptionalInt serverProtocol, String serverVersion
    ) {
        if (!guarded || floodgatePlayer.orElse(false)) return Optional.empty();
        boolean known = playerProtocol.isPresent() && playerProtocol.getAsInt() >= 0 && serverProtocol.isPresent();
        if (known && playerProtocol.getAsInt() == serverProtocol.getAsInt()) return Optional.empty();
        return Optional.of("This server runs Minecraft Java Edition " + serverVersion
            + ". Please join with Minecraft " + serverVersion + ".");
    }

    private static <T> Optional<T> safe(Supplier<T> lookup) {
        try {
            return Optional.ofNullable(lookup.get());
        } catch (RuntimeException | LinkageError unavailable) {
            return Optional.empty();
        }
    }

    private static OptionalInt safeInt(Supplier<OptionalInt> lookup) {
        try {
            OptionalInt value = lookup.get();
            return value == null ? OptionalInt.empty() : value;
        } catch (RuntimeException | LinkageError unavailable) {
            return OptionalInt.empty();
        }
    }
}
