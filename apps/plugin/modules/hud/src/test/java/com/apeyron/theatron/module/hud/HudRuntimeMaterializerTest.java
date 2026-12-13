package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class HudRuntimeMaterializerTest {
    @Test
    void appliesEmptyDefinitionsAndRestoresThePreviousProjection() throws Exception {
        ActiveHudRuntime runtime = new ActiveHudRuntime(HudPlan.empty("0".repeat(64)));
        ImmediateMainThread mainThread = new ImmediateMainThread();
        AtomicInteger refreshes = new AtomicInteger();
        HudRuntimeMaterializer materializer = new HudRuntimeMaterializer(
            mainThread, runtime, refreshes::incrementAndGet);

        PreparedRuntimeMaterialization first = materializer.prepare(
            HudPlanParserTest.context(), List.of(HudPlanParserTest.resource()));
        assertEquals(0, runtime.snapshot().definitions().size());
        first.apply();
        assertEquals(0, runtime.snapshot().definitions().size());
        first.publish();
        first.afterPublish();
        assertEquals(1, runtime.snapshot().definitions().size());

        PreparedRuntimeMaterialization empty = materializer.prepare(HudPlanParserTest.context(), List.of());
        empty.apply();
        assertEquals(1, runtime.snapshot().definitions().size());
        empty.publish();
        empty.afterPublish();
        assertEquals(0, runtime.snapshot().definitions().size());

        empty.compensate(HudPlanParserTest.context(), List.of(HudPlanParserTest.resource()));
        empty.afterPublish();
        assertEquals(1, runtime.snapshot().definitions().size());
        assertEquals(6, mainThread.executions.get());
        assertEquals(3, refreshes.get());

        runtime.close();
        runtime.close();
        assertEquals(0, runtime.snapshot().definitions().size());
    }

    private static final class ImmediateMainThread implements MainThread {
        private final AtomicInteger executions = new AtomicInteger();

        @Override public void execute(Runnable task) { executions.incrementAndGet(); task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
    }
}
