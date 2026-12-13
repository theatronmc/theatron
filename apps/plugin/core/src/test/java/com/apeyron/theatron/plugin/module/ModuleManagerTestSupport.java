package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.mockbukkit.mockbukkit.MockBukkit;

final class ModuleManagerTestSupport {
    private ModuleManagerTestSupport() {}

    static void loadAndWait(ModuleManager manager) throws InterruptedException {
        loadAndWait(manager, null);
    }

    static void loadAndWait(ModuleManager manager, Map<String, String> conflicts)
        throws InterruptedException {
        AtomicBoolean complete = new AtomicBoolean();
        if (conflicts == null) manager.loadAll(() -> complete.set(true));
        else manager.loadAll(conflicts, () -> complete.set(true));
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (!complete.get() && System.nanoTime() < deadline) {
            MockBukkit.getMock().getScheduler().performOneTick();
            Thread.sleep(5);
        }
        assertTrue(complete.get(), "module load did not complete");
    }
}
