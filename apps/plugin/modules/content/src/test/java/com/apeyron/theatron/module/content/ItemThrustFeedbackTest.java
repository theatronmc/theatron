package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Location;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class ItemThrustFeedbackTest {
    private final UUID id = UUID.randomUUID();
    private final Player player = mock(Player.class);
    private final MainThread main = mock(MainThread.class);
    private final Registration task = mock(Registration.class);
    private final AtomicInteger tick = new AtomicInteger(100);
    private final AtomicReference<Runnable> update = new AtomicReference<>();
    private final AtomicBoolean live = new AtomicBoolean(true);
    private final ItemThrustFeedback feedback;

    ItemThrustFeedbackTest() {
        when(player.isOnline()).thenReturn(true);
        when(player.getLocation()).thenReturn(new Location(null, 0, 64, 0));
        when(player.getEyeLocation()).thenReturn(new Location(null, 0, 65.6, 0, 0, 0));
        when(main.repeating(eq(2L), eq(2L), any())).thenAnswer(call -> { update.set(call.getArgument(2)); return task; });
        feedback = new ItemThrustFeedback(main, tick::get, ignored -> player, ignored -> {});
    }

    private void start() {
        feedback.start(id, 100, 20, 0.5, 60, live::get);
    }

    private String text() {
        var messages = ArgumentCaptor.forClass(Component.class);
        verify(player, atLeastOnce()).sendActionBar(messages.capture());
        return PlainTextComponentSerializer.plainText().serialize(messages.getAllValues().getLast());
    }

    @Test void animatesContinuouslyButWritesActionBarOnlyAtChargeMilestones() {
        start();
        assertTrue(text().contains("minimum 50%"));
        tick.set(110); update.get().run();
        assertTrue(text().contains("left-click"));
        tick.set(120); update.get().run(); update.get().run();
        assertTrue(text().contains("fully charged"));
        verify(player, times(4)).spawnParticle(eq(Particle.END_ROD), any(Location.class), intThat(count -> count == 1 || count == 2),
            eq(0.0), eq(0.0), eq(0.0), eq(0.0));
        verify(player, times(2)).playSound(any(Location.class), eq(Sound.BLOCK_NOTE_BLOCK_PLING), anyFloat(), anyFloat());
        verify(player, times(3)).sendActionBar(any(Component.class));
        verify(player, never()).showBossBar(any());
        feedback.close(); verify(task).close(); verify(player, never()).sendActionBar(Component.empty());
    }

    @Test void expiryIsVisibleThenRemovesOnlyTheOwnedBarAndStopsItsTask() {
        start(); tick.set(161); update.get().run();
        assertTrue(text().contains("Charge expired"));
        tick.set(181); update.get().run();
        verify(task).close(); verify(player, never()).sendActionBar(Component.empty());
    }

    @Test void publicationRetirementHidesChargeImmediatelyWithoutShowingAReadySignal() {
        start(); live.set(false); tick.set(120); update.get().run();
        verify(task).close(); verify(player, never()).sendActionBar(Component.empty());
        verify(player, never()).playSound(any(Location.class), any(Sound.class), anyFloat(), anyFloat());
    }

    @Test void earlyReleaseMessageRemainsBrieflyAndSuccessfulReleaseHidesImmediately() {
        start(); feedback.rejected(id, "Troppo presto");
        assertEquals("Troppo presto", text()); tick.set(120); update.get().run();
        verify(task).close();
    }

    @Test void failedPresentationCannotFailTheChargeOperation() {
        doThrow(new IllegalStateException("client gone")).when(player).sendActionBar(any(Component.class));
        assertDoesNotThrow(() -> feedback.start(id, 100, 20, 0.5, 60, live::get));
        verify(main, never()).repeating(anyLong(), anyLong(), any());
        assertDoesNotThrow(feedback::close);
    }
}
