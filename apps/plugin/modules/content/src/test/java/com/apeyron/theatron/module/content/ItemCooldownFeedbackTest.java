package com.apeyron.theatron.module.content;

import java.util.*;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ItemCooldownFeedbackTest {
    private final UUID id = UUID.randomUUID();
    private final Player player = mock(Player.class);
    private final List<ItemCooldownFeedback.Cooldown> rows = new ArrayList<>();
    private final ItemCooldownFeedback feedback;
    ItemCooldownFeedbackTest() {
        when(player.isOnline()).thenReturn(true);
        feedback = new ItemCooldownFeedback(ignored -> player, () -> List.copyOf(rows));
    }
    private ItemCooldownFeedback.Cooldown row(String binding, long remaining) {
        return new ItemCooldownFeedback.Cooldown(id, ItemCooldownFeedback.identity("item", binding), ItemCooldownFeedback.label(binding), remaining);
    }
    private String latestText() {
        var captor = ArgumentCaptor.forClass(Component.class);
        verify(player, atLeastOnce()).sendActionBar(captor.capture());
        return PlainTextComponentSerializer.plainText().serialize(captor.getAllValues().getLast());
    }
    @Test void eachAttemptShowsCurrentRealDeadlineRoundedUp() {
        rows.add(row("preset:explosive-projectile", 2000)); feedback.refresh(id, rows.getFirst().id());
        assertEquals("Projectile · wait 2.0 s", latestText());
        rows.set(0, row("preset:explosive-projectile", 1)); feedback.refresh(id, rows.getFirst().id());
        assertTrue(latestText().contains("0.1 s"));
        verify(player, never()).sendActionBar(Component.empty());
    }
    @Test void latestAttemptFocusesNamedThrustWhileOtherMechanicsRemainVisible() {
        rows.add(row("preset:explosive-projectile", 2000)); rows.add(row("theatron:guided-thrust", 1500));
        feedback.refresh(id, rows.getFirst().id()); assertTrue(latestText().contains("+1 cooling down"));
        feedback.refresh(id, ItemCooldownFeedback.identity("item", "preset:charged-thrust:release"));
        assertTrue(latestText().startsWith("Charged thrust"));
        feedback.close();
    }
    @Test void zeroAndRetirementDoNotEmitReadyOrAllocateExtraBars() {
        rows.add(row("preset:cone", 0)); feedback.refresh(id, rows.getFirst().id());
        verify(player, never()).sendActionBar(any(Component.class));
        rows.set(0, row("preset:cone", 1000)); feedback.refresh(id, rows.getFirst().id());
        feedback.hide(id); assertTrue(latestText().contains("wait"));
    }
    @Test void presentationFailureIsIsolated() {
        rows.add(row("preset:combo", 1000));
        doThrow(new IllegalStateException("client gone")).when(player).sendActionBar(any(Component.class));
        assertDoesNotThrow(() -> feedback.refresh(id, rows.getFirst().id()));
    }
}
