package com.apeyron.theatron.module.bedrock;

import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** ADR-0147 §6: Bedrock Support never changes which Java clients can join. */
final class JavaAccessGuardTest {
    private static final int LANE = 769;
    private static final int GEYSER_JAVA = 776;
    private static final UUID PLAYER = UUID.randomUUID();

    @Test
    void aFloodgatePlayerJoinsWhateverProtocolGeyserSpeaks() {
        assertEquals(Optional.empty(), check(new Fake().floodgate(true).player(GEYSER_JAVA)));
    }

    @Test
    void aJavaClientOfTheServersOwnVersionJoins() {
        assertEquals(Optional.empty(), check(new Fake().player(LANE)));
    }

    @Test
    void aJavaClientOfAnyOtherVersionIsRefusedWithTheServersVersion() {
        var refusal = check(new Fake().player(GEYSER_JAVA));

        assertTrue(refusal.isPresent());
        assertTrue(refusal.get().contains("1.21.4"), refusal.get());
    }

    @Test
    void anAdoptedOrStoppedViaVersionIsNeverGuarded() {
        assertEquals(Optional.empty(), check(new Fake().guarded(false).player(GEYSER_JAVA)));
        assertEquals(Optional.empty(), check(new Fake().throwOnGuarded()));
    }

    @Test
    void eachFailedLookupRefusesOnlyThatPlayer() {
        // Floodgate cannot say whether the player is Bedrock: counted as Java.
        assertTrue(check(new Fake().floodgateFails().player(GEYSER_JAVA)).isPresent());
        assertEquals(Optional.empty(), check(new Fake().floodgateFails().player(LANE)));
        // ViaVersion does not know the player's protocol, or its lookup throws.
        assertTrue(check(new Fake()).isPresent());
        assertTrue(check(new Fake().player(-1)).isPresent());
        assertTrue(check(new Fake().playerLookupThrows()).isPresent());
        // A Floodgate player is admitted even then.
        assertEquals(Optional.empty(), check(new Fake().floodgate(true)));
    }

    @Test
    void theServersProtocolFallsBackToPapersOwnAndOtherwiseRefuses() {
        assertEquals(Optional.empty(), check(new Fake().viaServerFails().player(LANE)));
        assertTrue(check(new Fake().viaServerFails().player(GEYSER_JAVA)).isPresent());
        assertTrue(check(new Fake().viaServerFails().paperFails().player(LANE)).isPresent());
    }

    private static Optional<String> check(Fake probe) {
        return JavaAccessGuard.check(probe, PLAYER, "1.21.4");
    }

    /** Lookups as the running server would answer them, each able to fail on its own. */
    private static final class Fake implements JavaAccessGuard.Probe {
        private boolean guarded = true;
        private boolean guardedThrows;
        private Optional<Boolean> floodgate = Optional.of(false);
        private OptionalInt player = OptionalInt.empty();
        private boolean playerThrows;
        private OptionalInt viaServer = OptionalInt.of(LANE);
        private OptionalInt paper = OptionalInt.of(LANE);

        Fake guarded(boolean value) { guarded = value; return this; }
        Fake throwOnGuarded() { guardedThrows = true; return this; }
        Fake floodgate(boolean value) { floodgate = Optional.of(value); return this; }
        Fake floodgateFails() { floodgate = Optional.empty(); return this; }
        Fake player(int protocol) { player = OptionalInt.of(protocol); return this; }
        Fake playerLookupThrows() { playerThrows = true; return this; }
        Fake viaServerFails() { viaServer = OptionalInt.empty(); return this; }
        Fake paperFails() { paper = OptionalInt.empty(); return this; }

        @Override public boolean guarded() {
            if (guardedThrows) throw new NoClassDefFoundError("com/viaversion/viaversion/api/Via");
            return guarded;
        }
        @Override public Optional<Boolean> floodgatePlayer(UUID id) { return floodgate; }
        @Override public OptionalInt viaPlayerProtocol(UUID id) {
            if (playerThrows) throw new IllegalStateException("ViaVersion not ready");
            return player;
        }
        @Override public OptionalInt viaServerProtocol() { return viaServer; }
        @Override public OptionalInt paperProtocol() { return paper; }
    }
}
