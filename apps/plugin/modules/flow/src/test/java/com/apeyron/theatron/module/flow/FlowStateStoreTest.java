package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.runtime.RuntimeDeploymentContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.File;
import static org.junit.jupiter.api.Assertions.*;

class FlowStateStoreTest {
    @TempDir File directory;
    private File temp() { return directory; }
    @Test
    void persistsCooldownBookkeepingAcrossRestart() {
        java.io.File folder = temp();
        FlowStateStore state = new FlowStateStore(folder);
        state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
        state.delayUntil("player:region:start", 123_456L);

        FlowStateStore reopened = new FlowStateStore(folder);

        assertEquals("deployment-a", reopened.activeDeploymentId());
        assertEquals(123_456L, reopened.nextAllowedAt("player:region:start"));
    }

    @Test
    void corruptedStateFailsClosedForRewardsAndCooldowns() throws Exception {
        java.io.File folder = temp();
        java.nio.file.Files.writeString(folder.toPath().resolve("flow-state.txt"), "cooldown=broken\tnot-a-number\n");
        FlowStateStore state = new FlowStateStore(folder);

        assertFalse(state.isAvailable());
        assertFalse(state.markFirst("reward"));
        assertFalse(state.tryDelay("click", 10, 20));
    }

    @Test
    void durableReservationIsNotAClaimAndBlocksReplayAcrossRestart() {
        java.io.File folder = temp();
        FlowStateStore state = new FlowStateStore(folder);

        assertTrue(state.reserve("reward:one"));
        assertFalse(state.isClaimed("reward:one"));
        FlowStateStore reopened = new FlowStateStore(folder);
        assertFalse(reopened.reserve("reward:one"));
        assertTrue(reopened.completeReservation("reward:one"));
        assertTrue(reopened.isClaimed("reward:one"));
    }

    @Test
    void cooldownKeysRemainPerPlayerAndPersistCanonicalSeconds() {
        java.io.File folder = temp();
        FlowStateStore state = new FlowStateStore(folder);
        long now = 10_000L;

        assertTrue(state.tryDelay("right-click:deployment:player-a:npc", now, now + 1_000L));
        assertFalse(state.tryDelay("right-click:deployment:player-a:npc", now + 500L, now + 1_500L));
        assertTrue(state.tryDelay("right-click:deployment:player-b:npc", now + 500L, now + 1_500L));
        assertEquals(now + 1_000L, new FlowStateStore(folder).nextAllowedAt("right-click:deployment:player-a:npc"));
    }

}
