package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestRuntime;
import org.bukkit.OfflinePlayer;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class PapiQuestExpansionTest {
    @Test
    void exposesExactlyTheThreeFullLineForms() {
        UUID playerId = UUID.randomUUID();
        OfflinePlayer player = mock(OfflinePlayer.class);
        when(player.getUniqueId()).thenReturn(playerId);
        QuestRuntime runtime = new StubRuntime(playerId);
        PapiQuestExpansion expansion = new PapiQuestExpansion(runtime);

        assertEquals("Zombie Hunt", expansion.onRequest(player, "tracked:quest"));
        assertEquals("Kill zombies (2/5)", expansion.onRequest(player, "tracked:objective:1"));
        assertEquals("", expansion.onRequest(player, "tracked:objective:2"));
        assertEquals("Kill zombies (2/5)", expansion.onRequest(player, "objective:zombie_hunt:kills"));
        assertNull(expansion.onRequest(player, "tracked:objective:0"));
        assertNull(expansion.onRequest(player, "objective:Bad:kills"));
        assertNull(expansion.onRequest(null, "tracked:quest"));
        assertNull(expansion.onRequest(player, "variable:anything"));
    }

    private record StubRuntime(UUID playerId) implements QuestRuntime {
        @Override public PlayerProjection projection(UUID requested) {
            assertEquals(playerId, requested);
            ObjectiveLine objective = new ObjectiveLine("story:kills", "Kill zombies (2/5)", false, 2, 5);
            TrackedQuest quest = new TrackedQuest("story:zombie_hunt", "zombie_hunt", "Zombie Hunt", Status.ACTIVE, List.of(objective), 4);
            return new PlayerProjection(Optional.of(quest), 4);
        }
        @Override public Optional<PlayerProjection> cachedProjection(UUID requested) { return Optional.of(projection(requested)); }
        @Override public Optional<String> objectiveLine(UUID requested, String questAlias, String objectiveAlias) {
            return "zombie_hunt".equals(questAlias) && "kills".equals(objectiveAlias)
                ? Optional.of("Kill zombies (2/5)") : Optional.empty();
        }
        @Override public Optional<String> cachedObjectiveLine(UUID requested, String questAlias, String objectiveAlias) { return objectiveLine(requested, questAlias, objectiveAlias); }
    }
}
