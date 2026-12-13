package com.apeyron.theatron.module.citizens;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class CitizensRenderTargetLifecycleTest {
    @Test
    void relaysCommittedSpawnAndDespawnPlacementTransitions() {
        List<String> invalidated = new ArrayList<>();
        CitizensRenderTargetLifecycle lifecycle = new CitizensRenderTargetLifecycle(invalidated::add);

        lifecycle.onSpawnCommitted("npc:guide");
        lifecycle.onDespawnCommitted("npc:guide");
        lifecycle.onSpawnCommitted(null);
        lifecycle.onDespawnCommitted(null);

        assertEquals(List.of("npc:guide", "npc:guide"), invalidated);
    }

    @Test
    void kernelReflectionDiscoversCommittedMonitorHandlers() {
        assertCommittedHandler("onRenderTargetSpawnCommitted", "NPCSpawnEvent");
        assertCommittedHandler("onRenderTargetDespawnCommitted", "NPCDespawnEvent");
    }

    private static void assertCommittedHandler(String name, String eventType) {
        Method method = List.of(CitizensV2Provider.class.getMethods()).stream()
            .filter(candidate -> candidate.getName().equals(name))
            .filter(candidate -> candidate.getParameterCount() == 1)
            .filter(candidate -> candidate.getParameterTypes()[0].getSimpleName().equals(eventType))
            .findFirst()
            .orElseThrow(() -> new AssertionError("kernel reflection cannot discover " + name));
        EventHandler handler = method.getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, handler.priority());
        assertTrue(handler.ignoreCancelled());
    }
}
