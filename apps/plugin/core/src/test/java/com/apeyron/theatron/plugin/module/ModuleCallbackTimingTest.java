package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

final class ModuleCallbackTimingTest {
    @Test
    void countsRepeatedSlowCallbacksWithoutQuarantiningTheModule() throws Exception {
        MockBukkit.mock();
        var plugin = MockBukkit.createMockPlugin("Theatron");
        var manager = new ModuleManager(plugin, ignored -> {});
        try {
            for (int i = 0; i < 3; i++) manager.runCallback("regions", "tick", () -> {
                try { Thread.sleep(4); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            });
            assertEquals(3, manager.slowCallbacks().get("regions:tick"));
            assertEquals(0, manager.quarantinedReasons().size());
        } finally {
            manager.close();
            MockBukkit.unmock();
        }
    }
}
